# Dossier Stripe LIVE — checklist exacte d'activation (sans bascule LIVE)

**Date :** 2026-12-20
**Statut :** **dossier préparatoire uniquement — AUCUNE bascule LIVE effectuée dans ce lot.**
**Garde-fous confirmés au 2026-12-20 :** en production Vercel, `STRIPE_ENVIRONMENT=TEST` et `PAYMENTS_LIVE_ENABLED=false` (variables `sensitive` réécrites explicitement le 2026-12-20 à `13:40:26Z` / `13:40:27Z`, avant le redéploiement `13:40:42Z` — PV [`pv-prod-scheduler-env-2026-12-20.md`](pv-prod-scheduler-env-2026-12-20.md) §2 et §4.2). Aucune clé LIVE, aucun webhook LIVE, aucun compte connecté LIVE n'est configuré. **Aucun secret dans ce document.**

**Sources :** [`21-ops-stripe-live-activation.md`](../runbooks/21-ops-stripe-live-activation.md), [`live-operator-checklist.md`](live-operator-checklist.md), [`preflight-cutover-prod-pr94-2026-12-20.md`](preflight-cutover-prod-pr94-2026-12-20.md) §2, [`pv-prod-scheduler-env-2026-12-20.md`](pv-prod-scheduler-env-2026-12-20.md), [`decision-registry.md`](decision-registry.md), [`packages/core/src/live-readiness/live-config.ts`](../../packages/core/src/live-readiness/live-config.ts).

---

## 1. État réel de la production au 2026-12-20 (aucune valeur affichée)

| Élément | État constaté | Source |
| --- | --- | --- |
| Déploiement production | `passness.com` → `dpl_2tUhQefWKsKDxQ71qPhnA8qoNmW1` (`READY`, SHA `9af4e3cf`), redéployé `2026-12-20T13:40:42Z` après mise à jour d'env | PV scheduler §1 ; PV recovery §2 |
| `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Présentes en Production (créées `2026-08-16`, `sensitive`) — **mode TEST** (valeur non lisible via CLI ; cohérent avec `STRIPE_ENVIRONMENT=TEST` et la base prod `payments.environment = TEST`) | Preflight PR #94 §2.1 ; PV scheduler §2 |
| `STRIPE_ENVIRONMENT` | **`TEST`** (`sensitive`, réécrite `2026-12-20T13:40:26Z`) | PV scheduler §4.2 |
| `PAYMENTS_LIVE_ENABLED` | **`false`** (`sensitive`, réécrite `2026-12-20T13:40:27Z`) | PV scheduler §4.2 |
| `STRIPE_PLATFORM_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET` | Présentes (créées `2026-08-16` / `2026-08-26`, `sensitive`) — secrets TEST, distincts à confirmer | Preflight PR #94 §2.1 |
| `STRIPE_WEBHOOK_IP_ALLOWLIST` | **ABSENTE** (requise en LIVE, fail-closed) | Preflight PR #94 §2.1 |
| `STRIPE_WEBHOOK_RATE_LIMIT_VERIFIED` | **ABSENTE** (requise en LIVE, fail-closed) | Preflight PR #94 §2.1 |
| Webhooks LIVE (Platform + Connect) | **Non créés / non vérifiés** — contrôle Dashboard à faire par Hamza avec une clé LIVE (procédure §2.4 du preflight) | Preflight PR #94 §2.4 |
| Compte connecté loueur LIVE | **Aucun** — aucun partenaire retenu (`pilot-partner-readiness.md` tous champs `NOT_PROVIDED`) | [`pilot-partner-readiness.md`](pilot-partner-readiness.md) ; `decision-registry.md` `PARTNER-002` |
| Décisions Finance/Juridique | Sign-offs du 2026-09-04 enregistrés ; `FIN-002 = APPROVED` réconcilié le 2026-12-20 (`FIN-001`, `FIN-003`, `FIN-004`, `FIN-006`, `LEGAL-007` également approuvés) | [`finance-decision-pack.md`](signoff/finance-decision-pack.md) ; `decision-registry.md` |
| GO explicite porteur produit | **Non donné** (`PRODUCT-001`) | `pilot-readiness.md` |

**Conséquence :** l'état actuel est volontairement fermé (`TEST` + `false`). Toute exécution de `pnpm readiness:live` contre cet environnement échoue sur les variables LIVE manquantes — c'est attendu et sans danger.

---

## 2. Checklist d'activation LIVE (à exécuter seulement avec GO explicite de Hamza)

Tout item est obligatoire ; l'ordre est bloquant (fail-closed).

### 0. Prérequis humains et documentaires

- [ ] Sign-offs Finance/Juridique/DPO du 2026-09-04 enregistrés et réconciliés (`FIN-001`, `FIN-002`, `FIN-003`, `FIN-004`, `FIN-006`, `LEGAL-007`) — **fait au 2026-12-20**.
- [ ] **GO explicite de Hamza** pour la bascule LIVE (acte séparé, jamais implicite).
- [ ] Contacts d'incident renseignés hors dépôt (`OPS-001`) — **non fait**.
- [ ] Partenaire pilote retenu et dossier [`pilot-partner-readiness.md`](pilot-partner-readiness.md) renseigné/vérifié (`PARTNER-001`) — **non fait** (volet prospection `t_a6735907`).

### 1. Compte Stripe plateforme en mode LIVE

- [ ] Compte Stripe plateforme activé en mode **LIVE** ; capacités Connect activées pour la France.
- [ ] Clé secrète LIVE (`sk_live_…`, de préférence *restricted key* : PaymentIntents Write, Charges Write, Refunds Write, Webhook Endpoints Read, Connected Accounts Write) et clé publiable LIVE (`pk_live_…`) générées et stockées hors dépôt.
- [ ] Vérifier que les clés ne sont **jamais** TEST/LIVE mélangées (`sk_live_`/`pk_live_` cohérents).

### 2. Webhooks LIVE (Dashboard Stripe mode LIVE)

- [ ] **Endpoint Platform** : `https://passness.com/api/webhooks/stripe/platform`
  - Version API : `2026-06-24.dahlia` (alignée `apps/web/src/lib/stripe.ts`).
  - Événements recommandés (liste observée en staging TEST) : `payment_intent.succeeded`, `payment_intent.requires_action`, `payment_intent.processing`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.refunded`, `refund.created`, `refund.updated`, `refund.failed`.
  - Révéler le secret de signature `whsec_…` → variable Vercel `STRIPE_PLATFORM_WEBHOOK_SECRET` (`sensitive`).
- [ ] **Endpoint Connect** : `https://passness.com/api/webhooks/stripe/connect`
  - Cocher **« Écouter les événements sur les comptes connectés »**.
  - Version API : `2026-06-24.dahlia`.
  - Événement : `account.updated`.
  - Révéler le secret `whsec_…` → variable Vercel `STRIPE_CONNECT_WEBHOOK_SECRET` (`sensitive`).
- [ ] **Gate `STRIPE_WEBHOOK_ENDPOINT_SECRETS_DISTINCT`** : les deux secrets Platform/Connect sont **strictement distincts** ; ne jamais réutiliser un secret TEST.
- [ ] Contrôle des endpoints LIVE (sans afficher les secrets) :
  ```bash
  curl -sS -u "$STRIPE_SECRET_KEY:" "https://api.stripe.com/v1/webhook_endpoints?limit=20" \
    | jq -r '.data[] | [.id, .url, .status, (.livemode|tostring), (.enabled_events|join(","))] | @tsv'
  ```
  Attendu : deux endpoints distincts, `livemode=true`, `status=enabled`, URLs et événements ci-dessus.

### 3. Sécurité Edge (Vercel) — prérequis fail-closed LIVE

- [ ] `STRIPE_WEBHOOK_IP_ALLOWLIST` : liste officielle des IP webhooks Stripe, séparées par des virgules, sans espaces (vérifier la liste courante sur https://docs.stripe.com/ips#webhook-ips le jour de l'activation ; liste de référence du runbook : `3.18.12.63,3.130.192.212,13.235.14.237,13.235.122.149,18.211.135.69,35.154.171.200,52.15.183.38,54.88.130.119,54.187.174.169,54.187.205.235,54.187.216.72`).
- [ ] Vercel Firewall / WAF : règle de rate limit sur `/api/webhooks/stripe/*` — Platform 10 req/s (burst 20), Connect 5 req/s (burst 10), réponse `429` + `Retry-After: 5`.
- [ ] Poser `STRIPE_WEBHOOK_RATE_LIMIT_VERIFIED=true` après activation effective de la règle.

### 4. Variables d'environnement Vercel Production

Injecter les secrets via stdin/dashboard (`--sensitive`), jamais en argument de commande ni dans un chat/commit. **Ne jamais dumper `vercel env ls --json` brut** (filtrer `key/type/target/updatedAt` uniquement).

```bash
vercel env add STRIPE_SECRET_KEY production --scope passness --project passness-staging --sensitive < <fichier>
vercel env add NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY production --scope passness --project passness-staging --sensitive < <fichier>
vercel env add STRIPE_ENVIRONMENT production --scope passness --project passness-staging --sensitive   # valeur: LIVE
vercel env add PAYMENTS_LIVE_ENABLED production --scope passness --project passness-staging --sensitive # valeur: true
vercel env add STRIPE_PLATFORM_WEBHOOK_SECRET production --scope passness --project passness-staging --sensitive < <fichier>
vercel env add STRIPE_CONNECT_WEBHOOK_SECRET production --scope passness --project passness-staging --sensitive < <fichier>
vercel env add STRIPE_WEBHOOK_IP_ALLOWLIST production --scope passness --project passness-staging --sensitive < <fichier>
vercel env add STRIPE_WEBHOOK_RATE_LIMIT_VERIFIED production --scope passness --project passness-staging --sensitive # valeur: true
```

- [ ] Après modification d'env : **redéployer** la Production (`vercel redeploy <dpl_id> --environment production --scope passness`) — un changement de variable ne s'applique qu'aux nouveaux déploiements (cf. skill ops CLI).
- [ ] Vérifier la présence des **23 variables requises** (source unique : `packages/core/src/live-readiness/live-config.ts`) : Stripe (8 ci-dessus), `DATABASE_URL`, `BETTER_AUTH_SECRET`, `TURNSTILE_SECRET_KEY`, `INVITATION_SECRET`, `CRON_SECRET`, `PUBLIC_SEARCH_CURSOR_SECRET`, `PUBLIC_APP_URL`, `SUPPORT_EMAIL`, R2 (4), `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_BOOKING_CONFIRMED_TEMPLATE_ID`. Les variables Resend du worker vivent dans `.env.worker` (sokar) et non dans le projet Vercel Web : exécuter `readiness:live` avec **l'union des variables de production** chargée depuis le gestionnaire de secrets, sans jamais les afficher.

### 5. Vérification `pnpm readiness:live`

Charger les variables LIVE dans un shell local depuis le gestionnaire de secrets (aucune valeur affichée), puis :

```bash
pnpm readiness:live
```

Critères stricts (non destructif, aucune valeur dans le rapport) :

- [ ] `"ready": true`
- [ ] `"requiredPassCount": 23`, `"requiredFailCount": 0`, `"gateFailCount": 0`
- [ ] gate `STRIPE_WEBHOOK_ENDPOINT_SECRETS_DISTINCT` = `PASS`
- [ ] gate `ANALYTICS_PRODUCTION_PRIVACY_LOCK` = `PASS` (analytics production OFF)
- [ ] conserver le rapport (noms + statuts uniquement) comme preuve non sensible.

### 6. Compte connecté loueur LIVE (`PARTNER-002`)

- [ ] Partenaire sélectionné, dossier `pilot-partner-readiness.md` passé à `PROVIDED`/`VERIFIED` par les owners (SIRET, TVA, Kbis, établissement, catalogue, horaires, prix).
- [ ] Représentant légal du loueur invité sur son espace (`/dashboard/[orgId]/onboarding`) → onboarding Stripe Connect Express complété (identité, IBAN, justificatifs côté Stripe ; aucun KYC stocké localement).
- [ ] Webhook `account.updated` reçu sur `/api/webhooks/stripe/connect` (LIVE).
- [ ] Projection serveur vérifiée par lecture seule (jamais l'UI seule) :
  ```sql
  SELECT organization_id, provider_account_id, environment, onboarding_status,
         charges_enabled, payouts_enabled, transfers_capability_status
  FROM organization_payment_accounts
  WHERE organization_id = '<UUID_ORGANISATION_PARTENAIRE>' AND environment = 'LIVE';
  ```
  Attendu : `environment='LIVE'`, `onboarding_status='ENABLED'`, `charges_enabled=true`, `payouts_enabled=true`, `transfers_capability_status='ACTIVE'`.
- [ ] Acceptation des conditions Stripe Connect tracée (`LEGAL-007`, preuve externe non secrète).

### 7. Smoke tests sûrs (non destructifs, aucun débit réel)

- [ ] Dashboard Stripe LIVE → endpoint Platform → « Tester les webhooks » : `payment_intent.succeeded` avec faux ID → livraison `HTTP 200`.
- [ ] Idem endpoint Connect avec `account.updated` → `HTTP 200`.
- [ ] Logs applicatifs : ligne JSON `{"event":"webhook.stripe","endpoint":"platform","result":"success"}` (sans payload ni secret).
- [ ] Contrôle HTTP lecture seule : `GET https://passness.com/api/auth/ok` → `200` ; `POST /api/webhooks/stripe/platform` sans signature → `400` (route joignable).
- [ ] Ne **jamais** créer de réservation commerciale réelle avant tous les sign-offs et le GO.

### 8. Sign-off opérateur (`OPS-004`)

- [ ] Consigner dans [`pilot-readiness.md`](pilot-readiness.md) le tableau de sign-off (Opérateur technique, Paiements/Finance, Porteur produit) : date UTC, SHA déployé, `readiness:live = PASS`, identifiant fonctionnel `acct_…` si applicable — **aucun secret**.

---

## 3. Procédure d'arrêt / rollback LIVE

1. Repasser `STRIPE_ENVIRONMENT=TEST` et `PAYMENTS_LIVE_ENABLED=false` (`sensitive`), puis redéployer la Production.
2. Désactiver les endpoints webhook LIVE dans le Dashboard Stripe.
3. En cas de débit réel accidentel : appliquer les runbooks `20b-payment-succeeded-booking-not-confirmed.md` / `20b-refund-provider-ambiguous.md` et journaliser l'incident sans PII.
4. Ne jamais supprimer les preuves de sign-off ni les snapshots financiers (immuables).

## 4. Ce que ce lot ne fait pas

- **Aucune** modification des variables Stripe de production ; `STRIPE_ENVIRONMENT` reste `TEST` et `PAYMENTS_LIVE_ENABLED` reste `false`.
- **Aucun** appel à l'API Stripe (TEST ou LIVE), aucune création de webhook ou de compte connecté.
- **Aucune** exécution de `pnpm readiness:live` contre un environnement LIVE (impossible sans variables LIVE).
- La seule exécution de readiness autorisée aujourd'hui est locale/TEST et doit échouer sur les variables LIVE absentes.

## 5. Références

- [`21-ops-stripe-live-activation.md`](../runbooks/21-ops-stripe-live-activation.md) — runbook opérateur complet
- [`live-operator-checklist.md`](live-operator-checklist.md) — séquence LIVE items 4 à 11
- [`preflight-cutover-prod-pr94-2026-12-20.md`](preflight-cutover-prod-pr94-2026-12-20.md) §2 — inventaire variables production
- [`decision-registry.md`](decision-registry.md) — `OPS-004`, `PARTNER-002`, `FIN-001/002/003/004/006`, `LEGAL-007`
- [`pilot-readiness.md`](pilot-readiness.md) — verdict `PILOT_READY`
