# Runbook — Pré-vol staging Passness (alias, webhooks TEST, scheduler, worker, fixture)

**Portée** : staging uniquement — Vercel `passness-staging`, branche Neon staging,
Stripe TEST, Worker Cloudflare `passness-staging-cron`, worker Docker sur `sokar`.
Aucune production, aucune clé LIVE, aucun secret dans les sorties ou les rapports.

À exécuter **avant chaque smoke staging**. Les constats datés du 2026-12-19 sont
la photographie de référence ; les valeurs volatiles (Réponses HTTP, dates
libres, état Neon) doivent être revérifiées à chaque passage.

## 1. État vérifié le 2026-12-19

### 1.1 Alias Vercel staging

| URL | Résultat observé | Statut |
| --- | --- | --- |
| `https://passness-staging.vercel.app/api/auth/ok` | HTTP 200 | Alias à utiliser pour tous les webhooks et contrôles |
| `https://uttily-staging.vercel.app/api/auth/ok` | HTTP 404, en-tête `x-vercel-error: DEPLOYMENT_NOT_FOUND` | Alias hérité **inutilisable** ; ne pas s'y fier |

L'ancien alias `uttily-staging.vercel.app` n'est plus servi (vérifié à
`2026-12-19T19:24Z` et `19:31Z`). Les documents qui le décrivaient comme
« conservé pour compatibilité » sont datés : il ne faut pas l'utiliser comme
cible webhook, URL publique ou base de retour Stripe.

### 1.2 Webhooks Stripe TEST

Contrôle réalisé via l'API Stripe TEST le `2026-12-19T19:31:04Z` (sortie
expurgée, sans secret de signature) :

| Endpoint | URL | Statut | Livemode | Événements abonnés |
| --- | --- | --- | --- | --- |
| `we_1U4rTwBT4FohmAAFCuZKzggW` (platform) | `https://passness-staging.vercel.app/api/webhooks/stripe/platform` | `enabled` | `false` | `payment_intent.succeeded`, `requires_action`, `processing`, `payment_failed`, `canceled`, `charge.refunded`, `refund.created`, `refund.updated`, `refund.failed` |
| `we_1U8lBkBT4FohmAAFGyfuF8Vx` (connect) | `https://passness-staging.vercel.app/api/webhooks/stripe/connect` | `enabled` | `false` | `account.updated` |

- Les URL avaient été corrigées manuellement pendant le smoke du 2026-12-19
  (elles pointaient vers `uttily-staging.vercel.app`, en 404) ; les secrets de
  signature (`whsec_…`) n'ont pas été affichés ni modifiés dans ce lot.
- Les descriptions Stripe contiennent encore l'étiquette historique
  « Uttily staging … » ; c'est purement descriptif, sans effet fonctionnel.
- Commande de contrôle (la clé TEST reste dans l'environnement, jamais dans la
  commande) :

```bash
curl -sS -u "$STRIPE_SECRET_KEY:" "https://api.stripe.com/v1/webhook_endpoints?limit=10" \
  | jq -r '.data[] | [.id, .url, .status, (.livemode|tostring), (.enabled_events|join(","))] | @tsv'
```

Attendu : exactement ces deux endpoints, URL `passness-staging.vercel.app`,
`enabled`, `false`, et aucun autre endpoint TEST pointant vers `uttily-staging`.

### 1.3 Scheduler Cloudflare

- Configuration source (`apps/staging-cron/wrangler.toml`) :
  - nom `passness-staging-cron` ;
  - cron `*/15 * * * *` (laisse la base Neon se mettre en veille) ;
  - variable `CRON_TARGET_URL=https://passness-staging.vercel.app` ;
  - le Worker appelle séquentiellement `/api/cron/expire-holds`,
    `/api/cron/reconcile-payments`, `/api/cron/process-compensations`,
    `/api/cron/process-refund-requests` avec `Authorization: Bearer <CRON_SECRET>`
    (secret Worker identique au `CRON_SECRET` Vercel staging, non affiché).
- Contrôle en ligne possible : `GET https://passness-staging-cron.uttily-staging.workers.dev/health`
  → HTTP 200 `ok` observé le `2026-12-19T19:28:32Z` et `19:31:44Z`. Le
  sous-domaine `workers.dev` conserve le slug de compte historique
  `uttily-staging` ; le nom logique du Worker est bien `passness-staging-cron`.
- Preuve de déploiement consultée localement (journaux Wrangler du
  `2026-11-17T15:37:13Z`) : `Uploaded passness-staging-cron`,
  `env.CRON_TARGET_URL ("https://passness-staging.vercel.app")`,
  `PUT …/scripts/passness-staging-cron/schedules`, URL
  `https://passness-staging-cron.uttily-staging.workers.dev`.
- **Non vérifié en ligne le 2026-12-19** : l'état compte Cloudflare (version
  déployée, déclencheur et valeur du secret) n'a pas pu être relu car le jeton
  OAuth Wrangler local est expiré (`wrangler whoami` → non connecté, session
  non interactive). À contrôler dans le dashboard Cloudflare ou après
  `wrangler login` (`wrangler deployments list --name passness-staging-cron`
  puis onglet Triggers/Settings) avant un smoke qui dépend des crons.
  Ne pas supprimer ni redéployer le Worker à l'aveugle.
- **Constat du 2026-12-19 (20:18–20:31Z)** : `GET /health` du Worker
  `passness-staging-cron` (`passness-staging-cron.uttily-staging.workers.dev`)
  → HTTP 200 `ok` ; l'ancien hôte `uttily-staging-cron.uttily-staging.workers.dev`
  → HTTP 404 `error code: 1042` (Worker absent). Le 200 de `/health` et le 401
  des routes Vercel sans `Authorization` ne prouvent pas l'exécution des crons :
  après le tick `*/15` de `20:30Z`, les 3 brouillons `HELD` échus du 26/08 et
  les 3 paiements `REQUIRES_PAYMENT_METHOD` échus (dont le paiement QA dont
  l'échéance était `20:11:11Z`) n'avaient toujours pas bougé. Détail et `SELECT`
  horodatés dans
  [`pv-scheduler-crons-staging-2026-12-19.md`](../implementation/pv-scheduler-crons-staging-2026-12-19.md).
- **Séquence de contrôle et de correction** (après authentification Cloudflare ;
  aucun secret affiché ni versionné) :

```bash
# Contrôles en lecture seule
pnpm dlx wrangler whoami
pnpm dlx wrangler deployments list --name passness-staging-cron
pnpm dlx wrangler secret list --name passness-staging-cron   # noms uniquement
pnpm dlx wrangler tail passness-staging-cron --format json   # pendant un tick */15

# Si CRON_SECRET est absent ou divergent du projet Vercel passness-staging
pnpm dlx wrangler secret put CRON_SECRET --config apps/staging-cron/wrangler.toml
pnpm dlx wrangler deploy --config apps/staging-cron/wrangler.toml
```

  Équivalent dashboard : Workers & Pages → `passness-staging-cron` → Settings →
  Triggers (cron `*/15 * * * *`), Variables and Secrets (`CRON_TARGET_URL`,
  `CRON_SECRET`), Deployments, puis Workers Logs. Attendu après correction : à
  chaque tick, logs `passness_staging_cron_result` `ok: true` pour les quatre
  chemins, brouillons `HELD` échus expirés et paiements échus réconciliés. Ne
  pas supprimer le Worker, ne pas exécuter les routes sans `Authorization`, ne
  pas forcer d'état en base.
- **Résolution du 2026-12-20 — piège proxy Better Auth** : le scheduler était
  bien déclenché (trigger `*/15`, version Worker `e1ced289-88ba-44e4-a803-952f918f56db`,
  secret `CRON_SECRET` présent et aligné) mais chaque appel recevait
  `401 {"error":"UNAUTHENTICATED"}` **avant** d'atteindre la route :
  `apps/web/src/proxy.ts` (ADR-047) exigeait une session car `/api/cron(.*)`
  manquait dans `PUBLIC_ROUTES` (seul `/api/webhooks/stripe(.*)` y figurait).
  Les routes `/api/cron/*` vérifient déjà `CRON_SECRET` fail-closed. Corrigé
  par `c26c103` sur `staging` (`/api/cron(.*)` ajouté + test
  `apps/web/src/proxy.test.ts`), déployé sur `passness-staging` ; tick
  `00:15:46Z` en `outcome: ok` (4 × 200) et transitions vérifiées en base
  (`pv-scheduler-crons-staging-2026-12-19.md` § 6). **Distinguer les deux 401** :
  `{"error":"UNAUTHENTICATED"}` = proxy (session manquante, `/api/cron(.*)`
  absent de `PUBLIC_ROUTES`) ; `{"error":"Unauthorized"}` = route cron
  (`CRON_SECRET` absent/divergent entre Worker et Vercel). Contrôles utiles :
  `pnpm dlx wrangler tail passness-staging-cron --format json` pendant un tick
  `*/15` (attendu : `outcome: ok`, 4 × `passness_staging_cron_result`
  `status: 200`, `ok: true`), puis `pnpm dlx vercel logs --deployment
  <déploiement>` (lignes `cron_expire_holds` / `cron_reconcile_payments` /
  `cron_process_compensations` / `cron_process_refunds` `outcome: success`), et
  `SELECT` en base staging (`HELD` → `EXPIRED`, `REQUIRES_PAYMENT_METHOD` échu
  → `CANCELLED`).

### 1.4 Environnement réel du worker staging (`sokar`)

> **État courant (vérifié `2026-12-19T21:40:17Z`)** : conteneur recréé le
> `2026-12-19T20:54:03Z` ; PID `947079`, `deploy`, `node dist/index.js`,
> cgroup `docker-2c87e930d466….scope` ; `.env.worker` = **11 clés** (dont
> `PUBLIC_APP_URL=https://passness-staging.vercel.app`,
> `SUPPORT_EMAIL=support@passness.com`), **parité fichier ↔ processus 11/11**
> par empreinte (`file_fingerprint=process_fingerprint=1f37403dc0b6e0ec`),
> `NODE_ENV=production`, `WORKER_INTERVAL_MS=900000`. Preuve E2E : fixture
> `BOOKING_CONFIRMED_MERCHANT` `1306e3a9-…` (clé `fixture:t_4ef4a12a:…`) vers
> le sink `delivered@resend.dev` = `SENT` au 1er essai le `21:39:15Z`
> (`provider_message_id=01a2903e-…`) ; notification `94fbc9eb-…` toujours
> `FAILED` / `MAX_RETRIES_EXCEEDED` (inchangée, ne pas rejouer). Détail :
> `docs/implementation/pv-worker-staging-email-brand-2026-12-19.md`.
>
> Les constats ci-dessous (PID `986524`, 9 clés) décrivent l'**avant**
> recréation et restent utiles pour comprendre la cause.

- Processus observé avant recréation : PID `986524`, utilisateur `deploy` (uid 1001),
  `node dist/index.js`, démarré le `2026-11-18T22:04:49+01:00` (21:04:49Z),
  `cwd=/app`, cgroup
  `docker-a7b515583f1e9a47201dff19d560b2471c8a7cb11452a45ec70d7e1bc93bcfa9.scope`
  (conteneur renommé `passness-worker-staging` d'après l'historique de
  déploiement ; `docker ps/inspect` n'est pas accessible à `deploy` sans mot de
  passe sudo).
- Environnement lu dans `/proc/986524/environ` (clés seulement pour les
  secrets) : au `2026-12-19T20:45:46Z`, 9 des 11 clés de `.env.worker`
  (`DATABASE_URL`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
  `R2_BUCKET_NAME`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`,
  `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID`, `WORKER_INTERVAL_MS`) plus les
  variables d'image Node (`NODE_ENV=production`, `PATH`, `NODE_VERSION`,
  `YARN_VERSION`, `HOME`, `HOSTNAME`, `PWD`). `PUBLIC_APP_URL` et
  `SUPPORT_EMAIL` sont **absentes du processus** (cf. correctif ci-dessous).
- Valeurs non sensibles observées : `NODE_ENV=production`,
  `WORKER_INTERVAL_MS=900000`, `R2_BUCKET_NAME=uttily-staging-documents`
  (bucket historique conservé), `RESEND_FROM_EMAIL=Passness <noreply@passness.com>`.
- **Source réelle de l'environnement** : aucun fichier d'environnement n'est monté
  dans le conteneur (`/app/.env*` absent, aucun bind mount `.env` dans
  `/proc/986524/mountinfo`). Le conteneur a été recréé le 2026-11-18 avec
  `docker run --env-file /home/deploy/worker-staging.env`, fichier temporaire
  généré depuis l'ancien conteneur avec `WORKER_INTERVAL_MS=900000`, puis
  supprimé après le démarrage. Docker a figé cet environnement dans la
  configuration du conteneur : un simple `docker restart` ne relit **pas**
  `.env.worker`.
- Dérive constatée et corrigée le `2026-12-19T19:29:37Z` :
  `/home/deploy/passness-staging-worker/.env.worker` contenait
  `WORKER_INTERVAL_MS=60000` ; il a été passé à `WORKER_INTERVAL_MS=900000`
  (mode 600, sauvegarde `.env.worker.bak-20261219-192937`). Comparaison par
  empreintes : 9/9 variables identiques entre le fichier et le processus
  (`SAME`), aucune clé en écart. Le processus n'a pas été redémarré (il avait
  déjà 900000 en mémoire).
- Pour modifier l'environnement réel : mettre à jour
  `/home/deploy/passness-staging-worker/.env.worker` (mode 600, sauvegarde
  datée), puis **recréer** le conteneur : un `docker restart` ne relit pas le
  fichier. Le script hôte
  `/home/deploy/passness-staging-worker/recreate-worker-staging.py` (racine
  requise : `sudo python3 …`) relit `docker inspect`, réplique `Config` et
  `HostConfig` du conteneur courant (`--user`, `--read-only`, `--tmpfs`,
  `--cap-drop ALL`, `--security-opt no-new-privileges:true`, limites
  mémoire/CPU, `--init`, logs), refuse toute perte de mount/port/variable,
  démarre le nouveau conteneur avec `--env-file .env.worker`, vérifie les clés
  et conserve l'ancien sous `passness-worker-staging-old-<stamp>` pour rollback.
  Ne jamais afficher ni `source` le fichier.
- Contrôle rapide (sans secret) :

```bash
ssh sokar '
  pid=$(pgrep -u deploy -f "^node dist/index\.js$");
  echo "pid=$pid started=$(ps -o lstart= -p "$pid")";
  tr "\0" "\n" < /proc/$pid/environ | grep -E "^(WORKER_INTERVAL_MS|R2_BUCKET_NAME|RESEND_FROM_EMAIL|PUBLIC_APP_URL|SUPPORT_EMAIL|NODE_ENV)=" | sort;
  grep -E "^(WORKER_INTERVAL_MS|R2_BUCKET_NAME|RESEND_FROM_EMAIL|PUBLIC_APP_URL|SUPPORT_EMAIL)=" /home/deploy/passness-staging-worker/.env.worker | sort
'
```

Attendu : `WORKER_INTERVAL_MS=900000` des deux côtés et les 11 clés de
`.env.worker` présentes dans le processus avec empreinte identique
(`parity_same=11/11`), dont `PUBLIC_APP_URL` et `SUPPORT_EMAIL`. Pour la parité
complète, comparer les empreintes SHA-256 clé par clé (sans afficher les
valeurs) ou recréer le conteneur si un doute subsiste. Ne pas se fier au seul
`docker restart`.

#### Correctif 2026-12-19 — variables de marque des emails (`t_4ef4a12a`)

- **Constat** : la notification loueur `BOOKING_CONFIRMED_MERCHANT`
  `94fbc9eb-88d7-4a4e-9371-7de39819029d` a échoué aux 5 essais puis est passée
  `FAILED` (`MAX_RETRIES_EXCEEDED`, `requires_manual_review=true`) le
  2026-12-19 ; cause initiale
  `EmailBrandConfigurationError: PUBLIC_APP_URL est requise pour les emails
  transactionnels en production.` (`packages/core/src/notifications/email-brand.ts`).
  En `NODE_ENV=production`, `getEmailBrandConfig()` exige à la fois
  `PUBLIC_APP_URL` et `SUPPORT_EMAIL` ; tout envoi échoue sinon, puis passe
  `FAILED` au 5e essai (cas historique `977c2843…`). Aucun envoi vers
  `…@example.com` ni vers une adresse réelle n'a été fait ni ne doit être fait.
- **Valeurs staging** : `PUBLIC_APP_URL=https://passness-staging.vercel.app`,
  `SUPPORT_EMAIL=support@passness.com` (cohérent avec
  `RESEND_FROM_EMAIL=Passness <noreply@passness.com>`). `.env.worker` portait
  9 clés ; complété à 11 clés le `2026-12-19T20:45:31Z` (sauvegarde
  `.env.worker.bak-20261219-204531`, mode 600).
- **Parité fichier ↔ processus** : avant recréation (`2026-12-19T20:45:46Z`),
  fichier 11 clés ; processus 9/11 identiques par empreinte SHA-256 (`SAME`),
  `MISSING_IN_PROCESS` = `PUBLIC_APP_URL`, `SUPPORT_EMAIL` ; clé processus
  seule = `NODE_ENV=production` (image). **Recréation réalisée par
  l'opérateur root le `2026-12-19T20:54:03Z`** (le compte `deploy` n'a pas
  accès au socket Docker et aucun `SUDO_PASSWORD` n'est défini dans le
  profil ; `recreate-worker-staging.py` doit être lancé en root). Après
  recréation (`2026-12-19T21:29:25Z` et `21:40:17Z`) : `file_keys_count=11`,
  `process_app_keys_count=11`, `parity_same=11/11`,
  `file_fingerprint=process_fingerprint=1f37403dc0b6e0ec`, `NODE_ENV=production`
  (image). Contrôle : `/home/deploy/passness-staging-worker/parity_check.py <pid>`.
- **Preuve fonctionnelle sans envoi** :
  `pnpm --filter @passness/core exec vitest run src/notifications/email-brand.test.ts`
  → 4/4 tests OK ; contrôle isolé `tsx` en `NODE_ENV=production` avec les deux
  valeurs → `{ publicAppUrl: "https://passness-staging.vercel.app",
  supportEmail: "support@passness.com" }`, layout avec `href` attendu et
  `mailto:support@passness.com` ; sans les deux clés → erreurs exactes
  `PUBLIC_APP_URL…` / `SUPPORT_EMAIL…`. Détail :
  `docs/implementation/pv-worker-staging-email-brand-2026-12-19.md`.
- **Preuve de bout en bout (sink interne uniquement)** : fixture
  `notifications.id=1306e3a9-fa1d-49ed-bf1d-c6ffd80a1507`,
  `BOOKING_CONFIRMED_MERCHANT`, `recipient=delivered@resend.dev`,
  `idempotency_key=fixture:t_4ef4a12a:booking-confirmed-merchant:sink:v1`
  (booking smoke `27f4d030…`), insérée le `21:31:45Z` → traitée par le cycle
  worker du `21:39:15Z` : `SENT`, `attempt_count=1`,
  `provider_message_id=01a2903e-a7a0-76a1-99ab-5bf156bc202a`. Aucun envoi vers
  `example.com` ni vers une adresse réelle ; `94fbc9eb…` et `977c2843…` restent
  `FAILED` et **ne doivent pas être rejouées** (`requires_manual_review=true`).
  Nettoyage : supprimer la fixture `1306e3a9-…` (préfixe
  `fixture:t_4ef4a12a:`) avec les artefacts staging.
- **Constat annexe** : les notifications `BOOKING_CONFIRMED_MERCHANT` créées
  par le scénario Playwright `t_97fb403d` (`21:07–21:23Z`) vers
  `…@example.com` sont `FAILED` au 1er essai en `INVALID_REQUEST` (refus
  déterministe 422/400 de Resend) : preuve supplémentaire que le rendu et
  `getEmailBrandConfig()` passent dans le worker recréé (le destinataire
  `example.com` est refusé par le fournisseur, sans livraison).

### 1.5 Fixture de démonstration staging

Décision du 2026-12-19 : le produit de démonstration staging est un produit
unique partagé par les lieux `annecy-centre` et `lyon-confluence`. Son ancienne
catégorie `equipment` est un fallback historique exclu des slugs commerciaux :
la recherche publique ne pouvait renvoyer aucune offre. La correction durable
est portée par un script de fixture dédié, idempotent et fail-closed :

- `packages/database/scripts/seed-staging-demo.mjs`, exposé par
  `pnpm db:seed:staging-demo` ;
- garde-fous : `PASSNESS_STAGING_FIXTURE=1`, `NODE_ENV !== 'production'`,
  variable cible dédiée `PASSNESS_STAGING_DATABASE_URL` refusant toute base
  locale ; aucune valeur de secret en argument ;
- effet : cible l'organisation `uttily-demo-rental` et le produit
  `public_id=871e5685-202c-4a6e-a66a-d9eed17ad923`, le rattache à la catégorie
  commerciale active `kayak`, le nomme « Kayak de démonstration »
  (`slug=kayak-demo-staging`), sans modifier `publication_status`, les photos
  ni les prix ; échoue si le produit n'est pas `PUBLISHED` avec au moins 3
  photos `AVAILABLE` ou si le résultat ne cible pas `kayak`.
- Aucune migration SQL ni conversion des produits historiques `equipment` en
  production : le seed local `seed-local.mjs` utilise déjà `kayak`. La
  correction ne s'applique qu'à la fixture staging via le script.

Application observée le `2026-12-19T19:30:36Z` sur la branche Neon staging
(rejouée à l'identique le `19:35:27Z`, idempotente) :

- organisation `uttily-demo-rental` ;
- produit `871e5685-202c-4a6e-a66a-d9eed17ad923` → « Kayak de démonstration »,
  `slug=kayak-demo-staging`, catégorie `kayak`, `PUBLISHED`, 4 photos
  `AVAILABLE` ;
- variante `Standard` (public `dc3f54d5-bdc2-4cee-abd7-01b01ebec594`), plans
  `DAILY` 8 500 c EUR actifs à Annecy et Lyon ;
- exemplaires `DEMO-KAYAK-001` (Annecy) et `LYON-E2E-001` (Lyon) ;
- destinations actives `lyon` (`e25dc3a4-3521-42b5-ba2c-7978ab24e4dd`) et
  `uttily-demo-annecy` (`00b95a61-a457-4585-a3a5-e5dc4258d9e7`).

Preuve de recherche publique (API staging, `2026-12-19T19:31Z`) :

- Lyon, `2031-06-02 → 2031-06-04` : 1 offre, « Kayak de démonstration » chez
  « Passness Lyon Confluence », 181,90 € TTC (base 170,00 € + frais client
  11,90 €, règle `split-13-7-v1`, 2 jours) ; page `/fr/search` → « 1 offre
  disponible ».
- Annecy, `2031-05-12 → 2031-05-14` : 1 offre, même produit chez « Uttily Annecy
  Centre », 181,90 € TTC.
- Lyon, `2031-05-12 → 2031-05-14` : 0 offre attendu (la réservation `CONFIRMED`
  du smoke du 2026-12-19 bloque `LYON-E2E-001` du 12 au 13 mai 2031 avec
  buffers) — ce n'est pas une régression de la fixture. Choisir des dates
  libres pour le smoke.

Commande de contrôle :

```bash
NODE_ENV=test PASSNESS_STAGING_FIXTURE=1 \
PASSNESS_STAGING_DATABASE_URL="$STAGING_DATABASE_URL" \
pnpm db:seed:staging-demo

curl -sS "https://passness-staging.vercel.app/api/public/search?locale=fr&destinationPublicId=e25dc3a4-3521-42b5-ba2c-7978ab24e4dd&intent=DAY_RANGE&startDate=2031-06-02&endDateExclusive=2031-06-04" \
  | jq -r '{count:(.items|length), first:(.items[0]|{productName,locationName,city,price})}'
```

Attendu : `Staging demo fixture applied: … category=kayak publicationStatus=PUBLISHED photos=4 locations=annecy-centre,lyon-confluence`,
puis `count: 1` avec `price.customerTotalAmountMinor: 18190`.

### 1.6 Nettoyage des artefacts de smoke et rollback staging

- Les artefacts créés par les smokes (compte synthétique, brouillons,
  réservations, chaîne documents/outbox/notifications, fixture Lyon) ne sont
  **pas supprimés** sans checkpoint vérifié et validation explicite de Hamza.
  La procédure fail-closed, le script et la liste des IDs sont dans
  [`staging-smoke-cleanup.md`](staging-smoke-cleanup.md) ; commande
  `pnpm db:cleanup:staging-smoke` (dry-run par défaut, `--apply` après
  checkpoint). **Nettoyage réel staging Tier 1 + R2 exécuté le 2026-12-20**
  après checkpoint vérifié et GO explicite de Hamza (PV §2.5) ; Tier 2 non
  exécuté ; toute nouvelle suppression exige checkpoint vérifié et validation
  explicite.
- Le rollback staging (Web Vercel, worker `sokar`, Better Auth → Clerk,
  restauration Neon = dépendance provider) est décrit dans
  [`staging-rollback.md`](staging-rollback.md) ; il est documenté mais **non
  exercé** à ce jour.

## 2. Checklist avant chaque smoke

1. **Alias Web** : `curl -sS -o /dev/null -w "%{http_code}\n" https://passness-staging.vercel.app/api/auth/ok`
   → `200`. Vérifier que le déploiement servi correspond au SHA attendu
   (dashboard Vercel ou PV de déploiement) ; ne jamais cibler `uttily-staging`.
2. **Webhooks Stripe TEST** : lancer la commande §1.2 ; les deux endpoints
   doivent être `enabled`, `livemode=false`, et pointer sur
   `https://passness-staging.vercel.app/api/webhooks/stripe/{platform,connect}`.
   Si un événement reste `pending_webhooks=1`, corriger l'URL TEST, puis rejouer
   via `stripe events resend <evt_id>` (idempotence applicative).
3. **Scheduler Cloudflare** : `curl -sS https://passness-staging-cron.uttily-staging.workers.dev/health`
   → `ok`. Si le jeton Wrangler est valide, vérifier en plus le nom, le cron
   `*/15 * * * *`, `CRON_TARGET_URL=https://passness-staging.vercel.app` et la
   présence de `CRON_SECRET` ; sinon noter explicitement « scheduler non
   vérifié en ligne » dans le PV du smoke.
4. **Worker** : lancer le contrôle §1.4 ; exiger `WORKER_INTERVAL_MS=900000`
   et les 11 clés (dont `PUBLIC_APP_URL` et `SUPPORT_EMAIL`) dans le processus
   **et** dans `.env.worker`, avec parité d'empreintes 11/11. Se souvenir
   qu'une modification de fichier n'agit qu'après recréation du conteneur
   (`recreate-worker-staging.py`, racine requise) ; `docker restart` ne suffit
   pas.
5. **Fixture de démonstration** : lancer §1.5 (idempotent) puis la recherche
   publique sur des dates libres à Lyon et Annecy ; exiger au moins 1 offre
   avec catégorie `kayak` (jamais `equipment`).
6. **Base** : `SELECT count(*) FROM drizzle.__drizzle_migrations` sur la
   branche staging = 64 au 2026-12-19 ; doit correspondre aux migrations du SHA
   déployé. Vérifier qu'aucune donnée de production n'est utilisée.
7. **Artefacts de smoke** : après chaque smoke, relever les IDs créés (compte,
   brouillons, réservations, paiements) et les nettoyer uniquement via
   [`staging-smoke-cleanup.md`](staging-smoke-cleanup.md) (dry-run, checkpoint
   vérifié, validation Hamza). Ne jamais supprimer à la main.

## 3. Interdits

- Aucune modification de production, aucun paiement LIVE, aucune clé LIVE.
- Aucun secret (clé Stripe, secret webhook, `DATABASE_URL`, `CRON_SECRET`,
  credentials R2/Resend/Cloudflare) dans un fichier versionné, une carte ou un
  rapport.
- Ne pas fusionner la PR #94 dans le cadre de ce runbook.
- Ne pas convertir en masse les produits historiques `equipment` : seule la
  fixture staging passe par `seed-staging-demo.mjs`.

## 4. Prérequis production — worker (à remonter à Hamza, aucune action prod ici)

- Le worker de production tourne en `NODE_ENV=production` : son environnement
  (conteneur/hôte de production, distinct des variables Vercel du Web) doit
  contenir `PUBLIC_APP_URL` (URL HTTPS publique de production) et
  `SUPPORT_EMAIL` (adresse support de marque) **avant le cutover**, en plus des
  clés fournisseur. Sans elles, `getEmailBrandConfig()` lève une
  `EmailBrandConfigurationError` et chaque notification loueur échoue puis passe
  `FAILED` / `MAX_RETRIES_EXCEEDED` après 5 essais (même défaut qu'en staging le
  2026-12-19 ; les deux variables figurent aussi dans
  `REQUIRED_LIVE_VARIABLES` de
  `packages/core/src/live-readiness/live-config.ts`).
- Vérification attendue côté prod (par l'opérateur habilité, sans afficher les
  valeurs) : présence des deux noms de clés dans l'environnement du processus
  worker, forme HTTPS publique pour `PUBLIC_APP_URL`, adresse valide pour
  `SUPPORT_EMAIL`, parité fichier ↔ processus par empreinte, et un contrôle de
  rendu sans envoi externe (`getEmailBrandConfig` + `renderEmailLayout`). Ne pas
  réutiliser telles quelles les valeurs staging ; ne pas toucher la production
  depuis ce runbook.
