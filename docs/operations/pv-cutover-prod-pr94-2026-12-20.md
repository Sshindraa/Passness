# PV — Cutover production PR #94 (Better Auth → `main`) — 2026-12-20

- **Carte** : `t_b29276e2` (Lead), suite de `t_3ba14218` (preflight) et de la re-QA `t_10086481`.
- **GO** : Hamza, 2026-12-20, consigné sur la carte (vérifications Deploy Production, smoke auth, migration des comptes Clerk et PV final).
- **Fusion** : PR #94 (`staging` → `main`, tête `1a15c0d8`) fusionnée en merge commit **`9af4e3cfa15328fbd908064b2d8e05a365d3e0c5`** le 2026-12-20T12:49:15Z.
- **Portée de ce passage** : lecture HTTP, lecture Vercel/GitHub, lecture base prod pour comptage, puis **une seule écriture prod autorisée** — `db:migrate-clerk-accounts -- --apply` (rattachement Clerk → Better Auth). Aucun autre `--apply`, aucun envoi d'e-mail, aucun compte client contacté, aucune valeur de secret ni PII dans ce document.
- **Accès** : `gh` (`Sshindraa`), CLI Vercel 69.6.0 (team `passness`), `psql` avec `DATABASE_DIRECT_URL` chargé depuis `~/passness-dryrun/prod.env` (mode 600, jamais affiché), `ssh sokar` (lecture seule), Wrangler 4.164.0 (lecture seule).
- **Sources** : `docs/runbooks/auth-better-auth-cutover.md`, `docs/operations/preflight-cutover-prod-pr94-2026-12-20.md` (branche `t_3ba14218`, PR docs #98), ADR-047, ADR-048, ADR-050.

## 1. Synthèse

Le cutover production de la PR #94 est **exécuté côté web + base** : CI `main@9af4e3cf` verte (17/17 jobs), déploiement Vercel Production `READY` sur le bon SHA et aliasé sur `passness.com`, endpoints Better Auth actifs (`/api/auth/ok` 200), et les **3 comptes Clerk éligibles** ont été rattachés à Better Auth (compteurs avant/après concordants, aucun compte hors périmètre modifié, compteurs métier inchangés).

**Réserves hors périmètre de ce passage (documentées §5)** : aucun worker production identifié et aucun scheduler/cron production n'existe (Worker Cloudflare `passness-production-cron` absent, code 10007) ; le rollback Better Auth → Clerk n'a été vérifié qu'en **simulation** (`--rollback` sans `--apply`), le rollback Vercel et la restauration Neon/PITR restent non exercés ; la communication utilisateurs (mot de passe oublié / réactivation 2FA) n'est pas envoyée par cette carte.

## 2. Étapes 1→4 (rappel — déjà faites avant ce passage)

| Étape | État | Preuve |
| --- | --- | --- |
| Backup prod chiffré + restauré | fait | consigné sur la carte `t_b29276e2` |
| Migrations `0063`/`0064` appliquées | fait | `migrations = 64`, tables `auth_*` + `legacy_clerk_id`, `pg_stat_statements` (revérifié §4) |
| Env Vercel Production corrigé | fait | consigné sur la carte `t_b29276e2` |
| Base prod accessible via `~/passness-dryrun/prod.env` | fait | `DATABASE_DIRECT_URL` chargé sans affichage, mode `-rw-------` |
| PR #94 fusionnée | fait | merge commit `9af4e3cf` — 2026-12-20T12:49:15Z |

## 3. Déploiement Production et CI sur `main@9af4e3cf`

### 3.1 CI GitHub Actions — run `50627291968`

| Élément | Valeur observée |
| --- | --- |
| Workflow | `CI` |
| SHA | `9af4e3cfa15328fbd908064b2d8e05a365d3e0c5` (`main`) |
| Statut / conclusion | `completed` / **`success`** |
| Jobs | **17/17 `success`** |
| Créé / terminé | 2026-12-20T12:49:19Z / 2026-12-20T12:52:46Z |
| URL | https://github.com/Sshindraa/Passness/actions/runs/50627291968 |

### 3.2 Déploiement Vercel Production

| Élément | Valeur observée |
| --- | --- |
| Déploiement | `dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom` — `passness-staging-reyoek5we-passness.vercel.app` |
| Projet / cible | `passness/passness-staging` / `production` |
| État | **`READY`** |
| SHA GitHub | `9af4e3cfa15328fbd908064b2d8e05a365d3e0c5`, branche `main`, message « Merge pull request #94 from Sshindraa/staging » |
| Créé / prêt | 2026-12-20T12:49:21Z / 2026-12-20T12:51:16Z (~115 s) |
| Alias `passness.com` | → `passness-staging-reyoek5we-passness.vercel.app` (`vercel alias ls --scope passness`) |
| Déploiement prod précédent | `dpl_H2ZF1CFUHFDWizKuaiFE9X39bzgP` — `READY`, SHA `5dd6edd6`, 2026-11-18T02:02:50Z (cible de rollback Vercel) |

Contrôles effectués vers 12:53–12:57Z. Aucun autre déploiement production n'est apparu depuis le merge (`vercel ls --environment production --limit 3`).

## 4. Smoke HTTP et état base production

### 4.1 Smoke HTTP lecture seule (aucun compte client contacté, aucune session créée)

| Requête | Résultat observé |
| --- | --- |
| `GET https://passness.com/` | **200** |
| `GET https://passness.com/api/auth/ok` | **200** — `{"ok":true}` (avant cutover : 404) |
| `GET https://passness.com/sign-in` | **200** — page FR (marqueurs « Connexion », « Mot de passe », « Se connecter »), aucun marqueur Clerk dans le HTML |
| `GET https://passness.com/api/auth/get-session` (sans cookie) | **200** — `null` |
| `GET https://passness.com/fr/search` | **200** |
| `GET https://passness.com/api/cron/expire-holds` (sans secret) | **401** — `{"error":"Unauthorized"}` (route joignable, secret requis) |
| `POST https://passness.com/api/webhooks/stripe/platform` (sans signature) | **400** (signature refusée, route joignable) |

### 4.2 État base prod — compteurs (aucune PII, aucun identifiant)

Requêtes `psql` en lecture seule sur `DATABASE_DIRECT_URL` (direct, hôte non affiché). Valeurs exactes (`count(*)`).

**Schéma** : `migrations = 64` ; 6 tables `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_two_factors`, `auth_rate_limits` présentes ; `users.legacy_clerk_id` présente ; `pg_stat_statements` installée.

**Avant migration** :

| Compteur | Valeur |
| --- | --- |
| `users` total / actifs | 3 / 3 |
| `oidc_provider = clerk` (actifs) | 3 |
| `oidc_provider = better-auth` | 0 |
| `clerk_unverified` | 0 |
| `counter` / `erased` | 0 / 0 |
| `auth_users` / `auth_accounts` | 0 / 0 |
| `users.legacy_clerk_id` renseigné | 0 |
| `organizations` / `organization_memberships` | 1 / 1 |
| `bookings` / `payments` / `outbox_events` | 1 / 3 / 1 |

**Simulation (`db:migrate-clerk-accounts`, sans `--apply`)** : `eligible: 3`, `migrated: 0`, `skippedUnverified: 0`, `skippedEmailTaken: 0`.

**Application (`CONFIRM_REMOTE_MIGRATION=<hôte-direct> db:migrate-clerk-accounts -- --apply`)** : `eligible: 3`, **`migrated: 3`**, `skippedUnverified: 0`, `skippedEmailTaken: 0`.

**Après migration** :

| Compteur | Valeur |
| --- | --- |
| `oidc_provider = better-auth` (actifs) | **3** |
| `oidc_provider = clerk` (actifs) | **0** |
| `counter` / `erased` | 0 / 0 |
| `auth_users` | **3** |
| `auth_accounts` (credential, en attente « mot de passe oublié ») | 0 |
| `users.legacy_clerk_id` renseigné | **3** |
| `legacy_clerk_id = oidc_subject` (collision) | 0 |
| `users` total | 3 (inchangé) |
| `organizations` / `organization_memberships` | 1 / 1 (inchangés) |
| `bookings` / `payments` / `outbox_events` | 1 / 3 / 1 (inchangés) |
| `migrations` | 64 (inchangé) |

**Idempotence** : simulation rejouée après `--apply` → `eligible: 0`, `migrated: 0` (aucun compte restant à migrer, aucune écriture).

## 5. Rollback et état final

### 5.1 Rollback Better Auth → Clerk (runbook §3)

- **Simulation seule, sans écriture** : `db:migrate-clerk-accounts -- --rollback` → `restored: 3`, `detachedAfterSwitch: 0` (avant : `better_auth: 3`, `clerk_active: 0`). Aucune écriture effectuée.
- **`--rollback --apply`** : **non exercé** (hors périmètre de ce passage, cohérent avec le runbook). Commande documentée : `CONFIRM_REMOTE_MIGRATION=<hôte-direct> DATABASE_DIRECT_URL=… pnpm --filter @passness/database db:migrate-clerk-accounts -- --rollback --apply`, puis redéploiement du commit Clerk.
- **Rollback Vercel** : cible `dpl_H2ZF1CFUHFDWizKuaiFE9X39bzgP` (`5dd6edd`, code Clerk) toujours `READY` ; variables Clerk conservées (attesté au preflight, non supprimées depuis). Limite plan Hobby : rollback vers le déploiement prod immédiatement précédent uniquement. **Non exercé.**
- **Restauration Neon / PITR** : **non exercée**, RTO non mesuré (dépendance provider `A_CONFIRMER`).

### 5.2 État final et points non vérifiés / réserves

| Élément | État observé 2026-12-20 (~12:56Z) |
| --- | --- |
| Auth web production | **Basculée Better Auth** — `/api/auth/ok` 200, `/sign-in` 200, session anonyme `null` |
| Comptes Clerk | **3/3 migrés** vers `better-auth` (`auth_users` 3, `auth_accounts` 0, `legacy_clerk_id` 3) |
| Comptes hors périmètre | 0 modifié — compteurs `counter`/`erased` et compteurs métier inchangés |
| Worker production | **Absent / non attesté** — sur `sokar`, seul le worker staging `passness-staging-worker` (PID 947079, démarré 2026-12-19T20:54:03Z) est visible ; aucun répertoire/conteneur prod visible avec l'accès `deploy`. Outbox/documents/e-mails prod non traités en l'état. |
| Scheduler / crons production | **Absent** — Worker Cloudflare `passness-production-cron` inexistant (code 10007) ; seul `passness-staging-cron` existe. Les routes `/api/cron/*` répondent 401 sans secret mais ne sont déclenchées par aucun scheduler prod. |
| Webhooks Stripe production | Non re-vérifiés dans ce passage (aucune clé Stripe chargée) ; rappel preflight : contrôle endpoints/secrets à faire par Hamza. |
| Communication utilisateurs | Non envoyée dans ce passage — prévoir « Mot de passe oublié » (les 3 comptes n'ont pas encore de credential) et réactivation 2FA loueurs/admins. |
| Plan Vercel | Team `passness` en plan **Hobby** (rappel ADR-048 : usage commercial interdit, crons minute impossibles). |
| Fenêtre de retour arrière | `legacy_clerk_id` conservé ; ne pas supprimer les variables Clerk ni `legacy_clerk_id` avant clôture de la fenêtre (runbook §6). |

## 6. Journal des commandes de preuve (expurgé)

- `gh run view 50627291968` → `completed/success`, SHA `9af4e3cf`, 17/17 jobs.
- `vercel ls --scope passness --environment production --limit 3 --json` → `dpl_B1QqsZ1M5W8xecMwTffKRQS4Vgom` READY production SHA `9af4e3cf` (`main`), créé 12:49:21Z, prêt 12:51:16Z ; précédent `dpl_H2ZF1…` READY.
- `vercel alias ls --scope passness` → `passness-staging-reyoek5we-passness.vercel.app → passness.com`.
- `curl` GET/POST (12:53–12:57Z) → résultats §4.1.
- `psql "$DATABASE_DIRECT_URL"` (lecture) → compteurs §4.2, `migrations = 64`.
- `pnpm --filter @passness/database db:migrate-clerk-accounts` (simulation, puis `--apply` avec `CONFIRM_REMOTE_MIGRATION=<hôte>`) → compteurs §4.2.
- `pnpm --filter @passness/database db:migrate-clerk-accounts -- --rollback` (simulation) → `restored: 3`, `detachedAfterSwitch: 0`.
- `ssh sokar` (lecture) → `passness-staging-worker` PID 947079 seulement.
- `wrangler deployments list --name passness-production-cron` → erreur code 10007 (Worker inexistant) ; `passness-staging-cron` présent.

**Aucune valeur de secret, URL de base, adresse e-mail ou identifiant utilisateur n'a été affichée ou consignée.**
