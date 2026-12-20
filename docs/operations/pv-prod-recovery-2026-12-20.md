# PV — Production : exercice de rollback Vercel, Neon PITR et export CSV Clerk (2026-12-20)

- **Carte** : `t_d69ec781` (Dev), issue du plan `t_9a9cc2e4`
  ([`plan-prod-worker-cron-2026-12-20.md`](plan-prod-worker-cron-2026-12-20.md) §2 D6, §3.3, §3.6,
  §4, §5), suite de `t_46fd9cb0`
  ([`pv-prod-scheduler-env-2026-12-20.md`](pv-prod-scheduler-env-2026-12-20.md)).
- **Portée** : production uniquement — exercice de rollback Vercel Production (aller-retour même
  SHA), procédure Neon PITR (documentée, non exercée), export CSV Clerk (fait par l'opérateur le
  2026-12-20, vérifié par compteurs), documentation de reprise.
- **Hors périmètre** : aucune écriture base (lecture seule uniquement), aucun changement DNS,
  Stripe, `main`, ni de configuration applicative ; worker Docker `passness-production-worker`
  (carte `t_cea2a889`, **bloquée** `needs_input` — non déployé au moment de l'exercice, donc
  fenêtre de rollback avant worker respectée).
- **GO** : Hamza, chat 2026-12-20 14:07 CET (« go »), incluant l'exercice de rollback Vercel/Neon
  PITR si faisable sans risque.
- **Statuts (mis à jour le 2026-12-20 au soir, §8)** : rollback Vercel **exercé et vérifié** ;
  Neon PITR **documenté, non exercé** — décision Hamza du 2026-12-20 16:50 CET de rester sur le
  plan **Neon Free** (pas d'exercice PITR) ; export CSV Clerk **fait** le 2026-12-20 par
  l'opérateur (3 comptes, fichier hors dépôt mode 600, PII jamais affichée).
- **Aucun secret, aucune PII, aucune URL de base dans ce document.** Horodatages en UTC.

## 1. Synthèse

| # | Volet | Statut | Preuve / suite |
| --- | --- | --- | --- |
| 1 | Rollback Vercel Production | **Exercé** — aller-retour entre `dpl_2tUh…` et `dpl_B1Qq…` (même SHA `9af4e3cf`), `14:29:56Z` → `14:30:16Z` (20 s) | Alias `passness.com` revérifié avant/après chaque étape ; `/api/auth/ok` **200**, `/sign-in` **200** ; `vercel rollback status passness-staging` explicite ; réglage `autoAssignCustomDomains` remis à `true` à `14:31:17Z` ; détail §2–§3 |
| 2 | Neon PITR (`passness-production`) | **Documenté, non exercé** — décision Hamza 2026-12-20 16:50 CET : `passness-production` reste sur **Neon Free** | Procédure exacte : [`prod-recovery-procedure.md`](prod-recovery-procedure.md) §2 ; pas de passage Neon Launch, pas d'exercice PITR, aucune clé API à fournir ; rétention Free limitée / RPO non garanti (OPS-002/OPS-003, à réévaluer avant lancement commercial, ADR-050) — voir §8.1 |
| 3 | Export CSV Clerk | **Fait** le 2026-12-20 (opérateur, dashboard Clerk) | Fichier `~/passness-dryrun/clerk-users-20261220.csv` : mode `600`, 802 o, 4 lignes = en-tête + 3 comptes, 15 colonnes, 0 ligne irrégulière, sha256 `6ee0c573bb1963c1…` ; aucun contenu affiché ; 3 comptes = BD prod (`users=3`, `auth_users=3`, `legacy_clerk_id` non nul = 3) ; conservé jusqu'à clôture de la fenêtre de retour arrière — voir §8.2 |
| 4 | Non-régression `passness.com` | **Vérifiée** | Après exercice : alias `passness.com → passness-staging-c6iwz0yvb-passness.vercel.app` (`dpl_2tUh…`), `/api/auth/ok` 200, `/sign-in` 200, `/api/cron/expire-holds` 401 `{"error":"Unauthorized"}` ; tick `14:30Z` 4 × `success` (0 transition, idempotent) ; `SELECT` lecture seule `14:31:56Z` conforme (`migrations=64`) |
| 5 | Documentation | **Livrée** | `prod-recovery-procedure.md` (nouveau), ce PV, `environments.md` § Production, `auth-better-auth-cutover.md` § 6, `20b-workers-crons-stopped.md`, `live-operator-checklist.md` § 4 ; PR docs → `staging` |

## 2. Exercice de rollback Vercel Production

### 2.1 État avant l'exercice (relevé `14:27:31Z`–`14:29Z`)

| Contrôle | Résultat |
| --- | --- |
| `vercel ls --environment production --scope passness --limit 5` | 1er : `passness-staging-c6iwz0yvb-passness.vercel.app` (`READY`, Production, 47m) ; 2e : `passness-staging-reyoek5we-passness.vercel.app` (`READY`, 2h) ; 3e : `passness-staging-m8m1yqb83-uttily.vercel.app` (33d) |
| `vercel inspect dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1` | `READY`, `target production`, créé `2026-12-20T13:40:42Z`, alias `https://passness.com` |
| `vercel inspect dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom` | `READY`, `target production`, créé `2026-12-20T12:49:21Z` |
| `vercel alias ls --scope passness --limit 100` filtré | `passness-staging-c6iwz0yvb-passness.vercel.app → passness.com` |
| `vercel rollback status passness-staging --scope passness --yes` | `No deployment rollback in progress` |
| HTTP avant (`curl`) | `/api/auth/ok` **200** `{"ok":true}` ; `/sign-in` **200** ; `/api/cron/expire-holds` **401** `{"error":"Unauthorized"}` |
| `git`/SHA | code inchangé `main@9af4e3cf` des deux côtés (redéploiement S3 du `2026-12-20T13:40:42Z`) |

CLI utilisée : Vercel CLI 69.6.0, team `passness`, profil authentifié de l'opérateur. Répertoire
de travail dédié lié explicitement (`vercel link --yes --project passness-staging --scope
passness`) — aucun projet vide créé (incident `t_9a9cc2e4` non reproduit).

### 2.2 Aller — rollback vers `dpl_B1Qq…` (`14:29:56Z` → `14:30:01Z`)

```text
2026-12-20T14:29:56Z  vercel rollback dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom --scope passness --yes
> Fetching deployment "dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom" in passness…
> Rollback in progress…
> Success! passness-staging was rolled back to passness-staging-reyoek5we-passness.vercel.app (dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom) [3s]
exit=0 — 2026-12-20T14:30:01Z
```

Vérification à `14:30:12Z` :

| Contrôle | Résultat |
| --- | --- |
| `vercel alias ls --scope passness --limit 100` filtré `passness.com` | `passness-staging-reyoek5we-passness.vercel.app → passness.com` (alias déplacé sur `dpl_B1Qq…`) |
| `GET https://passness.com/api/auth/ok` | **200** `{"ok":true}` |
| `GET https://passness.com/sign-in` | **200** |

### 2.3 Retour — rollback vers `dpl_2tUh…` (`14:30:12Z` → `14:30:16Z`)

```text
vercel rollback dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1 --scope passness --yes
> Fetching deployment "dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1" in passness…
> Rollback in progress…
> Success! passness-staging was rolled back to passness-staging-c6iwz0yvb-passness.vercel.app (dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1) [3s]
exit=0 — 2026-12-20T14:30:16Z
```

Vérification à `14:30:28Z` :

| Contrôle | Résultat |
| --- | --- |
| `vercel alias ls --scope passness --limit 100` filtré `passness.com` | `passness-staging-c6iwz0yvb-passness.vercel.app → passness.com` (retour sur `dpl_2tUh…`) |
| `vercel rollback status passness-staging --scope passness --yes` | `Success! passness-staging was rolled back to passness-staging-c6iwz0yvb-passness.vercel.app (dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1)` |
| `GET https://passness.com/api/auth/ok` | **200** `{"ok":true}` |
| `GET https://passness.com/sign-in` | **200** |
| `GET https://passness.com/api/cron/expire-holds` (sans auth) | **401** `{"error":"Unauthorized"}` |
| `vercel ls --environment production --limit 3` | 1er : `dpl_2tUh…` (`READY`, Production) ; 2e : `dpl_B1Qq…` ; 3e : `dpl_H2ZF1…` |

**Fenêtre totale : 20 s** (`14:29:56Z` → `14:30:16Z`), très en dessous de la limite de 2 min.

### 2.4 Effet de bord du rollback et remise en état

- Relevé après l'exercice via l'API Vercel (`GET /v9/projects/prj_nvh3JVrULZjwgxpekSCDAUOarSlY`) :
  `autoAssignCustomDomains: false` (un rollback Vercel désactive la réattribution automatique des
  domaines de production, comportement documenté).
- `vercel promote dpl_2tUh… --scope passness --yes` à `14:31:07Z`–`14:31:09Z` → `Error: The
  provided deploymentId (dpl_2tUh…) is already the current production deployment. (409)` (le
  déploiement est déjà promu, la promotion ne réactive donc pas le réglage).
- Remise à `true` par `PATCH /v9/projects/<id>` (`{"autoAssignCustomDomains":true}`) à
  `14:31:17Z` ; réponse : `autoAssignCustomDomains: true`, `updatedAt` `14:31:17Z`.
- Contrôle final `14:32:13Z` : alias `passness-staging-c6iwz0yvb-passness.vercel.app → passness.com`,
  `/api/auth/ok` **200**, `/sign-in` **200**.

**Cible de rollback courante (après exercice)** : `dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom` (immédiat
précédent de `dpl_2tUh…`, même SHA `9af4e3cf`). **Limite plan Hobby** : un seul déploiement en
arrière ; `dpl_H2ZF1…` (code Clerk) n'est plus atteignable par `vercel rollback`.

### 2.5 Preuve de non-régression du scheduler après l'exercice

`vercel logs --deployment passness.com --scope passness --json` (fenêtre `14:01:58Z`–`14:31:58Z`),
lignes runtime du déploiement `dpl_2tUh…` :

| Heure (UTC) | Route | `outcome` | Compteurs |
| --- | --- | --- | --- |
| `14:30:25.118Z` | `/api/cron/expire-holds` | `failed` `UNAUTHORIZED` | Sonde manuelle `curl` sans secret du présent passage (pas un tick) |
| `14:30:26.643Z` | `/api/cron/expire-holds` | `success` | `processed=0, expired=0, anomalies=0`, `durationMs=856` |
| `14:30:28.074Z` | `/api/cron/reconcile-payments` | `success` | `claimed=0, reconciled=0, cancelled=0, anomalies=0`, `durationMs=862` |
| `14:30:28.744Z` | `/api/cron/process-compensations` | `success` | `claimed=0, failed=0, submitted=0, anomalies=0`, `durationMs=373` |
| `14:30:29.413Z` | `/api/cron/process-refund-requests` | `success` | `claimed=0, failed=0, submitted=0`, `durationMs=372` |

Le tick `*/15` de `14:30Z` est passé après le retour sur `dpl_2tUh…` (`14:30:16Z`) : 4 × `success`,
aucune transition (tout est déjà à jour depuis le tick `14:00Z`) → aucune anomalie.

## 3. Base production — `SELECT` lecture seule (`14:31:56Z`)

Connexion via `DATABASE_DIRECT_URL` (`~/passness-dryrun/prod.env`, mode 600, jamais affiché),
compteurs uniquement :

| Compteur | Valeur |
| --- | --- |
| `drizzle.__drizzle_migrations` | **64** |
| `users` / `organizations` / `bookings` | 3 / 1 / 1 |
| `booking_drafts` | `EXPIRED=3`, `CANCELLED=2`, `CONVERTED=1` |
| `payments` | `CANCELLED=2`, `SUCCEEDED=1` (TEST) |
| `outbox_events` | `BOOKING_CONFIRMED/PENDING=1` (worker non déployé) |
| `documents` / `document_render_snapshots` / `outbox_effects` | 0 / 0 / 0 |
| `notifications` / `notification_deliveries` / `refunds` | 0 / 0 / 0 |
| `users.legacy_clerk_id IS NOT NULL` / `auth_users` | 3 / 3 |

Conforme à l'état post-tick `14:00Z` du PV scheduler ; aucune écriture de cette carte.

## 4. Neon PITR — documenté, non exercé

> **Mise à jour 2026-12-20 (soir)** : décision Hamza 16:50 CET — `passness-production` reste sur
> **Neon Free**, pas d'exercice PITR. Voir §8.1 (le constat ci-dessous est celui de l'exercice
> initial de l'après-midi).

- **Constat** : `neonctl` absent, aucune clé API Neon ni session console dans l'environnement
  (`~/.config/neon` ne contient qu'un `anonymous_id` de 37 octets, aucune clé) ; fenêtre de
  rétention, droits et plan du projet `passness-production` non confirmés (OPS-002/OPS-003).
  L'environnement d'exécution ne permet donc ni de lire le plan/la rétention, ni de créer une
  branche restaurée.
- **Livrable** : procédure opérationnelle complète dans
  [`prod-recovery-procedure.md`](prod-recovery-procedure.md) §2 — prérequis provider, gel des
  écritures (pause trigger Cloudflare / arrêt worker), notation UTC/SHA, création d'une branche
  isolée PITR dans la console Neon, contrôles (`migrations=64`, compteurs `users`, `bookings`,
  `outbox_events`, `documents`…), mesure RTO/RPO, décision de suppression ou de bascule d'URLs +
  redéploiement Vercel / recréation worker, interdits (jamais sur la branche servie).
- **Décision requise (`needs_input`)** : confirmer l'accès Neon et le plan pour exécuter l'exercice.
  **Option recommandée** : passer `passness-production` sur **Neon Launch** (ADR-050) avant le
  lancement commercial et avant tout exercice PITR fiable ; sinon confirmer par écrit la fenêtre de
  rétention du plan Free et fournir un accès console/API pour la branche isolée.
- Aucun exercice PITR n'a été simulé/mené tant que ces prérequis ne sont pas levés.

## 5. Export CSV Clerk — non fait lors de l'exercice initial (action opérateur)

> **Mise à jour 2026-12-20 (soir)** : export **fait** par l'opérateur, vérifié par compteurs
> (mode 600, 4 lignes = en-tête + 3 comptes, 15 colonnes). Voir §8.2 (le constat ci-dessous est
> celui de l'après-midi).

- **Constat** : dashboard Clerk inaccessible depuis l'environnement d'exécution ; aucun export CSV
  Clerk fourni dans `~/passness-dryrun` ou un emplacement connu. Conformément à la carte, l'export
  n'a pas été fabriqué.
- **Attendu** : 3 comptes (BD prod au `14:31:56Z` : `users=3`, `auth_users=3`,
  `legacy_clerk_id` non nul = 3) ; colonnes `id`, `email`, `provider`, `created_at`… ; stockage
  chiffré hors dépôt (mode 600, jamais Git/chat/carte/PR) ; suppression après la fenêtre de retour
  arrière.
- **Checklist et commandes de vérification sans PII** (mode, lignes, comptage d'e-mails sans
  affichage) : [`prod-recovery-procedure.md`](prod-recovery-procedure.md) §3. Le runbook
  [`auth-better-auth-cutover.md`](../runbooks/auth-better-auth-cutover.md) §6 reste en « export non
  fait » ; variables Clerk et `users.legacy_clerk_id` conservées (aucune suppression).
- **Décision requise (`needs_input`)** : Hamza/opérateur fournit le CSV (ou l'emplacement) pour
  vérification existence/mode/nombre de lignes sans afficher les adresses, ou confirme le report de
  l'export avant toute résiliation Clerk.

## 6. Documentation mise à jour

| Fichier | Mise à jour |
| --- | --- |
| `docs/operations/prod-recovery-procedure.md` | **Nouveau** — procédure de reprise production : rollback Vercel (état, commandes, effet de bord `autoAssignCustomDomains`, limite Hobby), Neon PITR (gel, branche isolée, vérifications, bascule, interdits), export CSV Clerk (format, stockage, vérifications sans PII, suppression) |
| `docs/operations/pv-prod-recovery-2026-12-20.md` | **Nouveau** — ce PV (statuts exercé / documenté / non vérifié, horodatages UTC, preuves expurgées) |
| `docs/implementation/environments.md` | § Production : rollback Vercel **exercé** le 2026-12-20 (cible `dpl_B1Qq…`, limite Hobby, `autoAssignCustomDomains`), renvoi vers la procédure de reprise et ce PV |
| `docs/runbooks/auth-better-auth-cutover.md` | § 6 : statut export CSV Clerk « non fait » renvoyant à la procédure § 3 et à ce PV |
| `docs/runbooks/20b-workers-crons-stopped.md` | Renvoi vers la procédure de reprise production (rollback/Neon/worker) |
| `docs/operations/live-operator-checklist.md` | § Séquence item 4 : état au 2026-12-20 — rollback Vercel exercé (PV recovery) |

## 7. Journal des commandes (expurgé)

- `vercel link --yes --project passness-staging --scope passness` (répertoire de travail dédié hors
  dépôt) → `Linked passness/passness-staging` (jeton OIDC court terme supprimé).
- `vercel ls --environment production --scope passness --limit 5` → `dpl_2tUh…` puis `dpl_B1Qq…`
  puis `dpl_H2ZF1…` (READY) ; `vercel inspect` → alias `https://passness.com` sur `dpl_2tUh…`.
- `vercel rollback status passness-staging --scope passness --yes` (avant) → `No deployment
  rollback in progress`.
- `curl` avant → `/api/auth/ok` 200 `{"ok":true}`, `/sign-in` 200, `/api/cron/expire-holds` 401
  `{"error":"Unauthorized"}`.
- `vercel rollback dpl_B1Qq… --scope passness --yes` `14:29:56Z` → succès `14:30:01Z` ; alias
  `reyoek5we… → passness.com` ; HTTP 200/200 (`14:30:12Z`).
- `vercel rollback dpl_2tUh… --scope passness --yes` `14:30:12Z` → succès `14:30:16Z` ; alias
  `c6iwz0yvb… → passness.com` ; HTTP 200/200/401 (`14:30:28Z`) ; `vercel rollback status
  passness-staging --scope passness --yes` → succès vers `dpl_2tUh…`.
- API Vercel projet : `autoAssignCustomDomains` `false` après rollback → `vercel promote dpl_2tUh…`
  `409` (déjà courant) → `PATCH` `{"autoAssignCustomDomains":true}` `14:31:17Z` → `true`.
- `vercel logs --deployment passness.com --scope passness --json` → tick `14:30Z` : 4 × `success`
  + 1 sonde manuelle `UNAUTHORIZED` (`14:30:25Z`).
- `psql "$DATABASE_DIRECT_URL"` (lecture seule, `14:31:56Z`) → compteurs §3 (`migrations=64`).
- Contrôle final `14:32:13Z` → alias `c6iwz0yvb… → passness.com`, `/api/auth/ok` 200,
  `/sign-in` 200.
- Absence `neonctl`/clé API Neon : `~/.config/neon` = `anonymous_id` seul ; aucun export CSV Clerk
  trouvé (`~/passness-dryrun` = `prod.env` mode 600 + SQL historiques).

## 8. Mise à jour finale — 2026-12-20 (soir)

### 8.1 Neon PITR — décision : reste sur Neon Free, pas d'exercice

- **Décision Hamza (chat, 2026-12-20 16:50 CET)** : « non neon on le garde en free pour
  l'instant » → `passness-production` **reste sur le plan Neon Free**. Statut acté : **PITR
  documenté, non exercé — décision de rester sur le plan Free (rétention limitée) le 2026-12-20**.
- **Conséquences** : pas de passage Neon Launch, pas d'exercice PITR, aucune clé API Neon à
  fournir. La rétention PITR du plan Free est limitée (non mesurée : OPS-002/OPS-003 ouverts) →
  RPO non garanti, à réévaluer avant le lancement commercial (ADR-050). La procédure
  `prod-recovery-procedure.md` §2 reste la référence en cas d'incident ou de réouverture de
  l'exercice.
- **Aucun exercice PITR n'a été mené** ; aucune écriture base, aucune branche Neon créée.

### 8.2 Export CSV Clerk — fait par l'opérateur, vérifié par compteurs

- **Réalisation (opérateur, dashboard Clerk dans Brave)** : application Clerk « Uttily »
  (instance `measured-seasnail-70.clerk.accounts.dev`, compte Clerk personnel ; autre compte
  présent = Sokar/Suppernote, non utilisé) → **Users** = 3 (`1-3 of 3`) → **Settings → User
  exports → Export users → Download**. Fichier déposé hors dépôt :
  `~/passness-dryrun/clerk-users-20261220.csv` (mtime 2026-12-20 17:23 local).
- **Format** : 15 colonnes (`id`, `first_name`, `last_name`, `username`,
  `primary_email_address`, `primary_phone_number`, `verified_email_addresses`,
  `unverified_email_addresses`, `verified_phone_numbers`, `unverified_phone_numbers`,
  `totp_secret`, `password_digest`, `password_hasher`, `created_at`, `backup_codes`). Contient
  des secrets de compte et des PII — aucune valeur n'a été affichée ni consignée (seuls les noms
  de colonnes et des compteurs figurent dans ce PV).
- **Vérifications agent (compteurs uniquement, 2026-12-20T16:26Z)** :

  | Contrôle | Résultat |
  | --- | --- |
  | Existence / propriétaire | fichier présent, `hamza:staff` |
  | Mode | **`600`** (`-rw-------`) ; répertoire parent `~/passness-dryrun` en `755` (observation) |
  | Taille | **802 o** |
  | Lignes | **4** = en-tête + **3 comptes** |
  | Colonnes | **15** ; 3 lignes de données, **0** ligne irrégulière (`awk -F,`) |
  | Empreinte | sha256 `6ee0c573bb1963c1…` |
  | Rapprochement | 3 comptes = BD prod `users=3`, `auth_users=3`, `legacy_clerk_id` non nul = 3 (`SELECT` 2026-12-20T14:31:56Z) |

- **Écarts / recommandations (sans blocage)** : le fichier n'est **pas chiffré au repos** (mode 600
  seul) et le répertoire parent est en `755` — recommandé avant tout stockage prolongé :
  `chmod 700 ~/passness-dryrun` ou chiffrement age/gpg puis retrait du clair. Aucune modification
  des fichiers de l'opérateur par l'agent. La source est une instance Clerk de **dev**
  (`measured-seasnail-70.clerk.accounts.dev`) : si l'instance Clerk de production diffère, refaire
  l'export depuis l'instance de production avant la résiliation (rapprochement 3 comptes
  identique à la base prod à confirmer à ce moment-là).
- **Conservation** : fichier conservé jusqu'à la clôture de la fenêtre de retour arrière (décision
  Hamza), puis suppression ; ensuite seulement : demande de suppression/résiliation Clerk,
  `DPO-005`/`subprocessors-inventory.md`, suppression de `legacy_clerk_id` (runbook cutover §6).
  **Variables Clerk et `users.legacy_clerk_id` toujours en place** — aucune suppression dans le lot.
- **Non-régression `passness.com` (contrôle en lecture seule, 2026-12-20T16:26:57Z)** :
  `/api/auth/ok` **200**, `/sign-in` **200**, `/api/cron/expire-holds` **401**.

### 8.3 Documentation mise à jour par cette passe

| Fichier | Mise à jour |
| --- | --- |
| `docs/operations/prod-recovery-procedure.md` | Statuts, tableau de décision, §2 (décision Neon Free, prérequis si réouverture), §3 (format réel 15 colonnes, stockage, vérifications, statut export fait) |
| `docs/operations/pv-prod-recovery-2026-12-20.md` | Statuts, tableau §1, notes §4/§5, ajout §8 (décisions et preuves du soir) |
| `docs/implementation/environments.md` | § Production : Neon PITR non exercé (décision Neon Free), export CSV Clerk fait le 2026-12-20 |
| `docs/runbooks/auth-better-auth-cutover.md` | § 6 : statut export CSV Clerk « fait », conservation jusqu'à clôture de la fenêtre, variables Clerk/`legacy_clerk_id` conservées |
| `docs/operations/live-operator-checklist.md` | § Séquence item 4 : statut Neon PITR (décision Neon Free) et export CSV Clerk (fait) |

**Aucune valeur de secret, adresse e-mail utilisateur, URL de base ou identifiant utilisateur n'a
été affichée ou consignée dans ce document.**
