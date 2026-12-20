# PV — Nettoyage fixture smoke staging, runbook rollback et intégration docs (2026-12-19)

- **Carte** : `t_df5ecf64` (constat QA `t_44a9b5ac` §4) ; exécution réelle du
  2026-12-20 : carte `t_b29a6370`.
- **Date d'exécution** : 2026-12-19 (tests locaux) et 2026-12-20 (dry-runs
  réels et nettoyage staging, UTC).
- **Périmètre** : staging uniquement. La préparation `t_df5ecf64` n'avait
  effectué aucune suppression ni appel DB staging ; l'exécution réelle du
  2026-12-20 (`t_b29a6370`, §2.5, GO explicite Hamza) cible uniquement Neon
  staging et le bucket R2 `uttily-staging-documents`. Aucun déploiement, aucun
  merge #94, aucun push sur `main`, aucune production, aucun secret dans ce PV.
- **Branche** : `passness/t_df5ecf64-staging-cleanup-rollback-docs`, basée sur
  `f1b2b81` (intègre les corrections docs/fixture du 2026-12-19 et la branche
  `passness/t_472366a3-dev-staging-d-rive-config-post-renommage`).
- **Statut** : script + tests sur base éphémère validés ; procédure et runbook
  rollback livrés ; manifeste v2 arbitré le 2026-12-20 et dry-runs réels en
  lecture seule réussis (Tier 1 : 40 contrôles ; Tier 1 + Tier 2 : 61
  contrôles) ; **nettoyage réel staging Tier 1 + R2 exécuté le 2026-12-20 après
  checkpoint vérifié et GO explicite de Hamza (§2.5)**. Tier 2 non exécuté.

## 1. Script de nettoyage fail-closed

Fichier : `packages/database/scripts/cleanup-staging-smoke.mjs` (exposé par
`pnpm db:cleanup:staging-smoke`), tests :
`cleanup-staging-smoke.test.mjs` et `cleanup-staging-smoke.integration.test.mjs`.

- Mode par défaut `--dry-run` en transaction `READ ONLY`, aucun écrit.
- `--apply` exige `PASSNESS_STAGING_CLEANUP=1`,
  `PASSNESS_STAGING_DATABASE_URL` (Neon `.neon.tech` ; local uniquement en base
  éphémère `passness_cleanup_ephemeral_*`), `CONFIRM_STAGING_CLEANUP=<hôte>`,
  `STAGING_CLEANUP_CHECKPOINT=<référence>`, et
  `CONFIRM_STAGING_CLEANUP_TIER2=1` pour `--include-tier2`.
- Transaction unique avec verrou consultatif, contrôles d'identité et
  d'absence de références externes (40 contrôles préalables), compteurs
  attendus stricts table par table, ordre FK, contrôles post-suppression.
- Les 10 déclencheurs d'immutabilité/append-only qui bloquent les suppressions
  (`bookings`, `booking_lines`, `booking_draft_lines`, `booking_drafts`,
  `documents`, `document_render_snapshots`, `product_analytics_events`) sont
  désactivés **uniquement en mode `--apply`**, dans la transaction, puis
  réactivés et vérifiés (`tgenabled='O'`) après `SET CONSTRAINTS ALL
  IMMEDIATE` et avant le `COMMIT`.
- R2 : suppression des 24 clés uniquement avec `--apply-r2`, après le commit DB,
  requêtes `DELETE` signées SigV4, résultat `DELETED`/`NOT_FOUND`/`ERROR`.

### IDs cibles (manifeste v2)

Tier 1 (compte synthétique `delivered@resend.dev`, lieu Lyon) :

- `users` : `47cd7c8f-aa92-4b54-8e96-6f02f8da74e5` (`delivered@resend.dev`)
- `auth_users` : `3iHlcHdW1OIfbXw2P0N6o4kRz9QDTX8L`
- brouillons (14, dont 8 `CONVERTED` et 6 `CANCELLED` par le scheduler du
  2026-12-20) : `c3cb9591-e79b-494f-af44-796d4ebc95d8` (smoke),
  `a533dae9-0810-45ea-9301-8299244629d1` (QA, `CANCELLED`),
  `a3689ca3-50f5-4b0c-a572-ada2994df27d`,
  `a5f2d390-fea7-4e4e-a1ac-a96d796b6e78`,
  `783a6462-cf5c-4252-986e-b0e8312c526a`,
  `ea492758-dd55-42af-aa75-be506b9633bc`,
  `e1522994-be42-4193-b17a-2ac9eae354fa` (résidu, `CANCELLED`),
  `0f11e768-74a7-47c0-9ff1-4c97e60e4901` (`t_667bb445`, `CANCELLED`),
  `a65a4208-b361-4468-ba10-7734b2e3fa8d` (`t_667bb445`, `CANCELLED`),
  `3dc07e78-35ce-4505-bfc1-d0f106a14fe4` (`t_667bb445`, `CANCELLED`),
  `3358f539-3046-4577-9b26-42fdddb53b56` (`t_667bb445`, `CANCELLED`),
  `3593d435-7f41-4f9a-8148-e45062ffd86b` (`t_667bb445`, `CONVERTED`),
  `ef078d87-98de-4f20-b66a-2f076cd22424` (`t_667bb445`, `CONVERTED`),
  `baeff89b-7a4b-4802-82d3-5adbdda361c3` (`t_667bb445`, test officiel, `CONVERTED`)
- réservations (8, toutes `CONFIRMED`) : `27f4d030-1afa-4113-a7a0-86d80ec76e68`
  (smoke), `e3493963-d708-402d-9cc5-06769aa2cb56`,
  `5f07cb18-e5aa-4e5f-bded-39a57f8dd964`,
  `32336642-ca25-481d-9a84-ed3b1efe25e7`,
  `77837540-53f4-4f4d-8caf-5a9f33538893`,
  `64eed13e-6ec6-4d20-90ee-d83d167462f9` (`t_667bb445`),
  `69fde13f-8e7a-48f9-843d-16ef54574766` (`t_667bb445`),
  `78406a5e-2473-4c28-b003-75a02726bd49` (`t_667bb445`, test officiel)
- paiements (14, dont 8 `SUCCEEDED` et 6 `CANCELLED` par le scheduler du
  2026-12-20) : `be62e8b2-366c-4ebc-beb2-25569c28122e` (smoke),
  `9182fdaa-c0e6-4f57-978c-7c70bf3c9cbb` (QA, `CANCELLED`),
  `f7bbc2d9-b013-4535-a10d-6a3bb2473335`,
  `4d964a91-9834-4c61-84c6-94786c5bea26`,
  `920c2bff-74d1-4ed7-a779-97a4a63bb242`,
  `ebab7d74-863c-4e09-94b0-2ffd55ed6be6`,
  `78d8481a-181c-42d0-b525-8105cc3c06c0` (résidu, `CANCELLED`),
  `1c8a0ee3-0ace-42fe-83a7-7675c750caee` (`t_667bb445`, `CANCELLED`),
  `bd2a2add-8076-4f2f-a0fe-7fbd7b95feab` (`t_667bb445`, `CANCELLED`),
  `84e7f541-8b11-4e54-9650-d707971c1d25` (`t_667bb445`, `CANCELLED`),
  `2bd35a83-f223-4d9d-a213-a473ebf88e07` (`t_667bb445`, `CANCELLED`),
  `19e9f505-8e4f-4e8e-8090-e27c911eafd6` (`t_667bb445`, `SUCCEEDED`),
  `0b5d7efa-9789-442f-8461-a80a812d3e7e` (`t_667bb445`, `SUCCEEDED`),
  `c6c782ed-32ac-4465-94b5-d6a68433754b` (`t_667bb445`, test officiel, `SUCCEEDED`)
- compteurs stricts : 14 brouillons, 14 lignes de brouillon, 14 allocations,
  22 blocs, 8 réservations, 8 lignes et 8 items de réservation, 14 paiements,
  14 tentatives, 14 webhooks (dont 6 `payment_intent.canceled`), 8 événements
  outbox, 32 effets, 24 documents, 8 snapshots, 25 notifications,
  8 livraisons, 44 clés d'idempotence, 22 événements analytics, 1 utilisateur,
  1 `auth_users`, 1 compte et 1 session d'authentification.

Tier 2 (optionnel) : exemplaire `e014e364-a7f0-4230-92cd-3f88d246f576`
(`LYON-E2E-001`), plan `9e7f229b-a95d-4e2b-88a1-7e4d3131a7c7` (retiré
`ACTIVE → RETIRED`, jamais supprimé), destination
`95df00ab-c9f9-4470-92a7-a118be5c5dfa` (`public_id=e25dc3a4-…`), lieu
`80fdb04a-4ff8-46ca-baef-d076934adc66` conservé. Produit
`0dc3b057-…` (`public_id=871e5685-…`), variante, 4 photos et chaîne Annecy
conservés.

## 2. Preuves de test (base éphémère locale uniquement)

### 2.1 Tests unitaires

Commande :

```bash
pnpm --filter @passness/database exec vitest run \
  scripts/cleanup-staging-smoke.test.mjs scripts/seed-staging-demo.test.mjs
```

Résultat observé : **2 fichiers, 21 tests passés** (15 nettoyage + 6 fixture
démo), dont garde-fous d'environnement/confirmation/checkpoint, manifeste sans
doublon, requêtes R2 SigV4, liste des 10 déclencheurs et `DISABLE`/`ENABLE`
explicites.

### 2.2 Test d'intégration (dry-run + fail-closed + apply Tier 1/2/R2)

Commande :

```bash
DATABASE_URL='postgresql://…@127.0.0.1:5432/postgres' \
  pnpm --filter @passness/database exec vitest run \
  scripts/cleanup-staging-smoke.integration.test.mjs
```

Le test crée `passness_cleanup_ephemeral_*`, applique les 64 migrations, insère
la fixture conforme au manifeste, puis la supprime. Résultat observé le
2026-12-20 avec le manifeste v2 : **1 fichier, 3 tests passés**.

- **Dry-run (lecture seule)** : `mode=dry_run`, `manifestVersion=2`,
  `tiers=["tier1"]`, 40 contrôles préalables, 24 clés R2 listées
  (`r2.status=NOT_REQUESTED`), aucune écriture (compteurs avant/après
  identiques). Comptages du test à blanc (fixture éphémère) :
  `booking_drafts {total:15,target:14,expected:14}`,
  `bookings {total:8,target:8,expected:8}`,
  `documents {total:24,target:24,expected:24}`,
  `notifications {total:25,target:25,expected:25}`,
  `outbox_effects {total:32,target:32,expected:32}`,
  `payments {total:15,target:14,expected:14}`,
  `idempotency_records {total:45,target:44,expected:44}`,
  `product_analytics_events {total:23,target:22,expected:22}`,
  `users {total:2,target:1,expected:1}`, `auth_users {total:1,target:1,expected:1}`.
- **Fail-closed** : un bloc externe inattendu ajouté sur l'exemplaire Lyon fait
  échouer `--apply` (`Contrôle préalable échoué: blocs_item_lyon_hors_manifeste`),
  aucune ligne supprimée, transaction annulée.
- **Apply complet Tier 1 + Tier 2 + R2** : 26 tables supprimées aux compteurs
  exacts (`notification_deliveries:8`, `outbox_effects:32`, `documents:24`,
  `document_render_snapshots:8`, `notifications:25`,
  `product_analytics_events:22`, `payment_webhook_events:14`,
  `payment_attempts:14`, `outbox_events:8`, `booking_items:8`,
  `booking_lines:8`, `bookings:8`, `allocations:14`, `inventory_blocks:22`,
  `booking_draft_lines:14`, `payments:14`, `idempotency_records:44`,
  `booking_drafts:14`, `users:1`, `auth_users:1`, `inventory_items:1`,
  `destination_translations:2`, `destinations:1`, etc.),
  `retired.pricing_plans=1`, `r2.status=DELETED` avec 24 requêtes `DELETE`
  signées, 0 échec. Lignes conservées vérifiées intactes : utilisateur/draft
  Annecy, chaîne Annecy, 4 photos produit, lieu Lyon et fenêtres/traductions du
  plan retiré. Un dry-run rejoué ensuite échoue proprement (plus de cibles).

Ces comptages proviennent de la **fixture locale éphémère** ; le manifeste v2
reprend les compteurs attendus issus des relevés staging du 2026-12-19 (QA
`t_44a9b5ac` §4, PV `t_97fb403d` §5, PV `t_4ef4a12a` §3.4, PV `t_667bb445` §6)
et du relevé réel du 2026-12-20 (§2.3–§2.4).

### 2.3 Dry-run réel sur Neon staging (2026-12-20, lecture seule)

Exécution : `2026-12-20T10:45:32Z` → `2026-12-20T10:45:34Z`, commande
`pnpm --filter @passness/database exec node scripts/cleanup-staging-smoke.mjs --dry-run`
avec `PASSNESS_STAGING_CLEANUP=1`, `NODE_ENV=test` et
`PASSNESS_STAGING_DATABASE_URL` issu de l'environnement worker staging (URL et
secrets non affichés). Transaction `READ ONLY`, **aucune écriture**, code de
sortie `1`.

Résultat : **fail-closed** au 6e contrôle préalable (5 contrôles validés,
`declencheurs_immutabilite_presents`, `users_cibles`, `auth_users_cibles`,
`bookings_cibles_confirmees`, `drafts_cibles_converties`) :

```text
Contrôle préalable échoué: drafts_cibles_payment_processing (attendu 2, observé 0). Aucune écriture effectuée.
```

Écarts constatés (relevés SQL `SELECT` en lecture seule, sans écriture) :

1. **Transitions scheduler du 2026-12-20** (`reconcile-payments`, tick
   `00:15Z`) : les 2 brouillons cibles non convertis sont `CANCELLED` (et non
   `PAYMENT_PROCESSING`) ; leurs 2 paiements sont `CANCELLED` (et non
   `REQUIRES_PAYMENT_METHOD`), leurs tentatives `CANCELLED`, allocations et
   blocs `RELEASED`. 2 webhooks `payment_intent.canceled` `PROCESSED`
   (`00:16:10Z`, `00:16:15Z`) s'ajoutent aux 5 `payment_intent.succeeded` :
   `payment_webhook_events` cibles = **7** (manifeste : 5).
2. **Artefacts `t_667bb445` non couverts par le manifeste** (créés le
   2026-12-19 entre `22:26:09Z` et `22:54:18Z` sur le compte synthétique
   `delivered@resend.dev`, lieu Lyon) : 7 brouillons
   (`0f11e768…`, `a65a4208…`, `3dc07e78…`, `3358f539…` `CANCELLED` ;
   `3593d435…`, `ef078d87…`, `baeff89b…` `CONVERTED`), 3 réservations
   `CONFIRMED` (`64eed13e…`, `69fde13f…`, `78406a5e…`), 7 paiements (4
   `CANCELLED`, 3 `SUCCEEDED`), 10 blocs d'inventaire Lyon, 6 notifications
   `delivered@resend.dev`. Les contrôles zéro associés échouent :
   `drafts_hors_manifeste_du_compte=7`, `bookings_hors_manifeste_du_compte=3`,
   `payments_hors_manifeste_du_compte=7`, `blocs_item_lyon_hors_manifeste=10`,
   `notifications_sink_hors_manifeste=6`. Les autres contrôles zéro (refunds,
   amendements, annulations, fulfilment, audit, RGPD, mouvements, maintenance)
   sont à `0`.

Compteurs relevés en lecture seule (`total` staging / `target` / `expected`
manifeste) — tous égaux au manifeste sauf `payment_webhook_events` :

| Table | total | target | expected |
| --- | ---: | ---: | ---: |
| users | 5 | 1 | 1 |
| auth_users | 3 | 1 | 1 |
| auth_accounts | 3 | 1 | 1 |
| auth_sessions | 3 | 1 | 1 |
| auth_two_factors | 0 | 0 | 0 |
| booking_drafts | 24 | 7 | 7 |
| booking_draft_lines | 22 | 7 | 7 |
| allocations | 22 | 7 | 7 |
| inventory_blocks | 35 | 12 | 12 |
| bookings | 13 | 5 | 5 |
| booking_lines | 13 | 5 | 5 |
| booking_items | 13 | 5 | 5 |
| payments | 21 | 7 | 7 |
| payment_attempts | 19 | 7 | 7 |
| payment_webhook_events | 36 | **7** | **5** |
| outbox_events | 14 | 5 | 5 |
| outbox_effects | 52 | 20 | 20 |
| documents | 36 | 15 | 15 |
| document_render_snapshots | 13 | 5 | 5 |
| notifications | 28 | 16 | 16 |
| notification_deliveries | 12 | 5 | 5 |
| idempotency_records | 59 | 24 | 24 |
| product_analytics_events | 81 | 12 | 12 |

Tier 2 (non exécuté dans ce dry-run Tier 1) : `inventory_items` cible 1,
`destinations` cible 1, `destination_translations` cible 2, plan Lyon `ACTIVE`
1 — conformes. Les 15 clés R2 cibles du manifeste v1 (`documents.storage_key`)
sont présentes et cohérentes avec `outbox_effects` (15 clés distinctes) ; le
script s'arrête avant leur calcul, `r2Keys` non émis.

**Arbitrage (2026-12-20)** : voir §2.4 — le manifeste a été mis à jour en v2
par un commit dédié dans cette PR (liste exacte d'IDs, sans élargissement
générique) et le dry-run réel rejoué avec succès. Aucun `--apply` tant que le
checkpoint vérifié et la validation explicite de Hamza ne sont pas fournis.

### 2.4 Arbitrage du 2026-12-20 et dry-run v2 (lecture seule)

**Qualification des écarts** (reproduits par le dry-run v1 à `11:07:57Z`, puis
vérifiés par relevés SQL `SELECT` et le dry-run v2) :

1. **Statuts `CANCELLED` (scheduler)** — attendu, pas une anomalie. Le tick
   `reconcile-payments` du `2026-12-20` (`00:15Z`–`00:16Z`) a annulé les
   brouillons expirés non payés : les 2 brouillons cibles v1 (`a533dae9…`,
   `e1522994…`) et les 4 résidus `t_667bb445` (`0f11e768…`, `a65a4208…`,
   `3dc07e78…`, `3358f539…`) sont passés `PAYMENT_PROCESSING → CANCELLED`,
   leurs 6 paiements `REQUIRES_PAYMENT_METHOD → CANCELLED` (tentatives
   `CANCELLED`, allocations et blocs `RELEASED`). 6 événements
   `payment_intent.canceled` `PROCESSED` s'ajoutent aux 8
   `payment_intent.succeeded` : `payment_webhook_events` cibles = **14**.
   Deux autres annulations (`00:15:59Z`, `00:16:04Z`) concernent d'anciens
   PaymentIntents du compte historique `uttily-staging-e2e+clerk_test@example.com`
   (`pi_3U8lw6…`, `pi_3U8m9i…`) : hors périmètre, non ciblées.
2. **Artefacts `t_667bb445`** — attendu, documentés pour nettoyage dans le PV
   `t_667bb445` §6. Créés le `2026-12-19` entre `22:26:09Z` et `22:54:18Z`
   (après le relevé du manifeste v1) sur le compte synthétique
   `delivered@resend.dev` et l'exemplaire Lyon `LYON-E2E-001` : 7 brouillons
   (`0f11e768…`, `a65a4208…`, `3dc07e78…`, `3358f539…` `CANCELLED` ;
   `3593d435…`, `ef078d87…`, `baeff89b…` `CONVERTED`), 3 réservations
   `CONFIRMED` (`64eed13e…`, `69fde13f…`, `78406a5e…`), 7 paiements (4
   `CANCELLED`, 3 `SUCCEEDED`), 10 blocs d'inventaire Lyon, 7 lignes de
   brouillon, 7 allocations, 3 lignes/items de réservation, 7 webhooks,
   3 événements outbox, 12 effets, 9 documents, 3 snapshots, 9 notifications
   (6 rappels `delivered@resend.dev` — seuls comptés par le contrôle
   `notifications_sink_hors_manifeste` — et 3 `BOOKING_CONFIRMED_MERCHANT`
   `FAILED` vers l'ancien compte de test), 3 livraisons, 20 clés d'idempotence
   et 10 événements analytics. Aucune référence externe : refunds, amendements,
   annulations, fulfilment, constats/dommages, audit, adhésions/invitations,
   RGPD, mouvements, maintenance et séries de blocs manuels sont tous à `0`.
3. **Décision** — mise à jour du manifeste en **v2** par un commit dédié dans
   cette PR : ajout des IDs exacts `t_667bb445` (liste en §1 et dans
   `STAGING_CLEANUP_MANIFEST`), passage des statuts attendus à `CONVERTED:8 /
   CANCELLED:6`, `CONFIRMED:8`, `SUCCEEDED:8 / CANCELLED:6` et des compteurs
   stricts à 14/14/14/22/8/8/8/14/14/14/8/32/24/8/25/8/44/22. **Aucun
   élargissement générique** : le script continue de refuser tout artefact hors
   manifeste ; l'option « ignorer ces artefacts » est rejetée car ils
   appartiennent au compte synthétique cible et leur conservation empêcherait
   le nettoyage complet. Tests unitaires et d'intégration adaptés (fixture
   éphémère : 14 brouillons, 8 bookings, 6 annulations, 14 webhooks).

**Preuve dry-run v2 (lecture seule) — `2026-12-20T11:09:38Z`** :
commande `pnpm --filter @passness/database exec node scripts/cleanup-staging-smoke.mjs --dry-run`
avec `PASSNESS_STAGING_CLEANUP=1`, `NODE_ENV=test` et
`PASSNESS_STAGING_DATABASE_URL` issu de l'environnement worker staging (URL et
secrets non affichés). Transaction `READ ONLY`, aucune écriture, code de sortie
`0`, `mode=dry_run`, `manifestVersion=2`, `tiers=["tier1"]`, **40 contrôles
préalables validés**, 24 clés R2 listées (`r2.status=NOT_REQUESTED`,
24 distinctes et cohérentes avec `outbox_effects`). Compteurs observés
(`total` / `target` / `expected`) :

| Table | total | target | expected |
| --- | ---: | ---: | ---: |
| users | 5 | 1 | 1 |
| auth_users | 3 | 1 | 1 |
| auth_accounts | 3 | 1 | 1 |
| auth_sessions | 3 | 1 | 1 |
| auth_two_factors | 0 | 0 | 0 |
| booking_drafts | 24 | 14 | 14 |
| booking_draft_lines | 22 | 14 | 14 |
| allocations | 22 | 14 | 14 |
| inventory_blocks | 35 | 22 | 22 |
| bookings | 13 | 8 | 8 |
| booking_lines | 13 | 8 | 8 |
| booking_items | 13 | 8 | 8 |
| payments | 21 | 14 | 14 |
| payment_attempts | 19 | 14 | 14 |
| payment_webhook_events | 36 | 14 | 14 |
| outbox_events | 14 | 8 | 8 |
| outbox_effects | 52 | 32 | 32 |
| documents | 36 | 24 | 24 |
| document_render_snapshots | 13 | 8 | 8 |
| notifications | 28 | 25 | 25 |
| notification_deliveries | 12 | 8 | 8 |
| idempotency_records | 59 | 44 | 44 |
| product_analytics_events | 81 | 22 | 22 |

**Preuve dry-run v2 Tier 1 + Tier 2 — `2026-12-20T11:09:51Z`** :
`--dry-run --include-tier2`, sortie `0`, `tiers=["tier1","tier2"]`,
**61 contrôles préalables validés**, `plannedRetire={pricing_plans:1}`,
objectifs Tier 2 conformes (`inventory_items 2/1/1`, `destinations 2/1/1`,
`destination_translations 4/2/2`). Aucune écriture.

**Tests rejoués le 2026-12-20** : `cleanup-staging-smoke.test.mjs` +
`seed-staging-demo.test.mjs` → 21 tests passés ; test d'intégration éphémère
local → 3 tests passés (dry-run, fail-closed, apply complet Tier 1 + Tier 2 +
R2 sur `passness_cleanup_ephemeral_*`, base supprimée ensuite). Aucun
`--apply` ni écriture sur staging.

### 2.5 Exécution réelle du nettoyage staging — 2026-12-20 (carte `t_b29a6370`)

**Autorisation** : GO explicite de Hamza du 20/12/2026 (« t'as mon go pour les
3 points »), consigné sur la carte `t_b29a6370` avant exécution, pour staging
uniquement. Base de code : `origin/staging` au merge commit `1a15c0d` (PR #95,
manifeste v2 `47ec14e`). Aucun secret, aucune URL de connexion, aucune PII dans
cette preuve.

**Checkpoint vérifié (obligatoire avant écriture)** — `2026-12-20T11:29:50Z` :

- `pg_dump --format=custom --compress=9` de la branche Neon staging (endpoint
  direct) exécuté de `11:29:52Z` à `11:29:59Z`, hors dépôt :
  `/Users/hamza/Backups/passness-staging-cleanup-20261220T112950Z/checkpoint.dump`
  (répertoire `0700`, fichier `0600`), 634 275 octets, SHA-256
  `86205d15cbc9ba11dc53f0a9ccc73d92f80d4e7ebe0c0e5d075bca9e3bd8bf0e`.
- Référence transmise au script :
  `pgdump-sha256:86205d15cbc9ba11dc53f0a9ccc73d92f80d4e7ebe0c0e5d075bca9e3bd8bf0e:20261220T112950Z`.
- **Restauration vérifiée** sur PostgreSQL local éphémère
  `passness_ckpt_verify_20261220t112950z` (créée puis supprimée) : 31 tables
  comparées, compteurs identiques à la source, 10 déclencheurs d'immutabilité
  identiques (`tgenabled='O'`), 24 documents cibles présents.
- **R2** : les 24 objets cibles du manifeste ont été sauvegardés hors dépôt
  (5 226 164 octets) avec manifeste SHA-256
  `5f813caf22e7739b5acecaaad99d1db5d1ab95ad4fdcd018bdfcd0baf11bb125`
  (`r2-manifest.json` + `r2/objects/…` dans le même répertoire).
- Métadonnées vérifiables : `checkpoint-metadata.json` ; aucune écriture staging
  pendant le checkpoint (lecture seule).

**Dry-run v2 rejoué (lecture seule) — 2026-12-20** :

- `11:30:33Z` → `11:30:38Z`, Tier 1 : exit `0`, `mode=dry_run`,
  `manifestVersion=2`, `tiers=["tier1"]`, **40 contrôles préalables**, 24 clés
  R2 listées (`r2.status=NOT_REQUESTED`), tous les `target` = `expected`.
- `11:30:43Z` → `11:30:48Z`, Tier 1 + Tier 2 : exit `0`, `tiers=["tier1","tier2"]`,
  **61 contrôles préalables**, `plannedRetire={pricing_plans:1}` ; Tier 2 non
  exécuté.

**Apply réel (`--apply --apply-r2`, Tier 1 seulement) — `11:30:53Z` → `11:31:05Z`** :

- Commande : `pnpm --filter @passness/database exec node scripts/cleanup-staging-smoke.mjs --apply --apply-r2`
  avec `CONFIRM_STAGING_CLEANUP=<hôte exact>` et la référence de checkpoint
  ci-dessus ; pas de `--include-tier2`. Exit `0`, `mode=apply`,
  `manifestVersion=2`, `tiers=["tier1"]`, `preflight.checks=40`.
- `deleted` égaux aux compteurs attendus, `after.*.target=0` partout,
  `after.*.total = before.total - expected` :

| Table | total avant | target | supprimé | total après | target après |
| --- | ---: | ---: | ---: | ---: | ---: |
| users | 5 | 1 | 1 | 4 | 0 |
| auth_users | 3 | 1 | 1 | 2 | 0 |
| auth_accounts | 3 | 1 | 1 | 2 | 0 |
| auth_sessions | 3 | 1 | 1 | 2 | 0 |
| auth_two_factors | 0 | 0 | 0 | 0 | 0 |
| booking_drafts | 24 | 14 | 14 | 10 | 0 |
| booking_draft_lines | 22 | 14 | 14 | 8 | 0 |
| allocations | 22 | 14 | 14 | 8 | 0 |
| inventory_blocks | 35 | 22 | 22 | 13 | 0 |
| bookings | 13 | 8 | 8 | 5 | 0 |
| booking_lines | 13 | 8 | 8 | 5 | 0 |
| booking_items | 13 | 8 | 8 | 5 | 0 |
| payments | 21 | 14 | 14 | 7 | 0 |
| payment_attempts | 19 | 14 | 14 | 5 | 0 |
| payment_webhook_events | 36 | 14 | 14 | 22 | 0 |
| outbox_events | 14 | 8 | 8 | 6 | 0 |
| outbox_effects | 52 | 32 | 32 | 20 | 0 |
| documents | 36 | 24 | 24 | 12 | 0 |
| document_render_snapshots | 13 | 8 | 8 | 5 | 0 |
| notifications | 28 | 25 | 25 | 3 | 0 |
| notification_deliveries | 12 | 8 | 8 | 4 | 0 |
| idempotency_records | 59 | 44 | 44 | 15 | 0 |
| product_analytics_events | 81 | 22 | 22 | 59 | 0 |

- **R2** : `status=DELETED`, `deleted=24`, `failed=0` ; les 24 résultats
  `DELETED` correspondent exactement aux 24 clés `r2Keys` du manifeste (aucune
  autre clé). Contrôle indépendant après exécution : GET signé sur les 24 clés
  → 24 × HTTP `404`.
- **Déclencheurs d'immutabilité** : les 10 déclencheurs réactivés et vérifiés
  `tgenabled='O'` avant COMMIT par le script ; contrôle SQL indépendant après
  COMMIT : 10/10 `O`.
- `postChecks` : `users_compte_synthetique_restant=0`,
  `auth_users_compte_synthetique_restant=0`, `blocs_item_lyon_restants=0`,
  `bookings_lieux_lyon_restants=0`, `drafts_lieux_lyon_restants=0`.
- **Vérifications indépendantes** (`11:31:54Z`) : compteurs live = `after` du
  apply, aucun compte `delivered@resend.dev` (`users=0`, `auth_users=0`),
  aucune réservation/brouillon cible restant. Fixture conservée (Tier 2 non
  exécuté) : produit, variante, 4 photos `AVAILABLE`, 2 exemplaires, 2
  destinations, 4 traductions, 2 lieux, 2 plans `ACTIVE` intacts.
- **Dry-run rejoué après nettoyage** (`11:31:59Z` → `11:32:01Z`) : échoue
  proprement, exit `1`, `Contrôle préalable échoué: users_cibles (attendu 1,
  observé 0). Aucune écriture effectuée.`
- **Web staging** : `/api/auth/ok` HTTP `200`, `/internal/health` HTTP `200` ;
  recherche publique Lyon sur dates libres (2027-06-10 → 2027-06-13) = 1 offre
  « Kayak de démonstration » (`isAvailable=true`), cohérent avec Tier 1
  seulement.
- **Fenêtre** : exécution entre le tick scheduler de `~11:30Z` et le tick worker
  suivant (`11:39:03Z`), sans arrêt des services (accès root/Cloudflare non
  utilisés) ; aucune dérive de compteurs observée, transaction unique
  fail-closed avec verrou consultatif et verrous `ALTER TABLE` (11 secondes).
- **Artefacts locaux hors dépôt** :
  `/Users/hamza/Backups/passness-staging-cleanup-20261220T112950Z/`
  (`checkpoint.dump`, `checkpoint-metadata.json`, `r2-manifest.json`,
  `r2/objects/…`, `apply-result.json`, `dryrun-tier1.json`,
  `dryrun-tier1-2.json`, `post-apply-verification.json`) ; sorties brutes des
  dry-runs et de l'apply dans le cache de la session. Aucun secret dans ces
  preuves.

## 3. Documentation livrée

- [`docs/operations/staging-smoke-cleanup.md`](../operations/staging-smoke-cleanup.md) :
  procédure complète (Tier 1/Tier 2, checkpoint vérifié, commandes dry-run et
  apply, déclencheurs, R2, critères de sortie, test éphémère).
- [`docs/operations/staging-rollback.md`](../operations/staging-rollback.md) :
  runbook rollback staging — Vercel
  (`vercel promote <deployment-url>` / `vercel rollback` + critères de sortie),
  worker `sokar` (conteneur précédent `passness-worker-staging-old-<stamp>`,
  parité 11/11), Better Auth → Clerk
  (`db:migrate-clerk-accounts -- --rollback --apply` puis commit Clerk
  `cfb061e`), restauration Neon = dépendance provider, lacunes (aucun exercice
  de rollback staging tracé).
- Intégration `f1b2b81` dans la branche + PR dédiée : `staging-preflight.md`
  (§1.6 et checklist §2.7 renvoient vers les deux runbooks),
  `seed-staging-demo.mjs` + test, `environments.md` et
  `passness-rename-migration.md` (l'alias `uttily-staging.vercel.app` est
  décrit comme HTTP 404 inutilisable, plus comme « conservé pour
  compatibilité »).

## 4. Reste à faire / limites

- Exécuter le **dry-run réel** contre la base Neon staging (lecture seule),
  vérifier que les compteurs observés égalent le manifeste. **Fait le
  2026-12-20** : premier passage `10:45:32Z` fail-closed (statuts `CANCELLED`
  après scheduler, `payment_webhook_events` 7 vs 5, artefacts `t_667bb445` hors
  manifeste, §2.3) ; après arbitrage et manifeste v2, dry-run complet réussi à
  `11:09:38Z` (Tier 1, 40 contrôles) et `11:09:51Z` (Tier 1 + Tier 2,
  61 contrôles), §2.4.
- **Checkpoint vérifié et validation explicite de Hamza obtenus le
  2026-12-20** ; **`--apply --apply-r2` Tier 1 exécuté avec succès** sur Neon
  staging et R2 `uttily-staging-documents` (§2.5), avec 40 contrôles préalables,
  compteurs exacts, 10 déclencheurs réactivés `O` et 24 clés R2 supprimées
  (`failed=0`).
- **Tier 2** (`--include-tier2`) volontairement **non exécuté** : la fixture
  Lyon reste en place (recherche Lyon = 1 offre) ; toute exécution Tier 2
  nécessiterait une décision/validation dédiée.
- Le checkpoint local vérifié (dump restauré contrôlé + 24 objets R2, §2.5)
  constitue la référence de rollback de ce nettoyage ; une restauration Neon
  réelle reste une dépendance provider (`A_CONFIRMER`).
- Aucun exercice de rollback staging (Web, worker, Better Auth/Clerk, Neon) ;
  restauration Neon/PITR `DEPENDANCE_PROVIDER` / `A_CONFIRMER`, RPO/RTO staging
  non mesurés.
- Nom exact du conteneur worker de rollback et dernier déploiement Vercel connu
  bon à confirmer par l'opérateur root.
