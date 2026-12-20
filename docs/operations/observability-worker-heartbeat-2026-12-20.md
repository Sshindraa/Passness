# Observabilité production — erreurs worker et heartbeats worker / scheduler (2026-12-20)

- **Carte** : `t_edc1e391` (Dev), décision Lead du 2026-12-20 : Better Stack comme
  récepteur centralisé (SDK Sentry compatible + heartbeats).
- **Portée** : préparation du code, des tests et des étapes opérateur. **Aucun
  déploiement production** n'a été effectué par cette carte (ni build/run Docker
  sur `sokar`, ni `wrangler deploy`).
- **Fail-open** : tout est inactif si les variables d'environnement ne sont pas
  configurées. Aucune URL, aucun jeton, aucun DSN n'est journalisé.

## 1. Worker Docker `passness-production-worker`

### 1.1 Capture des erreurs — `@sentry/node`

- Module `apps/worker/src/observability/sentry.ts`.
- Initialisation **uniquement** si `SENTRY_DSN` est non vide et valide (URL
  `http(s)://<key>@<host>/<project>`). DSN absent, vide ou invalide → aucun
  client Sentry, aucun appel réseau, toutes les fonctions sont des no-op.
- Options SDK : `tracesSampleRate: 0`, `sendDefaultPii: false`,
  `defaultIntegrations: false`, `integrations: []`,
  `skipOpenTelemetrySetup: true`, `maxBreadcrumbs: 0`, `beforeBreadcrumb`
  désactivé.
- `beforeSend` passe par `scrubSentryEvent` (`observability/scrub.ts`) qui
  reconstruit l'événement depuis une **whitelist fermée** : type d'erreur,
  message nettoyé, pile applicative (`apps/`, `packages/`, `src/`, `dist/`
  uniquement, sans `node_modules` ni chemins absolus), `release` (`unknown`,
  aucun nom de variable supplémentaire), `environment` (`NODE_ENV`), timestamp,
  tags fermés (`component=worker`, `runtime=nodejs`, `pipeline`,
  `failure_code`, `mechanism`). Tout le reste (`user`, `request`, `extra`,
  `breadcrumbs`, `contexts`, `cookies`, `headers`, payloads métier) est
  supprimé. Les chaînes libres sont caviardées : e-mails, téléphones, IBAN,
  mots de passe, jetons/JWT, `bookingId`/`userId`/etc., query strings et
  credentials d'URL, jetons de chemin d'URL (heartbeat Better Stack).
- Handlers `uncaughtException` / `unhandledRejection`
  (`observability/handlers.ts`) installés par `startWorker` : capture scrubbée,
  message générique sans message brut/PII, flush borné (2 s), puis `exit(1)`
  pour laisser Docker redémarrer le conteneur. Les handlers sont retirés à
  l'arrêt.
- Les échecs globaux de pipeline (`documents`, `emails`, `finalizer`,
  `notifications`) sont reportés avec les seuls champs fermés `pipeline` et
  `failureCode`, sans erreur brute, payload ni identifiant métier.

### 1.2 Heartbeat de liveness

- Module `apps/worker/src/observability/heartbeat.ts`.
- Variable optionnelle : `OBSERVABILITY_WORKER_HEARTBEAT_URL`. Absente, vide ou
  invalide → no-op (aucun appel réseau).
- POST émis à la **fin de chaque cycle**, y compris si un pipeline a échoué
  (liveness). Timeout borné à 3 s maximum (`AbortController`).
- Toute erreur réseau, timeout ou statut non 2xx est avalé : le heartbeat
  n'altère jamais le cycle et ne fait jamais crasher le worker.
- L'URL et son jeton ne sont jamais journalisés.

## 2. Scheduler Cloudflare `passness-production-cron`

- `apps/production-cron/src/index.mjs`.
- Secret Cloudflare optionnel : `HEARTBEAT_URL` (nom uniquement, valeur gérée
  via `wrangler secret put`, jamais dans Git).
- Après un tick où les **4 routes** ont répondu 2xx, un POST est émis vers
  `HEARTBEAT_URL`. Si au moins une route échoue, aucun ping n'est émis (retard
  = alerte).
- Erreur réseau, timeout ou statut non 2xx du heartbeat avalé ; l'URL et
  l'erreur ne sont jamais journalisées. Variable absente/vide/invalide → no-op.

## 3. Étapes opérateur (à exécuter hors de cette carte, après merge)

Aucune valeur n'est écrite ici : l'opérateur saisit les valeurs Better Stack
directement dans les fichiers/secrets.

### 3.1 Worker Docker sur `sokar`

1. Ajouter au fichier externe `.env.worker` (hors Git, mode 600) les clés
   optionnelles : `SENTRY_DSN` et `OBSERVABILITY_WORKER_HEARTBEAT_URL`.
2. Rebuilder l'image depuis le commit mergé (même commande `docker build
   --target production -f Dockerfile.worker ...`) — `@sentry/node` est une
   dépendance de production externalisée, incluse par `pnpm deploy --prod`.
3. Recréer le conteneur `passness-production-worker` avec le même `--env-file`
   (l'environnement Docker est figé à la création ; un simple redémarrage ne
   recharge pas `.env.worker`).
4. Vérifier qu'un ping heartbeat est reçu par cycle et qu'aucun DSN/URL/jeton
   n'apparaît dans `docker logs`.

### 3.2 Scheduler Cloudflare

1. Poser le secret : `pnpm dlx wrangler secret put HEARTBEAT_URL --config
   apps/production-cron/wrangler.toml` (saisie masquée).
2. Déployer le Worker avec le code mergé : `pnpm dlx wrangler deploy --config
   apps/production-cron/wrangler.toml`.
3. Vérifier : un ping par tick `*/15` lorsque les 4 routes sont 2xx ; aucun
   ping si une route échoue.

## 4. Preuves locales (sans réseau externe)

- Tests unitaires worker : scrub PII, DSN absent = no-op, récepteur HTTP local
  Sentry, handlers `uncaughtException`/`unhandledRejection`, heartbeat avec
  serveur HTTP local (POST reçu, timeout, erreur réseau, logs sans URL/jeton),
  câblage `createWorkerDependenciesFromEnv`.
- Tests scheduler : 4×200 → 1 ping POST ; 1 échec → 0 ping ; erreur réseau
  heartbeat avalée ; URL absente/invalide → no-op ; logs sans URL/jeton.
- Aucun secret réel, aucune production touchée.
