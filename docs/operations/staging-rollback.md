# Runbook — Rollback staging Passness (Web, worker, Better Auth/Clerk, Neon)

**Portée** : staging uniquement — projet Vercel `passness-staging`, branche Neon
staging, worker Docker `passness-worker-staging` sur `sokar`, Better Auth
staging. Aucune production, aucune restauration improvisée, aucun secret dans
les commandes ou les rapports.

**État au 2026-12-19** : runbook complété et recoupé avec les documents
existants ; **aucun exercice de rollback staging n'a été tracé ni exécuté**.
Les commandes Web/staging, worker et Better Auth/Clerk sont prêtes ; la
restauration Neon reste une dépendance provider `A_CONFIRMER`.

Sources : [`20b-vercel-deployment-broken.md`](../runbooks/20b-vercel-deployment-broken.md),
[`20b-workers-crons-stopped.md`](../runbooks/20b-workers-crons-stopped.md),
[`auth-better-auth-cutover.md`](../runbooks/auth-better-auth-cutover.md) §3,
[`chantier-20b-recovery.md`](../implementation/chantier-20b-recovery.md),
[`g8a-web-staging-deployment.md`](../implementation/g8a-web-staging-deployment.md)
§ « Crons et rollback », [`staging-preflight.md`](staging-preflight.md).

## 0. Principes et tableau de décision

- **Pas de rollback DB implicite** : une migration Drizzle déjà appliquée n'est
  pas annulée par un rollback de code ; les migrations sont forward-only. Une
  restauration Neon exige un checkpoint et une décision explicite (§4).
- **Toujours noter avant d'agir** (heure UTC, opérateur, SHA/conteneur courant,
  déploiement cible, checkpoint, sorties expurgées) et vérifier après action.
- Un rollback Web ou worker ne modifie ni le schéma, ni l'outbox, ni les
  événements en cours ; l'outbox reste idempotente et rejouable.
- Toute action visible ou irréversible (rollback Better Auth/Clerk, restauration
  Neon) exige la validation explicite de Hamza.

| Composant | Mécanisme de rollback | Preuve disponible | Limite |
| --- | --- | --- | --- |
| Web Vercel | promouvoir le dernier déploiement `Ready` connu bon (ou `vercel rollback` vers le précédent) | runbook 20-B + CLI Vercel documentée | non exercé sur staging ; nom du dernier bon déploiement non consigné dans un PV daté |
| Worker `sokar` | redémarrer le conteneur/image précédent conservé (ou recréer depuis l'image épinglée) | conteneur `passness-worker-staging-old-<stamp>` conservé lors de la recréation du 2026-12-19 ; nom à confirmer par l'opérateur root | `deploy` n'a pas le socket Docker ; aucun exercice tracé |
| Better Auth → Clerk | `db:migrate-clerk-accounts -- --rollback --apply` + redéploiement du commit Clerk `cfb061e` (parent de `519a173`) et variables Clerk | script testé unitairement ; runbook cutover §3 | rollback jamais exécuté sur staging |
| Neon / PITR | restauration provider vers un checkpoint/branche isolée | drill local `pg_dump`/`pg_restore` uniquement (`chantier-20b-recovery.md`) | **dépendance provider** : méthode, rétention, droits et RPO/RTO `A_CONFIRMER` |

## 1. Vérifier l'état et geler les changements

```bash
# Alias actif et santé (sans secret)
curl -sS -o /dev/null -w "auth/ok=%{http_code}\n" https://passness-staging.vercel.app/api/auth/ok
curl -sS -o /dev/null -w "health=%{http_code}\n" https://passness-staging.vercel.app/internal/health
curl -sS -o /dev/null -w "legacy=%{http_code}\n" https://uttily-staging.vercel.app/api/auth/ok
```

Attendu en fonctionnement normal : `200`, `200`, `404`. Identifier le SHA
déployé (dashboard Vercel ou `vercel inspect <deployment-url>`), le noter avec
l'heure UTC, puis suspendre toute nouvelle promotion/déploiement staging jusqu'à
la fin de l'incident. Ne pas cibler `uttily-staging.vercel.app` et ne pas
toucher aux domaines de production.

## 2. Rollback Web — promouvoir le déploiement Vercel précédent

Prérequis : un déploiement `Ready` antérieur, connu bon et **compatible avec le
schéma courant** (si une migration est en cause, voir §4/§5). Sur le projet
`passness-staging`, les déploiements utiles sont ceux de la branche `staging`
servis par `passness-staging.vercel.app`.

### Via le dashboard Vercel (chemin de référence)

1. Projet `passness-staging` → **Deployments**, filtrer la branche/environnement
   servant `passness-staging.vercel.app`, repérer le dernier déploiement `Ready`
   au SHA antérieur connu bon.
2. Menu de ce déploiement → **Promote to Production** (ou **Instant Rollback**
   vers ce déploiement). Vérifier les domaines listés : `passness-staging.vercel.app`
   uniquement, pas de domaine de production.
3. Confirmer. Un rollback désactive la réattribution automatique des domaines
   de production ; une promotion la réactive. Noter le SHA promu.

### Via la CLI Vercel (poste opérateur authentifié)

```bash
# Lier le dossier au projet staging (une fois par poste)
vercel link --project passness-staging

# Lister les déploiements de production/staging et inspecter le candidat
vercel list --environment production
vercel inspect <deployment-url>

# Promouvoir le déploiement précédent connu bon (équivalent promotion dashboard)
vercel promote <deployment-url> --yes
vercel promote status

# Ou rollback immédiat vers le déploiement précédent :
vercel rollback <previous-deployment-url-or-id>
vercel rollback status
```

Limite plan Hobby : `vercel rollback` ne cible que le déploiement de production
immédiatement précédent ; pour un déploiement plus ancien, utiliser
`vercel promote <deployment-url>` (Pro/Enterprise pour cibler un ancien
déploiement). La CLI Vercel n'est pas installée dans le worktree de la carte
`t_df5ecf64` : les commandes ci-dessus sont la référence documentaire Vercel,
le dashboard reste le chemin vérifiable.

### Critères de sortie Web

- `https://passness-staging.vercel.app/api/auth/ok` → `200` et
  `/internal/health` → `200` ; le SHA servi correspond au déploiement promu
  (dashboard/`vercel inspect`).
- `uttily-staging.vercel.app` reste `404` (`DEPLOYMENT_NOT_FOUND`).
- Erreurs 5xx Vercel revenues au niveau d'avant incident ; webhooks Stripe TEST
  toujours pointés vers `https://passness-staging.vercel.app/api/webhooks/stripe/{platform,connect}`
  (contrôle [`staging-preflight.md`](staging-preflight.md) §1.2).
- Aucun rollback SQL n'a été exécuté ; l'outbox et les leases ne sont pas
  modifiés manuellement.

## 3. Rollback worker — conteneur `passness-worker-staging` sur `sokar`

Prérequis : `deploy` ne peut pas piloter Docker (socket `root:docker` sans
groupe pour `deploy`) ; les commandes conteneur s'exécutent en **root** sur
`sokar` via l'opérateur autorisé. L'environnement du conteneur est figé à sa
création ; un `docker restart` ne relit pas `.env.worker`.

```bash
ssh sokar
# En root (ou via sudo) :
sudo docker ps -a --filter 'name=passness-worker-staging' \
  --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.CreatedAt}}'
sudo docker inspect --format '{{.Image}} {{.Config.Image}}' passness-worker-staging
```

Relever le nom exact du conteneur de rollback conservé le 2026-12-19 sous
`passness-worker-staging-old-<stamp>` (à confirmer par l'opérateur root).

```bash
# Rollback vers le conteneur précédent conservé (remplacer <stamp>)
STAMP=<stamp>
sudo docker stop passness-worker-staging
sudo docker rename passness-worker-staging "passness-worker-staging-failed-$(date -u +%Y%m%dT%H%M%SZ)"
sudo docker rename "passness-worker-staging-old-${STAMP}" passness-worker-staging
sudo docker start passness-worker-staging
```

Si aucun conteneur précédent n'est conservé : recréer le conteneur avec l'image
précédente épinglée par digest (`PREVIOUS_IMAGE`) et `.env.worker`, via la
procédure de recréation durcie (`--user 1001:1001 --read-only --cap-drop ALL
--security-opt no-new-privileges:true`, limites mémoire/CPU, `--init`) ; ne pas
utiliser `docker restart` et ne jamais afficher `.env.worker`. **Avant toute
promotion worker**, enregistrer l'image courante
(`sudo docker inspect --format '{{.Image}}' passness-worker-staging`) pour que
ce rollback reste possible.

Après démarrage, contrôle sans secret depuis un compte non-root :

```bash
pid=$(pgrep -u deploy -f '^node dist/index\.js$');
echo "pid=$pid started=$(ps -o lstart= -p "$pid")";
tr '\0' '\n' < /proc/$pid/environ \
  | grep -E '^(WORKER_INTERVAL_MS|R2_BUCKET_NAME|RESEND_FROM_EMAIL|NODE_ENV)=' | sort
```

### Critères de sortie worker

- Nouveau PID `node dist/index.js` actif, parité fichier `.env.worker` ↔
  processus **11/11** par empreinte (procédure
  [`staging-preflight.md`](staging-preflight.md) §1.4), `WORKER_INTERVAL_MS=900000`.
- Cycles outbox/notifications repris sans erreur ; leases expirées reprises par
  la mécanique de réclamation existante ; aucune remise à zéro manuelle de
  l'outbox (`20b-workers-crons-stopped.md`).
- Scheduler Cloudflare inchangé (`passness-staging-cron`, `*/15 * * * *` cible
  `passness-staging.vercel.app`) ; `/health` du Worker = `200`.

## 4. Rollback Better Auth → Clerk

Prérequis : sauvegarde/export des tables d'identité avant toute bascule (§1 du
runbook cutover), variables Clerk restaurées dans Vercel (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`,
`CLERK_SECRET_KEY`, clés de test/staging depuis le gestionnaire de secrets), et
validation explicite de Hamza. La migration `0063` est additive et n'est pas
annulée.

```bash
# 1) Simulation (compteurs seulement, aucune écriture)
CONFIRM_REMOTE_MIGRATION=<hôte-neon-direct> \
DATABASE_DIRECT_URL='postgresql://…@…neon.tech/neondb?sslmode=require' \
pnpm --filter @passness/database db:migrate-clerk-accounts -- --rollback

# 2) Retour arrière effectif (restaure oidc_subject depuis legacy_clerk_id ;
#    détache les comptes créés après la bascule ; les réservations restent intactes)
CONFIRM_REMOTE_MIGRATION=<hôte-neon-direct> \
DATABASE_DIRECT_URL='postgresql://…@…neon.tech/neondb?sslmode=require' \
pnpm --filter @passness/database db:migrate-clerk-accounts -- --rollback --apply
```

Puis redéployer le code Clerk : dernier commit compatible avant la bascule
Better Auth = **`cfb061e`** (parent de `519a173`, vérifié : `@clerk/nextjs` et
`@clerk/testing` présents dans `apps/web/package.json`). Créer une branche depuis
ce commit, la déployer en preview puis la promouvoir vers `passness-staging`
(ou revenir au déploiement Vercel Clerk s'il est encore `Ready`), sans merger la
PR #94 :

```bash
git switch -c ops/rollback-clerk-<date> cfb061e
git push -u origin ops/rollback-clerk-<date>
# Déployer la branche en preview, vérifier, puis promouvoir le déploiement (voir §2).
```

### Critères de sortie Better Auth → Clerk

- Sortie du rollback : `restored > 0`, `detachedAfterSwitch` compté ; contrôler
  en base que les comptes restaurés ont `oidc_provider='clerk'` et que les
  comptes détachés sont `oidc_provider IS NULL`, sans perte de `users.id` ni de
  réservations.
- Page de connexion Clerk servie par `passness-staging.vercel.app`, parcours de
  connexion testé avec un compte de test staging, `/api/auth/ok` et
  `/internal/health` selon le code déployé, aucune erreur 5xx.
- Les comptes créés après la bascule sont rattachés par e-mail vérifié à leur
  première connexion Clerk ; le comptage est consigné sans e-mail.

## 5. Restauration Neon — dépendance provider (`A_CONFIRMER`)

**Aucune commande CLI/API n'est revendiquée ici** : la méthode supportée, les
droits, la rétention PITR et le RPO/RTO de staging doivent être confirmés par
Neon/l'opérateur (`chantier-20b-recovery.md` — `DEPENDANCE_PROVIDER`). Ne pas
restaurer sur la base active sans plan validé et checkpoint.

Procédure opérateur encadrée :

1. Geler les écritures (worker et scheduler arrêtés ou trafic suspendu), noter
   l'heure UTC cible et le SHA applicatif attendu.
2. Dans la console Neon (projet `Passness-dev`, branche staging), créer une
   sauvegarde/branche de restauration ou utiliser le PITR vers le point validé
   avec l'opérateur Neon ; restaurer **d'abord dans une branche isolée**, jamais
   directement sur la branche servie.
3. Sur la branche restaurée, vérifier le journal Drizzle (`drizzle.__drizzle_migrations`,
   64 migrations attendues le 2026-12-19) et les contrôles relationnels :
   comptes `users`/`auth_users`, réservations `CONFIRMED`,
   `booking_drafts`/blocs cohérents, documents et outbox. Comparer aux compteurs
   d'avant incident.
4. Si la branche restaurée est retenue : basculer `DATABASE_URL`/`DATABASE_DIRECT_URL`
   (Vercel staging et `.env.worker` puis recréer le conteneur worker) vers cette
   branche, redémarrer worker/scheduler dans l'ordre, vérifier `/internal/health`,
   l'outbox et un smoke de lecture. Consigner la durée réelle (RTO) et le point
   de récupération (RPO) observés.
5. Vérifier que la restauration n'a pas réintroduit d'artefacts : si la fixture
   de smoke a été supprimée après le checkpoint restauré, la rejouer avec la
   procédure [`staging-smoke-cleanup.md`](staging-smoke-cleanup.md) après
   checkpoint et validation.

### Critères de sortie Neon

- Branche restaurée vérifiée (migrations + relations), application pointée vers
  elle ou décision de ne pas basculer tracée ; aucune écriture applicative
  pendant la bascule.
- `/internal/health` `200`, auth `200`, worker actif et outbox qui progresse,
  pas d'erreur DB en logs ; durée et point de récupération consignés.
- Si la méthode provider ne peut pas être confirmée : escalader à Hamza / Neon,
  ne pas improviser de `pg_restore` sur la branche active.

## 6. Lacunes constatées (2026-12-19)

- **Aucun exercice de rollback staging tracé** : Web, worker, Better Auth/Clerk
  et Neon restent documentaires ; aucun RTO/RPO staging mesuré.
- Le **nom exact du conteneur de rollback worker** (`passness-worker-staging-old-<stamp>`)
  et la présence de l'ancien conteneur ne sont pas confirmés (accès root requis).
- Le dernier déploiement Vercel `Ready` connu bon et son SHA ne sont pas
  consignés dans un PV daté ; à relever avant tout incident.
- La restauration Neon/PITR reste `DEPENDANCE_PROVIDER` / `A_CONFIRMER`
  (méthode, droits, rétention, RPO/RTO).
- La CLI Vercel n'est pas installée dans le worktree de cette carte ; les
  commandes CLI sont documentaires, le dashboard fait foi.
- Le cutover Better Auth n'a pas été exercé en production ; le retour arrière
  Clerk n'a jamais été déroulé sur staging.
