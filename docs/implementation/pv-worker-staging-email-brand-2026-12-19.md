# PV — Worker staging : variables de marque des emails (`PUBLIC_APP_URL`, `SUPPORT_EMAIL`)

- **Carte** : `t_4ef4a12a` (constat QA parent `t_44a9b5ac`).
- **Date** : 2026-12-19 (20:35–20:51 UTC).
- **Périmètre** : staging uniquement (`passness-staging`, branche Neon staging,
  worker Docker `passness-worker-staging` sur `sokar`, Stripe TEST). Aucune
  production, aucun merge #94, aucun push sur `main`, aucun envoi d'e-mail
  externe, aucun secret affiché.
- **Base de travail** : branche `staging` (`173f972`, head PR #94 non fusionnée)
  + runbook `docs/operations/staging-preflight.md` du commit local `f1b2b81`
  (branche `passness/t_472366a3…`). Branche de ce lot :
  `passness/t_4ef4a12a-worker-staging-email-brand` (worktree `.worktrees/t_4ef4a12a`).
- **Statut** : correctif fichier + preuve fonctionnelle **faits** ; recréation
  du conteneur **en attente** (accès root/Docker requis sur `sokar`, voir § 4).

## 1. Constat et cause racine

- Notification loueur du smoke `27f4d030-1afa-4113-a7a0-86d80ec76e68` :
  `notifications.id=94fbc9eb-88d7-4a4e-9371-7de39819029d`,
  `template=BOOKING_CONFIRMED_MERCHANT`, destinataire = compte historique de
  l'organisation (`…@example.com`, non routable). État DB observé le
  `2026-12-19T20:40:57Z` et confirmé à `20:51:20Z` : `status=FAILED`,
  `attempt_count=5`, `failure_code=MAX_RETRIES_EXCEEDED`,
  `requires_manual_review=true` (les 4 premiers essais ont échoué sur
  `EmailBrandConfigurationError: PUBLIC_APP_URL est requise pour les emails
  transactionnels en production.`, le 5e a clos la notification). Cas
  historique identique : `977c2843-614f-439a-91b0-6296a5a8ee97`, `FAILED`,
  `attempt_count=5`. **Aucun envoi vers `example.com` n'a eu lieu ni ne doit
  être provoqué.**
- `getEmailBrandConfig()` (`packages/core/src/notifications/email-brand.ts`)
  lève une `EmailBrandConfigurationError` dès que `NODE_ENV=production` (ou
  `STRIPE_ENVIRONMENT=LIVE`) et que `PUBLIC_APP_URL` **ou** `SUPPORT_EMAIL`
  manque. Le layout des emails (`templates/layout.ts`) appelle cette fonction
  sans paramètre, donc chaque rendu de notification échoue dans le worker.
- Le worker staging tourne en `NODE_ENV=production` (image `Dockerfile.worker`,
  `ENV NODE_ENV=production`). Or `.env.worker` sur `sokar` ne contenait que
  9 clés, sans `PUBLIC_APP_URL` ni `SUPPORT_EMAIL`, alors que
  `apps/worker/.env.example` les documente comme requises pour la marque.
- **Source réelle de l'environnement** : le conteneur a été créé le
  2026-11-18 avec `docker run --env-file /home/deploy/worker-staging.env`
  (fichier temporaire supprimé depuis) ; Docker a figé les variables dans la
  configuration du conteneur. Vérifié à `2026-12-19T20:48:27Z` : PID `986524`,
  `cwd=/app`, `cmdline=node dist/index.js`, cgroup
  `docker-a7b51558….scope`, **0 ligne** `.env`/`passness-staging-worker` dans
  `/proc/986524/mountinfo`. `.env.worker` n'est pas monté ni relu au runtime ;
  un `docker restart` ne recharge **pas** le fichier — il faut recréer le
  conteneur.
- Aucune notification due au moment du correctif : relevé DB `20:48:27Z` =
  seules 4 notifications `PENDING` (rappels programmés 2030-06-09/10 et
  2031-05-11/13), aucune `SENDING`, aucun `next_attempt_at` dû. Un redémarrage
  du worker avec le nouvel environnement ne déclenche donc aucun envoi
  automatique.

## 2. Actions réalisées (staging)

- **`.env.worker` complété** le `2026-12-19T20:45:31Z` (mode 600 conservé,
  sauvegarde `.env.worker.bak-20261219-204531`) :
  - `PUBLIC_APP_URL=https://passness-staging.vercel.app`
  - `SUPPORT_EMAIL=support@passness.com` (cohérent avec
    `RESEND_FROM_EMAIL=Passness <noreply@passness.com>` déjà configuré)
  - 11 clés au total : `DATABASE_URL`, `PUBLIC_APP_URL`, `R2_ACCESS_KEY_ID`,
    `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_SECRET_ACCESS_KEY`, `RESEND_API_KEY`,
    `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID`, `RESEND_FROM_EMAIL`, `SUPPORT_EMAIL`,
    `WORKER_INTERVAL_MS`.
- **Script de recréation déposé sur `sokar`** :
  `/home/deploy/passness-staging-worker/recreate-worker-staging.py`
  (mode 664, propriétaire `deploy`, sha256 `c6cd62eff74027d6a0574a5a20d98b03cc2ab8720dec5198d9c12c938a15b644`).
  Il doit être lancé en root (`sudo python3 …`) : il inspecte le conteneur
  courant, réplique `Config`/`HostConfig` (user, read-only, tmpfs, cap-drop,
  security-opt, limites mémoire/CPU, init, logs), refuse toute perte de
  mount/port/variable, démarre le nouveau conteneur avec
  `--env-file .env.worker`, vérifie les clés (sans imprimer de valeur) et
  conserve l'ancien conteneur sous `passness-worker-staging-old-<stamp>` pour
  rollback.

## 3. Contrôles et preuves (sans envoi externe)

### 3.1 Parité fichier ↔ processus (`2026-12-19T20:45:46Z`)

Sortie expurgée (empreintes SHA-256 clé par clé, aucune valeur secrète) :

```
timestamp_utc=2026-12-19T20:45:46Z
pid=986524
env_file=/home/deploy/passness-staging-worker/.env.worker mode=0o600
file_keys_count=11
process_app_keys_count=10 (hors image: PATH HOME HOSTNAME NODE_VERSION YARN_VERSION PWD)
keys_file:DATABASE_URL,PUBLIC_APP_URL,R2_ACCESS_KEY_ID,R2_ACCOUNT_ID,R2_BUCKET_NAME,R2_SECRET_ACCESS_KEY,RESEND_API_KEY,RESEND_BOOKING_CONFIRMED_TEMPLATE_ID,RESEND_FROM_EMAIL,SUPPORT_EMAIL,WORKER_INTERVAL_MS
keys_process_app:DATABASE_URL,NODE_ENV,R2_ACCESS_KEY_ID,R2_ACCOUNT_ID,R2_BUCKET_NAME,R2_SECRET_ACCESS_KEY,RESEND_API_KEY,RESEND_BOOKING_CONFIRMED_TEMPLATE_ID,RESEND_FROM_EMAIL,WORKER_INTERVAL_MS
parity:DATABASE_URL=SAME
parity:PUBLIC_APP_URL=MISSING_IN_PROCESS value=https://passness-staging.vercel.app
parity:R2_ACCESS_KEY_ID=SAME
parity:R2_ACCOUNT_ID=SAME
parity:R2_BUCKET_NAME=SAME value=uttily-staging-documents
parity:R2_SECRET_ACCESS_KEY=SAME
parity:RESEND_API_KEY=SAME
parity:RESEND_BOOKING_CONFIRMED_TEMPLATE_ID=SAME
parity:RESEND_FROM_EMAIL=SAME value=Passness <noreply@passness.com>
parity:SUPPORT_EMAIL=MISSING_IN_PROCESS value=support@passness.com
parity:WORKER_INTERVAL_MS=SAME value=900000
process_only:NODE_ENV value=production
parity_same=9/11
file_fingerprint=858647789658b7a7
process_fingerprint=INCOMPLETE
```

Lecture : le fichier est prêt (11 clés), mais le processus en cours n'a que
9 des 11 clés (les deux variables de marque sont absentes). **La parité
11/11 n'est atteignable qu'après recréation du conteneur** (cf. § 4).

### 3.2 Résolution `getEmailBrandConfig` en `NODE_ENV=production`

- Suite unitaire :
  `pnpm --filter @passness/core exec vitest run src/notifications/email-brand.test.ts`
  exécutée le `2026-12-19T20:45:55Z` → **1 fichier, 4 tests passés (4/4)**.
- Contrôle isolé `tsx` (aucun réseau, aucun envoi) exécuté le
  `2026-12-19T20:46:19Z` :

```
resolved_ok={"publicAppUrl":"https://passness-staging.vercel.app","supportEmail":"support@passness.com"}
layout_has_public_url=true
layout_has_support_mailto=true
missing_brand_error=PUBLIC_APP_URL est requise pour les emails transactionnels en production.
missing_brand_error_name=EmailBrandConfigurationError
missing_support_error=SUPPORT_EMAIL est requise pour les emails transactionnels en production.
```

  - Avec les 2 variables de marque → configuration résolue et layout rendu avec
    `href="https://passness-staging.vercel.app"` et
    `mailto:support@passness.com`.
  - Avec les 9 clés actuelles du processus → erreur exacte observée en QA
    (`PUBLIC_APP_URL…`).
  - Avec `PUBLIC_APP_URL` seule → erreur `SUPPORT_EMAIL…` : les deux variables
    sont indispensables.

### 3.3 Aucun envoi externe

Aucun e-mail n'a été envoyé pendant ce lot (ni vers `example.com`, ni vers
`delivered@resend.dev`, ni ailleurs). La notification `94fbc9eb…` reste
`FAILED` (`requires_manual_review=true`) et **ne doit pas être rejouée** (sa
destinataire est `…@example.com`). Si une preuve de bout en bout est demandée
après recréation, utiliser exclusivement une fixture `notifications`
`BOOKING_CONFIRMED_MERCHANT` liée au booking smoke et pointant vers le sink
`delivered@resend.dev`, sans toucher aux notifications existantes.

## 4. Bloqueur restant — recréer le conteneur (accès root/Docker requis)

- `deploy` sur `sokar` n'a pas accès à Docker : `id` = `uid=1001(deploy)
  groups=1001(deploy),27(sudo)`, groupe `docker` vide, socket
  `root:docker` mode 660, `sudo -n docker ps` → `sudo: a password is required`.
  Le mot de passe sudo n'est pas disponible dans l'environnement de l'agent.
- Action requise (opérateur habilité ou après fourniture d'un accès sudo) :

```bash
ssh sokar 'sudo python3 /home/deploy/passness-staging-worker/recreate-worker-staging.py'
```

  Attendu : `container_app_keys_count=12` (11 clés du fichier +
  `NODE_ENV=production` venant de l'image), `missing_in_container=NONE`,
  `extra_in_container=NONE`, `contains_PUBLIC_APP_URL=true`,
  `contains_SUPPORT_EMAIL=true`, ancien conteneur conservé sous
  `passness-worker-staging-old-<stamp>`.
- Puis rejouer le contrôle de parité `/proc/<pid>/environ` ↔ `.env.worker`
  (attendu : `file_keys_count=11`, `parity_same=11/11`,
  `process_app_keys_count=12`, `file_fingerprint=process_fingerprint`), et
  confirmer qu'aucune notification n'est partie pendant la recréation.
- Rollback : arrêter/supprimer le nouveau conteneur, renommer l'ancien
  `passness-worker-staging-old-<stamp>` en `passness-worker-staging` et le
  démarrer ; supprimer l'ancien après validation.

## 5. Prérequis production (à remonter à Hamza — aucune action production)

- Le worker de production tourne en `NODE_ENV=production` : son environnement
  (distinct des variables Vercel du Web) doit contenir `PUBLIC_APP_URL` (URL
  HTTPS publique de production) et `SUPPORT_EMAIL` **avant le cutover**, en plus
  des clés fournisseur. Sans elles, `getEmailBrandConfig()` lève une
  `EmailBrandConfigurationError` et chaque notification loueur échoue puis passe
  `FAILED` / `MAX_RETRIES_EXCEEDED` après 5 essais (même défaut qu'en staging).
  Les deux variables figurent aussi dans `REQUIRED_LIVE_VARIABLES`
  (`packages/core/src/live-readiness/live-config.ts`).
- Contrôle attendu côté production, par l'opérateur habilité et sans afficher
  les valeurs : présence des deux noms de clés dans `/proc/<pid>/environ` du
  worker de production, format HTTPS public pour `PUBLIC_APP_URL`, adresse
  valide pour `SUPPORT_EMAIL`, parité fichier ↔ processus par empreinte, et un
  contrôle de rendu sans envoi externe. Ne pas recopier les valeurs staging
  telles quelles ; ne pas toucher la production depuis ce lot.

## 6. Documentation mise à jour et fichiers

- `docs/operations/staging-preflight.md` : § 1.4 (env réel, parité 11 clés,
  correctif `t_4ef4a12a`, procédure de recréation), § 2.4 (checklist worker) et
  § 4 (prérequis production worker).
- `docs/implementation/environments.md` : bullet Worker staging + bullet
  Worker production.
- `docs/implementation/pv-worker-staging-email-brand-2026-12-19.md` : ce PV.
- Scripts de contrôle hors dépôt (espace de travail de la carte) :
  `parity.py` (sha256 `0e79d1747ef86f329b0b00f6f88d92f483b93d246044812f63f506911dec28e1`),
  `update_env.py`,
  `check-brand.ts` ; script hôte de recréation : voir § 2.
