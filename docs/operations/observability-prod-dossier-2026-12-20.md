# Dossier observabilité production — capture centralisée des exceptions, alerting, rétention

**Date :** 2026-12-20
**Statut :** décision Lead prise (outil cible + plan) ; **aucun sink configuré en production à ce jour** — gate `pilot-readiness.md` toujours `BLOCKED`.
**Périmètre :** production `passness.com` (web Vercel + crons), scheduler Cloudflare `passness-production-cron`, worker Docker `passness-production-worker` (sokar).
**Cartes liées :** `t_322e815a` (web), `t_edc1e391` (worker + scheduler).
**Aucun secret, aucune PII, aucune URL de base dans ce document.** Prix et limites fournisseurs consultés le 2026-12-20.

## 1. Constat — ce qui existe et ce qui manque (2026-12-20)

### Existant (technique, fermé par design)

| Surface | Ce qui est émis aujourd'hui | Où le lire | Rétention réelle |
| --- | --- | --- | --- |
| Web (Next.js, Vercel) | Logs JSON fermés `emitOperationalLog` (`packages/core/src/observability/operational-logger.ts`) : opération, `outcome`, compteurs, `errorCode`, jamais de payload ni de PII ; logs webhook `event: 'webhook.stripe'` sans corps ni secret | Vercel Runtime Logs | **1 heure** (plan Hobby ; les Drains ne sont pas disponibles sur Hobby) |
| Santé opérationnelle | `getOperationalHealth` (`packages/core/src/observability/operational-health.ts`) : compteurs `pending/due/failed/manualReview` par pipeline, calculés en base | Page interne `/internal/health` (fail-closed `is_platform_admin`) | Requêtes en base, pas d'historisation |
| Worker Docker (sokar) | Logger fermé `apps/worker/src/logger.ts` (`cycle_started`, `document_pipeline_completed`, `email_pipeline_completed`, `anomaly_detected`, `finalizer_*`, `cycle_completed`) + compteurs métriques fermés | `docker logs passness-production-worker` ; logs `json-file` 10 Mo × 3 | Rotation locale (~30 Mo max), pas de rétention longue, pas d'accès distant sans SSH |
| Scheduler Cloudflare | `passness_production_cron_result` par route (`status`, `ok`), `passness_production_cron_request_failed` | `wrangler tail` / dashboard Cloudflare | Temps réel ; pas de rétention longue sur l'offre gratuite |
| Audit métier | `audit_log` append-only (ADR-016) | Base / back-office | Politique ADR-016 — n'est pas un outil d'observabilité technique |

### Ce qui manque pour lever le gate `pilot-readiness.md`

1. **Capture centralisée des exceptions non gérées** : aucune instrumentation Next.js (`instrumentation.ts` / `onRequestError`), aucun report des `uncaughtException` / `unhandledRejection` du worker, aucun regroupement ni stack applicatif exploitable.
2. **Alerting** : personne n'est notifié en cas d'erreur serveur, de pipeline en échec répété, de tick cron manquant (`*/15`) ou de cycle worker arrêté (`900 s`). La seule alerte possible aujourd'hui est un contrôle humain manuel.
3. **Rétention** : 1 h côté Vercel (Hobby), rotation locale côté Docker, temps réel côté Cloudflare — aucune rétention de plusieurs jours, aucune recherche centralisée.
4. **Test synthétique** : aucun événement de test non sensible ne prouve qu'une exception est captée, alertée et conservée.

## 2. Options évaluées, coûts et alternatives (consultées le 2026-12-20)

| Option | Coût | Capture exceptions | Alerting | Rétention | Sous-traitant | Effort / limites |
| --- | --- | --- | --- | --- | --- | --- |
| **A. Better Stack — observabilité gratuite** (recommandée) | **0 $** | Oui — 100 000 exceptions/mois ; **SDK Sentry compatible** (`@sentry/nextjs`, `@sentry/node`) avec DSN Better Stack | E-mail / Slack ; 10 monitors & heartbeats (uptime + cron + heartbeat worker) | Erreurs : 90 jours ; logs/traces : 3 Go, 3 jours ; métriques 30 Go | **Nouveau sous-traitant** (DPA + avenant `DPO-005` + politique de confidentialité) | Faible : SDK standard, DSN par application ; gratuité à confirmer à la création du compte (aucune dépense engagée sans GO) |
| **B. Sentry — plan Developer gratuit** | **0 $** | Oui — 5 000 erreurs/mois, SDK Next.js/Node officiel | E-mail ; 1 uptime + 1 cron monitor ; 1 utilisateur | 30 jours de lookback | **Nouveau sous-traitant** (DPA + avenant `DPO-005`) | Faible ; quota plus bas (5 000 événements = occurrences, pas problèmes distincts) et **1 seul utilisateur** |
| **C. Vercel Pro + Observability Plus** | **20 $/mois** (plateforme, 1 siège) + 1,20 $/M événements (Obs Plus) | Non par lui-même (pas de tracking d'exceptions) | Non | Logs 1 jour (30 jours avec Obs Plus) ; Drains disponibles sur Pro | Vercel déjà au registre (DPO-005) | **Payant** → exclu sans GO/dépense ; ne satisfait pas seul « capture des exceptions » |
| **D. GlitchTip auto-hébergé (sokar)** | 0 € licence | Oui (Sentry-compatible) | E-mail / webhooks | selon stockage | Aucun nouveau sous-traitant | Nouveau service à exploiter (PostgreSQL + Redis, sauvegardes, mises à jour, sécurité) → ADR et charge ops ; **non retenu** pour le pilote |
| **E. Minimal in-house (Postgres + Resend + cron existant)** | 0 € | Partielle (table d'événements fermée + erreurs nettoyées, pas de regroupement/stack UI) | E-mail via Resend (déjà `DPO-005`) sur seuil | Pilotée par un cron de purge | Aucun nouveau sous-traitant | Effort dev plus élevé, moins outillé ; **plan B** si le DPO refuse tout nouveau sous-traitant |

**Références consultées le 2026-12-20 :** Vercel — [plan Hobby](https://vercel.com/docs/plans/hobby) (Runtime Logs 1 h, Drains non disponibles sur Hobby), [Logs](https://vercel.com/docs/logs#log-drains), [plan Pro](https://vercel.com/docs/plans/pro-plan) (20 $/mois, 1 siège, crédit 20 $) ; Sentry — [pricing](https://sentry.io/pricing/) (Developer gratuit : 1 utilisateur, 5 000 erreurs, 30 jours, alertes e-mail) ; Better Stack — [pricing](https://betterstack.com/pricing) (gratuit : 10 monitors/heartbeats, 100 000 exceptions, 3 Go logs 3 jours, rétention erreurs 90 jours) et [SDK Sentry](https://betterstack.com/docs/errors/collecting-errors/sentry-sdk/) (DSN Better Stack avec SDK Sentry JS ≥ 7.0.0). Ces limites/prix peuvent évoluer : les revérifier avant création du compte.

## 3. Décision Lead (2026-12-20)

**Outil retenu : Better Stack — offre gratuite** (option A), via le SDK Sentry et des heartbeats :

- **Web** : `@sentry/nextjs` (ou `@sentry/node` si Next 16 l'impose) dans `apps/web/src/instrumentation.ts` (`register` + `onRequestError`), variable `SENTRY_DSN` (absente → SDK totalement désactivé).
- **Worker Docker** : `@sentry/node` activé seulement si `SENTRY_DSN` est défini ; heartbeat HTTP `OBSERVABILITY_WORKER_HEARTBEAT_URL` à la fin de chaque cycle (timeout ≤ 3 s, fail-open, URL jamais loggée).
- **Scheduler Cloudflare** : ping `HEARTBEAT_URL` (secret Worker) après un tick dont les 4 routes sont 2xx ; pas de ping si une route échoue ; fail-open, URL jamais loggée.
- **Uptime** : monitor HTTP sur `https://passness.com/api/auth/ok` (déjà 200 en prod).
- **Garde-fous données** : `sendDefaultPii: false`, `tracesSampleRate: 0`, pas de session replay, scrubbing strict `beforeSend` (aucun corps de requête, cookie, header, query string, e-mail, téléphone, nom, token, IBAN ou URL signée) ; seuls type/message nettoyé/stack applicatif, route normalisée, release, environnement et timestamp sont transmis.

**Condition préalable non technique :** Better Stack est un **nouveau sous-traitant** (hors liste `DPO-005` du 2026-09-04 : Clerk, Stripe, Neon, Cloudflare, Resend, Vercel). Avant toute transmission de données réelles, il faut **l'accord DPO/Hamza** (avenant `DPO-005` + mise à jour de l'inventaire des sous-traitants et de la politique de confidentialité). Tant que `SENTRY_DSN` n'est pas configuré, le code mergé est inactif et aucun flux ne sort.

**Plan B (0 €, sans nouveau sous-traitant) :** option E — persister des événements d'erreur fermés en base + alerte e-mail via Resend + purge planifiée ; à ouvrir seulement si Hamza/DPO refuse Better Stack.

## 4. Ce qui est exécutable sans budget

### Immédiatement (0 €, aucune prod touchée) — fait par ce lot

- Décision outillée + dossier (ce document).
- Cartes `passness-dev` avec spécification fermée et **sonde synthétique non sensible** :
  - `t_322e815a` — capture exceptions web + `beforeSend` scrub + test récepteur HTTP local + sonde `sent`/`disabled` ;
  - `t_edc1e391` — capture erreurs worker + heartbeat worker Docker + heartbeat scheduler Cloudflare + tests avec stubs.
- Les cartes livrent du code **désactivé par défaut** (aucune variable configurée), testé localement, PR vers `staging` uniquement ; **aucun déploiement production**.

### Après accord de Hamza / DPO (toujours 0 €)

1. Créer le compte Better Stack (offre gratuite) et deux applications (`passness-web`, `passness-worker`), un monitor uptime `https://passness.com/api/auth/ok`, deux heartbeats (worker 15 min de période, scheduler 15 min de période).
2. Compléter `DPO-005` (ajout Better Stack : DPA, lieu d'hébergement, transferts) et la politique de confidentialité si nécessaire.
3. Poser les secrets hors dépôt/kanban : `SENTRY_DSN` (Vercel Production web), `SENTRY_DSN` + `OBSERVABILITY_WORKER_HEARTBEAT_URL` (`.env.worker` prod, mode 600), `HEARTBEAT_URL` (secret Worker Cloudflare via `wrangler secret put`).
4. Déployer (GO production séparé) : redéploiement Vercel, recréation du conteneur worker, `wrangler deploy` du scheduler ; vérifier les ticks/cycles.
5. **Test synthétique non sensible** : lancer la sonde web (un événement `Passness observability synthetic probe`), provoquer un heartbeat manquant (ou attendre le cycle suivant), vérifier dans Better Stack : événement reçu, **e-mail d'alerte reçu**, aucune PII/champ interdit, event id + horodatage UTC consignés sans secret.
6. Consigner la preuve dans `pilot-readiness.md` (case « Capture centralisée des exceptions et alerting configurés et testés ») et mettre à jour `docs/implementation/environments.md` (déjà fait pour les noms de variables).

## 5. Rétention et alertes cibles (pilote)

| Signal | Source | Alerte | Seuil proposé |
| --- | --- | --- | --- |
| Exception serveur web | Sentry SDK → Better Stack | E-mail (adresse d'astreinte à définir, `OPS-001`) | Toute nouvelle erreur (dédupliquée) |
| Erreur worker | Sentry SDK → Better Stack | E-mail | Toute nouvelle erreur + anomalie répétée |
| Cycle worker arrêté | Heartbeat Better Stack | E-mail | Aucun ping > 30 min (2 × 900 s) |
| Tick scheduler manquant | Heartbeat Better Stack | E-mail | Aucun ping > 30 min (2 × `*/15`) |
| Site indisponible | Uptime monitor `/api/auth/ok` | E-mail | 2 échecs consécutifs |

Rétention : erreurs 90 jours, logs 3 jours, dashboards Better Stack ; aucune conservation de données personnelles (scrub obligatoire + revue des événements de test).

## 6. Critères de clôture du gate

Le gate « Capture centralisée des exceptions et alerting » ne peut passer à coché que lorsque :

- [ ] `DPO-005` mis à jour (ou plan B validé) ;
- [ ] `SENTRY_DSN` + heartbeats configurés en production (aucune valeur dans Git/kanban) ;
- [ ] un événement synthétique non sensible est visible dans Better Stack ;
- [ ] l'e-mail d'alerte correspondant est reçu par une adresse d'astreinte réelle (`OPS-001`) ;
- [ ] l'absence de PII/champ interdit dans l'événement est constatée ;
- [ ] la rétention et les seuils ci-dessus sont documentés et acceptés ;
- [ ] preuve non sensible consignée (event id, horodatage UTC, statut, sans secret).

Tant que ces points ne sont pas prouvés, `PILOT_READY` reste `NO_GO`.

## 7. Références

- [`pilot-readiness.md`](pilot-readiness.md) — matrice de clôture (gate observabilité)
- [`live-operator-checklist.md`](live-operator-checklist.md) — item 3
- [`decision-registry.md`](decision-registry.md) — `OPS-001` (contacts d'incident), `DPO-005` (sous-traitants)
- [`docs/implementation/environments.md`](../implementation/environments.md) — variables d'environnement
- [`docs/operations/signoff/subprocessors-inventory.md`](signoff/subprocessors-inventory.md) — inventaire des sous-traitants
- [`docs/runbooks/20b-workers-crons-stopped.md`](../runbooks/20b-workers-crons-stopped.md) — runbook incident worker/crons
