# Preflight cutover production — PR #94 (Better Auth → `main`) — 2026-12-20

- **Carte** : `t_3ba14218` (Lead), suite de la re-QA `t_10086481` (verdict NO-GO conditionnel, condition 3).
- **Portée** : **lecture seule**, aucune écriture production (DB, Vercel, DNS, Cloudflare, `sokar`), aucun merge de #94, aucun push sur `main`, aucune valeur de secret ni PII dans ce dossier.
- **Date des contrôles** : 2026-12-20, entre 12:20Z et 12:45Z (constats datés ci-dessous).
- **Accès utilisés** : `gh` (compte `Sshindraa`), `git`, CLI Vercel 69.6.0 (compte `sshindraa`, team `passness`), `ssh sokar` (utilisateur `deploy`, lecture seule), Wrangler 4.164.0 (compte Cloudflare de Hamza, lecture seule), `curl` HTTP GET/HEAD vers `passness.com` et `passness-staging.vercel.app`.
- **Accès absents** : Neon (`neonctl` non connecté, aucune `DATABASE_URL`/`DATABASE_DIRECT_URL` dans le shell), Stripe (aucune clé dans le shell), Docker en root sur `sokar` (socket non accessible à `deploy`), aucun autre hôte de production dans `~/.ssh/config`.
- **Sources** : `docs/runbooks/auth-better-auth-cutover.md`, `docs/decisions/ADR-047-better-auth-migration.md`, `docs/decisions/ADR-048-hebergement-web-alternatives.md`, `docs/decisions/ADR-050-base-de-donnees-alternatives-neon.md`, `docs/implementation/environments.md`, `docs/operations/staging-preflight.md`, `docs/operations/staging-rollback.md`, `docs/implementation/chantier-20b-recovery.md`, et verdict de la carte `t_10086481` (worktree local `t_10086481`, non versionné ici).

## 0. Synthèse pour décision Hamza

La PR #94 est prête côté code et staging, mais **les prérequis de cutover production ne sont pas tous vérifiés**. Ce dossier ne donne pas le GO : il liste ce qui est prouvé, ce qui reste inaccessible depuis les accès actuels, et les actions exactes attendues de Hamza.

| # | Prérequis | Statut | Résumé |
| --- | --- | --- | --- |
| 1 | PR #94 / staging | **VÉRIFIÉ** | Tête `1a15c0d8` = `origin/staging`, 36/36 checks verts, `MERGEABLE/CLEAN`, 0 revue approuvée. |
| 2 | Alias et déploiement prod actuels | **VÉRIFIÉ** | `passness.com` → `dpl_H2ZF1CFUHFDWizKuaiFE9X39bzgP` (READY, 2026-11-18T02:02:50Z, `main` @ `5dd6edd`, code Clerk). `/api/auth/ok` = 404, `/` = 200. |
| 3 | Migrations 0063/0064 dans le diff | **VÉRIFIÉ** | 2 fichiers SQL ajoutés (`0063_better_auth_identity.sql`, `0064_pg_stat_statements.sql`), journal Drizzle à 64 entrées. |
| 4 | État migrations base prod (62 → 64) | **NON VÉRIFIABLE SANS ACCÈS** / **À FAIRE** | Aucun accès Neon ici ; ADR-050 indique 62 migrations au 2026-11-18. Requête `psql` fournie §1. |
| 5 | Sauvegarde/PITR avant cutover | **À FAIRE PAR HAMZA** | Checkpoint Neon, `pg_dump` users + export Clerk à produire avant bascule ; rétention PITR/RPO/RTO `A_CONFIRMER` (§1.4, §4). |
| 6 | Variables Vercel Production — Better Auth | **VÉRIFIÉ (présence/type)** | `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `RESEND_API_KEY` présents en Production. |
| 7 | Variables Vercel Production manquantes | **À FAIRE PAR HAMZA (bloquant)** | `SUPPORT_EMAIL`, `INVITATION_SECRET`, `R2_BUCKET_NAME` absentes de Production ; `AUTH_EMAIL_FROM` facultative (défaut `Passness <noreply@passness.com>`). §2. |
| 8 | Cohérence des valeurs prod (sans affichage) | **NON VÉRIFIABLE via CLI** / **À CONFIRMER** | `env ls --json` ne renvoie pas les valeurs. Vérifier dans le dashboard : URLs = `https://passness.com`, paire Turnstile, `STRIPE_ENVIRONMENT`/`PAYMENTS_LIVE_ENABLED`, secrets distincts. §2.3. |
| 9 | Worker production (hôte, conteneur, env) | **NON VÉRIFIABLE SANS ACCÈS (probablement non déployé)** | Sur `sokar`, seul le worker **staging** existe (PID 947079, `passness-staging-worker`) ; `docker ps` refusé à `deploy` ; aucun autre hôte configuré. Les 10 clés requises + parité à vérifier en root. §3. |
| 10 | Preuve worker staging | **VÉRIFIÉ (référence staging)** | Parité 11/11, `BOOKING_CONFIRMED_MERCHANT` SENT au 1er essai `2026-12-19T21:39:15Z` — ne prouve rien pour la prod. §3. |
| 11 | Scheduler / crons production | **À FAIRE PAR HAMZA (bloquant)** | Aucun déclencheur prod : `apps/web/vercel.json` ne déclare que l'analytics quotidien ; `passness-staging-cron` cible staging ; le Worker `passness-production-cron` n'existe pas (Cloudflare, code 10007). §6.3. |
| 12 | Webhooks Stripe production | **NON VÉRIFIABLE SANS ACCÈS** / **À FAIRE** | Aucune clé Stripe ici ; vérifier URLs `passness.com`, événements, mode TEST/LIVE et correspondance des secrets Vercel. §2.4. |
| 13 | Rollback Better Auth → Clerk | **VÉRIFIÉ (procédure documentée)** / **NON EXERCÉ** | Runbook §3 + script testé unitairement ; jamais exécuté, aucun RTO mesuré. §4. |
| 14 | Rollback Vercel | **VÉRIFIÉ (procédure)** | Après #94, le déploiement prod précédent immédiat sera `dpl_H2ZF1…` (`5dd6edd`, code Clerk) ; variables Clerk encore présentes. Limite Hobby : rollback vers l'immédiat précédent seulement. §4.2. |
| 15 | Restauration Neon / PITR | **NON VÉRIFIABLE SANS ACCÈS** | Dépendance provider `A_CONFIRMER` (méthode, droits, rétention, RPO/RTO) ; jamais exercée. §4.3. |
| 16 | ADR-047 — GO nommé | **À FAIRE PAR HAMZA** | ADR-047 indique « bascule distante en attente de validation explicite » ; aucun GO nommé/daté ni acceptation des risques résiduels dans le dépôt. §5. |
| 17 | Plan Vercel | **VÉRIFIÉ (Hobby)** / **À DÉCIDER** | Team `passness` en plan **Hobby** : usage commercial interdit et crons à la minute impossibles (ADR-048) ; à passer Pro avant vente réelle. §6.5. |

**Conclusion** : la condition 3 de `t_10086481` n'est **pas encore remplie**. Les points 4, 5, 7, 9, 11, 12, 16 (et 17 pour l'exploitation commerciale) doivent être soldés ou acceptés explicitement par Hamza avant le merge de #94.

---

## 1. Base production (migrations 0063 / 0064, sauvegarde, plan de retour)

### 1.1 Ce qui est vérifié dans le dépôt

- Diff `origin/main...origin/staging` : `A packages/database/drizzle/0063_better_auth_identity.sql`, `A packages/database/drizzle/0064_pg_stat_statements.sql`, `M packages/database/drizzle/meta/_journal.json`. Aucune autre migration dans le diff (64 fichiers `.sql`, journal à 64 entrées `idx 0..63`).
- `0063` : additive uniquement — `ALTER TABLE users ADD COLUMN legacy_clerk_id text` + 6 tables `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_two_factors`, `auth_rate_limits` (+ index). Aucune donnée existante modifiée.
- `0064` : `CREATE EXTENSION IF NOT EXISTS pg_stat_statements;` (diagnostic ; idempotent).
- ADR-050 (2026-11-18) : projet `passness-production` = **62 migrations** à cette date (avant 0063/0064). Le nom exact du projet/branche Neon prod est à confirmer (documents antérieurs : `Passness-dev` + branches).

### 1.2 État de la base prod — NON VÉRIFIABLE SANS ACCÈS

`neonctl` n'est pas connecté sur cette machine et aucune URL de base n'est exposée au shell. Hamza doit fournir `DATABASE_DIRECT_URL` de production (endpoint Neon **direct**, sans `-pooler`) ou exécuter lui-même :

```bash
export PROD_DATABASE_DIRECT_URL='postgresql://…'   # direct, jamais collé dans un chat/commit
psql "$PROD_DATABASE_DIRECT_URL" -X -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) AS migrations FROM drizzle.__drizzle_migrations;
SELECT to_regclass('public.auth_users')          AS auth_users,
       to_regclass('public.auth_sessions')       AS auth_sessions,
       to_regclass('public.auth_accounts')       AS auth_accounts,
       to_regclass('public.auth_verifications')  AS auth_verifications,
       to_regclass('public.auth_two_factors')    AS auth_two_factors,
       to_regclass('public.auth_rate_limits')    AS auth_rate_limits,
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema='public' AND table_name='users'
                 AND column_name='legacy_clerk_id') AS legacy_clerk_id,
       EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_stat_statements') AS pg_stat_statements;
SELECT oidc_provider, count(*) FILTER (WHERE deleted_at IS NULL) AS actifs, count(*) AS total
FROM users GROUP BY 1;
SQL
```

Attendu **avant** cutover : `migrations = 62` (si ADR-050 est à jour), `auth_users` et suivantes `NULL`, `legacy_clerk_id = false`, `pg_stat_statements = false` ; `users` dominés par `clerk`.
Attendu **après** migration : `migrations = 64`, 6 tables présentes, `legacy_clerk_id = true`, `pg_stat_statements = true`.

### 1.3 Application des migrations — À FAIRE PAR HAMZA (avant le merge recommandé)

Ordre recommandé : appliquer 0063/0064 **avant** le merge. Les deux migrations sont additives et le code actuellement en production (Clerk, `5dd6edd`) les ignore ; cela évite toute fenêtre où le code Better Auth tourne sans schéma.

```bash
# checkout du commit qui porte 0063/0064 (ex. staging 1a15c0d ou le merge commit #94)
DATABASE_DIRECT_URL="$PROD_DATABASE_DIRECT_URL" \
  pnpm --filter @passness/database db:migrate
# puis rejouer la requête §1.2 : migrations doit valoir 64
```

Garde-fou : `drizzle.config.ts` utilise `resolveMigrationUrl()` — refuse une URL distante avec `-pooler` et refuse `DATABASE_URL` distante seule. Ne jamais utiliser l'endpoint pooled pour `db:migrate`.

### 1.4 Sauvegarde / plan de retour — À FAIRE PAR HAMZA

Runbook `auth-better-auth-cutover.md` §1.3 :

1. Créer un **checkpoint Neon** (branche/snapshot ou point PITR) avant migration, noter l'heure UTC, le projet et la branche ; faire confirmer par Neon la méthode de restauration, les droits, la fenêtre de rétention et le RPO/RTO (`chantier-20b-recovery` : `DEPENDANCE_PROVIDER` / `A_CONFIRMER`, jamais mesuré).
2. Exporter `users` (et tables liées) hors dépôt, chiffré, supprimé après la fenêtre de retour arrière ; exemple (adapter le périmètre) :

```bash
pg_dump "$PROD_DATABASE_DIRECT_URL" --format=custom --no-owner --no-privileges \
  -t public.users -t public.organizations -t public.organization_memberships \
  -f "$HOME/passness-prod-pre-cutover-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

3. Exporter les comptes Clerk (CSV dashboard Clerk) hors dépôt, chiffré ; ne jamais commiter ni joindre ces fichiers.
4. Rejouer la simulation du rattachement (lecture seule) :

```bash
DATABASE_DIRECT_URL="$PROD_DATABASE_DIRECT_URL" \
  pnpm --filter @passness/database db:migrate-clerk-accounts
# simulation : aucune écriture ; vérifier « Avant » (compteurs clerk_active, clerk_unverified,
# better_auth, counter, erased) puis arrêter si des comptes non vérifiés ou des comptes sociaux existent.
```

5. État des comptes sociaux Clerk (Google/Apple) : à contrôler dans le dashboard Clerk (le runbook signale que seul e-mail + mot de passe est proposé par Better Auth). À consigner.

---

## 2. Variables d'environnement Vercel Production

Source : `vercel env ls --environment production --scope passness --project passness-staging --json` (2026-12-20, 12:24–12:35Z), filtré pour ne jamais exposer de valeur. `--json` ne renvoie pas le champ valeur ; le type est `sensitive` (affiché Secret/Hidden), `encrypted` (Config chiffré) ou `plain` (Config clair). Chaque clé listée avait une valeur non vide dans l'affichage CLI ; les variables attendues mais absentes sont signalées (`ABSENTE`).

### 2.1 Table de présence / type (Production uniquement)

Variables Better Auth / Web attendues :

| Variable | Statut Production | Type (CLI) | Mis à jour | Remarque |
| --- | --- | --- | --- | --- |
| `BETTER_AUTH_SECRET` | Présente | sensitive / secret | 2026-11-18 | min 32 octets, distinct de staging — valeur à confirmer |
| `BETTER_AUTH_URL` | Présente | plain | 2026-11-18 | valeur claire ; préfixe tronqué affiché cohérent avec `https://passness.c…` ; à confirmer = `https://passness.com` |
| `TURNSTILE_SECRET_KEY` | Présente | sensitive / secret | 2026-11-18 | obligatoire en prod (le code refuse de démarrer sans) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Présente | encrypted / config | 2026-11-18 | doit correspondre au widget Turnstile de `passness.com` |
| `RESEND_API_KEY` | Présente | sensitive / secret | 2026-11-18 | e-mails d'authentification ; domaine `passness.com` à vérifier |
| `AUTH_EMAIL_FROM` | **ABSENTE** | — | — | facultative : repli code `Passness <noreply@passness.com>` |
| `PUBLIC_APP_URL` | Présente | encrypted / config | 2026-08-26 | doit être `https://passness.com` |
| `SUPPORT_EMAIL` | **ABSENTE** | — | — | requise env prod + `REQUIRED_LIVE_VARIABLES` + emails worker |
| `INVITATION_SECRET` | **ABSENTE** | — | — | requise par `REQUIRED_LIVE_VARIABLES` et `getInvitationSecret()` (min 32 octets) |
| `PUBLIC_SEARCH_CURSOR_SECRET` | Présente | sensitive | 2026-08-15 | — |
| `NEXT_PUBLIC_APP_NAME` | Présente | sensitive | 2026-08-15 | — |
| `NEXT_PUBLIC_MAPTILER_API_KEY` | ABSENTE | — | — | facultative (carte désactivée) |

Base, Stripe, R2 :

| Variable | Statut Production | Type (CLI) | Mis à jour | Remarque |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | Présente | sensitive / secret | 2026-11-18 | endpoint pooled attendu (`-pooler`) |
| `DATABASE_DIRECT_URL` | Présente | sensitive | 2026-08-15 | endpoint direct attendu (sans `-pooler`) |
| `CRON_SECRET` | Présente | sensitive / secret | 2026-08-26 | ≥ 32 octets, distinct de staging à confirmer |
| `R2_ACCOUNT_ID` | Présente | encrypted / config | 2026-08-27 | — |
| `R2_ACCESS_KEY_ID` | Présente | sensitive / secret | 2026-08-27 | — |
| `R2_SECRET_ACCESS_KEY` | Présente | sensitive / secret | 2026-08-27 | — |
| `R2_PHOTOS_BUCKET_NAME` | Présente | encrypted / config | 2026-08-27 | bucket photos |
| `R2_BUCKET_NAME` | **ABSENTE** | — | — | requise (documents transactionnels Web + worker + `REQUIRED_LIVE_VARIABLES`) |
| `STRIPE_SECRET_KEY` | Présente | sensitive | 2026-08-16 | mode TEST/LIVE non lisible via la CLI |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Présente | sensitive | 2026-08-16 | doit être du même mode que la clé secrète |
| `STRIPE_ENVIRONMENT` | Présente | sensitive / secret | 2026-08-26 | valeur à confirmer (TEST attendu hors activation LIVE) |
| `PAYMENTS_LIVE_ENABLED` | Présente | sensitive / secret | 2026-08-26 | doit rester `false` tant que `FIN-002` n'est pas signé (ADR-010) |
| `STRIPE_PLATFORM_WEBHOOK_SECRET` | Présente | sensitive | 2026-08-16 | distinct du secret Connect |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Présente | sensitive / secret | 2026-08-26 | — |
| `STRIPE_WEBHOOK_IP_ALLOWLIST` | **ABSENTE** | — | — | requise seulement en LIVE (fail-closed) |
| `STRIPE_WEBHOOK_RATE_LIMIT_VERIFIED` | **ABSENTE** | — | — | requise seulement en LIVE (fail-closed) |
| `PRODUCT_ANALYTICS_ENVIRONMENT` | Présente | sensitive | 2026-08-15 | verrou production inchangé |
| `ALLOWED_ORIGINS` / `SUPPORTED_STRIPE_COUNTRIES` | ABSENTES | — | — | facultatives |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Présente | sensitive | 2026-08-15 | **legacy Clerk, à conserver pour le rollback** |
| `CLERK_SECRET_KEY` | Présente | sensitive | 2026-08-15 | idem |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` / `..._SIGN_UP_URL` | Présentes | sensitive | 2026-08-15 | idem |

Variables worker (non attendues dans le projet Vercel Web ; à configurer dans l'environnement du worker production, cf. §3) : `RESEND_FROM_EMAIL`, `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID`, `SUPPORT_EMAIL`, `PUBLIC_APP_URL`, `DATABASE_URL`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `RESEND_API_KEY` (+ `WORKER_INTERVAL_MS` optionnel).

### 2.2 Actions Hamza — variables manquantes (bloquant)

Ajouter dans Vercel Production (dashboard → Settings → Environment Variables, environnement **Production** uniquement, jamais dans un chat/commit). CLI possible (saisie interactive pour ne pas mettre la valeur dans l'historique) :

```bash
vercel env add SUPPORT_EMAIL production --scope passness --project passness-staging
vercel env add INVITATION_SECRET production --scope passness --project passness-staging
vercel env add R2_BUCKET_NAME production --scope passness --project passness-staging
# facultatif — sinon défaut code Passness <noreply@passness.com>
vercel env add AUTH_EMAIL_FROM production --scope passness --project passness-staging
# re-contrôle (noms/types seulement, sans valeur)
vercel env ls --environment production --scope passness --project passness-staging --json \
  | jq -r '.envs[] | [.key,.type,(.target|join(","))] | @tsv' | sort -u
```

- `SUPPORT_EMAIL` : `support@passness.com` (obligatoire en production ; `REQUIRED_LIVE_VARIABLES` ; requis par le worker).
- `INVITATION_SECRET` : ≥ 32 octets effectifs (`openssl rand -base64 32` ou 48), distinct de staging.
- `R2_BUCKET_NAME` : bucket documentaire de production (distinct du bucket photos ; le nom exact est à confirmer dans Cloudflare R2 — ne pas réutiliser le bucket staging).

### 2.3 Valeurs à confirmer dans le dashboard (non lisibles via `env ls`) — À FAIRE PAR HAMZA

- `BETTER_AUTH_URL` = `https://passness.com` (origine HTTPS exacte, sans slash final) — sinon Better Auth rejette l'hôte de production / génère de mauvais liens. `PUBLIC_APP_URL` idem.
- `BETTER_AUTH_SECRET` ≥ 32 octets et **distinct** de staging (ne jamais copier la valeur staging).
- `TURNSTILE_SECRET_KEY` et `NEXT_PUBLIC_TURNSTILE_SITE_KEY` : même widget Cloudflare Turnstile, hostnames autorisés incluant `passness.com` ; clés de production (pas staging).
- `RESEND_API_KEY` : clé de production avec domaine `passness.com` vérifié ; expéditeur `Passness <noreply@passness.com>` (ou `AUTH_EMAIL_FROM` cohérent).
- `STRIPE_ENVIRONMENT` = `TEST` et `PAYMENTS_LIVE_ENABLED` = `false` (état attendu hors activation LIVE ; `FIN-002` non signé côté canonique `docs/operations/marketplace-fees-current-state.md`). Si `LIVE` : les deux variables LIVE manquantes (`STRIPE_WEBHOOK_IP_ALLOWLIST`, `STRIPE_WEBHOOK_RATE_LIMIT_VERIFIED`) et les verrous ADR-010/`FIN-002` bloquent — ne pas fusionner en LIVE sans arbitrage.
- `DATABASE_URL` = endpoint **pooled** Neon prod (`-pooler`), `DATABASE_DIRECT_URL` = endpoint **direct** (sans `-pooler`), même branche prod.
- `CRON_SECRET` ≥ 32 octets, distinct de staging (qui a été roté le 2026-12-19 côté Preview/Worker — Production non touchée).
- `NEXT_PUBLIC_CLERK_*` / `CLERK_SECRET_KEY` : **ne pas supprimer** avant la fin de la fenêtre de retour arrière (rollback Clerk).

### 2.4 Webhooks Stripe production — NON VÉRIFIABLE SANS ACCÈS

Aucune clé Stripe dans l'environnement de cette session. Contrôle à faire par Hamza avec la clé du mode cible (jamais collée dans un chat) :

```bash
curl -sS -u "$STRIPE_SECRET_KEY:" "https://api.stripe.com/v1/webhook_endpoints?limit=20" \
  | jq -r '.data[] | [.id, .url, .status, (.livemode|tostring), (.enabled_events|join(","))] | @tsv'
```

Attendu (mode cohérent avec `STRIPE_ENVIRONMENT` et le préfixe `sk_test_`/`sk_live_` de la clé) :

- `https://passness.com/api/webhooks/stripe/platform` — `enabled`, événements attendus au minimum : `payment_intent.succeeded`, `payment_intent.requires_action`, `payment_intent.processing`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.refunded`, `refund.created`, `refund.updated`, `refund.failed` (liste observée en staging TEST ; reprendre `docs/implementation/stripe-test-setup.md` / runbook 21).
- `https://passness.com/api/webhooks/stripe/connect` — `enabled`, `account.updated`, **écoute des comptes connectés** activée.
- Deux endpoints distincts, deux secrets de signature distincts, égaux aux `STRIPE_PLATFORM_WEBHOOK_SECRET` et `STRIPE_CONNECT_WEBHOOK_SECRET` de Vercel Production (comparaison dans le gestionnaire de secrets, sans affichage).
- Si LIVE : `STRIPE_WEBHOOK_IP_ALLOWLIST` (IP officielles Stripe) + `STRIPE_WEBHOOK_RATE_LIMIT_VERIFIED=true` + plan/attestations ADR-010/`FIN-002` (runbook `21-ops-stripe-live-activation.md`). Ces deux variables sont **absentes** aujourd'hui.

---

## 3. Worker production — NON VÉRIFIABLE SANS ACCÈS, probablement non déployé

### 3.1 Ce qui a été observé (lecture seule, 2026-12-20 ~12:31Z)

- `ssh sokar` (utilisateur `deploy`) : OK.
- `ps -eo user,pid,lstart,args | grep 'node dist/index.js'` → **un seul** processus : `deploy 947079 Sat Dec 19 21:54:03 2026 node dist/index.js`. C'est le worker **staging** recréé le 2026-12-19T20:54:03Z (cf. `staging-preflight.md` §1.4).
- `/home/deploy` : seul répertoire Passness = `passness-staging-worker` (+ `worker-staging-old.json`). Aucun répertoire/conteneur worker production visible.
- `docker ps` → `permission denied … unix:///var/run/docker.sock` (le compte `deploy` n'a pas le socket ; `sudo` demande un mot de passe). Aucun autre hôte de production dans `~/.ssh/config`.
- Clés présentes dans `/proc/947079/environ` (noms seulement) : `DATABASE_URL`, `PUBLIC_APP_URL`, `R2_ACCESS_KEY_ID`, `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_SECRET_ACCESS_KEY`, `RESEND_API_KEY`, `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID`, `RESEND_FROM_EMAIL`, `SUPPORT_EMAIL`, `WORKER_INTERVAL_MS`, plus `NODE_ENV`, `PATH`, `HOME`, `HOSTNAME`, `PWD`, `NODE_VERSION`, `YARN_VERSION`. C'est l'environnement staging (11 clés métier).

Conclusion : **aucun worker production identifié**. Il peut exister sur un autre hôte ou dans un conteneur root non visible — non vérifiable sans accès root/Docker ou sans l'hôte concerné. En l'état, le worker production doit être considéré comme **à déployer ou à confirmer**.

### 3.2 Prérequis worker production (à vérifier en root / accès hôte)

En `NODE_ENV=production`, `getEmailBrandConfig()` exige `PUBLIC_APP_URL` et `SUPPORT_EMAIL` ; le worker exige en plus les clés R2/Resend/DB. Liste attendue (10 clés requises + 1 optionnelle) :

- `DATABASE_URL` (Neon prod, pooled)
- `PUBLIC_APP_URL=https://passness.com`
- `SUPPORT_EMAIL=support@passness.com`
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` (bucket documentaire prod)
- `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID`
- `WORKER_INTERVAL_MS` (optionnel ; staging = `900000`)

Commandes de contrôle (n'affichent jamais les valeurs) :

```bash
ssh sokar
sudo docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.CreatedAt}}' | grep -i passness
# si un conteneur prod existe : relever nom exact, image, date de création
sudo docker inspect --format '{{.Name}} {{.Config.Image}} {{.State.Status}}' <conteneur-worker-prod>
# clés présentes dans le processus (noms seulement) :
pid=$(pgrep -u deploy -f '^node dist/index\.js$')   # adapter l'utilisateur/hôte si le worker prod est ailleurs
tr '\0' '\n' < /proc/$pid/environ | cut -d= -f1 | sort
# ou, dans le conteneur, sans afficher les valeurs :
sudo docker exec <conteneur-worker-prod> env | cut -d= -f1 | sort
```

Critères de sortie attendus : processus/conteneur actif ; `NODE_ENV=production` ; les 10 clés présentes (noms) ; parité fichier `.env.worker` ↔ processus par empreinte (méthode `staging-preflight.md` §1.4 / `parity_check.py`) ; `PUBLIC_APP_URL` HTTPS publique et `SUPPORT_EMAIL` adresse valide ; contrôle de rendu sans envoi externe (`getEmailBrandConfig` + `renderEmailLayout`). Un envoi réel de test n'est à faire qu'après GO et vers un destinataire maîtrisé.

### 3.3 Preuve staging (référence, ne vaut pas pour la prod)

Staging : conteneur `passness-worker-staging` recréé `2026-12-19T20:54:03Z`, parité fichier ↔ processus **11/11** par empreinte (`1f37403dc0b6e0ec`), fixture `BOOKING_CONFIRMED_MERCHANT` `1306e3a9…` → `delivered@resend.dev` **SENT au 1er essai** `2026-12-19T21:39:15Z` (`provider_message_id` présent), `pending_due=0`. La notification historique `94fbc9eb…` reste `FAILED`/`MAX_RETRIES_EXCEEDED` (ne pas rejouer). **Aucune de ces preuves ne porte sur la production** : la configuration prod (hôte, conteneur, `.env.worker`, buckets, clés Resend) reste entièrement à vérifier.

---

## 4. Rollback / runbook

### 4.1 Rollback Better Auth → Clerk (runbook §3)

Procédure exacte (fichier `docs/runbooks/auth-better-auth-cutover.md` §3) — **jamais exercée, sur aucun environnement** :

```bash
# 1) simulation (aucune écriture) — affiche restored / detachedAfterSwitch attendus
CONFIRM_REMOTE_MIGRATION="<hôte-direct-prod>" \
DATABASE_DIRECT_URL="$PROD_DATABASE_DIRECT_URL" \
pnpm --filter @passness/database db:migrate-clerk-accounts -- --rollback

# 2) retour arrière effectif
CONFIRM_REMOTE_MIGRATION="<hôte-direct-prod>" \
DATABASE_DIRECT_URL="$PROD_DATABASE_DIRECT_URL" \
pnpm --filter @passness/database db:migrate-clerk-accounts -- --rollback --apply
```

- **Qui** : Hamza ou opérateur autorisé disposant de l'URL directe Neon prod et de l'accès Vercel ; `--apply` exige `CONFIRM_REMOTE_MIGRATION=<hôte>` (le hostname exact de l'URL directe).
- **Effet** : supprime les `auth_users` liés aux `users` `better-auth`, restaure `oidc_subject` depuis `legacy_clerk_id` et remet `oidc_provider='clerk'` ; les comptes créés après la bascule (sans `legacy_clerk_id`) sont détachés (`oidc_subject`/`oidc_provider` nuls) et comptés (`detachedAfterSwitch`). Les `users.id` et réservations restent intacts. La migration `0063` (additive) n'est pas annulée.
- **Puis redéployer le code Clerk** : après #94, le déploiement de production immédiatement précédent est `dpl_H2ZF1CFUHFDWizKuaiFE9X39bzgP` (`5dd6edd`, code Clerk), toujours `READY`. Alternative documentée : branche depuis `cfb061e` (parent de `519a173`) et déploiement. Les variables Clerk sont encore présentes en Production (§2.1).
- **Critères de sortie** : sortie script `restored > 0` et `detachedAfterSwitch` compté ; `SELECT oidc_provider, count(*) FROM users GROUP BY 1` montre les comptes restaurés en `clerk` et les comptes détachés en `NULL` ; aucun `users.id` ni réservation perdu ; page `/sign-in` sert Clerk, session de test possible sur un compte de test ; `/internal/health` et logs sans 5xx.
- **Temps de retour estimé** : **aucune mesure ni SLA**. Le runbook et `chantier-20b-recovery` classent le RTO prod `A_CONFIRMER`. Repères observés : build/déploiement Vercel prod du 2026-11-18 `dpl_H2ZF1…` → `timeToReady` 92 s (créé 02:02:50Z, prêt ~02:04:54Z) ; durée du script SQL inconnue (non mesurée). Ne pas présenter ces repères comme un RTO.

### 4.2 Rollback Vercel

- Commande (une fois le poste lié ou avec `--scope`/`--project`) :

```bash
vercel rollback dpl_H2ZF1CFUHFDWizKuaiFE9X39bzgP --scope passness --project passness-staging --yes
vercel rollback status --scope passness
```

- **Limite plan Hobby** (documentée `staging-rollback.md` §2) : `vercel rollback` ne cible que le déploiement de production immédiatement précédent ; c'est exactement `dpl_H2ZF1…` après #94. Pour un déploiement plus ancien, `vercel promote <url>` nécessite Pro/Enterprise ; le dashboard reste le chemin de référence.
- **Critères de sortie** : `https://passness.com/api/auth/ok` redevient 404 (code Clerk) ou `/sign-in` sert Clerk ; `/` 200 ; aucun 5xx ; vérifier `vercel alias ls` → `passness.com` pointe sur `dpl_H2ZF1…`.
- **Réserve** : aucun exercice de rollback Vercel prod n'est tracé.

### 4.3 Restauration Neon / PITR — dépendance provider `A_CONFIRMER`

Aucune commande provider n'est revendiquée ici (`neonctl` non connecté). Procédure opérateur (cf. `staging-rollback.md` §5 et `chantier-20b-recovery.md`) :

1. Geler les écritures (arrêter/pauser worker et scheduler), noter heure UTC, branche et SHA applicatif.
2. Dans la console Neon (projet `passness-production` ou nom réel à confirmer), créer une branche/restauration PITR **isolée** vers le point validé — jamais directement sur la branche servie. Confirmer au préalable la méthode supportée, les droits et la fenêtre de rétention auprès de Neon.
3. Vérifier sur la branche restaurée : `SELECT count(*) FROM drizzle.__drizzle_migrations` = 64, tables `auth_*`, réservations/documents/outbox cohérents.
4. Basculer `DATABASE_URL`/`DATABASE_DIRECT_URL` (Vercel + `.env.worker` puis recréation du conteneur) ou décider de ne pas basculer ; consigner durée réelle et point de récupération.
5. Critères de sortie : `/api/auth/ok` 200, `/internal/health` OK authentifié, worker actif, outbox qui progresse. Si la méthode provider ne peut pas être confirmée : escalader, ne pas improviser de `pg_restore` sur la branche active.

Lacunes à dire : restauration Neon/PITR **jamais exercée** (ni staging ni prod), rétention/RPO/RTO inconnus, `OPS-002`/`OPS-003` toujours ouverts dans `decision-registry.md`.

---

## 5. ADR-047 — décision formelle requise (GO nommé)

État actuel (lu dans `docs/decisions/ADR-047-better-auth-migration.md`, ligne 3) : « **Statut : accepté (code livré, bascule distante en attente de validation explicite)** ». Aucune référence ADR-047 dans `docs/operations/decision-registry.md`. Aucun GO nommé/daté, aucune acceptation des risques, aucune trace de validation de la checklist runbook §1.

Pour valider ADR-047 côté production, il manque :

1. Un **GO nommé et daté** (Hamza) dans ADR-047 ou le registre de décisions, avec le périmètre exact : fusion #94 dans `main` + bascule de l'authentification de `passness.com` + exécution du rattachement Clerk.
2. La référence à ce dossier et le statut des prérequis §1–§4 (au minimum : migrations appliquées, variables prod complètes, worker prod vérifié, Stripe webhooks vérifiés, scheduler prod opérationnel ou risque accepté).
3. L'**acceptation explicite des risques résiduels** : rollback jamais exercé (RTO non mesuré), restauration Neon/PITR non prouvée, crons prod non déclenchés sans scheduler, communication utilisateurs (mot de passe oublié + réactivation 2FA), sort des comptes Clerk non migrés / comptes sociaux.
4. Le **plan de sortie de Clerk** : date de révocation, mise à jour `DPO-005` / `subprocessors-inventory.md`, suppression de `legacy_clerk_id` après la fenêtre de retour arrière (runbook §6).
5. La confirmation que la checklist opérateur `docs/operations/live-operator-checklist.md` (secrets prod, etc.) est complétée pour ce périmètre.

Proposition de mention à ajouter (à adapter/signer par Hamza) :

> **GO production Better Auth** — décidé par Hamza le `<AAAA-MM-JJ>T<HH:MM>Z`. Périmètre : fusion PR #94 (`1a15c0d8` → `main`), bascule `passness.com` sur Better Auth, rattachement des comptes Clerk. Prérequis vérifiés : `docs/operations/preflight-cutover-prod-pr94-2026-12-20.md` §… (références des preuves). Risques acceptés : rollback non exercé (RTO non mesuré), restauration Neon/PITR non prouvée, [autres]. Fenêtre de retour arrière : `<durée>` ; sortie de Clerk : `<date>`.

---

## 6. Séquençage production et état actuel (lecture seule)

### 6.1 Ce qui se passe exactement au merge de #94

1. **Merge de #94 (`staging` → `main`)** : la PR est `MERGEABLE/CLEAN` (tête `1a15c0d824e0730981c6e1b3a5ad46ee38406cda`, 36/36 checks verts, 0 revue). L'arbre apporte 44 commits et 145 fichiers depuis `main` (`9647 insertions / 1076 deletions`) — pas seulement Better Auth : tout le lot staging accumulé depuis `5dd6edd`.
2. **Vercel Production** : le projet `passness-staging` (Owner team `passness`, Root Directory `apps/web`, Node 24.x, **Production Branch = `main`**) déclenche un build de production sur le push `main` ; à l'état `READY`, le domaine de production `passness.com` est assigné au nouveau déploiement (sous réserve d'une protection de déploiement non inspectée ici ; aucun gate manuel n'est documenté). Repère de durée : dernier déploiement prod `dpl_H2ZF1…` créé 2026-11-18T02:02:50Z, `timeToReady` ≈ 92 s, `READY` ~02:04:54Z (build `pnpm exec next build`).
3. **Migrations** : le build Vercel n'exécute aucune migration (`apps/web` : `build = next build` ; `apps/web/vercel.json` ne contient que des crons). Les migrations `0063`/`0064` doivent être appliquées manuellement sur la base prod avec `DATABASE_DIRECT_URL` (§1.3) — recommandé **avant** le merge car additives et ignorées par le code Clerk actuel.
4. **Bascule d'authentification** : dès que le nouveau déploiement sert `passness.com`, le code Better Auth remplace Clerk. `/api/auth/ok` (catch-all Better Auth) passe de 404 (constaté aujourd'hui sur le code Clerk) à 200 (constaté sur staging) ; `/api/cron/*` n'est plus bloqué par le middleware Clerk (404 `x-matched-path: /_not-found` aujourd'hui) et répond 401 `{"error":"Unauthorized"}` sans secret.
5. **Rattachement des comptes Clerk** : la commande `db:migrate-clerk-accounts -- --apply` (§1.4/§4.1) crée une identité Better Auth sans mot de passe pour chaque `users` Clerk éligible et remplace `oidc_subject` (Clerk) par l'identifiant Better Auth, en conservant le Clerk dans `legacy_clerk_id`. **Ordre impératif** : ne pas l'appliquer avant que le code Better Auth serve le trafic (l'ancien code Clerk ne retrouverait plus les comptes migrés) ; ne pas la retarder après la bascule (les comptes Clerk ne peuvent pas se connecter ni créer leur mot de passe avant rattachement). À exécuter dans la même fenêtre que le merge, juste après que le déploiement est `READY`/aliassé : simulation, puis `--apply`, puis vérifications. Communication utilisateur : « Mot de passe oublié » pour définir le mot de passe ; loueurs et admins réactivent leur 2FA (secrets TOTP non repris).
6. **Crons** : aucun déclencheur production n'existe (voir §6.3). Après #94, les 4 routes critiques sont joignables mais ne tourneront pas sans scheduler prod.
7. **Webhooks Stripe** : les routes publiques `/api/webhooks/stripe/{platform,connect}` restent inchangées (signature Stripe, hors session) ; vérifier que les endpoints du mode TEST (ou LIVE si activé) pointent vers `passness.com` et que les secrets Vercel correspondent (§2.4).
8. **Post-cutover (après GO)** : vérifier `/api/auth/ok` 200, `/sign-in` 200, `/api/cron/expire-holds` 401 sans secret, `POST /api/webhooks/stripe/platform` sans signature → 400 (comportement déjà observé sur le build actuel), logs Vercel, un parcours de connexion/réinitialisation contrôlé. Ne pas supprimer les variables Clerk avant la fin de la fenêtre de retour arrière.

### 6.2 État actuel vérifié (2026-12-20, lecture seule)

| Élément | Observation |
| --- | --- |
| `origin/main` | `5dd6edd62904421f73e36ac9440e801843d8bdcb` (« Merge pull request #86 from Sshindraa/staging ») |
| `origin/staging` / tête PR #94 | `1a15c0d824e0730981c6e1b3a5ad46ee38406cda` ; `gh pr view 94` : OPEN, base `main`, `MERGEABLE`/`CLEAN`, 36/36 checks `pass`, 0 revue |
| Alias `passness.com` | → `dpl_H2ZF1CFUHFDWizKuaiFE9X39bzgP`, cible `production`, `READY`, créé 2026-11-18T02:02:50Z, SHA `5dd6edd` (`main`) — code Clerk |
| Alias `passness-staging.vercel.app` | → `dpl_4HA9EtFpbbqJC59m1s4xQHZMpcra`, cible `preview`, `READY`, créé 2026-12-20T11:24:00Z, SHA `1a15c0d` (`staging`) |
| `GET https://passness.com/` | 200 (`server: Vercel`) |
| `GET https://passness.com/api/auth/ok` | **404** (pas de route Better Auth sur le code prod actuel) |
| `GET https://passness.com/api/cron/expire-holds` | **404** (`x-matched-path: /_not-found`) : bloqué par le middleware Clerk (`apps/web/src/middleware.ts` sur `main`, `/api/cron` absent des routes publiques) — ce n'est pas une preuve d'absence de route |
| `POST https://passness.com/api/webhooks/stripe/platform` (corps vide) | 400 (route joignable, signature refusée) |
| `GET https://passness.com/sign-in`, `/fr/search` | 200 / 200 |
| `GET https://passness-staging.vercel.app/api/auth/ok` | 200 ; `/api/cron/expire-holds` → 401 |
| Plan Vercel team `passness` | `hobby` (ADR-048 : pas d'usage commercial ; crons minute impossibles) |
| Domaine | `passness.com` rattaché au projet `passness-staging` (nameservers Cloudflare, domaine `misconfigured` côté Vercel mais servi effectivement). Pas de `www.passness.com` résolu (`curl` : could not resolve host). |

### 6.3 Crons production — GAP (aucun déclencheur)

- `apps/web/vercel.json` (branche `staging` et `main`) : un seul cron, `/api/cron/process-product-analytics`, `17 3 * * *` (quotidien). Les 4 routes critiques (`expire-holds`, `reconcile-payments`, `process-compensations`, `process-refund-requests`) n'y figurent plus depuis `d8a18d2` (« use Cloudflare scheduler for staging », 2026-08-26). L'ADR-009 suppose un plan Pro pour une exécution chaque minute ; le projet est en Hobby.
- `apps/staging-cron/wrangler.toml` : Worker Cloudflare `passness-staging-cron`, cron `*/15 * * * *`, `CRON_TARGET_URL=https://passness-staging.vercel.app` — **cible staging uniquement**.
- Contrôles Cloudflare (Wrangler, 2026-12-20 ~12:34Z, lecture seule) : compte connecté ; `passness-staging-cron` a des déploiements (dernier changement de secret `2026-12-19T23:50:07Z`, version `e1ced289…`), secret `CRON_SECRET` présent, `GET /health` → 200 `ok`. `passness-production-cron` **n'existe pas** sur le compte (code 10007).
- Conséquence : après fusion de #94, les routes cron seront joignables (nouveau proxy, `/api/cron(.*)` public) mais **aucun appel** ne les déclenchera en production tant qu'un scheduler prod n'est pas configuré (Cloudflare Worker dédié ou Vercel Pro avec crons déclarés). Sans cela : holds non expirés, paiements non réconciliés, compensations et remboursements non traités.

Action Hamza (après décision sur le plan) : créer/déployer le scheduler production ciblant `https://passness.com`, portant le même `CRON_SECRET` que Vercel Production, intervalle à décider (aligné sur la veille Neon et le plan), puis vérifier un tick : logs `outcome: ok`, 4 × 200 et un `SELECT` en base prod montrant les transitions attendues (`HELD` → `EXPIRED` ; `REQUIRES_PAYMENT_METHOD` échu → tentative/paiement `CANCELLED`, blocs/allocations `RELEASED`). Toute exécution de route cron avec secret est une écriture prod : uniquement après GO.

### 6.4 Ce que le merge ne fait pas

- Pas de migration automatique ; pas de redéploiement worker ; pas de création de scheduler ; pas de modification Stripe, DNS, Cloudflare ou Neon.
- Ne supprime pas Clerk (variables conservées ; compte et données Clerk inchangés jusqu'à la décision §6 du runbook).
- Ne prouve pas la mise en service d'un worker production : sans worker, outbox, documents et e-mails restent non traités.

### 6.5 Plan Vercel / exploitation

Team `passness` en plan **Hobby**. ADR-048 (2026-11-18) : Hobby est interdit pour un usage commercial et ne permet pas les crons à la minute ; promotion Pro recommandée avant le lancement commercial. À arbitrer par Hamza en même temps que le scheduler de production.

---

## 7. Preuves des contrôles (horodatage UTC)

- `gh pr view 94` (~12:23Z) : head `1a15c0d824e0730981c6e1b3a5ad46ee38406cda`, `OPEN`, `MERGEABLE`, `CLEAN`, 36/36 checks `pass`, 0 revue.
- `git rev-parse origin/staging origin/main` : `1a15c0d…`, `5dd6edd…` ; `git diff --shortstat origin/main...origin/staging` : 145 fichiers, +9647/−1076 ; 64 migrations.
- Vercel CLI 69.6.0 : `whoami = sschindraa` ; `teams ls` → `passness` (hobby) ; `projects ls` → `passness-staging` (dernière URL prod `https://passness.com`) ; `project inspect` → Root `apps/web`, Node 24.x, Production Branch `main` ; `alias ls` → `passness.com → dpl_H2ZF1…`, `passness-staging.vercel.app → dpl_4HA9…` ; `env ls --environment production --json` → 26 clés/types listés §2.1 (aucune valeur exposée).
- Inspect déploiements : `dpl_H2ZF1…` cible production, READY, `createdAt` 1794967370255 = 2026-11-18T02:02:50Z, `timeToReady` 92 405 ms ; `dpl_4HA9…` cible preview, READY, créé 2026-12-20T11:24:00Z.
- HTTP (curl, ~12:26–12:35Z) : résultats §6.2 ; `passness.com/api/auth/ok` 404, `passness-staging.vercel.app/api/auth/ok` 200.
- SSH `sokar` (~12:31Z) : utilisateur `deploy`, `hostname sokar`, `pgrep` → PID 947079 `node dist/index.js` (lstart Sat Dec 19 21:54:03 2026), seul répertoire Passness `passness-staging-worker`, `docker ps` → permission denied.
- Wrangler 4.164.0 (~12:34Z) : `passness-staging-cron` `secret list` → `CRON_SECRET` (secret_text) ; `deployments list` → dernier changement 2026-12-19T23:50:07Z (version `e1ced289…`) ; `/health` → 200 `ok` ; `passness-production-cron` → code 10007 (n'existe pas).
- `neonctl me` : non connecté → base prod non consultée.
- Aucune écriture prod, aucun merge, aucun push `main`, aucun `--apply`, aucune valeur de secret affichée.

## 8. Limites du dossier

- Les valeurs des variables Vercel ne sont pas lisibles via `env ls --json` (le champ valeur est absent) : toute vérification de forme/longueur/domaine se fait dans le dashboard par Hamza (§2.3).
- `neonctl` non connecté et aucune URL de base dans le shell : état DB prod, PITR et restauration non vérifiés.
- Aucune clé Stripe : webhooks prod non vérifiés.
- Accès Docker root absent : l'existence d'un worker prod sur `sokar` (ou ailleurs) ne peut pas être exclue ; en l'état rien ne l'atteste.
- Le dossier ne constitue pas un GO : il documente les prérequis restants pour la décision de Hamza (condition 3 de `t_10086481`).
