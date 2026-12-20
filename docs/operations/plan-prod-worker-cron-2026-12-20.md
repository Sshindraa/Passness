# Plan et pré-vol — Production : worker, scheduler/cron, env manquants, rollback (2026-12-20)

- **Carte** : `t_9a9cc2e4` (Lead), suite de `t_b29276e2` (PV cutover #94) et `t_3ba14218` (preflight).
- **Portée de cette carte** : **lecture seule**. Aucune écriture Vercel, Cloudflare, DNS, Stripe, Neon,
  worker ni base production n'a été effectuée pour produire ce dossier (seule exception : un projet
  Vercel vide créé par erreur par la CLI puis signalé §1.6, sans déploiement).
- **GO** : Hamza, chat 2026-12-20 14:07 CET (« go »), consigné par l'opérateur avant exécution. Il
  autorise l'exécution du périmètre décrit ici par les cartes d'exécution suivantes, **sans nouveau
  GO**, dès que ce plan est posé. Les actions opérateur (root `sokar`, secrets fournisseur, Neon,
  Clerk) restent à faire par Hamza ou l'opérateur habilité.
- **Hors périmètre** : DNS, Stripe (configuration/activation), autres écritures base, merge vers
  `main` sans nécessité.
- **Accès utilisés (lecture seule)** : Wrangler 4.176.0 (compte `hamza.akkif@outlook.fr`,
  `ab0bf59c…`), CLI Vercel 69.6.0 (`sshindraa`, team `passness`), `ssh sokar` (utilisateur
  `deploy`), `psql` via `~/passness-dryrun/prod.env` (mode 600, jamais affiché), `curl` HTTP.
  Aucune valeur de secret, aucune PII, aucune URL de base dans ce document.
- **Sources** : `docs/operations/pv-cutover-prod-pr94-2026-12-20.md`,
  `docs/operations/preflight-cutover-prod-pr94-2026-12-20.md`,
  `docs/implementation/pv-scheduler-crons-staging-2026-12-19.md`,
  `docs/implementation/pv-worker-staging-email-brand-2026-12-19.md`,
  `docs/operations/staging-preflight.md`, `docs/operations/staging-rollback.md`,
  `docs/implementation/environments.md`, `docs/runbooks/20b-workers-crons-stopped.md`,
  `docs/runbooks/auth-better-auth-cutover.md`, ADR-014, ADR-048, ADR-050.

## 0. Synthèse

| # | Réserve | État pré-vol 2026-12-20 | Plan |
| --- | --- | --- | --- |
| 1 | Worker production | Absent de `sokar` (seul le worker staging PID 947079 tourne) | Conteneur Docker `passness-production-worker` sur `sokar`, image buildée depuis `main@9af4e3cf`, 11 clés, `WORKER_INTERVAL_MS=900000` — §3.5 |
| 2 | Scheduler/cron production | Worker Cloudflare `passness-production-cron` inexistant (code 10007) ; seul `passness-staging-cron` existe | Nouvel app `apps/production-cron` (clone staging), trigger `*/15`, cible `https://passness.com`, rotation `CRON_SECRET` Production + redéploiement Vercel — §3.1, §3.2, §3.3, §3.4 |
| 3 | Env Vercel Production | `SUPPORT_EMAIL`, `INVITATION_SECRET`, `DATABASE_DIRECT_URL` posés le 2026-12-20 12:46:45–48Z (avant le déploiement prod de 12:49Z). **Manquants** : `R2_BUCKET_NAME`, `AUTH_EMAIL_FROM`. Aucun bucket R2 prod n'existe | Créer `passness-production-documents` (juridiction EU), poser `R2_BUCKET_NAME` et `AUTH_EMAIL_FROM=Passness <noreply@passness.com>` (identique au défaut code), puis redéployer — §3.2, §3.3 |
| 4 | Rollback / export Clerk | Vercel rollback non exercé (cible précédente `dpl_H2ZF1…` READY, code Clerk) ; Neon PITR non exercé (aucun accès Neon) ; export CSV Clerk non fait | Exercice rollback Vercel contrôlé possible après le nouveau déploiement (même SHA) ; PITR Neon et export Clerk = procédures opérateur — §3.6 |

**Impact à connaître avant exécution** : les ticks `*/15` et le premier cycle worker agiront sur les
données de production existantes (compteurs §1.4) : 3 brouillons `HELD` échus depuis le 2026-08-26
→ `EXPIRED`, 2 brouillons `PAYMENT_PROCESSING` et 2 paiements `REQUIRES_PAYMENT_METHOD`
(environnement **TEST**) → `CANCELLED` avec annulation des PaymentIntents TEST correspondants, blocs
et allocations `RELEASED` ; le worker traitera 1 événement outbox `BOOKING_CONFIRMED` en attente
(documents PDF + stockage R2 + tentative d'e-mail vers une adresse de test non routable
`@example.com`, pas un client réel). Aucun paiement LIVE, aucun e-mail client réel.

---

## 1. Pré-vol lecture seule (constats datés)

### 1.1 Cloudflare (Wrangler, 2026-12-20 13:06–13:10Z)

| Élément | Observation |
| --- | --- |
| Compte | `hamza.akkif@outlook.fr`, compte `ab0bf59c…`, OAuth valide, scope `workers` write |
| `passness-production-cron` | **Inexistant** — `deployments list` → code 10007 ; `secret list` → « run `wrangler deploy` first » |
| `passness-staging-cron` | Présent ; `secret list` → `CRON_SECRET` (`secret_text`) ; dernier changement de secret `2026-12-19T23:50:07Z`, version active `e1ced289-88ba-44e4-a803-952f918f56db` |
| R2 (juridiction `eu`) | `uttily-staging-documents` (15 objets, 3,27 Mo, EEUR) et `uttily-staging-photos` (1 objet, EEUR). **Aucun bucket de production** |
| R2 compte | L'empreinte SHA-256 de `R2_ACCOUNT_ID` du worker staging égale celle du compte Wrangler `ab0bf59c…` → même compte Cloudflare |

### 1.2 Vercel (CLI 69.6.0, 2026-12-20 13:07–13:12Z)

| Élément | Observation |
| --- | --- |
| Team | `passness`, plan **Hobby** (rappel ADR-048 : usage commercial interdit, crons minute impossibles) |
| Projet | `passness-staging` (Root `apps/web`, Production Branch `main`) |
| Production actuelle | `dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom` — `READY`, cible `production`, créé `2026-12-20T12:49:21Z`, SHA `9af4e3cf` (`main`), alias `passness.com` |
| Production précédente | `dpl_H2ZF1CFUHFDWizKuaiFE9X39bzgP` — `READY`, `passness-staging-m8m1yqb83-uttily.vercel.app`, créé `2026-11-18T02:02:50Z` (code Clerk, cible de rollback Hobby) |
| `origin/main` | `9af4e3cfa15328fbd908064b2d8e05a365d3e0c5` ; `origin/staging` `3d77701…` |
| Env Production (29 clés, noms/types seulement) | `BETTER_AUTH_SECRET` sensitive, `BETTER_AUTH_URL` plain, `CLERK_SECRET_KEY`, `CRON_SECRET` **sensitive** (non lisible), `DATABASE_DIRECT_URL` sensitive, `DATABASE_URL` sensitive, `INVITATION_SECRET` sensitive, `NEXT_PUBLIC_*`, `PAYMENTS_LIVE_ENABLED` sensitive, `PUBLIC_APP_URL` encrypted, `PUBLIC_SEARCH_CURSOR_SECRET`, `R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY` sensitive, `R2_ACCOUNT_ID`/`R2_PHOTOS_BUCKET_NAME` encrypted, `RESEND_API_KEY` sensitive, `STRIPE_*` sensitive, `SUPPORT_EMAIL` encrypted, `TURNSTILE_SECRET_KEY` sensitive |
| Env manquantes | `R2_BUCKET_NAME` **absente**, `AUTH_EMAIL_FROM` **absente** |
| Horodatage env | `SUPPORT_EMAIL` 12:46:45Z, `INVITATION_SECRET` 12:46:47Z, `DATABASE_DIRECT_URL` 12:46:48Z — posés juste avant la création du déploiement prod `dpl_B1Qq…` (12:49:21Z) |
| `CRON_SECRET` | Type `sensitive` : illisible via la CLI. Toute mise en service du Worker prod exige une **rotation** (nouvelle valeur posée sur Vercel Production + Worker prod) **et un nouveau déploiement** pour que Vercel applique la nouvelle valeur (les env changent uniquement pour les nouveaux déploiements) |

### 1.3 `sokar` (SSH `deploy`, 2026-12-20 13:06–13:10Z)

| Élément | Observation |
| --- | --- |
| Capacité | 4 vCPU ; RAM 7,7 Go dont **5,0 Go disponibles** ; disque `/` 72 Go dont **23 Go libres** (69 % utilisé) ; load 0,52 |
| Worker staging | PID `947079` (`deploy`, `node dist/index.js`, démarré `2026-12-19T21:54:03Z`), **35 Mo RSS**, 0 % CPU ; `/home/deploy/passness-staging-worker` 48 Mo |
| Worker production | **Aucun** répertoire ni processus prod ; seul `passness-staging-worker` existe |
| Docker | CLI 29.1.3 et Compose 2.40.3 présents ; socket `unix:///var/run/docker.sock` **non accessible** à `deploy` (`permission denied`), `sudo -n` exige un mot de passe → build/run conteneur = **opérateur root** |
| Autres charges | autres projets (`goldbot`, `suppernote`, Postgres locaux) cohabitent ; ADR-014 accepte la cohabitation pour le MVP |

### 1.4 Base production (psql lecture seule, `~/passness-dryrun/prod.env`, 13:09Z)

| Compteur | Valeur |
| --- | --- |
| `drizzle.__drizzle_migrations` | **64** |
| `users` / `organizations` | 3 / 1 (1 utilisateur `@example.com`, compte de test) |
| `bookings` | 1 — `CONFIRMED`, créée `2026-08-26 19:15:33Z` ; client et loueur = adresse de test `@example.com` |
| `booking_drafts` | 6 : **3 `HELD`** (échéances `2026-08-26T17:30–17:41Z`, toutes échues), **2 `PAYMENT_PROCESSING`** (échéances `2026-08-26T19:00–19:15Z`, échues), 1 `CONVERTED` |
| `payments` | 3 : **2 `REQUIRES_PAYMENT_METHOD`** (environnement **TEST**, échéances `19:22–19:36Z`, échues), 1 `SUCCEEDED` (TEST) |
| `payment_attempts` | 3 : **2 `REQUIRES_PAYMENT_METHOD`** dus (`reconcile_after` échu), 1 `SUCCEEDED` ; 3 avec `provider_payment_intent_id` |
| `allocations` | 5 `ALLOCATED`, 1 `CONVERTED` |
| `inventory_blocks` | 1 `BOOKING/ACTIVE`, 3 `HOLD/ACTIVE` (échues), 1 `HOLD/CONVERTED`, 2 `HOLD/PAYMENT_PROCESSING` (échues) |
| `outbox_events` | **1 `PENDING`** : `BOOKING_CONFIRMED` v1, agrégat `BOOKING`, `attempt_count=0`, créé `2026-08-26T19:15:33Z`, clés payload `bookingId,draftId,organizationId,paymentId` |
| `documents` / `document_render_snapshots` / `outbox_effects` / `notifications` / `notification_deliveries` / `refunds` | 0 / 0 / 0 / 0 / 0 / 0 |

Conséquences : au premier tick du scheduler, `expire-holds` expirera les 3 `HELD` et
`reconcile-payments` annulera les 2 paiements TEST échus (appels Stripe **TEST**). Au premier cycle
worker, l'événement `BOOKING_CONFIRMED` sera traité (documents PDF → R2, puis e-mail de confirmation
vers l'adresse de test non routable `@example.com` ; comportement attendu : refus déterministe du
fournisseur, aucune livraison à un client réel, comme observé en staging). Aucune notification de
rappel n'existe (elles ne sont planifiées qu'à la confirmation).

### 1.5 HTTP production (13:17Z)

| Requête | Résultat |
| --- | --- |
| `GET https://passness.com/api/auth/ok` | **200** `{"ok":true}` |
| `GET https://passness.com/api/cron/expire-holds` (sans auth) | **401** `{"error":"Unauthorized"}` — handler atteint (pas le proxy), route prête à recevoir `Bearer CRON_SECRET` |
| `GET https://passness.com/sign-in` | **200** |

### 1.6 Incident d'outillage à nettoyer (aucun impact prod applicatif)

La commande en lecture seule `pnpm dlx vercel rollback status --scope passness --yes` lancée depuis
le worktree non lié a été interprétée par la CLI 69.6.0 comme un `link` et a **créé un projet Vercel
`t_9a9cc2e4`** dans la team `passness` (Root `.`, branche de production `main`, connecté au dépôt
GitHub `Sshindraa/Passness`), et ajouté `.vercel` au `.gitignore` local (retiré aussitôt). Le projet
n'a **aucun domaine ni variable** ; le push de la branche de cette PR y a déclenché un build
automatique (sans impact sur `passness.com`). La suppression du projet exige une approbation humaine
(`vercel project rm t_9a9cc2e4 --scope passness --confirm-name t_9a9cc2e4`) : **à faire par Hamza**,
ou par une carte d'exécution uniquement avec son approbation explicite. Leçon : toujours cibler un
projet/déploiement explicite (`-p passness-staging` ou ID de déploiement) et ne jamais lancer
`vercel rollback status` sans projet lié.

---

## 2. Décisions verrouillées (Lead)

| ID | Décision | Justification |
| --- | --- | --- |
| **D1** | Créer un workspace dédié **`apps/production-cron`** (`@passness/production-cron`), copie de `apps/staging-cron` avec `name = "passness-production-cron"`, `CRON_TARGET_URL = "https://passness.com"`, `crons = ["*/15 * * * *"]`, `USER_AGENT = 'passness-production-cron/1'`, événement de log `passness_production_cron_result`, message d'échec « route cron production ». `apps/staging-cron` n'est pas modifié. | Même design que staging sans coupler les deux environnements ; `wrangler deploy --name` ne suffit pas car `CRON_TARGET_URL` resterait la cible staging. |
| **D2** | **Rotation du `CRON_SECRET` Production** : nouvelle valeur aléatoire (≥ 32 octets, jamais affichée), posée sur Vercel Production (`env add --force`), puis **redéploiement Production** pour l'appliquer, puis Worker prod avec le même secret (lu depuis un fichier temporaire mode 600, supprimé après). | Le `CRON_SECRET` Production est `sensitive` (illisible) ; Vercel n'applique un changement d'env qu'aux nouveaux déploiements. |
| **D3** | Bucket documents prod : **`passness-production-documents`**, création Cloudflare R2 **juridiction `eu`** (`--jurisdiction eu`), distinct des buckets photos et staging. Valeur Vercel `R2_BUCKET_NAME` posée en **Config non sensible** (`--no-sensitive`). | Aucun bucket prod n'existe ; ADR-014 impose `eu` ; un nom de bucket n'est pas un secret. |
| **D4** | **`AUTH_EMAIL_FROM` = `Passness <noreply@passness.com>`**, explicite (Config non sensible), identique au défaut code `DEFAULT_FROM` (`apps/web/src/lib/auth-email.ts`). | Aucun changement de comportement, retire le fallback implicite ; cohérent avec `RESEND_FROM_EMAIL` staging/worker. |
| **D5** | Worker prod : conteneur Docker **`passness-production-worker`** sur `sokar`, image `passness-worker:prod-9af4e3cf` buildée depuis un `git archive` propre de `main@9af4e3cf` via `Dockerfile.worker` (`--target production`), 11 clés dans `/home/deploy/passness-production-worker/.env.worker` (mode 600), durcissement identique à `docker-compose.worker.yml` (UID 1001, read-only, cap-drop ALL, no-new-privileges, 512 Mo, 1 CPU, init, logs rotés), `WORKER_INTERVAL_MS=900000`. | Capacité `sokar` suffisante (5 Go libres, staging 35 Mo) ; cohabitation acceptée ADR-014 ; `WORKER_INTERVAL_MS=900000` aligné scheduler `*/15` et veille Neon (ADR-050). |
| **D6** | Rollback : exercice **Vercel** possible après le redéploiement (cible `dpl_B1Qq…`, même SHA que le nouveau, avant démarrage du worker) ; **Neon PITR** et **export CSV Clerk** restent des procédures opérateur (pas d'accès Neon/Clerk ici). | Limite Hobby (rollback vers l'immédiat précédent uniquement) ; pas de risque à exercer un aller-retour entre deux déploiements de même SHA avant le worker ; PITR exige un accès Neon et la confirmation provider (OPS-002/OPS-003). |

---

## 3. Plan d'exécution

Chaque étape est prévue pour une carte d'exécution ultérieure (assignée à `passness-dev`), avec le GO
du 2026-12-20 14:07 CET. Toute commande est prête à l'emploi ; aucune valeur de secret ne doit être
affichée, collée dans une carte, un PV ou un commit.

### 3.1 Étape S1 — Code du scheduler production (`apps/production-cron`)

Fichiers à créer (calqués sur `apps/staging-cron`) :

- `apps/production-cron/package.json` : `name: "@passness/production-cron"`, mêmes scripts
  (`typecheck`, `test`, `test:fast`, `build` → `node --check src/index.mjs`).
- `apps/production-cron/wrangler.toml` :
  ```toml
  name = "passness-production-cron"
  main = "src/index.mjs"
  compatibility_date = "2026-08-26"

  [vars]
  CRON_TARGET_URL = "https://passness.com"

  [triggers]
  crons = ["*/15 * * * *"]
  ```
- `apps/production-cron/src/index.mjs` : même code que staging, avec `USER_AGENT =
  'passness-production-cron/1'`, logs `passness_production_cron_result` /
  `passness_production_cron_request_failed`, erreur « Au moins une route cron production a échoué. »,
  `CRON_PATHS` inchangés (4 routes), `/health` → `ok`.
- `apps/production-cron/src/index.test.mjs` : mêmes tests adaptés (URL, UA, message d'erreur, 4 appels
  séquentiels avec `Authorization: Bearer`, échec si une route échoue).
- `apps/production-cron/README.md` : commandes `wrangler secret put` / `deploy` avec
  `--config apps/production-cron/wrangler.toml`, cible `passness.com`, secret = `CRON_SECRET` Vercel
  Production.

Vérifications : `pnpm --filter @passness/production-cron test` (tous verts), `pnpm check:fast`, PR
docs/code vers **`staging`** uniquement (jamais `main`), CI verte, merge staging.

- **Impact prod** : aucun (nouveau workspace non déployé par Vercel).
- **Réversibilité** : retirer le workspace ; aucun état distant.
- **Preuve attendue** : sortie test + run CI + SHA du merge staging.

### 3.2 Étape S2 — Bucket R2 prod et variables Vercel Production

Précondition : Hamza confirme dans le dashboard Vercel Production que `STRIPE_ENVIRONMENT=TEST` et
`PAYMENTS_LIVE_ENABLED=false` (valeurs sensibles non lisibles via CLI ; cohérent avec les 3
paiements `environment=TEST` en base). Si `LIVE` : **bloquer** avant S4 (les ticks toucheraient
Stripe LIVE).

```bash
# 1) Bucket documents production, juridiction EU (jamais staging/photos)
pnpm dlx wrangler r2 bucket create passness-production-documents --jurisdiction eu
pnpm dlx wrangler r2 bucket list -J eu
pnpm dlx wrangler r2 bucket info passness-production-documents -J eu

# 2) Nouveau CRON_SECRET dans un fichier temporaire (jamais affiché, sans saut de ligne)
umask 077
SECRET_FILE="$(mktemp)"
openssl rand -base64 48 | tr -d '\n' > "$SECRET_FILE"
test "$(wc -c < "$SECRET_FILE" | tr -d ' ')" -ge 32

# 3) Vercel Production : rotation CRON_SECRET (sensitive) + R2_BUCKET_NAME + AUTH_EMAIL_FROM (config)
pnpm dlx vercel env add CRON_SECRET --environment production --force --sensitive \
  --scope passness -p passness-staging -y < "$SECRET_FILE"
printf '%s' 'passness-production-documents' | pnpm dlx vercel env add R2_BUCKET_NAME \
  --environment production --no-sensitive --scope passness -p passness-staging -y
printf '%s' 'Passness <noreply@passness.com>' | pnpm dlx vercel env add AUTH_EMAIL_FROM \
  --environment production --no-sensitive --scope passness -p passness-staging -y

# 4) Contrôle noms/types/horodatage UNIQUEMENT (ne jamais afficher la sortie brute --json :
#    elle contient les valeurs lisibles des variables Config)
pnpm dlx vercel env ls --environment production --scope passness -p passness-staging --json \
  | jq -r '(.envs // .)[] | select(.key=="R2_BUCKET_NAME" or .key=="AUTH_EMAIL_FROM" or .key=="CRON_SECRET") | [.key,.type,((.target//[])|join(",")),(.updatedAt//.createdAt//"")] | @tsv'
```

Attendu : bucket `passness-production-documents` listé en `eu` ; `R2_BUCKET_NAME` et
`AUTH_EMAIL_FROM` présents (`config`), `CRON_SECRET` `sensitive` avec un horodatage mis à jour.

- **Impact** : bucket vide créé ; env Production mis à jour mais **pas encore actif** sur le
  déploiement courant (les anciens déploiements gardent l'ancienne env). Aucun trafic cron.
- **Réversibilité** : réécrire/supprimer `R2_BUCKET_NAME`/`AUTH_EMAIL_FROM` ; le bucket ne peut être
  supprimé que vide ; l'ancienne valeur de `CRON_SECRET` est perdue (mais jamais utilisée par un
  Worker prod). Redéployer pour revenir à l'état antérieur si besoin.
- **Preuve attendue** : sorties R2 + tableau env (types/horodatages).

### 3.3 Étape S3 — Redéploiement Vercel Production (applique l'env) + exercice de rollback

```bash
# Redéploiement de la source actuelle (main@9af4e3cf) avec la nouvelle env
pnpm dlx vercel redeploy dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom --environment production --scope passness

# Identifier le nouveau déploiement et vérifier
pnpm dlx vercel ls --environment production --scope passness --limit 3
pnpm dlx vercel inspect <NEW_DEPLOYMENT_ID> --scope passness
pnpm dlx vercel alias ls --scope passness | grep -E 'passness\.com'
curl -sS -o /dev/null -w '%{http_code}\n' https://passness.com/api/auth/ok
curl -sS -o /dev/null -w '%{http_code}\n' https://passness.com/api/cron/expire-holds
```

Attendu : nouveau déploiement `READY`, cible `production`, SHA `9af4e3cf`, alias `passness.com`
déplacé dessus ; `/api/auth/ok` 200 ; `/api/cron/expire-holds` 401 `{"error":"Unauthorized"}`.
Si la CLI non interactive demande une confirmation ou si `redeploy` ne reprend pas la nouvelle env
(contrôle autoritatif = tick S4 en 401), fallback documenté : worktree propre sur
`9af4e3cfa15328fbd908064b2d8e05a365d3e0c5`, `vercel pull --environment=production`,
`vercel build --prod`, `vercel deploy --prebuilt --prod --scope passness` (sans exposer les env
tirées).

**Exercice de rollback Vercel (recommandé, avant démarrage du worker prod)** — même SHA des deux
côtés, fenêtre ≤ 2 min, uniquement si aucun trafic critique n'est en cours :

```bash
# Aller vers le précédent (dpl_B1Qq…, même code, ancienne env)
pnpm dlx vercel rollback dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom --scope passness --yes
pnpm dlx vercel alias ls --scope passness | grep -E 'passness\.com'
curl -sS -o /dev/null -w '%{http_code}\n' https://passness.com/api/auth/ok

# Retour vers le nouveau déploiement (précédent immédiat après le rollback)
pnpm dlx vercel rollback <NEW_DEPLOYMENT_ID> --scope passness --yes
pnpm dlx vercel alias ls --scope passness | grep -E 'passness\.com'
curl -sS -o /dev/null -w '%{http_code}\n' https://passness.com/api/auth/ok
```

Notes : pendant le rollback aller, l'ancien déploiement ne porte pas `R2_BUCKET_NAME` /
`AUTH_EMAIL_FROM` et l'ancien `CRON_SECRET` (aucun Worker prod encore actif) ; ne pas exercer après
le démarrage du worker. En cas d'anomalie, le second rollback rétablit immédiatement le nouveau
déploiement. **Ne jamais lancer `vercel rollback status` sans projet lié** (cf. §1.6). Si l'exercice
n'est pas réalisé, le consigner « non exercé » dans le PV.

- **Impact** : rebuild production (~2 min), bascule atomique de l'alias ; aucun changement de code.
- **Réversibilité** : `vercel rollback dpl_B1Qq…` (immédiat précédent, limite Hobby) ; l'exercice
  lui-même est réversible par le second rollback.
- **Preuve attendue** : ID du nouveau déploiement, SHA, alias, codes HTTP, sortie de l'exercice si
  réalisé.

### 3.4 Étape S4 — Déploiement du Worker Cloudflare `passness-production-cron` et preuve du tick

Préconditions : S1 mergé sur `staging` (code disponible localement), S2 + S3 faits, `$SECRET_FILE`
contenant le nouveau `CRON_SECRET` encore présent (mode 600).

```bash
# Déployer le Worker (crée le Worker et le trigger */15)
pnpm --filter @passness/production-cron test
pnpm dlx wrangler deploy --config apps/production-cron/wrangler.toml

# Poser le secret (même valeur que Vercel Production), jamais affiché, puis supprimer le fichier
pnpm dlx wrangler secret put CRON_SECRET --config apps/production-cron/wrangler.toml < "$SECRET_FILE"
rm -f "$SECRET_FILE"

# Contrôles
pnpm dlx wrangler deployments list --name passness-production-cron
pnpm dlx wrangler secret list --name passness-production-cron   # nom/type uniquement
curl -sS https://passness-production-cron.<sous-domaine-compte>.workers.dev/health  # attendu: ok
```

Note : `wrangler deploy` ne transfère pas les secrets ; entre le deploy et le `secret put`, un tick
échoue fail-closed avant tout `fetch` (log « CRON_SECRET est requis ») sans effet en base. Enchaîner
les deux commandes dans la même minute, idéalement juste après un tick `:00/:15/:30/:45`.

**Preuve d'exécution réelle** — attendre le tick suivant `*/15` avec :

```bash
pnpm dlx wrangler tail passness-production-cron --format json
```

Attendu dans `tail` : `event.cron = "*/15 * * * *"`, `outcome: "ok"`, 4 lignes
`passness_production_cron_result` `status: 200`, `ok: true` (`expire-holds`, `reconcile-payments`,
`process-compensations`, `process-refund-requests`). Puis logs Vercel du nouveau déploiement
(`vercel logs <NEW_DEPLOYMENT_URL> --scope passness` ou dashboard) : 4 lignes
`cron_expire_holds` / `cron_reconcile_payments` / `cron_process_compensations` /
`cron_process_refunds` `outcome: success`. Puis `SELECT` lecture seule en prod (mêmes requêtes que
§1.4) : attendu `booking_drafts` 3 `EXPIRED` + 2 `CANCELLED` + 1 `CONVERTED` ; `payments` 2
`CANCELLED` + 1 `SUCCEEDED` ; `payment_attempts` 2 `CANCELLED` + 1 `SUCCEEDED` ;
`inventory_blocks` 3 `HOLD/EXPIRED` + 2 `HOLD/RELEASED` + 1 `HOLD/CONVERTED` + 1 `BOOKING/ACTIVE`
(inchangés) ; `allocations` 5 `RELEASED` + 1 `CONVERTED` ; dus = 0 ; `outbox_events` inchangé
(1 `PENDING`) ; `migrations = 64`. Ne consigner que des compteurs.

- **Impact** : transitions normales des 3 holds et 2 paiements TEST échus de production ; appels
  Stripe **TEST** d'annulation des PaymentIntents ; aucune écriture sur les données saines.
- **Réversibilité** : supprimer le Worker (`pnpm dlx wrangler delete --name passness-production-cron`
  ou dashboard) stoppe les ticks ; les transitions déjà effectuées sont le cycle de vie normal et ne
  se « dé-annulent » pas (aucune donnée perdue). Le `CRON_SECRET` Vercel reste en place.
- **Preuve attendue** : sortie `tail` expurgée, logs Vercel, `SELECT` avant/après horodatés.

### 3.5 Étape S5 — Worker Docker `passness-production-worker` sur `sokar` (opérateur root)

Préconditions : S2 fait (bucket `passness-production-documents` créé) ; valeurs secrètes fournies par
Hamza/opérateur depuis le gestionnaire de secrets (jamais dans un chat/carte). `deploy` prépare les
fichiers ; le build et le démarrage Docker exigent **root** (`sudo` avec mot de passe ou opérateur).

Préparation (utilisateur `deploy`, écrivable) :

```bash
# Local : archive propre de main@9af4e3cf (pas de .env, pas de fichier non suivi)
git archive --format=tar.gz -o "$SCRATCH/passness-prod-worker-9af4e3cf.tar.gz" \
  9af4e3cfa15328fbd908064b2d8e05a365d3e0c5

# sokar (deploy)
ssh sokar
umask 077
mkdir -p /home/deploy/passness-production-worker/src /home/deploy/passness-production-worker/backups
chmod 700 /home/deploy/passness-production-worker
# copier l'archive puis : tar xzf ... -C /home/deploy/passness-production-worker/src
```

Fichier `/home/deploy/passness-production-worker/.env.worker` (mode **600**, propriétaire `deploy`,
écrit directement par l'opérateur — jamais `cat`, jamais dans l'historique) : **11 clés**
(`NODE_ENV=production` est fourni par l'image) :

| Clé | Valeur / source |
| --- | --- |
| `DATABASE_URL` | Neon prod **pooled** (`-pooler`) — secret, gestionnaire de secrets |
| `PUBLIC_APP_URL` | `https://passness.com` |
| `SUPPORT_EMAIL` | `support@passness.com` |
| `R2_ACCOUNT_ID` | `ab0bf59c3b7764fee741e3cf4affc772` |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | secret, gestionnaire de secrets — recommandé : jeton R2 prod dédié, accès limité à `passness-production-documents` |
| `R2_BUCKET_NAME` | `passness-production-documents` |
| `RESEND_API_KEY` | secret prod, gestionnaire de secrets |
| `RESEND_FROM_EMAIL` | `Passness <noreply@passness.com>` |
| `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID` | template Resend prod (secret/identifiant, gestionnaire de secrets ou dashboard Resend ; ne pas recopier un ID staging sans vérifier qu'il existe dans le compte prod) |
| `WORKER_INTERVAL_MS` | `900000` |

Vérifier la forme sans afficher les valeurs : `grep -c '^[A-Z0-9_]*=' .env.worker` → **11** ;
`stat -c '%a %U:%G' .env.worker` → `600 deploy:deploy`.

Build + démarrage (root sur `sokar`, à faire par Hamza/opérateur ; la carte d'exécution bloque
`needs_input` à cette étape si l'accès root/navigateur n'est pas fourni) :

```bash
# Build image production depuis le checkout propre
sudo docker build --target production -f Dockerfile.worker \
  -t passness-worker:prod-9af4e3cf /home/deploy/passness-production-worker/src
sudo docker image inspect --format '{{.Id}}' passness-worker:prod-9af4e3cf \
  | tee /home/deploy/passness-production-worker/backups/image-prod-9af4e3cf.id

# Démarrage durci (équivalent docker-compose.worker.yml)
sudo docker run -d \
  --name passness-production-worker \
  --init --user 1001:1001 --restart unless-stopped \
  --read-only --tmpfs /tmp:noexec,nosuid,nodev,size=16m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 512m --memory-reservation 256m --cpus 1.0 \
  --stop-signal SIGTERM --stop-timeout 120 \
  --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 \
  --env-file /home/deploy/passness-production-worker/.env.worker \
  passness-worker:prod-9af4e3cf

sudo docker ps --filter name=passness-production-worker \
  --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.CreatedAt}}'
sudo docker logs --tail=100 passness-production-worker
```

Contrôles après démarrage (sans afficher les valeurs) :

```bash
# Noms de clés dans le conteneur (11 clés app + NODE_ENV/PATH/HOME/HOSTNAME/PWD de l'image)
sudo docker exec passness-production-worker env | cut -d= -f1 | sort
# Processus non-root, image épinglée
sudo docker inspect --format '{{.Config.User}} {{.Image}} {{.State.Status}}' passness-production-worker
# Logs structurés : cycles documents/emails/notifications, aucune erreur de configuration
sudo docker logs --since=5m passness-production-worker
```

Attendu : conteneur `Up`, processus `node dist/index.js` sous UID 1001, 11 clés app présentes
(parité fichier ↔ processus par empreinte, méthode `parity_check.py` de staging adaptée au
conteneur prod), premier cycle exécuté sans `WorkerConfigurationError` : traitement du
`BOOKING_CONFIRMED` en attente → documents générés et déposés dans `passness-production-documents`
(compter les objets R2 avec `wrangler r2 bucket info passness-production-documents -J eu`) ;
notification_deliveries/email vers l'adresse de test non routable `@example.com` (aucune livraison
à un client réel ; échec déterministe attendu). Ne pas rejouer une notification `FAILED`.

- **Impact** : démarrage du traitement outbox/notifications prod (cadence 15 min) ; premier cycle
  traite 1 événement historique de test (aucune donnée client réelle, aucun paiement LIVE).
- **Réversibilité** : `sudo docker stop passness-production-worker` (et `docker rename` éventuel) ;
  image `passness-worker:prod-9af4e3cf` conservée pour redémarrer ; aucun rollback antérieur
  n'existe pour le premier déploiement. Mise à jour ultérieure : construire une nouvelle image
  taguée SHA, arrêter/renommer l'ancien conteneur, démarrer la nouvelle image avec le même
  `.env.worker`, conserver l'ancienne image jusqu'à validation.
- **Preuve attendue** : `docker ps`, empreinte d'image, noms de clés, parité, logs du premier cycle,
  compteurs R2/documents/outbox avant/après, aucune valeur secrète.

### 3.6 Étape S6 — Rollback, Neon PITR, export CSV Clerk

| Sujet | Faisable dans l'environnement actuel ? | Procédure / décision |
| --- | --- | --- |
| Rollback Vercel | **Oui**, après S3, avant S5 (S3) | Aller-retour `vercel rollback` entre deux déploiements de même SHA `9af4e3cf` (§3.3) ; sinon consigner « non exercé ». Cible de rollback prod actuelle = `dpl_B1Qq…` (à remplacer par le nouveau déploiement après S3). Limite Hobby : uniquement l'immédiat précédent. |
| Rollback Better Auth → Clerk | Non exercé (hors périmètre : pas d'écriture DB) | Procédure inchangée `docs/runbooks/auth-better-auth-cutover.md` §3 + `db:migrate-clerk-accounts -- --rollback --apply` + redéploiement `dpl_H2ZF1…` (le rollback Vercel vers `dpl_H2ZF1…` n'est possible que tant qu'aucun autre déploiement prod n'est promu ; après S3, `dpl_B1Qq…` devient le précédent immédiat — consigner cette limite dans le PV). |
| Neon PITR | **Non** : `neonctl` absent, aucune clé API Neon, `OPS-002`/`OPS-003` ouverts, rétention/RPO/RTO `A_CONFIRMER` | Procédure opérateur (console Neon, projet `passness-production`) : geler les écritures (supprimer/pauser le trigger Cloudflare + arrêter le worker), noter heure UTC et SHAs, créer une **branche isolée** restaurée au point validé (PITR), vérifier `migrations = 64`, compteurs `users`/`bookings`/`outbox_events`/`documents`, mesurer RTO/RPO, puis supprimer la branche ou basculer les URLs d'env et redéployer/recréer le worker. Confirmer d'abord auprès de Neon la fenêtre de rétention, les droits et le plan (Free/Launch) ; si un coût ou un changement de plan est requis → **bloquer `needs_input`** avec l'option recommandée (Neon Launch, ADR-050). Ne jamais restaurer sur la branche servie. |
| Export CSV Clerk | **Non** : pas d'accès dashboard Clerk | Nécessaire avant **résiliation** de Clerk (runbook §6), pas pour le fonctionnement de la plateforme. Dashboard Clerk → Users → Export CSV (colonnes `id`, `email`, `provider`, `created_at`…), stocker chiffré hors dépôt (mode 600, jamais Git/chat/carte), vérifier le nombre de comptes (3), puis le supprimer après la fenêtre de retour arrière. Ensuite seulement : demande de suppression/résiliation Clerk, mise à jour `DPO-005`/`subprocessors-inventory.md`, suppression de `legacy_clerk_id` (runbook §6). |

---

## 4. Documentation à mettre à jour (après preuve d'exécution)

| Fichier | Lignes / sections | Mise à jour attendue |
| --- | --- | --- |
| `docs/implementation/environments.md` | § Production (l. 204-218) | Remplacer le paragraphe générique par : Web Vercel (`dpl_*`, alias `passness.com`, plan Hobby), scheduler Cloudflare `passness-production-cron` (`*/15`, cible `https://passness.com`, secret `CRON_SECRET` aligné Vercel Production), worker `passness-production-worker` sur `sokar` (image SHA, 11 clés, `WORKER_INTERVAL_MS=900000`, recréation obligatoire après changement d'env), bucket `passness-production-documents` (EU), variables `R2_BUCKET_NAME` et `AUTH_EMAIL_FROM`, rollback Vercel cible + limite Hobby. |
| `docs/implementation/environments.md` | Tableau « Variables d'environnement attendues » (l. 220-235) | Ajouter `R2_BUCKET_NAME` (bucket documents prod/staging), `AUTH_EMAIL_FROM` (défaut `Passness <noreply@passness.com>`), `RESEND_FROM_EMAIL`, `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID` (worker), et préciser que le scheduler production est Cloudflare (pas les crons Vercel). |
| `docs/implementation/environments.md` | § « Vercel Cron » (l. 294-373) | Refléter l'état réel : plan Hobby → crons Vercel désactivés, les 4 routes critiques sont déclenchées par le Worker Cloudflare (`*/15`) ; ne pas laisser croire à un cron Vercel `* * * * *`. |
| `docs/runbooks/20b-workers-crons-stopped.md` | § Scheduler Cloudflare staging (l. ~14-50) | Ajouter « Scheduler Cloudflare production (`passness-production-cron`) » : mêmes contrôles `wrangler tail/deployments/secret list`, cible `passness.com`, distinguer 401 `UNAUTHENTICATED` (proxy) vs `Unauthorized` (secret), et section worker production (`passness-production-worker`, `sudo docker ps/logs`, précaution `deploy` sans socket Docker). |
| `docs/operations/live-operator-checklist.md` | Séquence § 4 « Production secrets » | Consigner après exécution les variables prod complétées (`R2_BUCKET_NAME`, `AUTH_EMAIL_FROM`, `SUPPORT_EMAIL`, `INVITATION_SECRET`, `CRON_SECRET` roté) sans aucune valeur, et l'état worker/scheduler. |
| `docs/runbooks/auth-better-auth-cutover.md` | § 6 « Résiliation de Clerk » | Ajouter le statut de l'export CSV Clerk (à faire avant résiliation) et la référence au nouveau PV ; ne pas supprimer les variables Clerk/`legacy_clerk_id` avant clôture de la fenêtre de retour arrière. |
| Nouveau PV | `docs/operations/pv-prod-worker-cron-<date>.md` | Produit par la carte d'exécution : horodatages UTC, ID/SHA déploiements, sorties expurgées (tick, logs, `SELECT` avant/après, parité worker), décisions, réserves restantes. Aucun secret ni PII. |

Ne pas modifier rétroactivement les PV clôturés (`pv-cutover-prod-pr94-2026-12-20.md`, etc.).

---

## 5. Points de décision / blocages attendus pour l'exécution

1. **Projet Vercel vide `t_9a9cc2e4`** (cf. §1.6) : suppression par Hamza (dashboard ou
   `vercel project rm t_9a9cc2e4 --scope passness --confirm-name t_9a9cc2e4`). Aucun impact prod.
2. **Preuve `STRIPE_ENVIRONMENT=TEST` / `PAYMENTS_LIVE_ENABLED=false`** dans le dashboard Vercel
   Production avant S4 (valeurs sensibles illisibles). Si LIVE → bloquer avant le premier tick.
3. **Accès root `sokar` + secrets `.env.worker`** (S5) : l'agent `deploy` ne peut ni builder ni
   démarrer Docker ; Hamza/opérateur fournit les secrets via le gestionnaire et exécute les commandes
   root, ou fournit un accès. Recommandation : jeton R2 prod dédié limité à
   `passness-production-documents`.
4. **`RESEND_BOOKING_CONFIRMED_TEMPLATE_ID` prod** : à fournir depuis le compte Resend de production
   (ne pas copier un ID staging sans vérification).
5. **Neon PITR** : nécessite un accès Neon (clé API/console) et la confirmation de rétention/plan ;
   si coût ou changement de plan → bloquer `needs_input` (recommandation : Neon Launch, ADR-050).
6. **Export CSV Clerk** : opérateur uniquement (dashboard Clerk), avant résiliation de Clerk.
7. **Plan Vercel Hobby** : reste un risque commercial (ADR-048) et limite le rollback Vercel à
   l'immédiat précédent ; hors périmètre de cette carte, à arbitrer avant lancement commercial.

---

## 6. Journal des commandes de pré-vol (expurgé)

- `pnpm dlx wrangler whoami` (13:06Z) → OAuth valide, compte `ab0bf59c…`.
- `wrangler deployments list --name passness-production-cron` → code 10007 (inexistant) ;
  `--name passness-staging-cron` → version active `e1ced289…`, dernier changement secret
  `2026-12-19T23:50:07Z` ; `secret list --name passness-staging-cron` → `CRON_SECRET` (`secret_text`).
- `wrangler r2 bucket list` → 3 buckets `sokar-*` (défaut) ; `-J eu` → `uttily-staging-documents`
  (15 objets, 3,27 Mo) et `uttily-staging-photos` (1 objet) ; aucun bucket prod.
- `wrangler r2 bucket info uttily-staging-documents -J eu` → `location EEUR`.
- `vercel whoami/project ls/alias ls/env ls --environment production --json` (13:07–13:12Z) → team
  `passness` Hobby, projet `passness-staging`, prod `dpl_B1Qq…` READY SHA `9af4e3cf`, précédent
  `dpl_H2ZF1…` READY, alias `passness.com → passness-staging-reyoek5we-passness.vercel.app`, 29 clés
  listées (noms/types), manquantes `R2_BUCKET_NAME`, `AUTH_EMAIL_FROM`.
- `vercel inspect dpl_B1Qq… / dpl_H2ZF1…` → `target production`, `Ready`, dates 2026-12-20T12:49:21Z
  et 2026-11-18T02:02:50Z.
- `vercel rollback status --scope passness --yes` → a créé par erreur le projet `t_9a9cc2e4`
  (§1.6), connecté au dépôt GitHub, sans domaine ni variable ; un build s'y déclenche au push de la
  branche ; suppression en attente d'approbation humaine, aucun impact sur `passness.com`.
- `ssh sokar` (13:06Z) → `nproc=4`, `MemAvailable≈5,0 Go`, `/` 23 Go libres, load 0,52 ; worker
  staging PID `947079` (35 Mo RSS) ; aucun répertoire/processus prod ; `docker ps` → permission
  denied ; `sudo -n true` → mot de passe requis.
- Empreinte SHA-256 de `R2_ACCOUNT_ID` (`/proc/947079/environ`) = empreinte du compte Wrangler
  `ab0bf59c…` (même compte).
- `psql "$DATABASE_DIRECT_URL"` (lecture, 13:09Z) → compteurs §1.4 (`migrations=64`, 6 brouillons,
  3 `HELD` dus, 2 `PAYMENT_PROCESSING` dus, 2 paiements TEST `REQUIRES_PAYMENT_METHOD` dus, 1
  `outbox_events` `BOOKING_CONFIRMED` PENDING, documents/notifications/refunds = 0).
- `curl` (13:17Z) → `/api/auth/ok` 200, `/api/cron/expire-holds` 401 `{"error":"Unauthorized"}`,
  `/sign-in` 200.
- `gh pr list --repo Sshindraa/Passness --state open` → aucune PR ouverte au 13:05Z.

**Aucune valeur de secret, adresse e-mail utilisateur, URL de base ou identifiant utilisateur n'a
été affichée ou consignée dans ce document.**
