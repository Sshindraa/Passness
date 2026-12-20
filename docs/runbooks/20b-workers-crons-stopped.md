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
