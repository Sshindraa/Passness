# PV — Production : worker Docker `passness-production-worker` sur `sokar` (2026-12-20)

- **Carte** : `t_cea2a889` (Dev), issue du plan `t_9a9cc2e4`
  ([`plan-prod-worker-cron-2026-12-20.md`](plan-prod-worker-cron-2026-12-20.md), §1.3, §2 D5, §3.5, §5).
- **Portée** : production uniquement — préparation `deploy` sur `sokar` (archive propre
  `main@9af4e3cf`, `.env.worker` 11 clés, script de parité), build de l'image
  `passness-worker:prod-9af4e3cf`, démarrage du conteneur durci `passness-production-worker`,
  preuve du premier cycle (événement outbox `BOOKING_CONFIRMED` en attente → documents PDF
  déposés dans R2 + tentative d'e-mail vers l'adresse de test non routable).
- **Hors périmètre (cartés séparément)** : DNS, Stripe, `main`, worker staging
  `passness-worker-staging` (inchangé), exercice de rollback Vercel, Neon PITR et export CSV
  Clerk (carte `t_d69ec781`, PV `pv-prod-recovery-2026-12-20.md`). Scheduler Cloudflare
  `passness-production-cron` : voir [`pv-prod-scheduler-env-2026-12-20.md`](pv-prod-scheduler-env-2026-12-20.md).
- **GO** : Hamza, chat 2026-12-20 14:07 CET (« go »), complété par l'opérateur (Hermes, tour
  utilisateur) : `.env.worker` 7/11 clés puis 11/11 (15:30–16:04 CET, jeton R2 prod dédié créé
  via le dashboard R2, clé/template Resend du worker staging réutilisés sur GO 15:44 CET),
  mot de passe root `sokar` fourni pour le build/run (16:22 CET). Préparation `deploy` et
  PV/docs par `passness-dev` ; build, `docker run` et relevés root (`docker inspect`/`logs`/
  `ps`) par l'opérateur — `deploy` n'a ni socket Docker ni `sudo -n` sur `sokar`.
- **Statut** : **exécuté et vérifié** (relevés opérateur root recoupés en lecture seule par
  `passness-dev` le 2026-12-20 entre 15:25Z et 15:28Z : fichiers, clés, parité, processus,
  base prod, R2).
- **Aucun secret, aucune PII, aucune URL de base dans ce document.** Horodatages en UTC.

## 1. Synthèse

| # | Élément | Résultat observé (production) |
| --- | --- | --- |
| S1 | Préparation `deploy` sur `sokar` | `/home/deploy/passness-production-worker/{src,backups}` (`700 deploy:deploy`) ; `src/` = `git archive` de `main@9af4e3cfa15328fbd908064b2d8e05a365d3e0c5` (archive `backups/passness-prod-worker-9af4e3cf.tar.gz`, 12 361 858 o, `sha256=d5fb261b…95869`) ; seuls fichiers `.env*` : `src/.env.example`, `src/apps/worker/.env.example` ; `parity_check_prod.py` (`700`) et `OPERATOR-STEPS-prod-worker.txt` (`600`). |
| S2 | `.env.worker` | `/home/deploy/passness-production-worker/.env.worker`, **11 clés**, `664 o`, mode `600`, `deploy:deploy` (`stat -c '%a %U:%G'` = `600 deploy:deploy`) ; valeurs secrètes écrites directement par l'opérateur, jamais affichées. |
| S3 | Image Docker | `docker build --target production -f Dockerfile.worker -t passness-worker:prod-9af4e3cf /home/deploy/passness-production-worker/src` → **`sha256:c919f3496c48fe01099304be1a2894f5297f06e21558e3847521ad829d22aa15`** (relevé opérateur ; noté dans `backups/image-prod-9af4e3cf.id`, relu). |
| S3 | Conteneur `passness-production-worker` | Créé `2026-12-20T15:22:27Z` (16:22:27 CET), `Up` ; durci : `User=1001:1001`, `ReadOnly=true`, `CapDrop=[ALL]`, `no-new-privileges:true`, `Memory=512m`, `MemReservation=256m`, `NanoCpus=1.0`, `Init=true`, `tmpfs /tmp` 16m `noexec,nosuid,nodev`, `stop-signal SIGTERM` 120 s, `json-file` 10m×3, `Restart=unless-stopped`, `--env-file .env.worker`. |
| S4 | Parité fichier ↔ processus | **11/11 `SAME`**, empreinte fichier = empreinte processus = **`4a8801bc413b30f3`** (`fingerprint_match=True`) via `parity_check_prod.py 2020430` (`15:26:40Z`). |
| S4 | Env dans le conteneur | **18 variables** = 11 clés applicatives + 7 clés d'image (`HOME,HOSTNAME,NODE_ENV,NODE_VERSION,PATH,PWD,YARN_VERSION`) ; `NODE_ENV=production` (image), `WORKER_INTERVAL_MS=900000`, `PUBLIC_APP_URL=https://passness.com`, `SUPPORT_EMAIL=support@passness.com`, `RESEND_FROM_EMAIL=Passness <noreply@passness.com>`, `R2_BUCKET_NAME=passness-production-documents`. |
| S4 | Premier cycle | `15:22:28Z`→`15:22:32Z` : `cycle_started` → `document_pipeline_completed` `success claimed=1 completed=3 failed=0` → `finalizer_completed` → `email_pipeline_completed` `success claimed=1 sent=0 failed=1` → `anomaly_detected` `pipeline=emails effectType=SEND_EMAIL failureCode=EMAIL_SEND_FAILED` → `cycle_completed success`. **Aucun `WorkerConfigurationError`.** |
| S4 | Base production (après) | `documents` **3** (653 238 o), `document_render_snapshots` **1**, `outbox_effects` : 3 `GENERATE_*` **`COMPLETED`** + `SEND_EMAIL` **`FAILED`** `EMAIL_SEND_FAILED` ; `notification_deliveries` **1 `FAILED`** `EMAIL_SEND_FAILED` (`booking_confirmed_customer`, domaine destinataire `example.com` — test non routable) ; `notifications` **0** ; `outbox_events` 1 `BOOKING_CONFIRMED` **`FAILED`** (`attempt_count=2`, `processed_at NULL`) ; `users` 3, `bookings` 1 `CONFIRMED`, `refunds` 0, migrations 64. |
| S4 | R2 `passness-production-documents` | **3 objets, 653 238 o** (`ListObjectsV2`, `KeyCount=3`, `IsTruncated=false`) déposés `15:22:30.648Z`, `15:22:31.131Z`, `15:22:31.671Z` (217 809 / 217 957 / 217 472 o). `wrangler r2 bucket info` affichait encore `object_count: 0` à `15:26–15:27Z` (métriques R2 en retard, cf. §6.3). |
| S4 | Worker staging | `passness-worker-staging` **intact** : PID `947079` (`deploy`, `node dist/index.js`, démarré `2026-12-19 21:54:03 CET`), non arrêté ni recréé. |
| S5 | PV + docs | Ce PV ; `docs/implementation/environments.md` (§ Production, § Documents), `docs/runbooks/20b-workers-crons-stopped.md` (worker prod), `docs/operations/live-operator-checklist.md` (§ 4). PR docs → `staging`. |

## 2. S1 — Préparation `deploy` sur `sokar` (§3.5 du plan)

Réalisée le `2026-12-20T14:23–14:25Z` par `passness-dev` (rôle `deploy`, UID 1001) :

- `umask 077 ; mkdir -p /home/deploy/passness-production-worker/{src,backups}` →
  `700 deploy:deploy` (vérifié : `700 deploy:deploy`).
- `git archive --format=tar.gz` de `9af4e3cfa15328fbd908064b2d8e05a365d3e0c5` → `scp` →
  extraction dans `src/` ; archive conservée dans
  `backups/passness-prod-worker-9af4e3cf.tar.gz` (`sha256=d5fb261be6e0d8d1253f59b3c24a39754df15e8e79c1fb45c46b636f81c95869`).
- Contrôle `.env*` : seuls `src/.env.example` et `src/apps/worker/.env.example` (aucun
  `.env.worker`, `.env.local` ni fichier non suivi dans `src/`).
- Outils déposés dans `/home/deploy/passness-production-worker/` :
  `parity_check_prod.py` (`700`, empreintes SHA-256 tronquées à 16 hex, aucune valeur
  secrète affichée) et `OPERATOR-STEPS-prod-worker.txt` (`600`, commandes root §3.5 +
  rollback).

### 2.1 `.env.worker` — 11 clés (noms seulement)

Fichier `/home/deploy/passness-production-worker/.env.worker` (`600 deploy:deploy`, 664 o),
écrit directement par l'opérateur (jamais dans un chat, un commit ou un log). Contrôles sans
valeurs : `grep -c '^[A-Z0-9_]*=' .env.worker` → **11** ; `stat -c '%a %U:%G'` →
**`600 deploy:deploy`**.

| Clé | Nature / source (aucune valeur secrète) |
| --- | --- |
| `DATABASE_URL` | Secret — Neon prod **pooled** (`-pooler`), dérivée du direct et testée en lecture seule avant écriture |
| `PUBLIC_APP_URL` | `https://passness.com` (non secret) |
| `SUPPORT_EMAIL` | `support@passness.com` (non secret) |
| `R2_ACCOUNT_ID` | Compte Cloudflare `ab0bf59c…` (non secret, tronqué ici) |
| `R2_ACCESS_KEY_ID` | Secret — jeton R2 prod dédié `passness-prod-worker` |
| `R2_SECRET_ACCESS_KEY` | Secret — même jeton, permission **Object Read & Write**, limité au bucket `passness-production-documents` (EU), TTL Forever |
| `R2_BUCKET_NAME` | `passness-production-documents` (non secret) |
| `RESEND_API_KEY` | Secret — clé Resend du worker staging réutilisée (GO opérateur 15:44 CET) |
| `RESEND_FROM_EMAIL` | `Passness <noreply@passness.com>` (non secret) |
| `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID` | Identifiant de template Resend repris du worker staging (GO 15:44 CET) |
| `WORKER_INTERVAL_MS` | `900000` (non secret) |

Le jeton R2 prod dédié a été vérifié avant build par un cycle sonde S3 réel `put/get/delete`
sur le bucket `passness-production-documents` (endpoint régional EU) → OK, objet sonde
supprimé ; aucun jeton staging n'a été utilisé pour la production (refus `AccessDenied`
constaté sur le bucket prod, puis jeton dédié créé dans le dashboard R2).

## 3. S3 — Build image et conteneur durci (opérateur root)

Commandes exécutées par l'opérateur root sur `sokar` (`16:22 CET`) depuis
`/home/deploy/passness-production-worker/src`, conformes au plan §3.5 :

```bash
sudo docker build --target production -f Dockerfile.worker \
  -t passness-worker:prod-9af4e3cf /home/deploy/passness-production-worker/src
sudo docker image inspect --format '{{.Id}}' passness-worker:prod-9af4e3cf \
  | tee /home/deploy/passness-production-worker/backups/image-prod-9af4e3cf.id
sudo docker run -d --name passness-production-worker \
  --init --user 1001:1001 --restart unless-stopped \
  --read-only --tmpfs /tmp:noexec,nosuid,nodev,size=16m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 512m --memory-reservation 256m --cpus 1.0 \
  --stop-signal SIGTERM --stop-timeout 120 \
  --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 \
  --env-file /home/deploy/passness-production-worker/.env.worker \
  passness-worker:prod-9af4e3cf
```

| Contrôle | Résultat |
| --- | --- |
| ID d'image (`backups/image-prod-9af4e3cf.id`, relu par `deploy`) | `sha256:c919f3496c48fe01099304be1a2894f5297f06e21558e3847521ad829d22aa15` |
| `docker ps` (opérateur) | `passness-production-worker`, image `passness-worker:prod-9af4e3cf`, `Up`, créé `2026-12-20 16:22:27 CET` (`15:22:27Z`) |
| `docker inspect` (opérateur) | `User=1001:1001 ReadOnly=true Memory=536870912 MemRes=268435456 NanoCpus=1000000000 CapDrop=[ALL] SecOpt=[no-new-privileges:true] Restart=unless-stopped LogType=json-file max 10m×3 Init=true Tmpfs=/tmp noexec,nosuid,nodev,size=16m` |
| Processus hôte (vérifié `deploy`, `ps`) | PID `2020404` `/sbin/docker-init -- docker-entrypoint.sh node dist/index.js` ; PID `2020430` `node dist/index.js`, UID `1001` (`deploy`), démarré `2026-12-20 16:22:27 CET` (`15:22:27Z` — identique au `CreatedAt` du conteneur) |
| Env conteneur (`/proc/2020430/environ`, lisible `deploy`, 18 noms) | 11 clés applicatives (cf. §2.1) + 7 clés image : `HOME,HOSTNAME,NODE_ENV,NODE_VERSION,PATH,PWD,YARN_VERSION` ; `NODE_ENV=production`, `WORKER_INTERVAL_MS=900000`, `PUBLIC_APP_URL=https://passness.com`, `SUPPORT_EMAIL=support@passness.com`, `RESEND_FROM_EMAIL=Passness <noreply@passness.com>`, `R2_BUCKET_NAME=passness-production-documents` (valeurs non secrètes relues par parité) |

Note d'accès : `deploy` n'a pas le socket Docker (`permission denied`) et `sudo -n` exige un
mot de passe ; les sorties `docker ps`/`inspect`/`logs` de ce PV sont des relevés opérateur
root. Les recoupements indépendants par `passness-dev` (`ps`, `/proc/<pid>/environ`,
`backups/image-prod-9af4e3cf.id`, `.env.worker`, parité, base, R2) sont consignés ci-dessous.

## 4. S4 — Parité fichier ↔ processus (empreintes)

`python3 /home/deploy/passness-production-worker/parity_check_prod.py 2020430`
(`2026-12-20T15:26:40Z`) — seules des empreintes SHA-256 tronquées à 16 hex et les valeurs
explicitement non secrètes sont imprimées :

- `env_file=/home/deploy/passness-production-worker/.env.worker mode=0o600`
- `file_keys_count=11`, `process_app_keys_count=11`
- `keys_file` = `keys_process_app` = `DATABASE_URL,PUBLIC_APP_URL,R2_ACCESS_KEY_ID,R2_ACCOUNT_ID,R2_BUCKET_NAME,R2_SECRET_ACCESS_KEY,RESEND_API_KEY,RESEND_BOOKING_CONFIRMED_TEMPLATE_ID,RESEND_FROM_EMAIL,SUPPORT_EMAIL,WORKER_INTERVAL_MS`
- `process_image_keys=HOME,HOSTNAME,NODE_ENV,NODE_VERSION,PATH,PWD,YARN_VERSION`
- `parity:*=SAME` pour les 11 clés → **`parity_same=11/11`**
- `file_fingerprint=4a8801bc413b30f3`, `process_fingerprint=4a8801bc413b30f3`,
  **`fingerprint_match=True`**

Note d'exploitation : sans argument, `parity_check_prod.py` sélectionne le processus par
`R2_BUCKET_NAME=passness-production-documents` et retourne `ERROR prod_worker_pids_found=2`
car la ligne de commande de `/sbin/docker-init` contient aussi `node dist/index.js`
(PID `2020404` + PID `2020430`) → passer explicitement le PID du process `node` (issu de
`sudo docker top passness-production-worker` / `ps`). Le script n'a pas été modifié.

## 5. S4 — Preuve du premier cycle

### 5.1 Logs structurés (relevé opérateur root, expurgé)

`docker logs` du conteneur `passness-production-worker`, premier cycle `15:22:28Z`→`15:22:32Z` :

1. `cycle_started`
2. `document_pipeline_completed` `success` `claimed=1 completed=3 failed=0`
3. `finalizer_completed`
4. `email_pipeline_completed` `success` `claimed=1 sent=0 failed=1`
5. `anomaly_detected` `pipeline=emails` `effectType=SEND_EMAIL` `failureCode=EMAIL_SEND_FAILED`
6. `notifications` `0`
7. `cycle_completed` `success`

Aucune ligne `WorkerConfigurationError` ni erreur de configuration. Les logs complets ne sont
pas re-lis par `passness-dev` (pas de socket Docker pour `deploy`) ; l'état final en base et
dans R2 ci-dessous confirme le cycle.

### 5.2 Base production — `SELECT` lecture seule (compteurs uniquement)

Avant : plan §1.4 (`2026-12-20T13:09Z`) et état relevé au blocage de l'étape 1
(`14:23Z`). Après : relevé `passness-dev` `2026-12-20T15:26–15:27Z` sur
`DATABASE_DIRECT_URL` (lecture seule, compteurs seulement).

| Table / compteur | Avant (`13:09–14:23Z`) | Après (`15:26–15:27Z`) |
| --- | --- | --- |
| `drizzle.__drizzle_migrations` | 64 | **64** |
| `documents` | 0 | **3** : `CONFIRMATION` 217 809 o, `CONTRACT` 217 957 o, `RECEIPT` 217 472 o — total **653 238 o** ; `storage_key` 3/3, `checksum_sha256` 3/3 |
| `document_render_snapshots` | 0 | **1** |
| `outbox_effects` | 0 | **4** : `GENERATE_CONFIRMATION` `COMPLETED`, `GENERATE_CONTRACT` `COMPLETED`, `GENERATE_RECEIPT` `COMPLETED`, `SEND_EMAIL` `FAILED` `EMAIL_SEND_FAILED` |
| `notification_deliveries` | 0 | **1** `FAILED` `EMAIL_SEND_FAILED` — template `booking_confirmed_customer`, domaine destinataire `example.com` (adresse de test non routable) |
| `notifications` | 0 | **0** |
| `outbox_events` | 1 `BOOKING_CONFIRMED` `PENDING` (`attempt_count=0`) | **1** `BOOKING_CONFIRMED` **`FAILED`** (`attempt_count=2`, `processed_at NULL`) |
| `users` / `bookings` / `refunds` | 3 / 1 `CONFIRMED` / 0 | 3 / 1 `CONFIRMED` / 0 (inchangés) |

Lecture : le pipeline documents a traité l'événement (3 documents générés, snapshot de rendu
créé, effets `GENERATE_*` `COMPLETED`) ; l'effet `SEND_EMAIL` a échoué avec le code borné
`EMAIL_SEND_FAILED` vers l'adresse de test `@example.com` — **refus déterministe attendu**
(cf. plan §1.4, même comportement observé en staging), aucune livraison à un client réel,
aucune `notification` créée. L'événement outbox reste `FAILED` (`attempt_count=2`,
`processed_at NULL`) ; **aucune notification `FAILED` n'a été rejouée manuellement**.

### 5.3 R2 — bucket `passness-production-documents` (EU)

`ListObjectsV2` authentifié avec le jeton prod du `.env.worker` (`2026-12-20T15:26Z`),
clés masquées (`KeyCount=3`, `IsTruncated=false`) :

| Objet | Taille | `LastModified` |
| --- | --- | --- |
| clé masquée (id document) | 217 957 o | `2026-12-20T15:22:31.131Z` |
| clé masquée (id document) | 217 809 o | `2026-12-20T15:22:30.648Z` |
| clé masquée (id document) | 217 472 o | `2026-12-20T15:22:31.671Z` |

Total **653 238 o** = somme `documents.size_bytes` en base ; horodatages dans la fenêtre du
premier cycle (`15:22:28–15:22:32Z`). Bucket `passness-production-documents`
(`location EEUR`, créé `2026-12-20T13:40:14.263Z`, cf. PV scheduler).

**`wrangler r2 bucket info passness-production-documents -J eu`** à `15:26–15:27Z` affiche
encore `object_count: 0`, `bucket_size: 0 B` (recontrôlé à `15:30Z` : identique) : les
métriques de `bucket info` sont en retard par rapport aux écritures S3 (les 3 objets sont
bien listés par `ListObjectsV2` et corroborrent la base). À recontrôler ultérieurement ;
l'autorité pour le contenu reste `ListObjectsV2` + `documents`.

## 6. Worker staging — intact

- `ps` sur `sokar` (`15:25Z`) : PID **`947079`**, utilisateur `deploy`, `node dist/index.js`,
  démarré `2026-12-19 21:54:03 CET` — identique au pré-vol §1.3, non arrêté ni recréé.
- Aucune commande de ce passage ne cible `passness-worker-staging` ni son répertoire.

## 7. Rollback

- `sudo docker stop passness-production-worker` (+ `docker rename` éventuel) — nécessite
  l'opérateur root ; l'image `passness-worker:prod-9af4e3cf`
  (`sha256:c919…2aa15`) est conservée pour un redémarrage immédiat avec le même
  `.env.worker`.
- **Aucun rollback antérieur n'existe** pour ce premier déploiement (aucune version
  précédente du worker prod). Après un futur changement d'image : nouvelle image taguée SHA,
  arrêt/renommage de l'ancien conteneur, démarrage avec le même `.env.worker`, conservation de
  l'ancienne image jusqu'à validation.
- Ne jamais arrêter ni recréer `passness-worker-staging`.
- Un changement de `.env.worker` exige de **recréer** le conteneur (l'environnement est figé à
  sa création).
- `docker stop` n'efface pas les documents déjà générés (3 documents + 3 objets R2) ni les
  effets outbox ; l'événement `BOOKING_CONFIRMED` `FAILED` n'est pas rejoué automatiquement.

## 8. Limites et réserves

| Sujet | État au 2026-12-20 | Suite |
| --- | --- | --- |
| Relevés root (`docker ps/inspect/logs`, build) | Produits par l'opérateur (Hermes, tour utilisateur) ; non rejouables par `deploy` (pas de socket Docker, `sudo -n` avec mot de passe). Recoupés par `passness-dev` : processus PIDs `2020404`/`2020430`, env 18 noms, parité 11/11, image id file, base, R2. | — |
| R2 `bucket info` | `object_count: 0` à `15:26–15:27Z` malgré 3 objets listés par `ListObjectsV2` (métriques en retard). | Recontrôler plus tard ; ne pas conclure à un échec d'upload sur ce seul compteur |
| E-mail `FAILED` (`EMAIL_SEND_FAILED`) | Refus déterministe attendu vers l'adresse de test non routable `@example.com` ; `notification_deliveries` 1 `FAILED`, `notifications` 0, outbox `FAILED` `attempt_count=2`. | Aucun replay manuel ; ne pas rejouer |
| Clé/template Resend | Repris du worker staging sur GO opérateur (15:44 CET) : le couple clé + template a déjà livré en staging ; aucun envoi vers un destinataire réel n'a été testé dans ce lot. | À confirmer lors d'un futur smoke prod avec destinataire maîtrisé (hors périmètre) |
| Parité `parity_check_prod.py` | Auto-détection sans argument renvoie 2 PID (`docker-init` + `node`) → passer le PID du process `node`. Script non modifié. | Documenté dans le runbook 20b |
| Rollback Vercel / Neon PITR / export CSV Clerk | Hors périmètre. | Carte `t_d69ec781` |

## 9. Documentation mise à jour

- `docs/implementation/environments.md` : § Production (worker désormais en service : image,
  conteneur, 11 clés/parité, preuve premier cycle) et § Documents (3 objets R2 du premier
  cycle).
- `docs/runbooks/20b-workers-crons-stopped.md` : § Worker production (`passness-production-worker`)
  — état en service, commandes de contrôle, parité avec PID explicite, recréation obligatoire.
- `docs/operations/live-operator-checklist.md` : § 4 « Production secrets » — état worker
  (préparation → actif, preuve).
- PV clôturés non modifiés (`pv-prod-scheduler-env-2026-12-20.md`, etc.).

## 10. Journal des commandes de preuve (expurgé)

- `ssh sokar` (`15:24–15:28Z`) : `stat` `.env.worker` → `600 deploy:deploy` ; 11 clés ;
  `.env*` de `src/` limités à 2 `.env.example` ; `sha256sum` archive =
  `d5fb261b…95869` ; `ps` → PID `2020404`, `2020430` (prod, démarrés `16:22:27 CET`) et PID
  `947079` (staging, `2026-12-19 21:54:03 CET`).
- `python3 /home/deploy/passness-production-worker/parity_check_prod.py 2020430` (`15:26:40Z`)
  → `parity_same=11/11`, `fingerprint_match=True`, `4a8801bc413b30f3`.
- `/proc/2020430/environ` (noms seuls, propriétaire `deploy`) : 18 variables (11 app + 7
  image), `NODE_ENV=production`, `WORKER_INTERVAL_MS=900000`.
- `cat /home/deploy/passness-production-worker/backups/image-prod-9af4e3cf.id` →
  `sha256:c919f3496c48fe01099304be1a2894f5297f06e21558e3847521ad829d22aa15`.
- `curl --aws-sigv4 … "$R2_ACCOUNT_ID.eu.r2.cloudflarestorage.com/$R2_BUCKET_NAME?list-type=2"`
  (clés masquées) → `KeyCount=3`, 653 238 o, `LastModified 15:22:30.648Z–15:22:31.671Z`.
- `pnpm dlx wrangler r2 bucket info passness-production-documents -J eu` (`15:26–15:27Z`) →
  `location EEUR`, `object_count: 0` (métriques en retard, cf. §5.3).
- `psql "$DATABASE_DIRECT_URL"` (lecture seule, compteurs seuls, `15:26–15:27Z`) → §5.2.
- Relevés opérateur root (`16:22–16:24 CET`) : `docker build`/`image inspect` → image
  `sha256:c919…2aa15` ; `docker run` → conteneur créé `15:22:27Z` ; `docker ps`/`inspect` ;
  `docker logs` → premier cycle §5.1.

**Aucune valeur de secret, URL de base, adresse e-mail utilisateur ou identifiant
utilisateur n'a été affichée ou consignée dans ce document.**
