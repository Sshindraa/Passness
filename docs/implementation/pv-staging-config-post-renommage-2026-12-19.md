# PV — Dérive config staging post-renommage, env worker et fixture (2026-12-19)

- **Date d'exécution** : 2026-12-19, 19:24–19:32 UTC
- **Environnement** : staging uniquement (Vercel `passness-staging`, branche Neon
  staging, Stripe TEST, Worker Cloudflare `passness-staging-cron`, worker Docker
  sur `sokar`). Aucune production, aucun paiement LIVE, aucun merge #94.
- **Runbook** : [`docs/operations/staging-preflight.md`](../operations/staging-preflight.md)
- **Code/ops modifiés** : script de fixture staging + test, docs/runbook,
  `.env.worker` sur `sokar` aligné sur le processus en cours. Aucune migration
  SQL, aucune modification de production.

## 1. Alias Vercel

| Contrôle | Résultat observé |
| --- | --- |
| `GET https://passness-staging.vercel.app/api/auth/ok` | HTTP 200 (`2026-12-19T19:31:02Z`) |
| `GET https://uttily-staging.vercel.app/api/auth/ok` | HTTP 404, `x-vercel-error: DEPLOYMENT_NOT_FOUND` (`19:24:42Z` et `19:31:02Z`) |

Conclusion : utiliser exclusivement `passness-staging.vercel.app` ; l'alias
hérité ne sert plus l'application.

## 2. Webhooks Stripe TEST

Sortie expurgée du contrôle API (`2026-12-19T19:31:04Z`, `livemode=false`) :

```text
we_1U8lBkBT4FohmAAFGyfuF8Vx  https://passness-staging.vercel.app/api/webhooks/stripe/connect   enabled  false  account.updated
we_1U4rTwBT4FohmAAFCuZKzggW  https://passness-staging.vercel.app/api/webhooks/stripe/platform  enabled  false  payment_intent.succeeded,payment_intent.requires_action,payment_intent.processing,payment_intent.payment_failed,payment_intent.canceled,charge.refunded,refund.created,refund.updated,refund.failed
```

- Aucun autre endpoint TEST ; aucune URL `uttily-staging`.
- Descriptions Stripe encore préfixées « Uttily staging » (libellé historique,
  sans effet). Secrets de signature non affichés / non modifiés dans ce lot.

## 3. Scheduler Cloudflare

- Config source : `passness-staging-cron`, `*/15 * * * *`, cible
  `https://passness-staging.vercel.app`, 4 routes cron authentifiées par
  `CRON_SECRET` ; tests `@passness/staging-cron` : 5/5 passés (2026-12-19).
- `GET https://passness-staging-cron.uttily-staging.workers.dev/health` →
  HTTP 200 `ok` (`19:28:32Z`, `19:31:44Z`).
- Journaux Wrangler locaux consultés : déploiement `passness-staging-cron` du
  `2026-11-17T15:37:13Z` (variable `CRON_TARGET_URL`, `PUT schedules`, URL
  `workers.dev`).
- Limite : contrôle compte Cloudflare en ligne impossible ce jour
  (`wrangler whoami` → jeton OAuth expiré, non interactif). État du cron et du
  secret à confirmer via dashboard ou `wrangler login` avant un smoke qui
  dépend du scheduler. Non revendiqué comme vérifié en ligne.

## 4. Worker staging et réconciliation `.env.worker`

- Processus : PID `986524`, `deploy`, `node dist/index.js`, démarré
  `2026-11-18T22:04:49+01:00`, cwd `/app`, cgroup
  `docker-a7b515583f1e9a47…scope`.
- Environnement lu dans `/proc/986524/environ` : 9 clés fournisseur, valeurs non
  sensibles observées `NODE_ENV=production`, `WORKER_INTERVAL_MS=900000`,
  `R2_BUCKET_NAME=uttily-staging-documents`,
  `RESEND_FROM_EMAIL=Passness <noreply@passness.com>`.
- Source réelle : aucun fichier env n'est monté dans le conteneur
  (`/app/.env*` absent, aucun bind mount `.env` dans `/proc/986524/mountinfo`).
  Le conteneur a été recréé le 2026-11-18 avec
  `--env-file /home/deploy/worker-staging.env` (fichier temporaire dérivé de
  l'ancien conteneur avec intervalle 900000, supprimé ensuite). L'environnement
  est figé dans la config Docker du conteneur ; un `restart` ne relit pas
  `.env.worker`.
- Dérive : `.env.worker` portait `WORKER_INTERVAL_MS=60000`. Corrigé le
  `2026-12-19T19:29:37Z` à `900000` (mode 600, sauvegarde
  `.env.worker.bak-20261219-192937`). Comparaison fichier ↔ processus par
  empreintes : `9/9 SAME`, aucune clé en écart. Processus non redémarré.

## 5. Fixture de démonstration staging

- Script ajouté : `packages/database/scripts/seed-staging-demo.mjs` +
  `seed-staging-demo.test.mjs` (6/6 passés), commande
  `pnpm db:seed:staging-demo`. Garde-fous : `PASSNESS_STAGING_FIXTURE=1`,
  `NODE_ENV !== 'production'`, cible `PASSNESS_STAGING_DATABASE_URL` non locale.
- Application staging (`2026-12-19T19:30:36Z`, rejouée à l'identique le
  `19:35:27Z`) :

```text
Staging demo fixture applied: organization=uttily-demo-rental product=871e5685-202c-4a6e-a66a-d9eed17ad923 name="Kayak de démonstration" slug=kayak-demo-staging category=kayak publicationStatus=PUBLISHED photos=4 locations=annecy-centre,lyon-confluence
```

- Décision : produit de démonstration unique partagé entre Annecy et Lyon,
  rattaché à la catégorie commerciale `kayak`, nom neutre « Kayak de
  démonstration » (remplace le renommage transitoire « Kayak Lyon Confluence »,
  incohérent à Annecy) ; publication, photos et prix inchangés ; aucune
  conversion des produits historiques `equipment` en migration ou en production.

### Recherche publique non vide (API staging)

- Lyon `2031-06-02 → 2031-06-04` : `count=1`, `productName="Kayak de
  démonstration"`, `locationName=Passness Lyon Confluence`, `city=Lyon`,
  `price.customerTotalAmountMinor=18190`, `currency=EUR`, règle `split-13-7-v1`.
  Page `/fr/search` : HTTP 200, « 1 offre disponible », 181,90 €.
- Annecy `2031-05-12 → 2031-05-14` : `count=1`, même produit chez « Uttily
  Annecy Centre », 181,90 €.
- Lyon `2031-05-12 → 2031-05-14` : `count=0` (bloc `BOOKING` actif de la
  réservation confirmée du smoke sur `LYON-E2E-001`, comportement attendu).
- Journal migrations Neon staging : 64 ; 1 produit ; 6 réservations `CONFIRMED`.

## 6. Non vérifié / reste

- État compte Cloudflare en ligne (version déployée, cron, secret) : jeton
  Wrangler expiré ; contrôle manuel requis.
- Aucun redémarrage/recréation du conteneur worker : seul le fichier
  `.env.worker` a été aligné sur le processus déjà en cours.
- Aucun test de rollback staging ni nettoyage de la fixture ; PR #94 toujours
  ouverte et non fusionnée.
