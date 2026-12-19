# PV — Nettoyage fixture smoke staging, runbook rollback et intégration docs (2026-12-19)

- **Carte** : `t_df5ecf64` (constat QA `t_44a9b5ac` §4).
- **Date d'exécution** : 2026-12-19 (tests locaux, UTC).
- **Périmètre** : staging uniquement — **aucune suppression, aucun appel DB
  staging, aucun déploiement, aucun merge #94, aucun push sur `main`, aucun
  secret dans ce PV**.
- **Branche** : `passness/t_df5ecf64-staging-cleanup-rollback-docs`, basée sur
  `f1b2b81` (intègre les corrections docs/fixture du 2026-12-19 et la branche
  `passness/t_472366a3-dev-staging-d-rive-config-post-renommage`).
- **Statut** : script + tests sur base éphémère validés ; procédure et runbook
  rollback livrés ; **exécution réelle staging en attente d'un checkpoint
  vérifié et de la validation explicite de Hamza**.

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
- R2 : suppression des 15 clés uniquement avec `--apply-r2`, après le commit DB,
  requêtes `DELETE` signées SigV4, résultat `DELETED`/`NOT_FOUND`/`ERROR`.

### IDs cibles (manifeste v1)

Tier 1 :

- `users` : `47cd7c8f-aa92-4b54-8e96-6f02f8da74e5` (`delivered@resend.dev`)
- `auth_users` : `3iHlcHdW1OIfbXw2P0N6o4kRz9QDTX8L`
- brouillons (7) : `c3cb9591-e79b-494f-af44-796d4ebc95d8` (smoke),
  `a533dae9-0810-45ea-9301-8299244629d1` (QA),
  `a3689ca3-50f5-4b0c-a572-ada2994df27d`,
  `a5f2d390-fea7-4e4e-a1ac-a96d796b6e78`,
  `783a6462-cf5c-4252-986e-b0e8312c526a`,
  `ea492758-dd55-42af-aa75-be506b9633bc`,
  `e1522994-be42-4193-b17a-2ac9eae354fa`
- réservations (5) : `27f4d030-1afa-4113-a7a0-86d80ec76e68` (smoke),
  `e3493963-d708-402d-9cc5-06769aa2cb56`,
  `5f07cb18-e5aa-4e5f-bded-39a57f8dd964`,
  `32336642-ca25-481d-9a84-ed3b1efe25e7`,
  `77837540-53f4-4f4d-8caf-5a9f33538893`
- paiements (7) : `be62e8b2-366c-4ebc-beb2-25569c28122e` (smoke),
  `9182fdaa-c0e6-4f57-978c-7c70bf3c9cbb` (QA),
  `f7bbc2d9-b013-4535-a10d-6a3bb2473335`,
  `4d964a91-9834-4c61-84c6-94786c5bea26`,
  `920c2bff-74d1-4ed7-a779-97a4a63bb242`,
  `ebab7d74-863c-4e09-94b0-2ffd55ed6be6`,
  `78d8481a-181c-42d0-b525-8105cc3c06c0`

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
la fixture conforme au manifeste, puis la supprime. Résultat observé :
**1 fichier, 3 tests passés**.

- **Dry-run (lecture seule)** : `mode=dry_run`, `tiers=["tier1"]`, 40 contrôles
  préalables, 15 clés R2 listées (`r2.status=NOT_REQUESTED`), aucune écriture
  (compteurs avant/après identiques). Comptages du test à blanc (fixture
  éphémère) : `booking_drafts {total:8,target:7,expected:7}`,
  `bookings {total:5,target:5,expected:5}`,
  `documents {total:15,target:15,expected:15}`,
  `notifications {total:16,target:16,expected:16}`,
  `outbox_effects {total:20,target:20,expected:20}`,
  `payments {total:8,target:7,expected:7}`,
  `idempotency_records {total:25,target:24,expected:24}`,
  `product_analytics_events {total:13,target:12,expected:12}`,
  `users {total:2,target:1,expected:1}`, `auth_users {total:1,target:1,expected:1}`.
- **Fail-closed** : un bloc externe inattendu ajouté sur l'exemplaire Lyon fait
  échouer `--apply` (`Contrôle préalable échoué: blocs_item_lyon_hors_manifeste`),
  aucune ligne supprimée, transaction annulée.
- **Apply complet Tier 1 + Tier 2 + R2** : 26 tables supprimées aux compteurs
  exacts (`documents:15`, `outbox_effects:20`, `notifications:16`,
  `inventory_blocks:12`, `booking_drafts:7`, `users:1`, `auth_users:1`,
  `inventory_items:1`, `destination_translations:2`, `destinations:1`, etc.),
  `retired.pricing_plans=1`, `r2.status=DELETED` avec 15 requêtes `DELETE`
  signées, 0 échec. Lignes conservées vérifiées intactes : utilisateur/draft
  Annecy, chaîne Annecy, 4 photos produit, lieu Lyon et fenêtres/traductions du
  plan retiré. Un dry-run rejoué ensuite échoue proprement (plus de cibles).

Ces comptages proviennent de la **fixture locale éphémère** ; le manifeste
reprend les compteurs attendus issus des relevés staging du 2026-12-19 (QA
`t_44a9b5ac` §4, PV `t_97fb403d` §5, PV `t_4ef4a12a` §3.4). **Aucun dry-run
n'a été exécuté contre la base Neon staging dans cette carte** : il doit l'être
par l'opérateur avant toute demande d'`--apply`, avec checkpoint vérifié.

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
  vérifier que les compteurs observés égalent le manifeste.
- Obtenir le **checkpoint vérifié** (branche/snapshot Neon ou dump restauré et
  contrôlé) et la **validation explicite de Hamza** avant tout `--apply`.
- Aucun exercice de rollback staging (Web, worker, Better Auth/Clerk, Neon) ;
  restauration Neon/PITR `DEPENDANCE_PROVIDER` / `A_CONFIRMER`, RPO/RTO staging
  non mesurés.
- Nom exact du conteneur worker de rollback et dernier déploiement Vercel connu
  bon à confirmer par l'opérateur root.
