# Runbook 20-B — Workers ou crons arrêtés

## Symptôme

Les événements outbox, documents, emails, réconciliations ou expirations ne
progressent plus ; les routes cron répondent 401, 5xx ou ne sont plus appelées.

## Diagnostic

Lire `/internal/health` : outbox due, leases actives/expirées, notifications et
signaux de paiement. Vérifier les logs du worker et l'historique du scheduler,
puis distinguer secret invalide, DB indisponible et processus arrêté.

### Scheduler Cloudflare staging (`passness-staging-cron`)

Le Worker ne sert que `/health` : un HTTP 200 ne prouve pas que les crons
s'exécutent. Contrôler côté Cloudflare (authentification opérateur requise,
aucun secret affiché) :

```bash
pnpm dlx wrangler deployments list --name passness-staging-cron
pnpm dlx wrangler secret list --name passness-staging-cron   # noms uniquement
pnpm dlx wrangler tail passness-staging-cron --format json   # pendant un tick */15
```

Dashboard : Workers & Pages → `passness-staging-cron` → Settings → Triggers
(cron `*/15 * * * *`), Variables and Secrets
(`CRON_TARGET_URL=https://passness-staging.vercel.app`, `CRON_SECRET` identique
au projet Vercel `passness-staging`), Deployments.

Sans erreur visible côté Vercel : aucun appel reçu si `CRON_SECRET` manque dans
le Worker (échec avant tout `fetch`), quatre 401 si le secret diverge, quatre
404 si la cible est restée sur l'ancien alias `uttily-staging.vercel.app`.
`wrangler deploy` ne transfère pas les secrets : après un renommage de Worker,
reposer `CRON_SECRET` (`pnpm dlx wrangler secret put CRON_SECRET --config
apps/staging-cron/wrangler.toml`) puis redéployer. Vérifier ensuite en base les
transitions (`HELD` → `EXPIRED` ; `REQUIRES_PAYMENT_METHOD` échu → tentative et
paiement `CANCELLED`, brouillon `CANCELLED`, blocs et allocations `RELEASED`
lorsque le provider confirme l'annulation).

Quatre `401` avec corps `{"error":"UNAUTHENTICATED"}` ne viennent pas de la
route cron mais du proxy Better Auth (`apps/web/src/proxy.ts`, ADR-047) : il
exige une session si `/api/cron(.*)` manque dans `PUBLIC_ROUTES`. Les routes
`/api/cron/*` vérifient déjà `CRON_SECRET` fail-closed ; le cas s'est produit en
staging après le commit Better Auth `519a173` (corrigé par `c26c103`). Un corps
`{"error":"Unauthorized"}` vient bien de la route (`CRON_SECRET` absent ou
divergent). Après un tick, recouper `wrangler tail` avec
`pnpm dlx vercel logs --deployment <déploiement staging>` (lignes
`cron_expire_holds`, `cron_reconcile_payments`, `cron_process_compensations`,
`cron_process_refunds` `outcome: success`) et un `SELECT` en base staging.

### Scheduler Cloudflare production (`passness-production-cron`)

Worker `apps/production-cron` en service depuis le 2026-12-20 (cible
`https://passness.com`, trigger `*/15 * * * *`, `CRON_SECRET` aligné sur
l'environnement Vercel Production, roté le 2026-12-20 ; preuve du premier tick
`14:00:23Z` dans
[`pv-prod-scheduler-env-2026-12-20.md`](../operations/pv-prod-scheduler-env-2026-12-20.md)).
Mêmes contrôles que staging, en ciblant le Worker de production :

```bash
pnpm dlx wrangler deployments list --name passness-production-cron
pnpm dlx wrangler secret list --name passness-production-cron   # noms uniquement
pnpm dlx wrangler tail passness-production-cron --format json   # pendant un tick */15
```

Dashboard : Workers & Pages → `passness-production-cron` → Settings → Triggers
(cron `*/15 * * * *`), Variables and Secrets (`CRON_TARGET_URL=https://passness.com`,
`CRON_SECRET` identique à l'environnement Vercel Production du projet
`passness-staging`), Deployments.

Diagnostic par code de réponse côté Vercel (journal `cron_expire_holds` etc.) :
aucun appel reçu si `CRON_SECRET` manque dans le Worker (échec avant tout
`fetch`) ; quatre `401 {"error":"Unauthorized"}` si le secret diverge ;
quatre `401 {"error":"UNAUTHENTICATED"}` si le proxy Better Auth intercepte
`/api/cron/*` (cf. staging) ; quatre `404` si `CRON_TARGET_URL` ne pointe plus
sur `passness.com`. Les variables `sensitive` Vercel ne sont pas lisibles : une
rotation exige de réécrire `CRON_SECRET` (Production, `--force --sensitive`),
de **redéployer** Vercel Production (les env ne s'appliquent qu'aux nouveaux
déploiements), puis de reposer le secret sur le Worker
(`pnpm dlx wrangler secret put CRON_SECRET --config apps/production-cron/wrangler.toml < "$SECRET_FILE"`,
fichier mode 600 supprimé ensuite). Recouper le tick avec
`pnpm dlx vercel logs https://passness.com --scope passness --json` (opérations
`cron_expire_holds`, `cron_reconcile_payments`, `cron_process_compensations`,
`cron_process_refunds` `outcome: success`) et un `SELECT` en base prod
(compteurs uniquement).

Reprise production (rollback Vercel, Neon PITR, export CSV Clerk) :
[`prod-recovery-procedure.md`](../operations/prod-recovery-procedure.md) ; preuves du
dernier exercice : [`pv-prod-recovery-2026-12-20.md`](../operations/pv-prod-recovery-2026-12-20.md).

### Worker production (`passness-production-worker`, sokar)

Cible : conteneur Docker `passness-production-worker` sur `sokar`, **en service depuis
le 2026-12-20T15:22:27Z** — image `passness-worker:prod-9af4e3cf`
(`sha256:c919…2aa15`, `main@9af4e3cf`), 11 clés dans
`/home/deploy/passness-production-worker/.env.worker` (mode 600 `deploy:deploy`,
parité fichier ↔ processus 11/11 par empreinte `4a8801bc413b30f3`), durcissement
équivalent staging (UID 1001, read-only, cap-drop ALL, no-new-privileges, 512 Mo,
1 CPU, init, tmpfs `/tmp` 16m, logs json-file 10m×3), `WORKER_INTERVAL_MS=900000`.
Preuve du premier cycle (`15:22:28–15:22:32Z`, 3 documents R2, `EMAIL_SEND_FAILED`
attendu vers `@example.com`) et compteurs :
[`pv-prod-worker-2026-12-20.md`](../operations/pv-prod-worker-2026-12-20.md).
L'utilisateur `deploy` n'a pas accès au socket Docker (`sudo -n` indisponible) : les
contrôles ci-dessous exigent l'opérateur root.

```bash
sudo docker ps --filter name=passness-production-worker \
  --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.CreatedAt}}'
sudo docker inspect --format '{{.Config.User}} {{.Image}} {{.State.Status}}' passness-production-worker
sudo docker logs --tail=100 --since=5m passness-production-worker
sudo docker top passness-production-worker   # repérer le PID du processus node
python3 /home/deploy/passness-production-worker/parity_check_prod.py <PID_NODE>
pnpm dlx wrangler r2 bucket info passness-production-documents -J eu   # object_count
```

`parity_check_prod.py` sans PID renvoie `ERROR prod_worker_pids_found=2` (le
`/sbin/docker-init` du conteneur porte aussi `node dist/index.js` dans sa ligne de
commande) : passer le PID du processus `node`. `wrangler r2 bucket info` peut afficher
un `object_count` en retard sur les écritures ; lister les objets via S3
(`ListObjectsV2`) pour trancher.

Un changement de `.env.worker` exige de **recréer** le conteneur
(l'environnement est figé à la création). Ne jamais arrêter ni recréer
`passness-worker-staging` (worker staging, distinct). Absence de progression
outbox/documents : vérifier d'abord le Worker Cloudflare ci-dessus (routes 200)
puis le conteneur (`WorkerConfigurationError`, `PUBLIC_APP_URL`/`SUPPORT_EMAIL`
manquants en `NODE_ENV=production`), et les compteurs `outbox_events`,
`documents` en base prod. Un `SEND_EMAIL` `FAILED` `EMAIL_SEND_FAILED` vers une
adresse de test `@example.com` est le comportement attendu (pas de replay manuel).

## Action sûre

Rétablir le worker/scheduler avec la configuration existante, ou déclencher
manuellement la route cron concernée avec `CRON_SECRET` depuis un opérateur
autorisé. Laisser le claim/reclaim et le fencing reprendre les leases expirées.

## Action interdite

Ne pas supprimer l'outbox, remettre globalement des états à zéro, augmenter les
tentatives à la main ou exécuter une route sans authentification.

## Replay / recovery existant

Routes `expire-holds`, `reconcile-payments`, `process-compensations`,
`process-refund-requests` et `process-product-analytics`, plus worker outbox,
sweeper/reclaim et clés d'idempotence.

## Escalade

Escalader au propriétaire runtime si deux cycles restent sans progression, si
les leases sont bloquées ou si les erreurs DB/provider persistent. Informer
Support si des réservations ou paiements sont concernés.
