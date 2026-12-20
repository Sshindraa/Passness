# PV — Scheduler staging : crons `expire-holds` / `reconcile-payments` non exécutés (2026-12-19)

- **Portée** : staging uniquement (`passness-staging`, branche Neon staging, Worker
  Cloudflare `passness-staging-cron`, Stripe TEST). Aucune production, aucun
  merge #94, aucun push, aucun secret affiché, aucun état forcé en base.
- **SHA testé** : `173f97249110ed19bd2bcc784f08d346a8a2982a` (branche `staging`,
  PR #94 ouverte non fusionnée).
- **Statut (2026-12-19)** : diagnostic et preuves établis ; accès Cloudflare
  alors bloqué (jeton OAuth Wrangler expiré, aucun `CLOUDFLARE_API_TOKEN`).
- **Statut (2026-12-20)** : **corrigé et vérifié en staging** — cause racine :
  le proxy Better Auth (`apps/web/src/proxy.ts`) interceptait `/api/cron/*` en
  `401 UNAUTHENTICATED` ; correctif `c26c103` sur `staging` (PR #94 mise à
  jour, non fusionnée), déployé sur `passness-staging`, tick `*/15` de
  `00:15:46Z` en `outcome: ok` (4 × 200) et transitions vérifiées en base
  (cf. § 6).
- **Base** : Neon staging (branche `staging`), lue avec le `DATABASE_URL` du
  worker staging sans l'afficher.

## 1. Constat vérifié

### 1.1 `SELECT` avant le tick `*/15` de `20:30Z` (relevés `2026-12-19T20:19:50Z` et `20:20:04Z`)

Brouillons ciblés (`booking_drafts`) :

| id | status | expires_at | updated_at |
| --- | --- | --- | --- |
| `e5bc967c-0b93-4d0b-a877-5f0d5c85d2a9` | `HELD` | `2026-08-26 17:30:02.775+00` | `2026-08-26 17:20:02.775381+00` |
| `bee959a4-32e7-493a-a7d1-c0aa2b8c4fee` | `HELD` | `2026-08-26 17:32:04.104+00` | `2026-08-26 17:22:04.104929+00` |
| `5e0e92f4-6c5c-4aa2-a77c-c0b373210a05` | `HELD` | `2026-08-26 17:41:02.991+00` | `2026-08-26 17:31:02.991973+00` |
| `d5d3d953-6bc2-42bd-8057-04c3bab30675` | `PAYMENT_PROCESSING` | `2026-08-26 19:00:18.951+00` | `2026-08-26 18:52:31.250559+00` |
| `cdd0ab4d-2966-45e5-9025-dd5e15d90b96` | `PAYMENT_PROCESSING` | `2026-08-26 19:15:47.879+00` | `2026-08-26 19:06:34.789459+00` |
| `a533dae9-0810-45ea-9301-8299244629d1` (QA) | `PAYMENT_PROCESSING` | `2026-12-19 19:50:38.789+00` | `2026-12-19 19:41:11.686866+00` |

Blocs `inventory_blocks` des 3 brouillons `HELD` : `f264987d-2e6f-425c-a254-c12a2bebbfb8`,
`da893c11-fc47-4391-902c-d68784bb3bef`, `264403c8-e79a-4883-b1fb-bf4c1e6b640c` —
tous `HOLD` / `ACTIVE`, `expires_at` identique à celle du brouillon.

Paiements (`payments`) et tentatives (`payment_attempts`) :

| payment id | draft id | statut paiement | `processing_deadline_at` | tentative | statut tentative | `reconcile_after` |
| --- | --- | --- | --- | --- | --- | --- |
| `0a68642c-9a8e-449b-98a1-c657132e45d3` | `d5d3d953-…` | `REQUIRES_PAYMENT_METHOD` | `2026-08-26 19:22:31.250559+00` | `e4661c41-2385-4e3e-b2fb-5f1ec73a7598` | `REQUIRES_PAYMENT_METHOD` | `2026-08-26 19:22:31.250559+00` |
| `4bf07378-decc-4088-ae37-f12cbac7c644` | `cdd0ab4d-…` | `REQUIRES_PAYMENT_METHOD` | `2026-08-26 19:36:34.789459+00` | `2b3d0be0-4137-43ac-9c9b-995e392e75e9` | `REQUIRES_PAYMENT_METHOD` | `2026-08-26 19:36:34.789459+00` |
| `9182fdaa-c0e6-4f57-978c-7c70bf3c9cbb` (QA) | `a533dae9-…` | `REQUIRES_PAYMENT_METHOD` | `2026-12-19 20:11:11.686866+00` | `bc6102bb-57f7-4c20-b814-c67878605d14` | `REQUIRES_PAYMENT_METHOD` | `2026-12-19 20:11:11.686866+00` |

Les 3 tentatives sont `environment=TEST`, sans lease (`reconcile_lease_until` et
`reconcile_lease_token` nuls), avec `provider_payment_intent_id` renseigné et
`now() > reconcile_after` et `now() > processing_deadline_at` vrais à `20:20:04Z`.

Compteurs complets avant le tick : `booking_drafts` = 3 `HELD`, 3
`PAYMENT_PROCESSING`, 6 `CONVERTED` ; `payments` = 3 `REQUIRES_PAYMENT_METHOD`,
6 `SUCCEEDED` ; aucune allocation `RELEASED`.

### 1.2 `SELECT` après le tick `*/15` de `20:30Z` (`2026-12-19T20:31:38.849262Z`)

Aucune transition : les 3 `HELD` sont toujours `HELD` avec `updated_at` inchangé
(26/08), les 3 `PAYMENT_PROCESSING` et leurs blocs `PAYMENT_PROCESSING` sont
inchangés, les 3 paiements et tentatives sont toujours `REQUIRES_PAYMENT_METHOD`
(`updated_at` inchangés : 26/08 et `2026-12-19 19:46:38.028639+00` pour le
paiement QA, `2026-12-19 19:46:38.028639+00` pour sa tentative).

Compteurs après le tick : `booking_drafts` = 3 `HELD`, 3 `PAYMENT_PROCESSING`,
6 `CONVERTED` ; `payments` = 3 `REQUIRES_PAYMENT_METHOD`, 6 `SUCCEEDED` ;
`allocations` = 6 `ALLOCATED`, 4 `CONVERTED` ; aucun `EXPIRED`, `CANCELLED` ou
`RELEASED`.

### 1.3 Invariants d'éligibilité (pourquoi ces lignes auraient dû bouger)

- Les 3 brouillons `HELD` ont chacun 1 ligne (`quantity=1`), 1 bloc `HOLD`/`ACTIVE`
  non supprimé dont `expires_at` égale celle du brouillon, et 1 allocation
  `ALLOCATED`. Aucun bloc n'est `PAYMENT_PROCESSING`. Ils remplissent donc tous
  les invariants de `expireBookingDraftsBatch` et seraient passés `EXPIRED`
  (blocs `EXPIRED`, allocations `RELEASED`).
- Les 3 tentatives de paiement sont dues et non louées : `claimReconciliationBatch`
  les sélectionnerait. Avec un PaymentIntent `requires_payment_method` échu,
  `reconcilePaymentsBatch` annule le PaymentIntent puis applique
  `CANCELLED` au brouillon, au paiement et à la tentative, et `RELEASED` aux
  blocs et allocations (test d'intégration §15).
- Or aucun brouillon de staging n'a jamais atteint `EXPIRED` ou `CANCELLED`
  (12 brouillons au total : 3 `HELD`, 3 `PAYMENT_PROCESSING`, 6 `CONVERTED`), et
  aucune allocation n'est `RELEASED`. Le problème n'est donc pas limité au
  renommage de novembre : le scheduler n'a jamais fait progresser ces
  expirations/réconciliations en staging depuis le 26/08/2026.

### 1.4 Contrôles publics (expurgés)

| Contrôle | Résultat observé |
| --- | --- |
| `GET https://passness-staging-cron.uttily-staging.workers.dev/health` | HTTP 200 `ok` (`20:18:34Z`, `20:23:22Z`) |
| `GET https://uttily-staging-cron.uttily-staging.workers.dev/health` | HTTP 404 `error code: 1042` (`20:21Z`, `20:23:22Z`) — ancien Worker absent |
| `GET https://passness-staging.vercel.app/api/auth/ok` | HTTP 200 (`20:18:34Z`, `20:23:22Z`) |
| `GET https://uttily-staging.vercel.app/api/auth/ok` | HTTP 404 (`20:18:34Z`, `20:23:22Z`) |
| `GET https://passness-staging.vercel.app/api/cron/expire-holds` sans auth | HTTP 401 (`20:18:34Z`, `20:23:22Z`) |
| `GET https://passness-staging.vercel.app/api/cron/reconcile-payments` sans auth | HTTP 401 (`20:21:36Z`, `20:23:22Z`) |

Le handler `fetch` du Worker ne répond que sur `/health` : un 200 sur cette route
ne prouve pas l'exécution de `scheduled`. Le 401 sans auth des routes Vercel
prouve seulement que les routes sont déployées et fail-closed.

## 2. Analyse et cause probable

Le code source du Worker (`apps/staging-cron/src/index.mjs`) appelle les quatre
routes avec `Authorization: Bearer <CRON_SECRET>` ; si `CRON_SECRET` manque, il
échoue avant tout `fetch` ; si une route répond en erreur (401/404/5xx), il
poursuit les autres puis échoue. La configuration source
(`apps/staging-cron/wrangler.toml`) est correcte : nom `passness-staging-cron`,
`CRON_TARGET_URL=https://passness-staging.vercel.app`, cron `*/15 * * * *`.

Les faits ci-dessus placent le défaut **au niveau de l'invocation/authentification
du scheduler**, en amont des règles métier et des invariants (qui sont valides) :

1. **Hypothèse la plus probable — `CRON_SECRET` absent ou divergent sur le Worker
   renommé.** Le Worker a été recréé sous le nom `passness-staging-cron` (l'ancien
   hôte `uttily-staging-cron` répond 404). `wrangler deploy` ne transfère pas les
   secrets : si `wrangler secret put CRON_SECRET` n'a pas été rejoué sous le
   nouveau nom, `runScheduledJobs` lève `CRON_SECRET est requis` avant tout appel
   HTTP ; `/health` reste 200 et zéro requête n'atteint Vercel. Si le secret
   existe mais diffère du `CRON_SECRET` Vercel staging, les quatre routes
   renvoient 401, sans changement en base.
2. **Cible restée sur l'ancien alias** (`uttily-staging.vercel.app`, 404) dans la
   version déployée, malgré la configuration source corrigée. Les journaux
   Wrangler locaux du `2026-11-17T15:37:13Z` montrent un déploiement
   `passness-staging-cron` avec `CRON_TARGET_URL="https://passness-staging.vercel.app"`,
   mais l'état en ligne n'est pas vérifiable.
3. **Trigger ou version déployée non actif** (cron absent/obsolète) : la source
   déclare `*/15 * * * *`, mais le trigger en ligne n'est pas vérifié.

Les routes `/api/cron/*` répondent et la base staging est accessible depuis
Vercel (auth, recherche et paiements du 2026-12-19 ont fonctionné), ce qui rend
une panne DB générale ou un 5xx permanent des deux routes peu probable. Les
hypothèses 1 à 3 ne peuvent pas être départagées sans accès Cloudflare.

## 3. Blocage d'accès constaté (preuve datée)

- `2026-12-19T19:28:16Z` et `20:20:12Z` : `wrangler whoami` → `Not logged in.
  Your auth token has expired and could not be refreshed, and the environment is
  non-interactive.`
- `2026-12-19T20:23:26Z` : même erreur ; `wrangler deployments list --name
  passness-staging-cron` → `In a non-interactive environment, it's necessary to
  set a CLOUDFLARE_API_TOKEN environment variable for wrangler to work.`
- Aucune variable `CLOUDFLARE_API_TOKEN` dans l'environnement, aucun fichier
  Wrangler sur `sokar` (utilisateur `deploy`), dashboard Cloudflare non
  authentifié dans le navigateur de l'agent, aucun identifiant Cloudflare
  disponible. Le fichier local `~/.config` Vercel n'a pas de jeton
  d'authentification.
- Conséquence : impossible de lire la version déployée, les triggers, les noms de
  secrets ou les logs du Worker, impossible de faire `secret put`/`deploy`, et
  impossible de déclencher une route avec un `CRON_SECRET` valide sans l'exposer.
  Aucun contournement n'a été tenté.

## 4. Procédure de correction et de validation (après déblocage par Hamza)

1. **Accès** : `pnpm dlx wrangler login` dans un terminal interactif sur la
   machine, ou fournir un jeton API Cloudflare à portée limitée (Workers
   Scripts:Edit, compte staging) via l'environnement, jamais dans Git/chat/carte.
2. **Contrôles en lecture seule** :
   ```bash
   pnpm dlx wrangler whoami
   pnpm dlx wrangler deployments list --name passness-staging-cron
   pnpm dlx wrangler secret list --name passness-staging-cron   # noms uniquement
   pnpm dlx wrangler tail passness-staging-cron --format json   # pendant un tick */15
   ```
   Dashboard : Workers & Pages → `passness-staging-cron` → Settings → Triggers
   (`*/15 * * * *`), Variables and Secrets (`CRON_TARGET_URL`,
   `CRON_SECRET`), Deployments, puis Workers Logs.
3. **Correctif selon le constat** :
   - secret absent/divergent : poser la valeur du `CRON_SECRET` du projet Vercel
     `passness-staging` sans l'afficher, puis redéployer :
     ```bash
     pnpm dlx wrangler secret put CRON_SECRET --config apps/staging-cron/wrangler.toml
     pnpm dlx wrangler deploy --config apps/staging-cron/wrangler.toml
     ```
   - cible/trigger erronés : redéployer depuis la configuration source
     (`apps/staging-cron/wrangler.toml`, branche `staging` / `f1b2b81`), sans
     supprimer le Worker ni l'ancien avant contrôle.
4. **Preuve d'exécution réelle** : attendre un tick `*/15` (prochains :
   `20:45Z`, `21:00Z`), vérifier dans `wrangler tail` quatre
   `passness_staging_cron_result` avec `ok: true`, puis refaire les `SELECT` :
   - 3 brouillons `HELD` → `EXPIRED`, blocs `HOLD`/`ACTIVE` → `EXPIRED`,
     allocations `ALLOCATED` → `RELEASED` (ou transitions `CANCELLED`/`RELEASED`
     par `reconcile-payments` pour les brouillons `PAYMENT_PROCESSING`) ;
   - 3 paiements `REQUIRES_PAYMENT_METHOD` échus et leurs tentatives → `CANCELLED`,
     brouillons `PAYMENT_PROCESSING` → `CANCELLED`, blocs et allocations
     `RELEASED` lorsque Stripe confirme l'annulation du PaymentIntent.
   Joindre les `SELECT` horodatés et la sortie `tail` expurgée.
5. **Interdits rappelés** : ne pas supprimer l'outbox, ne pas forcer d'état à la
   main, ne pas exécuter de route sans `Authorization`, ne pas toucher la
   production, ne pas fusionner la PR #94.

## 5. Documentation mise à jour

- `docs/operations/staging-preflight.md` §1.3 : constat du 2026-12-19, ancien
  Worker absent, séquence de contrôle/correction Cloudflare.
- `docs/runbooks/20b-workers-crons-stopped.md` : section scheduler Cloudflare
  staging (symptômes 0 appel / 401 / 404, secrets non transférés par `deploy`).
- Preuves jointes à la carte : sortie de contrôle Cloudflare/Vercel expurgée
  (`cloudflare-check-20261219T202322Z.txt`) et `SELECT` après tick
  (`db-after-2030tick.txt`).

## 6. Résolution — correctif et preuve d'exécution (2026-12-20)

### 6.1 Cause racine confirmée : le proxy Better Auth interceptait `/api/cron/*`

- **Accès rétablis** (session OAuth Wrangler de la machine reconnectée par
  Hamza, compte `ab0bf59c3b7764fee741e3cf4affc772` ; CLI Vercel liée au projet
  `passness-staging` ; GO Hamza consigné sur la carte le 2026-12-20 00:05 CET).
- **Contrôles Cloudflare** (aucun secret affiché) : Worker
  `passness-staging-cron`, secret `CRON_SECRET` présent (`secret_text`),
  versions `e1cb268d…` (17/11 15:37Z), `6c4dac9b…` (17/11 15:47Z),
  `ec108c13…` (19/12 23:32:57Z, secret change), `e1ced289-88ba-44e4-a803-952f918f56db`
  (19/12 23:50:07Z, secret change — version active au tick du correctif).
  Le trigger `*/15 * * * *` est bien déclaré (événements `tail`).
- **Rotation staging du `CRON_SECRET`** : la valeur Vercel de l'environnement
  **Preview** était `Sensitive` (illisible via `vercel env pull`) ; un nouveau
  secret a été posé sur l'env Preview du projet `passness-staging` et sur le
  Worker (`wrangler secret put CRON_SECRET`), jamais affiché. L'environnement
  **Production** n'a pas été touché.
- **Constat décisif** : avec le **bon** secret, `GET /api/cron/expire-holds`
  renvoie `401 {"error":"UNAUTHENTICATED"}` — la réponse du **proxy**
  `apps/web/src/proxy.ts` (introduit par le commit Better Auth `519a173` de la
  PR #94), et non celle de la route (`{"error":"Unauthorized"}`). La liste
  `PUBLIC_ROUTES` du proxy contenait `/api/webhooks/stripe(.*)` mais pas
  `/api/cron(.*)` : toutes les requêtes du scheduler étaient rejetées **avant**
  d'atteindre les handlers, alors que les cinq routes `/api/cron/*` vérifient
  déjà `CRON_SECRET` de façon fail-closed (`verifyCronSecret`).
- **Tick `00:00:46Z` (avant déploiement du correctif)** : version Worker
  `e1ced289…`, `outcome: exception`, 4 × `status: 401` — le trigger et la
  version fonctionnaient ; seul le proxy bloquait.

### 6.2 Correctif livré (branche `staging`, PR #94 mise à jour, aucun merge)

- Commit `c26c1036fb1fbad5fd45129ec45c51db7d5e2d9f` (« fix(web): laisse passer
  /api/cron dans le proxy Better Auth ») :
  - `apps/web/src/proxy.ts` : ajout `/api/cron(.*)` à `PUBLIC_ROUTES`, avec
    commentaire aligné sur celui des webhooks (auth `CRON_SECRET` dans la
    route, fail-closed).
  - `apps/web/src/proxy.test.ts` : 8 tests — les 5 routes cron et les webhooks
    Stripe passent sans session ; une API privée sans session reçoit
    `401 UNAUTHENTICATED` ; une page privée redirige vers `/sign-in`.
- **Vérifications locales** : `vitest run src/proxy.test.ts
  src/lib/auth-gate.test.ts` → 2 fichiers, **13 tests passés** ;
  `pnpm --filter @passness/web typecheck` OK ; Prettier + ESLint OK.
- **Push** : `origin staging` fast-forward `173f972..c26c103` (PR #94 toujours
  `OPEN`, head `c26c103`, non fusionnée ; aucun push sur `main`).
- **Déploiement Vercel** : `passness-staging-k45q1vads-passness.vercel.app`
  (`dpl_EciPKxtFwkhQv2iWtVGhU85amEA3`, `target=preview`, branche `staging`,
  créé `00:00:04Z`, `Ready` en 1 min 11 s) — alias `passness-staging.vercel.app`
  et `passness-staging-git-staging-passness.vercel.app` déplacés sur ce
  déploiement (vérifié `vercel alias ls` + `vercel inspect`).
- **Contrôle négatif** (requêtes sans `Authorization`, refus attendu) à
  `00:02:38–00:02:40Z` : les 5 routes répondent `401 {"error":"Unauthorized"}`
  (handler, `errorCode: UNAUTHORIZED` dans les logs Vercel) et non plus
  `{"error":"UNAUTHENTICATED"}` (proxy) → le trafic atteint bien les handlers.

### 6.3 Preuve d'exécution réelle — tick `*/15` de `00:15:46Z`

`wrangler tail passness-staging-cron --format json` (session locale, sortie
brute `tail-0015tick.log`) :

- `event.cron = "*/15 * * * *"`, `scheduledTime = 1797725746000`
  (`2026-12-20T00:15:46Z`), `scriptVersion.id = e1ced289-88ba-44e4-a803-952f918f56db`,
  `outcome: "ok"`, `exceptions: []`.
- 4 lignes `passness_staging_cron_result` `level: info`, `status: 200`,
  `ok: true` : `/api/cron/expire-holds` (00:15:55Z), `/api/cron/reconcile-payments`
  (00:16:39Z), `/api/cron/process-compensations` (00:16:40Z),
  `/api/cron/process-refund-requests` (00:16:40Z).

Logs runtime Vercel du déploiement `dpl_EciPKxtFwkhQv2iWtVGhU85amEA3`
(`domain=passness-staging.vercel.app`, `branch=staging`, `environment=preview`) :

| opération | heure | outcome | compteurs |
| --- | --- | --- | --- |
| `cron_expire_holds` | `00:15:55.181Z` | `success` | `processed=3, expired=3, anomalies=0` |
| `cron_reconcile_payments` | `00:16:39.410Z` | `success` | `claimed=8, reconciled=8, cancelled=8, anomalies=0` |
| `cron_process_compensations` | `00:16:40.098Z` | `success` | `claimed=0, anomalies=0` |
| `cron_process_refunds` | `00:16:40.742Z` | `success` | `claimed=0, anomalies=0` |

Webhooks Stripe TEST `payment_intent.canceled` reçus/traités (`received` puis
`canceled`) pour les 8 paiements annulés (00:15:57–00:16:40Z).

**Tick de stabilité suivant (`00:30:46Z`)** : les 4 routes répondent
`outcome: success` avec `processed=0, expired=0` (`expire-holds`),
`claimed=0, reconciled=0` (`reconcile-payments`), `claimed=0` (compensations,
refunds), `anomalies=0` — plus aucun dû en attente (`evidence/vercel-cron-0030tick-extract.txt`).

### 6.4 Base Neon staging — `SELECT` avant / après (sans état forcé)

**Avant** (`2026-12-19T23:58:22Z`, `db-before-2310Z.txt` ; identique au relevé
`00:00:26Z`) :

- 3 brouillons `HELD` échus le 26/08 (`e5bc967c…`, `bee959a4…`, `5e0e92f4…`),
  blocs `HOLD/ACTIVE`, allocations `ALLOCATED` ;
- 3 brouillons `PAYMENT_PROCESSING` historiques/QA (`d5d3d953…`, `cdd0ab4d…`,
  `a533dae9…` QA) + 5 autres brouillons `PAYMENT_PROCESSING` d'autres tickets
  staging échus (`0f11e768…`, `3358f539…`, `3dc07e78…`, `a65a4208…`,
  `e1522994…`, échéances 19/12 21:20–22:43Z) : 8 paiements et 8 tentatives
  `REQUIRES_PAYMENT_METHOD` échus, sans lease ;
- compteurs : `booking_drafts` = 3 `HELD`, 8 `PAYMENT_PROCESSING`, 13
  `CONVERTED` ; `payments` = 8 `REQUIRES_PAYMENT_METHOD`, 13 `SUCCEEDED` ;
  `allocations` = 11 `ALLOCATED`, 11 `CONVERTED` ; dus : 3 brouillons `HELD`,
  8 paiements, 8 tentatives.

**Après** (`2026-12-20T00:17:06Z`, `db-after-final.txt`) :

| brouillon | avant | après | bloc | allocation |
| --- | --- | --- | --- | --- |
| `e5bc967c-0b93-4d0b-a877-5f0d5c85d2a9` | `HELD` | **`EXPIRED`** | `HOLD/ACTIVE` → `EXPIRED` | `ALLOCATED` → `RELEASED` |
| `bee959a4-32e7-493a-a7d1-c0aa2b8c4fee` | `HELD` | **`EXPIRED`** | `HOLD/ACTIVE` → `EXPIRED` | `ALLOCATED` → `RELEASED` |
| `5e0e92f4-6c5c-4aa2-a77c-c0b373210a05` | `HELD` | **`EXPIRED`** | `HOLD/ACTIVE` → `EXPIRED` | `ALLOCATED` → `RELEASED` |
| `d5d3d953-6bc2-42bd-8057-04c3bab30675` | `PAYMENT_PROCESSING` | **`CANCELLED`** (00:15:57Z) | `HOLD/PAYMENT_PROCESSING` → `RELEASED` | → `RELEASED` |
| `cdd0ab4d-2966-45e5-9025-dd5e15d90b96` | `PAYMENT_PROCESSING` | **`CANCELLED`** (00:16:03Z) | `HOLD/PAYMENT_PROCESSING` → `RELEASED` | → `RELEASED` |
| `a533dae9-0810-45ea-9301-8299244629d1` (QA) | `PAYMENT_PROCESSING` | **`CANCELLED`** (00:16:08Z) | `HOLD/PAYMENT_PROCESSING` → `RELEASED` | → `RELEASED` |

- Paiements : `0a68642c…` (draft `d5d3d953…`), `4bf07378…` (draft `cdd0ab4d…`)
  et `9182fdaa…` (QA, draft `a533dae9…`) passent `REQUIRES_PAYMENT_METHOD` →
  **`CANCELLED`** (updated_at `00:15:57–00:16:08Z`) ; leurs tentatives
  `e4661c41…`, `2b3d0be0…`, `bc6102bb…` → `CANCELLED` (lease nulle,
  `reconcile_after` effacé).
- Les 5 autres paiements échus du même lot (`1c8a0ee3…`, `2bd35a83…`,
  `84e7f541…`, `bd2a2add…`, `78d8481a…`) et leurs brouillons sont également
  réconciliés en `CANCELLED` dans le même tick (8/8, `anomalies=0`).
- Compteurs après : `booking_drafts` = 3 `EXPIRED`, 8 `CANCELLED`, 13
  `CONVERTED` ; `payments` = 8 `CANCELLED`, 13 `SUCCEEDED` ; `payment_attempts`
  = 8 `CANCELLED`, 11 `SUCCEEDED` ; `inventory_blocks` = 3 `HOLD/EXPIRED`,
  8 `HOLD/RELEASED`, 11 `HOLD/CONVERTED`, 13 `BOOKING/ACTIVE` ; `allocations`
  = 11 `RELEASED`, 11 `CONVERTED` ; dus : `due_held_drafts=0`,
  `due_payments_requires_pm=0`, `due_attempts_reconcilable=0`.

### 6.5 Mise à jour docs et reste à faire

- `docs/operations/staging-preflight.md` § 1.3 : piège `401 UNAUTHENTICATED`
  (proxy Better Auth) vs `401 Unauthorized` (route cron), contrôle
  `PUBLIC_ROUTES`, commandes de vérification (`wrangler tail`,
  `vercel logs`, `SELECT`).
- `docs/runbooks/20b-workers-crons-stopped.md` § scheduler Cloudflare : cas
  `401 UNAUTHENTICATED` ajouté.
- Preuves : `evidence/tail-0015tick.log`,
  `evidence/vercel-cron-0015tick-extract.txt`, `evidence/db-before-2310Z.txt`,
  `evidence/db-after-final.txt`, `evidence/due-before.txt`.
- **Reste hors carte** : fusion de la PR #94 (non demandée, toujours
  `OPEN`) ; nettoyage des artefacts staging (carte `t_df5ecf64`) ; production
  non touchée.
