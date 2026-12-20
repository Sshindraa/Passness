# Observabilité prod — capture des exceptions web (Sentry SDK → Better Stack)

Décision Lead du 2026-12-20. Cette page documente le code livré ; la création
du compte Better Stack, le DPA et la fourniture du DSN `SENTRY_DSN` restent un
acte opérateur hors PR.

## Périmètre

- **Serveur uniquement** : Next.js 16 App Router via `apps/web/src/instrumentation.ts`
  (`register()` et `onRequestError`). Routes handlers, server actions et RSC
  sont couverts. Aucun SDK navigateur, aucun session replay.
- SDK : `@sentry/nextjs` `10.78.2` (peer Next 16 supporté ; Better Stack
  ingère les SDK Sentry ≥ 7). `tracesSampleRate: 0`, `sendDefaultPii: false`,
  `defaultIntegrations: false`, `integrations: []`, `skipOpenTelemetrySetup: true`,
  `maxBreadcrumbs: 0`, `beforeBreadcrumb` → `null`.
- **Fail-open** : sans `SENTRY_DSN`, avec une valeur vide ou un DSN invalide,
  aucun client n'est créé, aucun appel réseau n'est émis et les hooks sont des
  no-op. Une erreur d'observabilité n'affecte jamais le démarrage ni la réponse
  métier.
- Le DSN n'est jamais journalisé (ni par le code, ni par la sonde).

## Variables

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `SENTRY_DSN` | Seule variable d'activation. Format Sentry `https://<clé>@<hôte>/<id>` | absente → capture désactivée |
| `VERCEL_GIT_COMMIT_SHA` | Release transmise (`abcdef…`) | absente/invalide → `unknown` |
| `VERCEL_ENV` (sinon `NODE_ENV`) | Environnement transmis | absent/invalide → `unknown` |

La configuration des variables dans Vercel, le DPA et la création de la source
Better Stack ne font pas partie de cette livraison.

## Scrub et whitelist

Tout événement passe par `beforeSend` → `scrubSentryEvent`
(`apps/web/src/lib/observability/scrub.ts`). Le payload est reconstruit depuis
une whitelist fermée :

- type d'erreur (`TypeError`, `Error`, …), message nettoyé, pile applicative
  (cadres `apps/…`, `packages/…`, `src/…` uniquement, sans `vars`,
  `context_line`, `pre_context`, `post_context`, `abs_path`) ;
- route normalisée (query string, fragment et origine retirés ; UUID, segments
  numériques et identifiants longs remplacés par `[id]`) ;
- release, environnement, timestamp, runtime `nodejs`.

Sont supprimés sans exception : `user`, `request` (`headers`, `cookies`,
`data`, `query_string`), `extra`, `breadcrumbs`, `contexts`, `modules`,
`server_name`, `mechanism`, tout champ inconnu. Les chaînes libres sont
caviardées : e-mail, téléphone, IBAN, nom étiqueté, `Authorization`/`Cookie`,
JWT, préfixes de clés (`sk_live_`, `whsec_`, `AKIA…`), jetons longs, query
string des URL signées.

Le hook `onRequestError` ne transmet jamais l'objet `request` (headers,
cookies, query string, corps) : seule `context.routePath` est utilisée.

## Sonde synthétique

Envoie **un** événement `Passness observability synthetic probe` via le même
reporter scrubbé. N'affiche que `sent` ou `disabled`, jamais le DSN, et sort
toujours en code 0.

```bash
pnpm --silent --filter @passness/web observability:probe
```

- sans `SENTRY_DSN` : `disabled`, aucun appel réseau ;
- avec un DSN valide : `sent` (un seul événement sans PII).

Pour une répétition locale, pointer `SENTRY_DSN` vers un récepteur HTTP local
(`http://publickey@127.0.0.1:<port>/1`) ; c'est ce que fait
`apps/web/src/lib/observability/reporter.test.ts`, sans aucun appel externe.

## Tests

```bash
pnpm --filter @passness/web exec vitest run src/lib/observability/
pnpm --filter @passness/web test
pnpm --filter @passness/web typecheck
```

- `config.test.ts` : DSN absent/vide/invalide → désactivé ; release et
  environnement bornés.
- `scrub.test.ts` : whitelist, suppression des champs interdits, scrub PII,
  piles applicatives, routes, payload sérialisé sans PII.
- `server-disabled.test.ts`, `instrumentation-disabled.test.ts` : no-op sans
  DSN, runtime edge ignoré.
- `reporter.test.ts` : récepteur HTTP local (`127.0.0.1`), sonde `disabled` sans
  DSN sans appel, sonde `sent` avec DSN local et payload scrubbé,
  `onRequestError` avec headers/cookies/PII simulés, scope Sentry hostile.

## Note dépendance

`@sentry/nextjs` introduit `@opentelemetry/api` dans le graphe. Un override
`pnpm.overrides` fixe `@opentelemetry/api` à `1.9.1` pour conserver une seule
instance de `drizzle-orm` (peer optionnel) et éviter un conflit de types entre
workspaces.
