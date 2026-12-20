# Scheduler cron production

Ce Worker Cloudflare remplace les Cron Jobs Vercel incompatibles avec le plan
Hobby en production. Il déclenche toutes les 15 minutes les quatre routes HTTP
cron de l'application Vercel production (`https://passness.com`), avec le
`CRON_SECRET` partagé.

## Développement et déploiement

```bash
pnpm --filter @passness/production-cron test
pnpm dlx wrangler login
pnpm dlx wrangler deploy --config apps/production-cron/wrangler.toml
pnpm dlx wrangler secret put CRON_SECRET --config apps/production-cron/wrangler.toml
```

Le secret n'est jamais écrit dans Git, dans `wrangler.toml` ou dans les logs.
Il doit être identique à `CRON_SECRET` du projet Vercel `passness-staging`
(environnement Production), appliqué via un déploiement Vercel postérieur à la
rotation. Le Worker n'utilise aucune clé Stripe, Clerk, Neon, R2 ou Resend.

Contrôles : `GET /health` répond `ok` ; le trigger `*/15 * * * *` produit
quatre événements `passness_production_cron_result` (`status: 200`,
`ok: true`).
