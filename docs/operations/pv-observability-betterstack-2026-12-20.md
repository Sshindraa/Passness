# PV — Observabilité production Better Stack (2026-12-20)

**Date :** 2026-12-20 (20:00 CET)
**Décision :** Hamza « fais le pour moi » (20:45) — option A du dossier `observability-prod-dossier-2026-12-20.md` : Better Stack, offre gratuite.
**Périmètre :** production `passness.com` (Vercel), worker Docker `passness-production-worker` (sokar), scheduler Cloudflare `passness-production-cron`.

## 1. Compte et ressources Better Stack

- Compte créé (offre gratuite) sur `hamzakkif@gmail.com` — organisation « Passness », région de données **US (`us-west-2a`)**, rétention erreurs 90 jours.
- **Uptime** : monitor `https://passness.com/api/auth/ok` créé, statut **Up** (statut au 20:38 CET).
- **Heartbeats** (Uptime → Heartbeats) :
  - `passness-production-worker (cycle 15 min)` — toutes les **15 minutes** (id 575373) ;
  - `passness-production-cron (tick */15)` — toutes les **15 minutes** (id 575374).
- **Error tracking** (errors.betterstack.com) : 2 applications
  - `passness-web` (Next.js, id 3001110) ;
  - `passness-worker` (Node.js, id 3001114).
  - DSN + URLs de heartbeat stockés **hors dépôt** dans `~/passness-dryrun/observability.env` (mode 600) — aucune valeur dans Git, Kanban ou le chat.

## 2. Configuration production

- **Vercel Production** : `SENTRY_DSN` ajouté (Secret, projet `passness-staging` scope passness). Release **PR #111** (`staging`→`main`, merge `3e86dcd`) : observabilité web (#109) + worker/scheduler (#110) + docs lot pilote (#108), PV recovery (#106), prospects Lyon (#107), process (#105). Déploiement Production `passness-staging-pmc285rca` **Ready** ; `/api/auth/ok` = 200.
- **Worker sokar** : `src` ré-extrait de `main@3e86dcd` ; `.env.worker` complété à **13 clés** (`SENTRY_DSN`, `OBSERVABILITY_WORKER_HEARTBEAT_URL` ajoutées ; `600 deploy:deploy`) ; image `passness-worker:prod-3e86dcd` (`sha256:2a5f8b8b6a39…`) construite ; conteneur recréé (mêmes paramètres durcis) ; cycle `19:50:52Z` OK (`cycle_completed success`).
- **Scheduler Cloudflare** : `wrangler deploy` version `08b41964-cac5-466e-82de-62840e8f2eba` ; secret `HEARTBEAT_URL` posé (`wrangler secret put`). Tick `*/15` en service.
- **Sonde synthétique** : `pnpm --filter @passness/web observability:probe` avec `SENTRY_DSN` = DSN web → sortie **`sent`**. Événement **`Passness observability synthetic probe`** visible dans Better Stack (passness-web, 1 occurrence, < 1 min, niveau Info, aucun champ PII, scrub beforeSend actif).

## 3. DPO-005

Ajout de **Better Stack, Inc.** (Beaverton, Oregon, USA) au registre des sous-traitants (`subprocessors-inventory.md`, fiche 7 dans `21-p1c-subprocessors-dpo-005.md`, section 4 de la politique de confidentialité FR/EN). Données transmises : métadonnées techniques nettoyées uniquement (type, message, stack applicatif, route normalisée, release, environnement, horodatage). Approbation Hamza/DPO du 2026-12-20 (chat, « fais le pour moi »).

## 4. Limites

- Région Better Stack = US (`us-west-2a`) ; DPA + clauses de transfert à joindre au dossier DPO-005.
- Alertes e-mail de Better Stack vers `hamzakkif@gmail.com` (à confirmer à la première alerte réelle).
- La vérification « heartbeat reçu » se contrôle dans l'onglet Heartbeats de Better Stack (statut après premier ping).
