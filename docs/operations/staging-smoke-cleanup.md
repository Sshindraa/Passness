# Procédure — Nettoyage fail-closed de la fixture de smoke staging

**Portée** : staging uniquement — branche Neon staging, Stripe TEST, bucket R2
`uttily-staging-documents`, Web `passness-staging.vercel.app`. Aucune
production, aucune donnée LIVE, aucun secret dans les commandes, sorties ou
rapports.

**État au 2026-12-20** : procédure et script livrés, testés sur base éphémère
locale ; manifeste v2 (artefacts `t_667bb445` + statuts `CANCELLED` du
scheduler) ; dry-runs réels en lecture seule réussis sur Neon staging (Tier 1 :
40 contrôles ; Tier 1 + Tier 2 : 61 contrôles) ; **nettoyage réel staging Tier 1
+ R2 exécuté le 2026-12-20 (`--apply --apply-r2`, `11:30:53Z` → `11:31:05Z`)
après checkpoint vérifié et GO explicite de Hamza** : 40 contrôles préalables,
compteurs exacts, 10 déclencheurs réactivés `O`, 24 clés R2 supprimées
(`failed=0`), dry-run rejoué en échec propre sans écriture. Tier 2
(`--include-tier2`) **non exécuté** ; la fixture Lyon reste en place. Preuve et
journal détaillés : PV §2.5
[`pv-staging-cleanup-rollback-2026-12-19.md`](../implementation/pv-staging-cleanup-rollback-2026-12-19.md).

Références : constat QA `t_44a9b5ac` §4, artefacts `t_97fb403d` §5,
`t_4ef4a12a` §3.4 et `t_667bb445` §6, PV d'arbitrage
[`pv-staging-cleanup-rollback-2026-12-19.md`](../implementation/pv-staging-cleanup-rollback-2026-12-19.md),
manifeste dans
[`packages/database/scripts/cleanup-staging-smoke.mjs`](../../packages/database/scripts/cleanup-staging-smoke.mjs).

## 1. Périmètre

### Tier 1 — compte synthétique, réservation smoke, brouillon QA et artefacts des cartes précédentes

| Élément | IDs racines |
| --- | --- |
| Compte synthétique | `users.id=47cd7c8f-aa92-4b54-8e96-6f02f8da74e5`, `auth_users.id=3iHlcHdW1OIfbXw2P0N6o4kRz9QDTX8L` (`delivered@resend.dev`) |
| Réservation smoke | `27f4d030-1afa-4113-a7a0-86d80ec76e68` (draft `c3cb9591-e79b-494f-af44-796d4ebc95d8`, paiement `be62e8b2-366c-4ebc-beb2-25569c28122e`) |
| Brouillon QA | `a533dae9-0810-45ea-9301-8299244629d1` (paiement `9182fdaa-c0e6-4f57-978c-7c70bf3c9cbb`, bloc `4d35e63c-1ff1-4026-8e6c-4bfd6540a7a1`, allocation `e3eaf72c-53e1-4045-a8bb-802cc4be48fb`, ligne `804bb0e5-973c-4d60-9471-94a700d4bca5`) |
| Artéfacts `t_97fb403d` | brouillons `a3689ca3-50f5-4b0c-a572-ada2994df27d`, `a5f2d390-fea7-4e4e-a1ac-a96d796b6e78`, `783a6462-cf5c-4252-986e-b0e8312c526a`, `ea492758-dd55-42af-aa75-be506b9633bc`, `e1522994-be42-4193-b17a-2ac9eae354fa` ; réservations `e3493963-d708-402d-9cc5-06769aa2cb56`, `5f07cb18-e5aa-4e5f-bded-39a57f8dd964`, `32336642-ca25-481d-9a84-ed3b1efe25e7`, `77837540-53f4-4f4d-8caf-5a9f33538893` ; paiements `f7bbc2d9-b013-4535-a10d-6a3bb2473335`, `4d964a91-9834-4c61-84c6-94786c5bea26`, `920c2bff-74d1-4ed7-a779-97a4a63bb242`, `ebab7d74-863c-4e09-94b0-2ffd55ed6be6`, `78d8481a-181c-42d0-b525-8105cc3c06c0` |
| Artefacts `t_667bb445` (manifeste v2) | 7 brouillons, 3 réservations, 7 paiements — IDs exacts ci-dessous (PV `t_667bb445` §6) |

Artefacts `t_667bb445` ajoutés au manifeste v2 (compte synthétique
`delivered@resend.dev`, exemplaire Lyon `LYON-E2E-001`) :

- brouillons (7) : `0f11e768-74a7-47c0-9ff1-4c97e60e4901` (`CANCELLED`),
  `a65a4208-b361-4468-ba10-7734b2e3fa8d` (`CANCELLED`),
  `3dc07e78-35ce-4505-bfc1-d0f106a14fe4` (`CANCELLED`),
  `3358f539-3046-4577-9b26-42fdddb53b56` (`CANCELLED`),
  `3593d435-7f41-4f9a-8148-e45062ffd86b` (`CONVERTED`),
  `ef078d87-98de-4f20-b66a-2f076cd22424` (`CONVERTED`),
  `baeff89b-7a4b-4802-82d3-5adbdda361c3` (`CONVERTED`, test officiel)
- réservations (3) : `64eed13e-6ec6-4d20-90ee-d83d167462f9`,
  `69fde13f-8e7a-48f9-843d-16ef54574766`,
  `78406a5e-2473-4c28-b003-75a02726bd49` (toutes `CONFIRMED`)
- paiements (7) : `1c8a0ee3-0ace-42fe-83a7-7675c750caee` (`CANCELLED`),
  `bd2a2add-8076-4f2f-a0fe-7fbd7b95feab` (`CANCELLED`),
  `84e7f541-8b11-4e54-9650-d707971c1d25` (`CANCELLED`),
  `2bd35a83-f223-4d9d-a213-a473ebf88e07` (`CANCELLED`),
  `19e9f505-8e4f-4e8e-8090-e27c911eafd6` (`SUCCEEDED`),
  `0b5d7efa-9789-442f-8461-a80a812d3e7e` (`SUCCEEDED`),
  `c6c782ed-32ac-4465-94b5-d6a68433754b` (`SUCCEEDED`, test officiel)

Chaîne supprimée : drafts, lignes de draft, allocations, blocs d'inventaire,
réservations, lignes et items de réservation, paiements, tentatives, webhooks,
événements et effets outbox, documents et snapshots de rendu (24 clés R2),
notifications et livraisons, clés d'idempotence, événements analytics, sessions,
comptes et facteurs d'authentification, `users`, `auth_users`. Les compteurs
attendus stricts sont dans `STAGING_CLEANUP_MANIFEST.tier1.expected` (23 tables,
305 lignes cibles au total, dont 24 documents et 22 blocs). Statuts attendus :
8 brouillons `CONVERTED` / 6 `CANCELLED` (dont 2 passages par le scheduler du
2026-12-20), 8 réservations `CONFIRMED`, 8 paiements `SUCCEEDED` / 6
`CANCELLED`, 14 webhooks cibles (dont 6 `payment_intent.canceled`). Aucun
élargissement générique : seuls ces IDs exacts sont ajoutés ; tout artefact
supplémentaire fait échouer le contrôle préalable.

### Tier 2 (optionnel) — retrait de la fixture Lyon

| Rôle | ID base (et `public_id` si différent) | Action |
| --- | --- | --- |
| Exemplaire `LYON-E2E-001` | `inventory_items.id=e014e364-a7f0-4230-92cd-3f88d246f576` | supprimé |
| Plan tarifaire Lyon | `pricing_plans.id=9e7f229b-a95d-4e2b-88a1-7e4d3131a7c7` | passé `ACTIVE → RETIRED`, **jamais supprimé** (contrainte 0032) ; fenêtres et traductions conservées |
| Destination Lyon | `destinations.id=95df00ab-c9f9-4470-92a7-a118be5c5dfa` (`public_id=e25dc3a4-3521-42b5-ba2c-7978ab24e4dd`) | désactivée, traductions puis destination supprimées |
| Lieu Lyon | `locations.id=80fdb04a-4ff8-46ca-baef-d076934adc66` (`public_id=cb6530a3-839d-4989-98e4-cce100ce951b`) | **conservé** (référence FK du plan retiré, historique) avec ses horaires |
| Produit / variante / photos / Annecy | `products.id=0dc3b057-479b-4d02-a49a-a8ebe9c0e633` (`public_id=871e5685-202c-4a6e-a66a-d9eed17ad923`), `product_variants.id=e8c9d3a0-b070-4982-9d45-a7a3ed74e917`, 4 photos, `locations.id=44853daf-1633-4c34-82b2-940c63f6a1ad`, `destinations.id=30ea130f-0379-4ee6-936e-874f1c246d75`, `pricing_plans.id=80bcf86d-6e56-4b86-b469-f58aad2447ba`, `inventory_items.id=e351d17f-6808-4f00-af29-a1ec8fd751bb` | **conservés** (partagés / antérieurs) |

## 2. Garde-fous du script

- Marqueur explicite `PASSNESS_STAGING_CLEANUP=1` et `NODE_ENV !== production`.
- URL dédiée `PASSNESS_STAGING_DATABASE_URL` ; hors test éphémère, l'hôte doit
  être un endpoint `.neon.tech`. Le mode test local n'autorise que les bases
  `passness_cleanup_ephemeral_*` avec `NODE_ENV=test` et
  `PASSNESS_CLEANUP_EPHEMERAL_TEST=1`.
- **Défaut : `--dry-run`**, transaction `READ ONLY`, aucune écriture. Le dry-run
  contrôle l'identité des cibles (statuts attendus), l'absence de références
  externes (refunds, amendements, annulations, fulfilment, litiges, audit,
  adhésions, invitations, demandes RGPD, mouvements, etc.), les compteurs
  attendus table par table et la présence des 10 déclencheurs d'immutabilité.
- `--apply` exige en plus `CONFIRM_STAGING_CLEANUP=<hôte exact de la base>` et
  `STAGING_CLEANUP_CHECKPOINT=<référence du checkpoint vérifié>` (8 à 200
  caractères, sans espace). `--include-tier2` avec `--apply` exige
  `CONFIRM_STAGING_CLEANUP_TIER2=1`.
- `--apply-r2` exige `--apply` et les 4 variables R2 ; la suppression R2
  intervient **après le commit DB**, avec requêtes `DELETE` signées SigV4 et
  résultat `DELETED` / `NOT_FOUND` / `ERROR` (code de sortie 2 si partiel).
  Sans `--apply-r2`, les clés R2 sont seulement listées (orphelines à traiter).
- **Ordre FK** dans une transaction unique avec verrou consultatif ; chaque
  `DELETE` est comparé au compteur attendu, sinon `ROLLBACK` complet. Contrôles
  après suppression : cibles à 0 et totaux décrémentés exactement.
- **Déclencheurs d'immutabilité** : le schéma interdit la suppression des
  réservations, lignes, documents, snapshots et événements analytics récents
  (`bookings`, `booking_lines`, `booking_draft_lines`, `booking_drafts`,
  `documents`, `document_render_snapshots`, `product_analytics_events`). En mode
  `--apply` uniquement, les 10 déclencheurs listés dans
  `CLEANUP_IMMUTABILITY_TRIGGERS` sont désactivés dans la transaction, puis
  réactivés et vérifiés (`tgenabled='O'`) avant les contrôles post-suppression
  et le `COMMIT`. Les événements différés sont vidés par
  `SET CONSTRAINTS ALL IMMEDIATE` avant réactivation. Toute erreur annule la
  transaction et restaure l'état des déclencheurs. Cela exige le rôle
  propriétaire des tables et pose des verrous `ALTER TABLE` : exécuter pendant
  une fenêtre de maintenance (worker et scheduler arrêtés ou activité suspendue).
- Aucun `TRUNCATE`, aucun `DELETE` de produit, photo, lieu ou plan hors Tier 2.
  Le produit, la variante, les photos et le lieu d'Annecy ne sont jamais touchés.

## 3. Checkpoint obligatoire avant `--apply`

Le script contrôle la forme de la référence, pas la réalité du checkpoint.
L'opérateur doit, avant `--apply` :

1. Créer un snapshot ou une branche Neon de la branche staging (ou un
   `pg_dump --format=custom` chiffré, hors dépôt) et **vérifier sa
   restauration** sur une cible isolée (branche Neon dédiée ou PostgreSQL local
   éphémère) : comptages `users`, `bookings`, `booking_drafts`, `documents`
   identiques à la source au moment du checkpoint.
2. Noter l'heure UTC, le SHA de l'application staging, la référence Neon du
   checkpoint (branche/snapshot) et, pour un dump, son SHA-256. Aucun secret
   dans ces notes.
3. Renseigner `STAGING_CLEANUP_CHECKPOINT` avec cette référence vérifiée
   (exemple de forme : `neon-branch:passness-staging-cleanup-20261220T0900Z`).
4. Faire valider explicitement par Hamza l'exécution réelle (`--apply`, et
   `--include-tier2` / `--apply-r2` le cas échéant).

Sans ces éléments, ne pas exécuter `--apply`. Une restauration Neon/PITR réelle
reste une dépendance provider (voir [`staging-rollback.md`](staging-rollback.md)).

## 4. Commandes

Depuis la branche/PR de nettoyage, avec les dépendances installées :

```bash
# 1) Test à blanc (lecture seule) — obligatoire avant toute demande d'apply
export PASSNESS_STAGING_CLEANUP=1
export NODE_ENV=test
export PASSNESS_STAGING_DATABASE_URL='postgresql://…@…neon.tech/neondb?sslmode=require'
pnpm --filter @passness/database exec node scripts/cleanup-staging-smoke.mjs --dry-run

# 2) Exécution Tier 1 après checkpoint vérifié et validation Hamza
export CONFIRM_STAGING_CLEANUP='ep-….neon.tech'           # hôte exact, sans port/chemin
export STAGING_CLEANUP_CHECKPOINT='neon-branch:passness-staging-cleanup-YYYYMMDDTHHMMZ'
pnpm --filter @passness/database exec node scripts/cleanup-staging-smoke.mjs --apply

# 3) Variante Tier 1 + Tier 2 (retrait fixture Lyon)
export CONFIRM_STAGING_CLEANUP_TIER2=1
pnpm --filter @passness/database exec node scripts/cleanup-staging-smoke.mjs --apply --include-tier2

# 4) Variante avec suppression des 24 clés R2 (après commit DB)
export R2_ACCOUNT_ID='…' R2_ACCESS_KEY_ID='…' R2_SECRET_ACCESS_KEY='…' R2_BUCKET_NAME='uttily-staging-documents'
pnpm --filter @passness/database exec node scripts/cleanup-staging-smoke.mjs --apply --apply-r2
```

Les valeurs de secrets restent dans l'environnement ou le gestionnaire de
secrets, jamais dans un argument de commande ni dans un rapport. La commande
`pnpm db:cleanup:staging-smoke` expose le même script.

## 5. Critères de sortie

- `--apply` retourne `mode=apply`, `deleted` égal aux compteurs attendus,
  `after.*.target=0`, `after.*.total = before.total - expected` ; Tier 2 :
  `retired.pricing_plans=1`, lieu Lyon et fenêtres/traductions du plan
  conservés, produit/variante/photos et chaîne Annecy intacts.
- `r2.failed=0` et `r2.deleted=24` si `--apply-r2` (24 documents/clés du
  manifeste v2) ; sinon clés R2 listées et suppression tracée comme reste.
- Dry-run rejoué après nettoyage : échoue proprement (`Contrôle préalable
  échoué`) sans écriture, car les cibles ne sont plus là.
- Plus aucun compte `delivered@resend.dev` (`users`, `auth_users`), aucune
  réservation/draft cible, aucun brouillon `HELD`/`PAYMENT_PROCESSING` de test.
- Si Tier 1 seulement : recherche publique Lyon sur dates libres = 1 offre
  (« Kayak de démonstration »). Si Tier 2 exécuté : Lyon = 0 offre attendu,
  Annecy = 1 offre inchangée.
- Journal horodaté (heure UTC, checkpoint, compteurs, résultat R2) consigné
  dans un PV, sans secret.

## 6. Test sur base éphémère (preuve de la carte)

Le test d'intégration crée une base locale `passness_cleanup_ephemeral_*`,
applique les 64 migrations, insère une fixture conforme aux compteurs du
manifeste, exécute le script en dry-run, vérifie le fail-closed sur bloc
externe, puis un apply complet Tier 1 + Tier 2 + R2 contre un faux serveur R2
local, contrôle les lignes conservées et supprime la base :

```bash
DATABASE_URL='postgresql://…@127.0.0.1:5432/postgres' \
  pnpm --filter @passness/database exec vitest run \
  scripts/cleanup-staging-smoke.integration.test.mjs
```

Le test unitaire des garde-fous, du manifeste, des requêtes R2 et de la liste
des déclencheurs :

```bash
pnpm --filter @passness/database exec vitest run scripts/cleanup-staging-smoke.test.mjs
```

Le résultat observé le 2026-12-20 avec le manifeste v2 (dry-run, fail-closed,
apply complet Tier 1 + Tier 2 + R2 sur base éphémère) est consigné dans
[`pv-staging-cleanup-rollback-2026-12-19.md`](../implementation/pv-staging-cleanup-rollback-2026-12-19.md)
(§2.2 et §2.4, avec le dry-run réel en lecture seule sur staging ; §2.5 pour
l'exécution réelle staging Tier 1 + R2 du 2026-12-20).
