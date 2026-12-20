# PV — Production : scheduler Cloudflare `passness-production-cron`, env Vercel, bucket R2 et preuve du tick (2026-12-20)

- **Carte** : `t_46fd9cb0` (Dev), issue du plan `t_9a9cc2e4`
  ([`plan-prod-worker-cron-2026-12-20.md`](plan-prod-worker-cron-2026-12-20.md), §1, §2 D1–D6, §3.1–3.4).
- **Portée** : production uniquement — code du scheduler (`apps/production-cron`), bucket R2
  documents, variables Vercel Production, redéploiement Vercel Production, Worker Cloudflare
  `passness-production-cron`, preuve du tick `*/15`.
- **Hors périmètre (cartés séparément)** : worker Docker `passness-production-worker` sur `sokar`
  (carte `t_cea2a889`, PV `pv-prod-worker-2026-12-20.md`) ; exercice de rollback Vercel, Neon PITR
  et export CSV Clerk (carte `t_d69ec781`, PV `pv-prod-recovery-2026-12-20.md`). Non touchés :
  DNS, configuration Stripe, base en écriture manuelle, `main`, worker staging.
- **GO** : Hamza, chat 2026-12-20 14:07 CET (« go »). Prise en main opérateur (Hermes) à 14:39 CET
  (« prend le contrôle et fais-le pour moi ») : S2→S4 exécutés par l'opérateur, S1 et PV/docs par
  `passness-dev`. Prérequis humains du blocage initial levés par l'opérateur (projet Vercel vide
  supprimé, PR #101 fusionnée).
- **Statut** : **exécuté et vérifié**. Exercice de rollback Vercel : **non exercé** (reporté à
  `t_d69ec781`, cf. §7).
- **Aucun secret, aucune PII, aucune URL de base dans ce document.** Horodatages en UTC.

## 1. Synthèse

| # | Élément | Résultat observé (production) |
| --- | --- | --- |
| S1 | Code scheduler `apps/production-cron` (`@passness/production-cron`, clone de `apps/staging-cron` : Worker `passness-production-cron`, cible `https://passness.com`, trigger `*/15 * * * *`, UA `passness-production-cron/1`, logs `passness_production_cron_result`) | PR #101 fusionnée dans `staging` : merge `f4809da4c1380718c2c0c91ca2c3f5dd0fcc9491` (2026-12-20T13:36:57Z), head `fcc90078b66eec48e4e6b59b34a207bb86738c8c`. `apps/staging-cron` inchangé. |
| S2 | Bucket R2 documents | `passness-production-documents` créé `2026-12-20T13:40:14.263Z`, juridiction `eu` (`location EEUR`), `object_count: 0`. |
| S2 | Variables Vercel Production (noms/types/horodatages) | `CRON_SECRET` `sensitive` roté `13:40:25Z` ; `STRIPE_ENVIRONMENT`=`TEST` et `PAYMENTS_LIVE_ENABLED`=`false` réécrits `sensitive` `13:40:26–27Z` (précondition, §4) ; `R2_BUCKET_NAME` et `AUTH_EMAIL_FROM` ajoutés en Config (type API `encrypted`) `13:40:28–30Z`. 30 clés Production au contrôle. |
| S3 | Redéploiement Vercel Production | `dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom` → **`dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1`** (`passness-staging-c6iwz0yvb-passness.vercel.app`), `target production`, `READY`, créé `13:40:42Z`, alias `https://passness.com`, code `main@9af4e3cf` inchangé. |
| S4 | Worker Cloudflare `passness-production-cron` | Déployé `13:43:21.222Z` (version `2f685e40-9b29-4155-81f1-22187f745677`), secret `CRON_SECRET` (`secret_text`) posé `13:43:26.954Z` (version active `0410ac35-f1af-4c76-aea5-5ef71a562ad7`), trigger `*/15 * * * *`, `/health` 200 `ok`. |
| S4 | Preuve du tick `*/15` réel | Tick `2026-12-20T14:00:23Z` : `outcome: ok`, 4 × `passness_production_cron_result` `status: 200, ok: true` ; logs Vercel : 4 × `outcome: success` ; transitions en base prod conformes (§6.3, §6.4). |
| S6 | PV + docs | Ce PV ; `docs/implementation/environments.md` (§ Production, tableau variables, crons), `docs/runbooks/20b-workers-crons-stopped.md` (scheduler prod), `docs/operations/live-operator-checklist.md` (§ 4), `docs/runbooks/auth-better-auth-cutover.md` (§ 6). |
| — | Rollback Vercel | **Non exercé** dans ce passage ; cible immédiate actuelle = `dpl_B1Qq…` (précédent immédiat de `dpl_2tUh…`, limite plan Hobby). Reporté à `t_d69ec781`. |

## 2. Préconditions levées avant S2

| Précondition | Résolution | Preuve |
| --- | --- | --- |
| Projet Vercel vide `t_9a9cc2e4` (créé par erreur, plan §1.6) | Supprimé par l'opérateur (`vercel project rm t_9a9cc2e4 --scope passness --confirm-name t_9a9cc2e4` → `Deleted t_9a9cc2e4`). Recontrôlé le 2026-12-20 (`vercel project ls --scope passness`) : seul `passness-staging` subsiste. | `vercel project ls` (ne liste plus que `passness-staging`). |
| PR #101 vers `staging` | Fusionnée par l'opérateur (merge commit `f4809da…`, `mergedAt 2026-12-20T13:36:57Z`, head `fcc9007`). CI GitHub : 20 checks `SUCCESS` (dont `Tests (@passness/production-cron)`, `Tests (@passness/staging-cron)`, `Quality`, `Build`, `Browser acceptance`) et 1 `FAILURE` : `Vercel – t_9a9cc2e4` (projet vide supprimé, sans impact). | `gh pr view 101` (état `MERGED`), `git log origin/staging`. |
| `STRIPE_ENVIRONMENT=TEST` / `PAYMENTS_LIVE_ENABLED=false` en Production | **Résolue par sécurisation** : les deux variables sont `sensitive` (illisibles en CLI *et* dans le dashboard). L'opérateur les a réécrites explicitement en Production à `TEST` / `false` (`env add --force --sensitive`, `updatedAt 13:40:26Z` / `13:40:27Z`) **avant** le redéploiement S3 (`13:40:42Z`) et avant tout tick (`14:00:23Z`). État déterministe côté sûr : si les valeurs avaient été `LIVE`, cette écriture coupait le LIVE avant le premier tick. Cohérent avec la base prod (`payments.environment` = `TEST` pour les 3 lignes, `payment_webhook_events.environment` = `TEST`) et avec l'activation LIVE bloquée par `FIN-002` (ADR-010/ADR-029). | `vercel env ls --environment production --json` filtré (nom/type/cible/horodatage uniquement) ; `SELECT` prod (compteurs `environment`, §6.4). |

**Pré-vol lecture seule (rappel, 13:09Z–13:27Z)** : déploiement prod `dpl_B1Qq…` `READY` alias
`passness.com` ; 29 clés Production ; `R2_BUCKET_NAME` et `AUTH_EMAIL_FROM` absentes ; `CRON_SECRET`
`sensitive` non lisible ; Worker `passness-production-cron` inexistant (code 10007) ; buckets R2 `eu`
= `uttily-staging-documents` et `uttily-staging-photos` seulement ; compteurs base prod conformes
au plan §1.4 ; `GET /api/auth/ok` 200 et `GET /api/cron/expire-holds` 401 `{"error":"Unauthorized"}`.

## 3. S1 — Code du scheduler production

- Workspace `apps/production-cron` (`@passness/production-cron`) : `wrangler.toml` `name =
  "passness-production-cron"`, `main = "src/index.mjs"`, `[vars] CRON_TARGET_URL =
  "https://passness.com"`, `[triggers] crons = ["*/15 * * * *"]` ; `src/index.mjs` avec
  `USER_AGENT = 'passness-production-cron/1'`, log `passness_production_cron_result`, échec
  `passness_production_cron_request_failed`, `CRON_PATHS` = `/api/cron/expire-holds`,
  `/api/cron/reconcile-payments`, `/api/cron/process-compensations`,
  `/api/cron/process-refund-requests` ; tests `node --test` dédiés ; `README.md`.
- `apps/staging-cron` non modifié.
- **Vérifications** : `pnpm --filter @passness/production-cron test` → 5/5 (rejoué le 2026-12-20 sur
  `staging`) ; `pnpm check:fast` OK avant PR ; CI GitHub de la PR #101 : 20 `SUCCESS` + 1
  `FAILURE` (`Vercel – t_9a9cc2e4`, projet vide supprimé).
- **Merge** : `f4809da4c1380718c2c0c91ca2c3f5dd0fcc9491` sur `staging` (jamais `main`).

## 4. S2 — Bucket R2 et variables Vercel Production

### 4.1 Bucket R2 (juridiction `eu`)

| Contrôle | Résultat |
| --- | --- |
| `wrangler r2 bucket list -J eu` (recontrôlé 2026-12-20) | `passness-production-documents` (`creation_date 2026-12-20T13:40:14.263Z`), `uttily-staging-documents` (2026-08-26), `uttily-staging-photos` (2026-08-27) |
| `wrangler r2 bucket info passness-production-documents -J eu` | `name: passness-production-documents`, `created: 2026-12-20T13:40:14.263Z`, `location: EEUR`, `default_storage_class: Standard`, `object_count: 0`, `bucket_size: 0 B` |

Aucun bucket staging/photos n'a été modifié.

### 4.2 Variables Vercel Production — noms/types/horodatages uniquement

Contrôle du 2026-12-20 (sortie `--json` filtrée par `jq`, aucune valeur affichée) :

| Clé | Type (API Vercel) | Cible | Mis à jour (UTC) | Rôle |
| --- | --- | --- | --- | --- |
| `CRON_SECRET` | `sensitive` | production | `2026-12-20T13:40:25Z` | Roté (`--force --sensitive`), aligné avec le Worker prod. Ancienne valeur perdue (jamais utilisée par un Worker prod). |
| `STRIPE_ENVIRONMENT` | `sensitive` | production | `2026-12-20T13:40:26Z` | Réécrit explicitement à `TEST` (§2). |
| `PAYMENTS_LIVE_ENABLED` | `sensitive` | production | `2026-12-20T13:40:27Z` | Réécrit explicitement à `false` (§2). |
| `R2_BUCKET_NAME` | `encrypted` (Config, `--no-sensitive`) | production | `2026-12-20T13:40:28Z` | `passness-production-documents` (nom de bucket, non secret). |
| `AUTH_EMAIL_FROM` | `encrypted` (Config, `--no-sensitive`) | production | `2026-12-20T13:40:30Z` | `Passness <noreply@passness.com>` (défaut code `DEFAULT_FROM`, `apps/web/src/lib/auth-email.ts`). |
| `SUPPORT_EMAIL` | `encrypted` | production | `2026-12-20T12:46:45Z` | Antérieur à ce passage (inchangé). |
| `INVITATION_SECRET` | `sensitive` | production | `2026-12-20T12:46:47Z` | Antérieur à ce passage (inchangé). |
| `DATABASE_DIRECT_URL` | `sensitive` | production | `2026-12-20T12:46:48Z` | Antérieur à ce passage (inchangé). |

Total Production au contrôle : **30 clés** (noms vérifiés, aucune valeur affichée). Le type API
`encrypted` correspond aux variables Config non sensibles (`--no-sensitive`) ; `sensitive` est
illisible en CLI.

## 5. S3 — Redéploiement Vercel Production (prise en compte de l'env)

| Contrôle | Résultat |
| --- | --- |
| Déploiement précédent | `dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom` — `READY`, `production`, créé `2026-12-20T12:49:21Z`, SHA `9af4e3cf` (`main`), alias `passness.com` |
| Redéploiement | `vercel redeploy dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom --environment production --scope passness` → **`dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1`** |
| `vercel inspect dpl_2tUh…` / `https://passness.com` | `name passness-staging`, `target production`, `status READY`, `created 2026-12-20T13:40:42Z`, `url https://passness-staging-c6iwz0yvb-passness.vercel.app`, alias `https://passness.com` et `https://passness-staging-git-main-passness.vercel.app` |
| SHA | `9af4e3cf` inchangé (redéploiement du même code `main`, seules les variables changent) |
| `GET https://passness.com/api/auth/ok` | **200** `{"ok":true}` (recontrôlé `2026-12-20T14:06:47Z`) |
| `GET https://passness.com/api/cron/expire-holds` (sans auth) | **401** `{"error":"Unauthorized"}` (handler atteint, pas le proxy) — recontrôlé `2026-12-20T14:06:47Z` |
| `vercel project ls --scope passness` | seul `passness-staging` (projet vide `t_9a9cc2e4` absent) |

Les logs runtime Vercel montrent l'entrée `cron_expire_holds` `outcome: failed`, `errorCode:
UNAUTHORIZED` à `13:42:43Z` (sonde manuelle sans secret de l'opérateur) : le handler est bien
atteint. Une sonde manuelle équivalente du présent passage (`14:06:47Z`) apparaît de la même façon
dans les logs ; **ces deux entrées ne sont pas des ticks**.

**Exercice de rollback Vercel : non exercé dans ce passage.** Décision : reporté à la carte fille
`t_d69ec781` (scope « rollback Vercel si non fait, exercice Neon PITR, export CSV Clerk »), avant
tout démarrage du worker prod. Cible de rollback immédiat actuelle : `dpl_B1Qq…` (précédent
immédiat de `dpl_2tUh…` — limite plan Hobby : un seul déploiement en arrière). `dpl_H2ZF1…` (code
Clerk) n'est plus atteignable par le rollback Hobby après S3.

## 6. S4 — Worker Cloudflare et preuve d'exécution réelle

### 6.1 Déploiement et secret

| Contrôle | Résultat |
| --- | --- |
| `wrangler deploy --config apps/production-cron/wrangler.toml` | `2026-12-20T13:43:21.222Z`, version `2f685e40-9b29-4155-81f1-22187f745677` (`Source: Upload`) |
| `wrangler secret put CRON_SECRET --config apps/production-cron/wrangler.toml < "$SECRET_FILE"` | `2026-12-20T13:43:26.954Z`, version active **`0410ac35-f1af-4c76-aea5-5ef71a562ad7`** (`Source: Secret Change`) ; fichier temporaire supprimé (`rm -f`) |
| `wrangler deployments list --name passness-production-cron` (recontrôlé) | 2 entrées : Upload `13:43:21.222Z` (`2f685e40…`), Secret Change `13:43:26.954Z` (`0410ac35…`, 100 %) |
| `wrangler secret list --name passness-production-cron` | `[{"name":"CRON_SECRET","type":"secret_text"}]` (nom/type uniquement) |
| Trigger / cible | `*/15 * * * *`, `CRON_TARGET_URL=https://passness.com` (source `apps/production-cron/wrangler.toml` ; événement `tail` ci-dessous) |
| `GET https://passness-production-cron.uttily-staging.workers.dev/health` | **200** `ok` (recontrôlé `2026-12-20T14:06:47Z`) |

Note : aucun tick capté à `13:45Z` ; `wrangler triggers deploy` réappliqué par l'opérateur à
`13:51:22Z`. Premier tick capté : `14:00Z`.

### 6.2 `wrangler tail passness-production-cron --format json` — tick du `2026-12-20T14:00:23Z` (expurgé)

Extrait (sortie brute conservée localement, aucune valeur secrète) :

```json
{
  "outcome": "ok",
  "event": { "cron": "*/15 * * * *", "scheduledTime": 1797775223000 },
  "scriptName": "passness-production-cron",
  "scriptVersion": { "id": "0410ac35-f1af-4c76-aea5-5ef71a562ad7" },
  "wallTime": 20176,
  "exceptions": [],
  "logs": [
    { "message": ["passness_production_cron_result", { "path": "/api/cron/expire-holds", "status": 200, "ok": true }], "timestamp": 1797775234876 },
    { "message": ["passness_production_cron_result", { "path": "/api/cron/reconcile-payments", "status": 200, "ok": true }], "timestamp": 1797775243237 },
    { "message": ["passness_production_cron_result", { "path": "/api/cron/process-compensations", "status": 200, "ok": true }], "timestamp": 1797775243847 },
    { "message": ["passness_production_cron_result", { "path": "/api/cron/process-refund-requests", "status": 200, "ok": true }], "timestamp": 1797775244344 }
  ]
}
```

Lecture : `event.cron = "*/15 * * * *"`, `scheduledTime = 2026-12-20T14:00:23Z`, `outcome: "ok"`,
`exceptions: []`, version `0410ac35…`, 4 lignes `passness_production_cron_result` `status: 200`,
`ok: true` à `14:00:34Z`, `14:00:43Z`, `14:00:43Z`, `14:00:44Z`.

### 6.3 Logs runtime Vercel — déploiement `dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1` (expurgés)

Requête `vercel logs https://passness-staging-c6iwz0yvb-passness.vercel.app --scope passness
--json` (fenêtre `13:37:12Z`–`14:07:12Z`), lignes `operation` des routes cron :

| Opération | Heure (UTC) | `outcome` | Compteurs |
| --- | --- | --- | --- |
| `cron_expire_holds` | `2026-12-20T14:00:34.834Z` | `success` | `processed=3, expired=3, anomalies=0`, `durationMs=9079` |
| `cron_reconcile_payments` | `2026-12-20T14:00:43.199Z` | `success` | `claimed=2, reconciled=2, confirmed=0, cancelled=2, rescheduled=0, compensated=0, anomalies=0`, `durationMs=8225` |
| `cron_process_compensations` | `2026-12-20T14:00:43.811Z` | `success` | `claimed=0, failed=0, rescheduled=0, submitted=0, alreadyResolved=0, anomalies=0`, `durationMs=387` |
| `cron_process_refunds` | `2026-12-20T14:00:44.309Z` | `success` | `claimed=0, failed=0, rescheduled=0, submitted=0, alreadyResolved=0, anomalies=0, expiredLeases=0`, `durationMs=374` |

Toutes portent `deploymentId=dpl_2tUh…`, `domain=passness.com`, `environment=production`. Deux
autres lignes `cron_expire_holds` `outcome: failed`, `errorCode: UNAUTHORIZED` apparaissent à
`13:42:43Z` et `14:06:47Z` : sondes manuelles sans secret, pas des ticks.

### 6.4 Base production — `SELECT` lecture seule, compteurs avant / après

- **Avant** : plan §1.4 (`2026-12-20T13:09Z`) et pré-vol `passness-dev` (`13:26–13:27Z`).
- **Après** : relevé opérateur `14:01:01Z`, contre-vérifié par `passness-dev` le
  `2026-12-20T14:07:35Z` sur `DATABASE_DIRECT_URL` (lecture seule, compteurs uniquement).

| Table / compteur | Avant (`13:09–13:27Z`) | Après (`14:07:35Z`) |
| --- | --- | --- |
| `drizzle.__drizzle_migrations` | 64 | **64** |
| `booking_drafts` | `HELD` 3, `PAYMENT_PROCESSING` 2, `CONVERTED` 1 | **`EXPIRED` 3**, **`CANCELLED` 2**, `CONVERTED` 1 |
| Brouillons dus (`HELD`/`PAYMENT_PROCESSING` échus) | 3 `HELD` + 2 `PAYMENT_PROCESSING` | **0** |
| `payments` | `REQUIRES_PAYMENT_METHOD` 2 (TEST), `SUCCEEDED` 1 (TEST) | **`CANCELLED` 2 (TEST)**, `SUCCEEDED` 1 (TEST) |
| Paiements dus (`REQUIRES_PAYMENT_METHOD` échus) | 2 | **0** |
| `payment_attempts` | `REQUIRES_PAYMENT_METHOD` 2, `SUCCEEDED` 1 | **`CANCELLED` 2**, `SUCCEEDED` 1 |
| Tentatives dues (`reconcile_after` échu) | 2 | **0** |
| `inventory_blocks` | `HOLD/ACTIVE` 3, `HOLD/PAYMENT_PROCESSING` 2, `HOLD/CONVERTED` 1, `BOOKING/ACTIVE` 1 | **`HOLD/EXPIRED` 3**, **`HOLD/RELEASED` 2**, `HOLD/CONVERTED` 1, `BOOKING/ACTIVE` 1 |
| `allocations` | `ALLOCATED` 5, `CONVERTED` 1 | **`RELEASED` 5**, `CONVERTED` 1 |
| `outbox_events` | `PENDING` 1 | `PENDING` 1 (inchangé — traité par le worker prod, carte `t_cea2a889`) |
| `users` / `organizations` / `bookings` | 3 / 1 / 1 | 3 / 1 / 1 (inchangés) |
| `documents` / `notifications` / `refunds` | 0 / 0 / 0 | 0 / 0 / 0 (worker non déployé) |

Correspondance avec les transitions attendues de la carte : 3 brouillons `HELD` → `EXPIRED`, 2
`PAYMENT_PROCESSING` → `CANCELLED`, 2 paiements TEST → `CANCELLED`, blocs et allocations
`RELEASED`, dus = 0, `migrations = 64`, outbox inchangé. Aucun paiement LIVE, aucun e-mail client
réel (aucun e-mail n'est déclenché par ces routes cron).

## 7. Rollback, limites et réserves

| Sujet | État au 2026-12-20 | Suite |
| --- | --- | --- |
| Rollback Vercel | **Non exercé**. Cible immédiate : `dpl_B1Qq…` (précédent immédiat de `dpl_2tUh…`), fenêtre ≤ 2 min, limite plan Hobby (un seul déploiement en arrière). Ne jamais lancer `vercel rollback status` sans projet explicite (cf. plan §1.6). | Carte `t_d69ec781` |
| Scheduler prod | Suppression : `pnpm dlx wrangler delete --name passness-production-cron` (stoppe les ticks). Les transitions déjà effectuées sont le cycle de vie normal et ne se « dé-annulent » pas. `CRON_SECRET` Vercel reste en place. | — |
| Bucket R2 prod | Ne peut être supprimé que vide (0 objet). | — |
| Ancien `CRON_SECRET` Production | Perdu (jamais utilisé par un Worker prod). | — |
| Variables Stripe Production | Il s'agit de la **configuration** Stripe : réécrites `TEST` / `false`, activation LIVE toujours bloquée par `FIN-002`. | — |
| Worker Docker `passness-production-worker` | **Non déployé** dans ce passage (hors périmètre). Outbox = 1 `PENDING`, `documents` = 0. | Carte `t_cea2a889` |
| Neon PITR / export CSV Clerk | Non exercés (accès opérateur requis). | Carte `t_d69ec781` |
| Plan Vercel Hobby | Risque commercial (ADR-048) et limite de rollback à l'immédiat précédent ; hors périmètre. | Arbitrage avant lancement commercial |

## 8. Documentation mise à jour

- `docs/implementation/environments.md` : § Production (Web, bucket, scheduler, variables, worker
  cible, rollback), tableau « Variables d'environnement attendues » (`R2_BUCKET_NAME`,
  `AUTH_EMAIL_FROM`, `RESEND_FROM_EMAIL`, `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID`, précision
  `CRON_SECRET`), sections crons (état réel : plan Hobby, 4 routes critiques déclenchées par le
  Worker Cloudflare `*/15`, `apps/web/vercel.json` limité à `process-product-analytics`).
- `docs/runbooks/20b-workers-crons-stopped.md` : section scheduler Cloudflare production
  (`passness-production-cron`) et section worker production (`passness-production-worker`).
- `docs/operations/live-operator-checklist.md` : § 4 « Production secrets » — variables prod
  complétées et état worker/scheduler, sans aucune valeur.
- `docs/runbooks/auth-better-auth-cutover.md` : § 6 « Résiliation de Clerk » — statut de l'export
  CSV Clerk (non fait, action opérateur) et renvoi vers ce PV.
- PV clôturés non modifiés.

## 9. Journal des commandes de preuve (expurgé)

- `gh pr view 101 --repo Sshindraa/Passness` → `MERGED`, merge `f4809da…`, head `fcc9007…`,
  `mergedAt 2026-12-20T13:36:57Z` ; 20 checks `SUCCESS` + `Vercel – t_9a9cc2e4` `FAILURE`.
- `pnpm --filter @passness/production-cron test` → 5/5.
- `wrangler r2 bucket list -J eu` / `r2 bucket info passness-production-documents -J eu` →
  bucket prod `EEUR` créé `13:40:14.263Z`, 0 objet ; 2 buckets staging inchangés.
- `vercel env ls --environment production --scope passness -p passness-staging --json` filtré
  (`jq` : clé, type, cible, horodatage) → 30 clés ; 5 clés modifiées `13:40:25–30Z`.
- `vercel project ls --scope passness` → `passness-staging` seulement.
- `vercel inspect dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1 --scope passness` → `READY`, `production`,
  `13:40:42Z`, alias `https://passness.com`.
- `curl` (`14:06:47Z`) → `/api/auth/ok` 200 `{"ok":true}` ; `/api/cron/expire-holds` 401
  `{"error":"Unauthorized"}` ; Worker `/health` 200 `ok`.
- `wrangler deployments list --name passness-production-cron` ; `wrangler secret list --name
  passness-production-cron` → `CRON_SECRET` `secret_text` ; version active `0410ac35…`.
- `wrangler tail passness-production-cron --format json` → tick `14:00:23Z` `outcome: ok`, 4 × 200.
- `vercel logs https://passness-staging-c6iwz0yvb-passness.vercel.app --scope passness --json`
  (fenêtre `13:37:12Z`–`14:07:12Z`) → 4 × `outcome: success` + 2 sondes 401 manuelles.
- `psql "$DATABASE_DIRECT_URL"` (lecture seule, `14:07:35Z`) → compteurs §6.4.

**Aucune valeur de secret, URL de base, adresse e-mail utilisateur ou identifiant utilisateur n'a
été affichée ou consignée dans ce document.**
