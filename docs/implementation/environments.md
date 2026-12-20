# Environnements — Passness

Trois environnements séparés : **local**, **staging** et **production**.
Aucun secret n'est versionné. Les variables sont fournies via `.env` en local
et via le fournisseur d'hébergement (Vercel / Neon) pour staging et production.

## Local

- Runtime : Node.js 24 LTS (voir `.nvmrc`).
- Package manager : pnpm (voir `package.json`).
- `pnpm dev` démarre uniquement Next.js et suppose que la base locale est déjà
  disponible et à jour ; il n'applique aucune migration. Pour les routes qui
  lisent ou modifient PostgreSQL, le workflow recommandé est `pnpm dev:full`.
- Workflow canonique : `pnpm dev:full` démarre le service `postgres` de Docker
  Compose avec le fichier `docker-compose.yml` racine, attend que le healthcheck
  `pg_isready` confirme que PostgreSQL est prêt, applique automatiquement les
  migrations, puis démarre Next.js et le worker local. PostgreSQL est publié
  uniquement sur `127.0.0.1:5432`, jamais sur toutes les interfaces réseau.
  - `pnpm dev:full -- --no-worker` démarre le parcours Web + PostgreSQL sans
    worker.
  - `pnpm db:seed` applique explicitement la fixture locale/dev-only
    idempotente ; `pnpm dev:full -- --seed` l'exécute après les migrations et
    avant Web/worker. La combinaison `--seed --no-worker` est également
    acceptée. Ces deux chemins fournissent `PASSNESS_LOCAL_DEV=1` au script de
    seed ; toute autre valeur, ou `NODE_ENV=production`, est refusée avant la
    connexion PostgreSQL.
  - Le seed ne crée aucun utilisateur Clerk, compte/provider réel, paiement,
    réservation ou appel réseau externe. Il prépare les données de
    démonstration `lyon-dev` et `annecy-dev` avec le produit `kayak-dev`, un
    lieu et un exemplaire par destination (`lyon-shop-dev` /
    `annecy-shop-dev`). Le produit reste en brouillon, sans photo R2 fictive et
    sans supprimer de ligne. La publication publique nécessite ensuite trois
    photos réelles uploadées via l'interface ; R2 est neutralisé dans le
    workflow local.
  - `pnpm db:seed:preview` est un parcours local distinct, explicitement marqué
    par `PASSNESS_LOCAL_PREVIEW=1`. Il réutilise la fixture locale, ajoute trois
    métadonnées photo synthétiques et publie `kayak-dev` pour tester le rendu
    d'une offre publique. Aucun objet R2 n'est créé ; cette commande est
    refusée hors développement local et ne doit pas être utilisée avec staging
    ou production. Rejouer `pnpm db:seed` remet le produit en brouillon.
  - La CI des parcours navigateur n'utilise pas cette fixture brouillon : elle
    appelle `pnpm db:seed:browser` avec `CI` et `PASSNESS_BROWSER_E2E=1`. Cette
    commande ajoute dans la base éphémère du job uniquement trois métadonnées
    photo synthétiques pour publier l'offre de test public ; elle est refusée
    hors CI et ne doit jamais servir à préparer des données locales ou réelles.
  - `Ctrl+C` arrête Web et le worker proprement ; PostgreSQL reste actif et
    n'est jamais arrêté ou supprimé automatiquement. La garantie d'arrêt complet
    des descendants est validée et supportée sur macOS/Linux (POSIX) : toutes les
    commandes orchestrées de pré-démarrage, ainsi que Web et worker, y sont
    lancées dans des groupes de processus afin d'inclure leurs descendants. Sous
    Windows, le workflow peut démarrer, mais la terminaison des descendants n'est
    pas garantie tant qu'une stratégie Job Objects n'est pas implémentée.
  - Une interruption pendant l'inspection Docker, la détection Compose, le
    démarrage Compose, le healthcheck `pg_isready` ou les migrations termine
    l'étape en cours, retourne le code 0 et ne lance pas l'étape suivante.
- Garde-fous de base : toute valeur existante de `DATABASE_URL` ou
  `DATABASE_DIRECT_URL` qui n'est pas locale est refusée sans être affichée.
  Les processus enfants reçoivent ensuite les URLs locales fixes, afin que
  `.env.local` ne puisse pas détourner ce workflow vers une base distante.
- Garde-fous Docker : le CLI Docker et l'inspection réussie du contexte
  réellement actif ainsi que de son endpoint local sont requis avant `compose
  up`, sans afficher ces valeurs. Si le CLI Docker est absent ou si l'inspection
  échoue, `dev:full` échoue fail-closed avant toute commande `docker-compose`.
  Tout moteur distant (`tcp:`, `ssh:`, `http:` ou `https:`) est refusé
  fail-closed. Une fois validé, l'endpoint local inspecté est conservé uniquement
  en mémoire et verrouillé pour chaque commande Compose : le plugin reçoit
  `docker compose ...` avec `DOCKER_HOST=<endpoint-local-inspecté>` et
  `DOCKER_CONTEXT` retiré ; le fallback standalone reçoit le même
  `DOCKER_HOST=<endpoint-local-inspecté>` et `DOCKER_CONTEXT` retiré. Le nom du
  contexte sert uniquement à sélectionner et inspecter le moteur avant
  l'exécution ; il ne pilote jamais Compose après validation. La détection essaie
  `docker compose`, puis `docker-compose` si le plugin est absent ; ce fallback
  standalone est uniquement celui du plugin et n'est permis qu'après validation
  du contexte et de son endpoint local. Un changement ultérieur de la définition
  du contexte ne peut donc pas rediriger Compose. Seuls les contextes `default`,
  `colima`, `desktop-linux` ou `docker-desktop` sont autorisés ; aucun démarrage
  ou arrêt automatique de Colima n'est effectué.
- Cloisonnement Docker : chaque commande `docker`/Compose, y compris
  l'inspection du contexte et `pg_isready`, reçoit un environnement filtré limité
  à `PATH` et aux variables Docker/Compose autorisées. Les secrets applicatifs
  (`DATABASE_URL`, clés Stripe, R2, Resend, Clerk, `CRON_SECRET`, etc.) ne sont
  jamais transmis à ces processus enfants.
- Protection Stripe locale : `dev:full` refuse toute clé Stripe non-TEST,
  accepte `undefined` et la chaîne vide comme absence, force
  `STRIPE_ENVIRONMENT=TEST` et `PAYMENTS_LIVE_ENABLED=false`, puis transmet
  explicitement une clé TEST validée ou une chaîne vide pour chaque clé Stripe
  aux processus enfants. Toute clé Stripe LIVE Web est donc désactivée, y
  compris une valeur chargée depuis `.env.local`. Pour effectuer de vrais
  appels Stripe TEST, utiliser un environnement séparé dédié ; `dev:full` ne
  doit jamais être utilisé pour des appels Stripe LIVE.
- Protection Clerk et webhooks : `pnpm dev:full` exige que
  `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` et `CLERK_SECRET_KEY` soient exportées
  avec de vraies clés Clerk TEST valides. Les clés doivent avoir exactement les
  préfixes `pk_test_` et `sk_test_`, suivis d'un suffixe suffisamment long en
  caractères base64url attendus. Les valeurs absentes, vides, trop courtes ou
  LIVE sont refusées sans être affichées avant Docker et les migrations ; aucun
  placeholder n'est utilisé. Sans ces clés TEST réelles, seules les validations
  statiques passent et le Web ne démarre pas : aucune route, publique ou
  authentifiée, n'est promise avec des placeholders. Les clés TEST validées
  sont transmises aux processus enfants. Les secrets `CLERK_WEBHOOK_SECRET`,
  `STRIPE_PLATFORM_WEBHOOK_SECRET` et `STRIPE_CONNECT_WEBHOOK_SECRET` sont
  explicitement transmis comme chaînes vides. `CRON_SECRET` est fixé à
  `dev-cron-secret-local`, sans reprendre une valeur héritée.
- Isolation de la recherche publique et des origins : `dev:full` injecte
  `PUBLIC_SEARCH_CURSOR_SECRET=passness-local-dev-public-search-cursor-v1`, une
  valeur dev/test fixe, non sensible et interdite en staging/production. Il
  force aussi `ALLOWED_ORIGINS` à la chaîne vide dans l'environnement enfant.
  Ces variables sont toujours présentes dans l'environnement transmis, afin
  qu'aucune valeur héritée ni valeur de `apps/web/.env.local` ne puisse les
  réintroduire.
- Worker local : providers exclusivement fake en mémoire et déterministes ;
  les variables de credentials R2/Resend héritées sont neutralisées par des
  chaînes vides dans l'environnement enfant, afin que Next.js ne puisse pas les
  recharger depuis `apps/web/.env.local`. Le worker fake et le Web local ne
  reçoivent aucun credential R2/Resend effectif et ne font aucun appel à ces
  fournisseurs réels.
- `pnpm dev:full` sans `--seed` migre uniquement la base et ne crée aucune
  donnée métier. Le seed est fourni séparément via `pnpm db:seed` ou l'option
  explicite `pnpm dev:full -- --seed` ; il est local/dev-only et idempotent.
  Le script est fail-closed : `PASSNESS_LOCAL_DEV` doit être exactement `1` et
  `NODE_ENV` ne doit pas être `production`, avec un refus avant toute connexion
  et des erreurs qui ne révèlent ni URL ni variable sensible. Il n'utilise ni
  Clerk ni provider réel et n'effectue aucun appel réseau externe.
- Sans CLI Docker, contexte local inspectable ou daemon Docker/Colima,
  `dev:full` échoue proprement. `lint`, `typecheck`, `test` et `build` restent
  fonctionnels sans Docker. `pnpm test` désigne la boucle rapide sans
  PostgreSQL, E2E ni reproductibilité PDF ; `pnpm check:fast` ajoute les
  garde-fous locaux et le typecheck. `pnpm test:postgres` exige PostgreSQL
  local joignable et exécute les suites Database sans parallélisme entre
  fichiers, afin d'éviter la contention entre bases de test. La validation
  exhaustive combine `pnpm test:full` avec les suites spécialisées
  `pnpm --filter @passness/web test:browser`, `pnpm test:recovery` et
  `pnpm --filter @passness/worker smoke:verify`, ainsi que la matrice CI.
- Le fichier `.env` racine reste destiné aux commandes locales exécutées hors
  orchestration. Pour `dev:full`, les valeurs de l'environnement enfant sont
  imposées par le workflow, indépendamment de ces fichiers, notamment les URLs
  PostgreSQL locales, le curseur public dev/test et `ALLOWED_ORIGINS` neutralisé.

## Staging

- Web : projet Vercel `passness-staging`; l'alias `https://passness-staging.vercel.app`
  est attaché à la branche `staging`. L'ancien alias `uttily-staging.vercel.app`
  renvoie HTTP 404 `DEPLOYMENT_NOT_FOUND` (vérifié le 2026-12-19) et ne doit
  plus être utilisé. Le domaine public `passness.com` sert encore le déploiement
  de `main` avec l'ancien titre; voir
  [`passness-rename-migration.md`](../operations/passness-rename-migration.md) et
  le [runbook pré-vol staging](../operations/staging-preflight.md).
- Base : Neon (branche de staging), région européenne.
- Documents : bucket Cloudflare R2 privé `uttily-staging-documents`,
  juridiction européenne ; l'endpoint régional est dérivé par l'adaptateur et
  n'est pas une variable configurable librement.
- Photos produit : bucket Cloudflare R2 privé dédié, configuré par
  `R2_PHOTOS_BUCKET_NAME` ; aucune URL R2 n'est exposée au navigateur, les
  lectures passent par les routes applicatives contrôlées.
- Emails : Resend TEST/staging ; l'environnement worker observé le 2026-12-19
  porte `RESEND_FROM_EMAIL=Passness <noreply@passness.com>` et le smoke a livré
  vers le sink `delivered@resend.dev`. Le domaine `sokar.tech` mentionné dans
  les rapports antérieurs n'est plus la valeur observée du worker ; aucun
  domaine n'a été modifié dans ce lot.
- Worker : conteneur `passness-worker-staging` isolé sur l'hôte staging existant,
  avec credentials R2/Resend hors dépôt et droits minimaux. `WORKER_INTERVAL_MS=900000`
  dans `.env.worker` (réconcilié le 2026-12-19) et dans le processus en cours ;
  l'environnement du conteneur est figé à sa création depuis un fichier
  temporaire supprimé, donc une modification de `.env.worker` exige de recréer
  le conteneur. `.env.worker` doit contenir les 11 clés dont les variables de
  marque `PUBLIC_APP_URL=https://passness-staging.vercel.app` et
  `SUPPORT_EMAIL=support@passness.com`, requises par `getEmailBrandConfig()` en
  `NODE_ENV=production` (ajoutées le 2026-12-19, sauvegarde
  `.env.worker.bak-20261219-204531` ; conteneur recréé le `2026-12-19T20:54:03Z`,
  parité fichier ↔ processus vérifiée **11/11** par empreinte et fixture
  `BOOKING_CONFIRMED_MERCHANT` → `delivered@resend.dev` `SENT` au 1er essai le
  `21:39:15Z` — voir
  [`pv-worker-staging-email-brand-2026-12-19.md`](pv-worker-staging-email-brand-2026-12-19.md)).
  Voir le [runbook pré-vol staging](../operations/staging-preflight.md).
- Scheduler : toutes les 15 minutes (`*/15 * * * *`, pour laisser la base Neon se mettre en veille), la configuration source définit `passness-staging-cron` et cible
  `https://passness-staging.vercel.app`. Le déploiement du 2026-11-17T15:37Z est
  attesté par les journaux Wrangler locaux et `/health` répond HTTP 200 sur
  `passness-staging-cron.uttily-staging.workers.dev` (vérifié 2026-12-19).
  L'état compte Cloudflare (version, cron, secret) reste à confirmer en ligne
  (jeton Wrangler expiré le 2026-12-19) avant un smoke qui dépend du scheduler.
  Ne pas supprimer l'ancien Worker avant ce contrôle. Les Cron Jobs Vercel
  restent désactivés pour le plan Hobby.
- Variables : configurées dans le projet Vercel et Neon.
- Aucune donnée de production.
- Fixture de démonstration staging : produit unique `871e5685-202c-4a6e-a66a-d9eed17ad923`
  « Kayak de démonstration » (`kayak-demo-staging`), catégorie commerciale
  `kayak`, publié à Annecy Centre et Lyon Confluence. Corrigé le 2026-12-19 via
  `pnpm db:seed:staging-demo` (script fail-closed, sans conversion des produits
  historiques `equipment`).
- Nettoyage des artefacts de smoke : procédure fail-closed
  [`staging-smoke-cleanup.md`](../operations/staging-smoke-cleanup.md) et script
  `pnpm db:cleanup:staging-smoke` (dry-run par défaut, `--apply` après
  checkpoint vérifié et validation Hamza ; aucune suppression exécutée au
  2026-12-19 ; **nettoyage réel staging Tier 1 + R2 exécuté le 2026-12-20**
  après checkpoint vérifié et GO Hamza, PV §2.5, Tier 2 non exécuté). Rollback
  staging (Vercel, worker, Better Auth → Clerk, Neon
  provider) : [`staging-rollback.md`](../operations/staging-rollback.md),
  documenté et non exercé.
- Le premier smoke test connecté R2/Resend/worker est consigné dans
  `docs/implementation/g8a-staging-r2-resend-worker-smoke-test.md`.
- Le smoke test authentifié Web complet et les preuves de rollback sont consignés
  dans `docs/implementation/g8a-web-staging-deployment.md`.

## Production

- Web : Vercel, team `passness`, projet `passness-staging` (Root `apps/web`,
  branche de production `main`), plan **Hobby** (ADR-048). Domaine
  `passness.com` aliasé sur le dernier déploiement Production promu. Déploiement
  en service depuis S3 (2026-12-20) : `dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1`
  (`passness-staging-c6iwz0yvb-passness.vercel.app`), créé `13:40:42Z`,
  `READY`, code `main@9af4e3cf` — redéploiement de `dpl_B1Qq…` (même SHA) pour
  prise en compte de l'environnement. Détail et preuves :
  [`pv-prod-scheduler-env-2026-12-20.md`](../operations/pv-prod-scheduler-env-2026-12-20.md).
- Base : Neon (branche principale), région européenne. Runtime via
  `DATABASE_URL` (pooler), migrations via `DATABASE_DIRECT_URL` (direct).
- Documents : bucket Cloudflare R2 privé `passness-production-documents`,
  juridiction `eu` (`location EEUR`, créé `2026-12-20T13:40:14Z`), configuré par
  `R2_BUCKET_NAME` en Production ; **3 objets (653 238 o)** déposés par le premier cycle
  du worker le `2026-12-20` à `15:22:30.648Z–15:22:31.671Z` (`ListObjectsV2`) — preuve :
  [`pv-prod-worker-2026-12-20.md`](../operations/pv-prod-worker-2026-12-20.md).
  Photos produit : `R2_PHOTOS_BUCKET_NAME`.
- Scheduler : Worker Cloudflare `passness-production-cron`
  (`apps/production-cron`), trigger `*/15 * * * *`, cible `https://passness.com`,
  `CRON_SECRET` aligné sur l'environnement Vercel Production (roté le
  `2026-12-20T13:40:25Z`, secret posé sur le Worker `13:43Z`). Les crons Vercel
  sont désactivés pour le plan Hobby (cf. § Crons applicatifs ci-dessous). Preuve
  du premier tick `*/15` réel (`2026-12-20T14:00:23Z`, `outcome: ok`, 4 × 200,
  transitions vérifiées en base) :
  [`pv-prod-scheduler-env-2026-12-20.md`](../operations/pv-prod-scheduler-env-2026-12-20.md).
- Worker : conteneur Docker `passness-production-worker` **en service sur `sokar`**
  depuis le `2026-12-20T15:22:27Z` — image `passness-worker:prod-9af4e3cf`
  (`sha256:c919f349…2aa15`, `Dockerfile.worker --target production`, `main@9af4e3cf`),
  durci (UID 1001, read-only, cap-drop ALL, no-new-privileges, 512 Mo, 1 CPU, init,
  logs json-file 10m×3), 11 clés dans
  `/home/deploy/passness-production-worker/.env.worker` (mode 600 `deploy:deploy`,
  parité fichier ↔ processus vérifiée 11/11 par empreinte `4a8801bc413b30f3`),
  `WORKER_INTERVAL_MS=900000`, `NODE_ENV=production` (image). Premier cycle prouvé
  (`15:22:28Z–15:22:32Z`) : `BOOKING_CONFIRMED` traité, 3 documents PDF (`documents` 3,
  653 238 o) déposés dans `passness-production-documents`, `SEND_EMAIL` →
  `EMAIL_SEND_FAILED` attendu vers l'adresse de test non routable `@example.com`
  (`notification_deliveries` 1 `FAILED`, `outbox_events` `FAILED` `attempt_count=2`,
  aucune `notification`, aucun e-mail client réel). Recréation obligatoire après
  changement d'env ; contrôles root uniquement (`deploy` n'a pas le socket Docker).
  Preuve : [`pv-prod-worker-2026-12-20.md`](../operations/pv-prod-worker-2026-12-20.md).
  L'environnement du worker (distinct des variables Web Vercel) doit inclure
  `PUBLIC_APP_URL` et `SUPPORT_EMAIL` : sinon les emails transactionnels échouent en
  `NODE_ENV=production` (`getEmailBrandConfig()`, puis `FAILED` /
  `MAX_RETRIES_EXCEEDED`). Le worker staging reste `passness-worker-staging`
  (voir § Staging).
- Variables Vercel Production complétées le `2026-12-20T13:40Z` (noms/types et
  horodatages vérifiés, aucune valeur affichée) : `CRON_SECRET` (`sensitive`,
  roté), `R2_BUCKET_NAME` et `AUTH_EMAIL_FROM` (Config, type API `encrypted`),
  `STRIPE_ENVIRONMENT=TEST` et `PAYMENTS_LIVE_ENABLED=false` réécrits
  explicitement (`sensitive`) avant le redéploiement. `SUPPORT_EMAIL`,
  `INVITATION_SECRET`, `DATABASE_DIRECT_URL` posés le `2026-12-20T12:46Z`.
  `STRIPE_ENVIRONMENT=TEST` / `PAYMENTS_LIVE_ENABLED=false` restent la règle
  jusqu'aux prérequis opérationnels `OPS-004`/`PARTNER-002` et au GO produit
  (`FIN-002` est approuvé, réconcilié le 2026-12-20 ; checklist :
  [`stripe-live-dossier-2026-12-20.md`](../operations/stripe-live-dossier-2026-12-20.md)).
- Rollback Vercel : cible = déploiement Production immédiatement précédent
  (`dpl_B1Qq…`), limite plan Hobby (un seul déploiement en arrière ; `dpl_H2ZF1…`
  n'est plus atteignable par ce mécanisme). **Exercé le 2026-12-20**
  (`14:29:56Z` → `14:30:16Z`, aller-retour entre `dpl_2tUh…` et `dpl_B1Qq…`, même
  SHA `9af4e3cf`, alias `passness.com` et HTTP 200 vérifiés, `autoAssignCustomDomains`
  remis à `true`) — preuves dans
  [`pv-prod-recovery-2026-12-20.md`](../operations/pv-prod-recovery-2026-12-20.md).
  Procédure de reprise production (rollback Vercel, Neon PITR, export CSV Clerk) :
  [`prod-recovery-procedure.md`](../operations/prod-recovery-procedure.md). Neon PITR
  **documenté, non exercé** — décision Hamza du 2026-12-20 16:50 CET : `passness-production`
  reste sur **Neon Free** (pas de passage Neon Launch, pas d'exercice PITR ; rétention limitée,
  RPO non garanti, à réévaluer avant lancement commercial, ADR-050). Export CSV Clerk **fait le
  2026-12-20** par l'opérateur (3 comptes, fichier hors dépôt mode 600, sha256
  `6ee0c573bb1963c1…`, PII jamais affichée), conservé jusqu'à clôture de la fenêtre de retour
  arrière ; variables Clerk et `users.legacy_clerk_id` toujours en place. Détail :
  [`pv-prod-recovery-2026-12-20.md`](../operations/pv-prod-recovery-2026-12-20.md) § 8.
- Aucune modification manuelle de la base ; migrations versionnées uniquement.

## Variables d'environnement attendues

| Variable | Local | Staging / Production | Remarque |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | `production` | |
| `NEXT_PUBLIC_APP_NAME` | `Passness` | `Passness` | |
| `DATABASE_URL` | `postgresql://...` | fournie par Neon (endpoint **pooled**, hostname avec `-pooler`) | PostgreSQL + PostGIS. Connexion runtime distant : application Web et worker. Les tests unitaires n'utilisent aucune base. Les tests d'intégration PostgreSQL destructifs utilisent uniquement PostgreSQL local (garde-fou `assertLocalhost`). |
| `DATABASE_DIRECT_URL` | `postgresql://...` (peut être identique à `DATABASE_URL` en local) | fournie par Neon (endpoint **direct**, hostname **sans** `-pooler`) | Réservée aux migrations Drizzle Kit et opérations administratives explicites. Jamais utilisée par le runtime. |
| `PUBLIC_APP_URL` | `http://localhost:3000` | URL HTTPS publique du déploiement | Origine absolue sans chemin, query ni fragment ; utilisée pour le retour Stripe. Le serveur refuse une valeur locale ou HTTP en environnement de production. |
| `SUPPORT_EMAIL` | `support@passness.com` | Adresse support du déploiement | Affichée dans le pied de page des emails transactionnels ; obligatoire en production. |
| `STRIPE_ENVIRONMENT` | `TEST` | `TEST` pour staging, `LIVE` uniquement après ADR-010, dossier Stripe LIVE et GO produit | Valeur explicite ; aucun défaut silencieux en production. |
| `PAYMENTS_LIVE_ENABLED` | `false` | `false` tant que les prérequis opérationnels LIVE et le GO produit ne sont pas acquis | Le serveur refuse `LIVE` sans `true`. |
| Frais marketplace | `split-13-7-v1` | `split-13-7-v1` (`FIN-002` approuvé le 2026-09-04, réconcilié le 2026-12-20) | Règle serveur fermée : base `subtotal + mandatory fees`, 13 % loueur + 7 % service client, arrondi `HALF_UP_PER_COMPONENT`. Aucun taux ne vient de l'environnement ou du navigateur. |
| `CRON_SECRET` | `dev-cron-secret-local` | généré, `sensitive` sur Vercel | Authentification des endpoints `/api/cron/*` (`expire-holds`, `reconcile-payments`, `process-compensations`, `process-refund-requests` et `process-product-analytics`). Doit être identique au Worker Cloudflare du même environnement (`passness-staging-cron` / `passness-production-cron`). Production rotée le 2026-12-20 (voir ci-dessous) |
| `R2_PHOTOS_BUCKET_NAME` | vide en local | bucket R2 privé dédié au staging / à la production | Obligatoire pour les uploads photo ; le serveur refuse l'absence de bucket et ne réutilise `R2_BUCKET_NAME` qu'en repli explicite |
| `R2_BUCKET_NAME` | vide en local | bucket R2 privé des documents : `passness-production-documents` (EU) en production, `uttily-staging-documents` (EU) en staging | Strictement réservé aux documents transactionnels (`transactional-document-storage.ts`) ; requis par le worker pour déposer les PDF. Non secret (Config) |
| `AUTH_EMAIL_FROM` | — (défaut code) | `Passness <noreply@passness.com>` (Config Vercel Production) | Expéditeur des emails d'authentification ; défaut code `DEFAULT_FROM` (`apps/web/src/lib/auth-email.ts`) |
| `RESEND_FROM_EMAIL` | — | `Passness <noreply@passness.com>` (`.env.worker` worker) | Expéditeur des emails transactionnels du worker (Resend) |
| `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID` | — | identifiant de template Resend (worker) | Ne pas recopier un ID staging sans vérifier qu'il existe dans le compte de production |
| `SENTRY_DSN` | — (désactivé) | optionnel — DSN Better Stack (SDK Sentry compatible) pour le Web (Vercel Production) et le worker (`.env.worker`) | Absent/vide → capture d'exceptions totalement désactivée, aucun appel réseau. Aucune valeur dans Git ou un log. Voir `docs/operations/observability-prod-dossier-2026-12-20.md` |
| `OBSERVABILITY_WORKER_HEARTBEAT_URL` | — (désactivé) | optionnel — `.env.worker` production (heartbeat Better Stack) | Ping HTTP en fin de cycle worker ; absent → no-op ; URL jamais loggée ; fail-open |
| `HEARTBEAT_URL` | — (désactivé) | optionnel — secret du Worker Cloudflare `passness-production-cron` | Ping après un tick dont les 4 routes sont 2xx ; absent → no-op ; URL jamais loggée |

## Connexions Neon — pooled vs direct (G5G-C)

Neon fournit deux endpoints par projet :

- **Endpoint pooled** (hostname contenant `-pooler`) : utilise PgBouncer pour
  multiplexer les connexions. Adapté au runtime (application Web, worker) qui
  ouvre de nombreuses connexions courtes. **À utiliser pour `DATABASE_URL`.**
- **Endpoint direct** (hostname **sans** `-pooler`) : connexion TCP directe au
  Postgres. Requis pour Drizzle Kit (les migrations DDL ne supportent pas le
  pooling de transactions). **À utiliser pour `DATABASE_DIRECT_URL`.**

### Garde-fou `resolveMigrationUrl`

Le helper `packages/database/src/resolve-migration-url.ts` résout l'URL de
migration avec les règles suivantes :

1. **`DATABASE_DIRECT_URL` prioritaire** si définie :
   - hostname local → accepté (migration locale explicite) ;
   - hostname distant **sans** `-pooler` → accepté (endpoint direct Neon) ;
   - hostname distant **avec** `-pooler` → **rejet fail-closed** (les migrations
     ne doivent pas passer par le pooler).
2. **`DATABASE_URL` seule** (sans `DATABASE_DIRECT_URL`) :
   - hostname local (`localhost`, `127.0.0.1`, `::1`) → accepté (développement
     local historique) ;
   - hostname distant → **rejet fail-closed** (risque d'utiliser le pooler pour
     les migrations).
3. **Aucune variable** → fallback localhost explicite
   (`postgresql://uttily:uttily@127.0.0.1:5432/uttily`).

Les messages d'erreur ne contiennent **jamais** l'URL, le mot de passe ou les
credentials.

### Garde-fou `assertLocalhost`

Le helper `packages/database/src/assert-localhost.ts` interdit tout
`DROP DATABASE` / `CREATE DATABASE` sur un hôte distant. Les tests
d'intégration destructifs (`packages/core/src/integration/setup.ts`) ne peuvent
cibler que `localhost`, `127.0.0.1` ou `::1`. Ce garde-fou n'est **pas**
modifié par G5G-C et reste la protection principale contre les destructions
accidentelles de bases distantes.

### Environnement de développement actuel

- **Neon Dev** : projet `Passness-dev` (project ID non secret
  `little-star-24391080`), région `aws-eu-central-1` (Frankfurt), PostgreSQL 16,
  plan **Free**, Neon Auth désactivé.
- **PostgreSQL local** (Docker Compose) reste la cible de tous les tests
  d'intégration destructifs.
- **Vercel / Neon / Resend payants** uniquement au lancement commercial
  (ADR-014).
- Aucune migration distante n'est exécutée implicitement par les tests.
- La base Neon Dev ne contient **pas encore** le schéma Passness : les migrations
  seront appliquées dans une étape séparée, après configuration manuelle des
  secrets.

Les variables spécifiques (OIDC, Stripe, stockage objet, Sentry) seront
documentées au fur et à mesure de leur introduction dans les lots concernés.

## Crons applicatifs — scheduler Cloudflare (production et staging)

Le plan Vercel de la team est **Hobby** : les Cron Jobs Vercel ne peuvent pas
s'exécuter à la minute (`* * * * *`). État réel vérifié le 2026-12-20 :

- `apps/web/vercel.json` (Root Directory Vercel = `apps/web`) ne déclare qu'un
  cron quotidien non critique : `/api/cron/process-product-analytics`
  (`17 3 * * *`). Aucun cron Vercel ne déclenche `expire-holds`,
  `reconcile-payments`, `process-compensations` ni `process-refund-requests`.
- Les quatre routes critiques sont déclenchées toutes les 15 minutes
  (`*/15 * * * *`) par un **Worker Cloudflare** (apps `apps/production-cron` et
  `apps/staging-cron`) :
  - production : `passness-production-cron`, cible `https://passness.com`,
    `CRON_SECRET` aligné sur l'environnement Vercel Production ;
  - staging : `passness-staging-cron`, cible `https://passness-staging.vercel.app`.
- Le Worker appelle, dans l'ordre, `/api/cron/expire-holds`,
  `/api/cron/reconcile-payments`, `/api/cron/process-compensations` et
  `/api/cron/process-refund-requests` avec
  `Authorization: Bearer <CRON_SECRET>`.

### Configuration et rotation du secret

1. **Générer** (fichier temporaire `umask 077`, sans saut de ligne, ≥ 32 octets ;
   supprimé après usage, jamais affiché) :
   ```bash
   openssl rand -base64 48 | tr -d '\n' > "$SECRET_FILE"
   ```
2. **Vercel** : `CRON_SECRET` (`--sensitive`) pour l'environnement visé
   (Production requis ; Preview facultatif, tests manuels uniquement). Ne jamais
   committer la valeur réelle.
3. **Redéployer Vercel** : les variables d'environnement ne s'appliquent qu'aux
   nouveaux déploiements (`vercel redeploy <dpl_id> --environment production`).
4. **Cloudflare** : poser la même valeur sur le Worker du même environnement
   (`pnpm dlx wrangler secret put CRON_SECRET --config apps/production-cron/wrangler.toml < "$SECRET_FILE"`),
   enchaîné dans la même minute que le déploiement du Worker, puis supprimer
   `$SECRET_FILE`. `wrangler deploy` ne transfère pas les secrets.
5. **Local** : `CRON_SECRET=dev-cron-secret-local` dans `.env.local` ;
   `http://localhost:3000/api/cron/expire-holds` est joignable.

Rotation production effectuée le 2026-12-20 : `CRON_SECRET` Vercel Production
réécrit `13:40:25Z`, redéploiement `dpl_2tUh…` `13:40:42Z`, secret Worker posé
`13:43:26Z` ; preuve du tick `14:00:23Z` dans
[`pv-prod-scheduler-env-2026-12-20.md`](../operations/pv-prod-scheduler-env-2026-12-20.md).

### Sécurité

- Les routes `/api/cron/*` sont fail-closed : sans `CRON_SECRET` valide (ou secret
  divergent), réponse `401 Unauthorized`. Un `401 {"error":"UNAUTHENTICATED"}`
  vient du proxy Better Auth (`apps/web/src/proxy.ts`), pas de la route.
- Comparaison du secret à temps constant ; méthode `GET` uniquement.
- Les réponses ne contiennent que des compteurs (`processedCount`,
  `expiredCount`, `anomalyCount`, `batchLimit`…) — aucun identifiant de
  brouillon ni détail d'anomalie.
- `/api/cron/expire-holds` (ADR-009 §18-19) appelle
  `expireBookingDraftsBatch(db, 10)` : brouillons `HELD` échus → `EXPIRED`,
  blocs `HOLD/ACTIVE` → `EXPIRED`, allocations `ALLOCATED` → `RELEASED`.
- `/api/cron/process-refund-requests` (G7M-B2-B2B) appelle
  `executeRefundRequestBatch` avec `STRIPE_ENVIRONMENT` (`TEST` par défaut hors
  production, `LIVE` uniquement explicitement validé ; en production, l'absence
  de cette variable est une erreur de configuration — aucune bascule silencieuse
  en TEST). Le provider est appelé hors transaction par le moteur Core ; aucun
  runtime `apps/worker` n'est introduit pour ce cron. Détails et matrice de 20
  tests Web/PostgreSQL : `docs/implementation/g7m-b2b2b-refund-cron.md`.

### Observabilité et preuves

- Logs structurés JSON par invocation : côté Worker
  `passness_production_cron_result` / `passness_staging_cron_result` (une ligne
  par route, `status`, `ok`) ; côté Vercel les opérations `cron_expire_holds`,
  `cron_reconcile_payments`, `cron_process_compensations`,
  `cron_process_refunds` (`outcome: success`, compteurs `counts`), et en échec
  `outcome: failed` avec `errorCode` (ex. `UNAUTHORIZED`, `ANOMALY_DETECTED`).
- Un HTTP 200 sur `/health` du Worker ne prouve pas l'exécution des crons : la
  preuve est un tick `*/15` réel (`wrangler tail` : `event.cron = "*/15 * * * *"`,
  `outcome: ok`, 4 × `status: 200`), recoupé avec les logs Vercel
  (`outcome: success`) et un `SELECT` en base.
- Surveiller `anomalies` répétés > 0 (risque de starvation).
- Runbook incident : `docs/runbooks/20b-workers-crons-stopped.md`.
- **État au 2026-12-20 :** aucun sink centralisé d'exceptions ni alerting
  configuré (production non instrumentée). Décision outillée, options/coûts et
  plan : [`docs/operations/observability-prod-dossier-2026-12-20.md`](../operations/observability-prod-dossier-2026-12-20.md) ;
  variables prévues, désactivées par défaut : `SENTRY_DSN`,
  `OBSERVABILITY_WORKER_HEARTBEAT_URL`, `HEARTBEAT_URL`.
