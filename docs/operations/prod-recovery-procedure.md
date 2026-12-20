# Procédure — Reprise production Passness (rollback Vercel, Neon PITR, export CSV Clerk)

- **Portée** : production uniquement — projet Vercel `passness-staging` (alias `passness.com`,
  équipe `passness`, plan Hobby), projet Neon `passness-production`, exports Clerk liés à
  `passness.com`.
- **Références** : plan
  [`plan-prod-worker-cron-2026-12-20.md`](plan-prod-worker-cron-2026-12-20.md) §2 D6, §3.6 ;
  [`pv-prod-scheduler-env-2026-12-20.md`](pv-prod-scheduler-env-2026-12-20.md) ;
  [`pv-prod-recovery-2026-12-20.md`](pv-prod-recovery-2026-12-20.md) (preuves du 2026-12-20) ;
  [`staging-rollback.md`](staging-rollback.md) (équivalent staging) ;
  [`auth-better-auth-cutover.md`](../runbooks/auth-better-auth-cutover.md) §3 et §6 ;
  [`20b-workers-crons-stopped.md`](../runbooks/20b-workers-crons-stopped.md) ;
  ADR-014, ADR-048, ADR-050.
- **Statut au 2026-12-20** : rollback Vercel **exercé** (aller-retour même SHA, preuve dans le PV) ;
  Neon PITR **documenté, non exercé** — décision Hamza du 2026-12-20 16:50 CET de rester sur le
  plan **Neon Free** (pas de passage Neon Launch, pas d'exercice PITR ; rétention limitée) ;
  export CSV Clerk **fait** le 2026-12-20 (fichier hors dépôt mode 600, 3 comptes vérifiés par
  compteurs, PII jamais affichée, conservé jusqu'à clôture de la fenêtre de retour arrière).
- **Aucun secret, aucune PII, aucune URL de base dans ce document.** Horodatages en UTC.

## 0. Principes et tableau de décision

- **Pas de rollback DB implicite** : les migrations Drizzle sont forward-only ; un rollback de code
  ne défait pas une migration. Une restauration Neon exige un gel des écritures, un point
  chronologique validé et une décision explicite de Hamza.
- **Jamais de restauration sur la branche servie** (`passness-production` branche principale) :
  toujours restaurer dans une **branche isolée**, vérifier, puis basculer les URLs ou supprimer la
  branche.
- **Noter avant d'agir** : heure UTC, opérateur, déploiement/SHA courant, cible, point de
  restauration, compteurs de référence. Vérifier après action et consigner les sorties expurgées.
- **Aucune écriture manuelle en base** (pas de SQL correctif, pas de remise à zéro d'état, pas de
  modification de l'outbox). Les transitions restent portées par le code, l'outbox et le scheduler.
- **Secrets** : jamais affichés, jamais dans un fichier suivi par Git, un ticket, un PV ou un
  commit. Fichiers temporaires en mode `600`, supprimés après usage.
- Toute action visible ou irréversible (bascule d'URL, restauration, suppression Clerk) exige la
  validation explicite de Hamza.

| Composant | Mécanisme de reprise | Cible / limite actuelle (2026-12-20) | Statut |
| --- | --- | --- | --- |
| Web Vercel Production | `vercel rollback <déploiement>` (ou dashboard Instant Rollback) | `dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1` en service ; cible de rollback = `dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom` (immédiat précédent, même SHA `9af4e3cf`) ; **plan Hobby : un seul déploiement en arrière** | **Exercé** le 2026-12-20 (aller-retour, 20 s) |
| Base Neon `passness-production` | PITR Neon vers une **branche isolée** (console / API Neon) | Plan **Free conservé** (décision Hamza 2026-12-20 16:50 CET ; pas de passage Neon Launch) ; fenêtre de rétention, droits et RPO/RTO **non confirmés** (OPS-002/OPS-003) ; réévaluer avant lancement commercial (ADR-050) | **Documenté, non exercé** (décision 2026-12-20) |
| Comptes Clerk → Better Auth | Export CSV Clerk avant résiliation (pas un rollback technique) ; retour Clerk = runbook cutover §3 | Export **fait** le 2026-12-20 : 3 comptes (`~/passness-dryrun/clerk-users-20261220.csv`, mode 600, 802 o, sha256 `6ee0c573bb1963c1…`, 4 lignes = en-tête + 3 comptes, 15 colonnes), cohérent avec la BD prod (`users=3`, `auth_users=3`) ; suppression après la fenêtre de retour arrière | **Fait** (opérateur, vérifié par compteurs) |
| Scheduler `passness-production-cron` | Cloudflare Worker (`apps/production-cron`), trigger `*/15` | Pause/arrêt du trigger pendant un gel des écritures ; redéploiement depuis le code | Documenté (§2.2) |
| Worker `passness-production-worker` | Conteneur Docker sur `sokar` (`--env-file .env.worker`, env figé à la création) | Recréation obligatoire après changement d'env ; `WORKER_INTERVAL_MS=900000` | Documenté (§2.2, §2.5) ; déploiement suivi par `t_cea2a889` |

---

## 1. Rollback Vercel Production

### 1.1 État de référence (relevé 2026-12-20)

| Élément | Valeur |
| --- | --- |
| Projet | `passness-staging` (team `passness`), branche de production `main`, Root `apps/web` |
| Déploiement en service | `dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1` — `READY`, `production`, créé `2026-12-20T13:40:42Z`, `main@9af4e3cf`, alias `passness.com` |
| Cible de rollback Hobby | `dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom` (`passness-staging-reyoek5we-passness.vercel.app`), `READY`, même SHA `9af4e3cf` — immédiat précédent |
| Hors d'atteinte du rollback | `dpl_H2ZF1CFUHFDWizKuaiFE9X39bzgP` (code Clerk, 2026-11-18) — plus qu'un déploiement en arrière, impossible sur Hobby |
| Réglage projet | `autoAssignCustomDomains=true` (un rollback Vercel le passe à `false` ; **le remettre à `true`** après l'exercice ou la promotion retour) |

### 1.2 Commandes (opérateur authentifié, CLI Vercel 69.6.0)

Travailler dans un répertoire de travail **lié explicitement** au projet `passness-staging` (jamais
un worktree non lié : cf. incident projet vide `t_9a9cc2e4`, plan §1.6). Ne jamais lancer
`vercel rollback status` sans argument projet explicite.

```bash
mkdir -p "$HOME/passness-ops/vercel" && cd "$HOME/passness-ops/vercel"
pnpm dlx vercel link --yes --project passness-staging --scope passness
rm -f .env.local   # jeton OIDC court terme écrit par link

# 1) État avant : déploiements, alias, santé, statut de rollback
pnpm dlx vercel ls --environment production --scope passness --limit 5
pnpm dlx vercel alias ls --scope passness --limit 100 | grep -E 'passness\.com\b'
pnpm dlx vercel rollback status passness-staging --scope passness --yes
curl -sS -o /dev/null -w 'auth/ok=%{http_code}\n' https://passness.com/api/auth/ok
curl -sS -o /dev/null -w 'sign-in=%{http_code}\n' https://passness.com/sign-in
curl -sS -o /dev/null -w 'cron-unauth=%{http_code}\n' https://passness.com/api/cron/expire-holds

# 2) Rollback vers l'immédiat précédent (remplacer par l'ID lu à l'étape 1)
pnpm dlx vercel rollback dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom --scope passness --yes

# 3) Vérifier : alias, déploiement servi, HTTP
pnpm dlx vercel alias ls --scope passness --limit 100 | grep -E 'passness\.com\b'
pnpm dlx vercel inspect dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom --scope passness | grep -E 'Aliases|passness\.com|status|created'
curl -sS -o /dev/null -w 'auth/ok=%{http_code}\n' https://passness.com/api/auth/ok
curl -sS -o /dev/null -w 'sign-in=%{http_code}\n' https://passness.com/sign-in
```

Critères de sortie : alias `passness.com` déplacé sur le déploiement cible, `inspect` `READY`
`production`, `/api/auth/ok` **200**, `/sign-in` **200**, `/api/cron/expire-holds` **401**
`{"error":"Unauthorized"}` (handler atteint).

### 1.3 Après l'exercice ou un rollback réel

- Le déploiement précédent (`dpl_B1Qq…`) porte l'ancienne environnement (sans `R2_BUCKET_NAME`,
  `AUTH_EMAIL_FROM`, avec l'ancien `CRON_SECRET`) : ne pas le laisser servi pendant qu'un scheduler
  ou un worker tourne (les ticks `*/15` recevraient `401`). Revenir au déploiement courant dès la
  vérification terminée.
- `vercel rollback` désactive `autoAssignCustomDomains` sur le projet. Le réactiver après
  l'exercice (API Vercel, `PATCH /v9/projects/<projectId>` avec `autoAssignCustomDomains: true`)
  ou promouvoir le déploiement courant ; vérifier ensuite alias + HTTP.
- **Ne pas exercer le rollback après le démarrage du worker de production** (`t_cea2a889`) : la
  fenêtre est prévue avant, entre deux déploiements du même SHA.
- Fenêtre d'exercice ≤ 2 min, aucune écriture client critique en cours ; consigner les heures UTC
  et les codes HTTP avant/après dans le PV.

---

## 2. Neon PITR — projet `passness-production`

**Décision du 2026-12-20 (Hamza, chat 16:50 CET)** : `passness-production` **reste sur le plan
Neon Free** — pas de passage Neon Launch, pas d'exercice PITR, aucune clé API Neon à fournir.
Statut acté : **PITR documenté, non exercé — décision de rester sur le plan Free (rétention
limitée) le 2026-12-20**. La rétention PITR du plan Free est limitée (non mesurée, OPS-002/OPS-003
ouverts) : le RPO réel n'est donc pas garanti ; point à réévaluer avant le lancement commercial
(ADR-050). La procédure ci-dessous reste la référence en cas d'incident ou de réouverture de
l'exercice.

**Prérequis provider (bloquants) — à lever avant tout exercice PITR s'il est réouvert** :

1. **Accès** : compte Neon du projet `passness-production` (console) ou clé API Neon (absente de
   l'environnement d'exécution au 2026-12-20 : pas de `neonctl`, pas de clé).
2. **Plan et rétention** : confirmer la fenêtre de rétention PITR et la création de branche à un
   instant passé sur le plan effectif, avec les droits associés. Si un coût ou un changement de
   plan est requis → décision Hamza ; option documentée : **plan Neon Launch** (ADR-050 : rester
   chez Neon, branching/PostGIS inchangés, ~15 $/mois pour une petite base à charge intermittente).
3. **RPO/RTO cibles** : à fixer avec Neon (granularité du point de restauration, durée de création
   de branche, bascule des URLs).
4. **Fenêtre de gel** : accord opérateur/Hamza, hors trafic critique.

Tant que ces prérequis ne sont pas levés, **aucun exercice PITR** n'est planifié.

### 2.1 Déclencheur et décision

Déclencher uniquement sur incident avéré (corruption, suppression erronée, migration destructrice)
ou exercice autorisé. Décider du **point chronologique cible** (`T_restore`, UTC) : dernier instant
connu sain, avant la première écriture fautive.

### 2.2 Geler les écritures (avant toute restauration)

1. **Noter** : `T_restore`, heure UTC courante, déploiement/SHA Vercel en service, image du worker,
   compteurs de référence (requêtes §2.3) et dernière clé/timestamp outbox traitée.
2. **Pauser le scheduler** `passness-production-cron` :
   - préféré : dashboard Cloudflare → Workers & Pages → `passness-production-cron` → Settings →
     Triggers → désactiver le trigger cron `*/15 * * * *` (aucun secret à ressaisir) ;
   - repli : `pnpm dlx wrangler delete --name passness-production-cron` — attention, la suppression
     efface le secret du Worker : pour reprendre, refaire la rotation `CRON_SECRET` (Vercel
     Production `env add --force --sensitive` → redéploiement Vercel → `wrangler deploy --config
     apps/production-cron/wrangler.toml` → `wrangler secret put CRON_SECRET … < "$SECRET_FILE"`,
     fichier mode 600 supprimé ensuite).
3. **Arrêter le worker** (si déployé — carte `t_cea2a889`) : sur `sokar`, opérateur root :
   `sudo docker stop passness-production-worker`. Vérifier `docker ps -a --filter
   name=passness-production-worker` (`Exited`). Si le worker n'est pas encore déployé, le noter.
4. **Geler les écritures Web** : pendant la fenêtre, laisser le Web en service mais considérer
   toute écriture après `T_restore` comme perdue au basculement (RPO) ; si nécessaire, suspendre le
   trafic ou prévenir l'opérateur. Ne jamais supprimer l'outbox ni modifier les états à la main.

### 2.3 Créer la branche isolée restaurée

Dans la console Neon (projet `passness-production`) — **ne jamais restaurer sur la branche
principale servie** :

1. Branches → **Create branch** → source : branche principale → mode **point in time** → saisir
   `T_restore` (UTC) → nom `restore-<YYYYMMDDTHHMMZ>` → créer (compute inclus).
2. Noter l'ID de branche et ses endpoints **pooled** et **direct** (le direct sans `-pooler` pour
   les vérifications/migrations).
3. Si accès API Neon : `POST https://console.neon.tech/api/v2/projects/<projectId>/branches` avec
   la branche parente et l'horodatage (console = chemin de référence).

### 2.4 Vérifier la branche restaurée (lecture seule)

Se connecter au **direct** de la branche restaurée (sortie : compteurs uniquement, jamais d'URL ni
de PII) :

```sql
SELECT count(*) AS migrations FROM drizzle.__drizzle_migrations;           -- attendu 64
SELECT count(*) AS users FROM users;
SELECT count(*) AS organizations FROM organizations;
SELECT count(*) AS bookings FROM bookings;
SELECT status, count(*) FROM booking_drafts GROUP BY 1 ORDER BY 1;
SELECT status, count(*) FROM payments GROUP BY 1 ORDER BY 1;
SELECT event_type, status, count(*) FROM outbox_events GROUP BY 1,2 ORDER BY 1,2;
SELECT count(*) AS documents FROM documents;
SELECT count(*) AS document_render_snapshots FROM document_render_snapshots;
SELECT count(*) AS outbox_effects FROM outbox_effects;
SELECT count(*) AS notifications FROM notifications;
SELECT count(*) AS notification_deliveries FROM notification_deliveries;
SELECT count(*) AS refunds FROM refunds;
SELECT postgis_version();
```

Critères : `migrations = 64` ; compteurs cohérents avec le relevé d'avant incident (et avec
`T_restore`) ; `users`/`auth_users`/`legacy_clerk_id` cohérents (pas de perte de comptes Better
Auth) ; passages/allocations/blocs cohérents. **Mesurer RTO** = `T_remise_en_service − T_début_gel`
et **RPO** = `T_restore − dernière écriture valide connue`.

### 2.5 Supprimer ou basculer

- **Si la branche restaurée n'est pas retenue** : la supprimer (console Neon). Aucune URL modifiée.
- **Si elle est retenue** (validation Hamza) :
  1. Vercel Production : réécrire `DATABASE_URL` (pooled de la branche) et `DATABASE_DIRECT_URL`
     (direct), en `sensitive`, sans affichage ; **redéployer** Production
     (`pnpm dlx vercel redeploy <dpl courant> --environment production --scope passness`) car les
     env ne s'appliquent qu'aux nouveaux déploiements ; vérifier `/api/auth/ok` 200 et `/sign-in`
     200.
  2. `sokar` : mettre à jour `/home/deploy/passness-production-worker/.env.worker` (mode 600,
     jamais affiché) puis **recréer** le conteneur (l'env est figé à la création) — renommer
     l'ancien `passness-production-worker-old-<stamp>`, relancer la commande `docker run` durcie
     du plan §3.5 ; vérifier `docker ps`, UID 1001, 11 clés.
  3. Réactiver le scheduler `passness-production-cron` (trigger ou redéploiement + secret §2.2).
  4. Vérifier un tick `*/15` (`vercel logs` 4 × `outcome: success`, `wrangler tail`), un cycle
     worker sans `WorkerConfigurationError`, `/api/auth/ok` 200, `/sign-in` 200, et un `SELECT` sur
     la branche servie.
  5. Consigner RTO/RPO réels, l'ID de branche, les horodatages et la décision.

### 2.6 Interdits

- Restaurer sur la branche principale servie `passness-production` ; supprimer la branche
  restaurée avant décision ; laisser une branche restaurée contenant des données client ouvertes
  plus longtemps que nécessaire ; exécuter du SQL correctif manuel ; toucher à l'outbox.

---

## 3. Export CSV Clerk (avant résiliation de Clerk)

**Nécessité** : prérequis de la résiliation Clerk
([`auth-better-auth-cutover.md`](../runbooks/auth-better-auth-cutover.md) §1.3 et §6). Tant que
la fenêtre de retour arrière n'est pas close (même si l'export est fait), **ne pas** supprimer
les variables Clerk ni `users.legacy_clerk_id`.

1. **Export (dashboard Clerk, opérateur)** : dashboard Clerk → application Passness/Uttily →
   **Users** (vérifier le nombre de comptes) → **Settings → User exports → Export users →
   Download**. Format réel constaté le 2026-12-20 : **15 colonnes** (`id`, `first_name`,
   `last_name`, `username`, `primary_email_address`, `primary_phone_number`,
   `verified_email_addresses`, `unverified_email_addresses`, `verified_phone_numbers`,
   `unverified_phone_numbers`, `totp_secret`, `password_digest`, `password_hasher`, `created_at`,
   `backup_codes`). Le fichier contient des **secrets de compte** (`password_digest`,
   `totp_secret`, `backup_codes`) et des données personnelles : ne jamais l'afficher, ni le
   versionner, ni l'attacher.
2. **Stockage chiffré hors dépôt** (jamais Git, chat, carte Kanban, PR, ni le dossier du dépôt) :
   fichier réel du 2026-12-20 : `~/passness-dryrun/clerk-users-20261220.csv`, mode `600`
   (802 o, sha256 `6ee0c573bb1963c1…`), répertoire parent en `755` ; recommandation : restreindre
   le répertoire (`chmod 700`) ou chiffrer au repos (age/gpg) puis retirer le clair. Le fichier
   n'était pas chiffré au repos au 2026-12-20 (mode 600 seulement) — écart accepté pour la
   fenêtre courte, à corriger avant tout stockage prolongé.
3. **Vérifications sans afficher les valeurs** (compteurs uniquement) :
   ```bash
   f="$HOME/passness-dryrun/clerk-users-20261220.csv"
   stat -f '%Lp %z' "$f"              # mode 600 + taille (Linux : stat -c '%a %s')
   wc -l < "$f"                       # attendu 4 (en-tête + 3 comptes)
   shasum -a 256 "$f" | cut -c1-16    # empreinte (préfixe consigné)
   awk -F, 'NR==1{h=NF} NR>1{n++; if(NF!=h) bad++} END{print h, n, bad+0}' "$f"
   # attendu : 15 colonnes, 3 lignes de données, 0 ligne irrégulière
   ```
   Attendu : mode `600`, **3 comptes** (cohérent avec `users=3` et `auth_users=3` en base prod au
   2026-12-20T14:31:56Z). Consigner uniquement les compteurs, jamais les valeurs.
4. **Aucune suppression avant la fenêtre de retour arrière** : conserver le fichier jusqu'à la
   clôture de la fenêtre (décision Hamza), puis supprimer le fichier (et la copie chiffrée), et
   seulement ensuite : demande de suppression/résiliation Clerk, mise à jour
   `DPO-005`/`subprocessors-inventory.md`, suppression de `legacy_clerk_id` (runbook cutover §6).

**Statut au 2026-12-20 (soir)** : export **fait** par l'opérateur (dashboard Clerk, 3 comptes) ;
vérifié par l'agent en compteurs uniquement — `~/passness-dryrun/clerk-users-20261220.csv`, mode
`600`, 802 o, 4 lignes = en-tête + 3 comptes, 15 colonnes, 0 ligne irrégulière, sha256
`6ee0c573bb1963c1…`, aucune valeur affichée. Source : dashboard de l'application Clerk « Uttily »
(instance `measured-seasnail-70.clerk.accounts.dev`, 3 utilisateurs) ; si l'instance Clerk de
production diffère de cette instance, refaire l'export depuis l'instance de production avant la
résiliation. Fichier conservé jusqu'à clôture de la fenêtre de retour arrière ; variables Clerk et
`users.legacy_clerk_id` toujours en place.
