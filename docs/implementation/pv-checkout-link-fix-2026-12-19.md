# PV — Checkout Stripe Payment Element : correctif Link / e-mail client / erreurs non vides

- **Date d'exécution** : 2026-12-19. Analyse et mise au point `22:20–22:50 UTC` ; exécution officielle du test Playwright `22:53:43 UTC → 22:54:16 UTC` (32,5 s), confirmation enregistrée en base à `22:54:18.861 UTC`.
- **Environnement** : staging uniquement — projet Vercel `passness-staging` (déploiement Preview du commit `ee4c1bf` : `https://passness-staging-lhyt505jk-passness.vercel.app`), branche Neon staging, Stripe TEST (compte plateforme `acct_1U4rKkBT4FohmAAF`), compte client synthétique `delivered@resend.dev`, carte de test publique Stripe (documentée dans `docs/implementation/stripe-test-setup.md`). Aucune production, aucun paiement LIVE, aucun merge #94, aucun secret dans ce PV.
- **Commit testé** : `ee4c1bf63ec9f792ea4064aa9ecfe8367ca92d64` (branche `passness/t_667bb445-checkout-link-payment-element`, basée sur `a657ac0` / `staging` `173f972`).
- **Résultat** : **prouvé** — sans aucune interaction avec le bandeau Link, un paiement carte invité aboutit : offre → « Réserver » (hold) → `/checkout/<draft>` → carte test dans le Payment Element → « Paiement confirmé ! » → `PaymentIntent` `succeeded` → webhook `payment_intent.succeeded` `PROCESSED` → booking `CONFIRMED` → bloc `BOOKING/ACTIVE` sur le même exemplaire `LYON-E2E-001` (`e014e364-a7f0-4230-92cd-3f88d246f576`).

## 1. Cause identifiée

Constat initial (carte `t_97fb403d`, PV `pv-checkout-stripe-elements-ui-2026-12-19.md` § 4) : bouton « Payer » sans clic préalable sur le bandeau Link → aucun paiement, alerte `<p role="alert">` vide. L'analyse instrumentée du 2026-12-19 donne trois faits distincts :

1. **Configuration Stripe TEST / Link** : la configuration de moyens de paiement par défaut du compte plateforme (`pmc_1U4rLGBT4FohmAAFVU8iuThh`) a `link.display_preference=on`, avec l'**accelerated sign-up** activé par défaut côté Stripe. Les PaymentIntents sont créés avec `payment_method_types=['card']`, sans `customer` ni `receipt_email` (`pi_3UoV6HBT4FohmAAF24cIh50k`, `pi_3UoWVyBT4FohmAAF0CpL7CZ5`), et le Payment Element était rendu sans `defaultValues.billingDetails.email`. Conséquence : le bandeau « Paiement sécurisé et rapide avec Link » et le volet « Enregistrer mes informations pour un paiement plus rapide » (e-mail vide) s'affichent et s'ouvrent sans interaction. Link est proposé ici comme enregistrement accéléré adossé à la carte, pas comme un `payment_method_type` `link` sur le PI.
2. **L'« erreur Stripe au message vide » n'était pas une erreur Stripe** : le `<p role="alert">` vide observé par les sondes Playwright était `#__next-route-announcer__`, l'annonceur de route Next.js (toujours présent dans le DOM, toujours vide). L'instrumentation de `Stripe()` / `elements.submit()` / `confirmPayment()` sur staging (brouillon `0f11e768…`) montre que le clic Playwright sur « Payer » n'atteignait pas le bouton : celui-ci est hors viewport après la saisie carte et l'iframe Stripe redimensionne son cadre ; aucun événement `submit` n'était émis, `elements.submit()` n'était jamais appelé et le PaymentIntent restait `requires_payment_method`. Avec défilement + stabilité du bouton, `elements.submit()` renvoie `{ selectedPaymentMethod: 'card' }` sans erreur et `confirmPayment` aboutit **sans clic Link** (brouillon `ef078d87…` → booking `69fde13f…` `CONFIRMED`).
3. **Défauts applicatifs réels malgré tout** :
   - `error.message ?? copy.paymentForm.verifyDetails` conservait `""` (chaîne vide) : une erreur Stripe au message vide aurait rendu une alerte vide ;
   - toute erreur de `elements.submit()` ou `confirmPayment()` appelait `onError` et démontait le formulaire vers l'écran « Paiement interrompu », au lieu d'afficher un message inline et de laisser corriger la saisie ;
   - le message d'erreur n'était pas garanti non vide sur `initiatePaymentAction`, ni dans l'écran d'erreur (`errorMessage ?? copy.error.generic`).
4. **Effet du préremplissage e-mail (spike Stripe.js isolé, mêmes options)** : avec `defaultValues.billingDetails.email = delivered@resend.dev` (compte non inscrit à Link), le bandeau Link disparaît (`linkBannerCount=0`) et le paiement carte aboutit (`pi_3UoW6BBT4FohmAAF2OWaQXhR`, `pi_3UoW8wBT4FohmAAF1T5ZIgZ0` `succeeded`). Sans préremplissage, le bandeau et le volet accéléré restent affichés.

## 2. Correctif livré (`ee4c1bf`)

- `apps/web/src/app/checkout/[draftId]/page.tsx` → `CheckoutPageView` → `CheckoutClient` → `PaymentForm` : passage de `customerEmail={user.email}` (utilisateur authentifié, jamais une valeur client) jusqu'au Payment Element.
- `apps/web/src/features/checkout/payment-form-helpers.ts` :
  - `buildPaymentElementOptions(customerEmail)` : `layout: 'tabs'` + `defaultValues.billingDetails.email` si l'e-mail est non vide ;
  - `resolvePaymentErrorMessage(message, fallback)` : `trim()` + fallback non vide pour `undefined`, `null`, `""` ou blanc.
- `apps/web/src/features/checkout/checkout-client.tsx` :
  - `elements.submit()`, `confirmPayment()`, `initiatePaymentAction` et l'écran d'erreur utilisent `resolvePaymentErrorMessage` ;
  - une erreur de validation ou de confirmation reste **inline** dans le formulaire (`data-testid="payment-form-error"`, `role="alert"`) : le Payment Element reste monté, le bouton redevient actif, le message s'efface à la saisie suivante ; `try/catch` autour du flux pour ne jamais laisser le bouton bloqué ;
  - `locale` de `<Elements>` alignée sur la locale de la page (`fr`/`en`).
- `apps/web/src/features/checkout/payment-form-helpers.test.ts` : 6 tests (message non vide, vide/blanc/absent, trim, préremplissage e-mail, e-mail absent).
- `apps/web/src/e2e/stripe-elements/checkout-stripe-elements.spec.ts` : suppression du clic sur le bandeau Link, clic sur le bouton « Payer » après défilement et stabilisation de sa position, échec explicite si une alerte applicative vide est rendue.

## 3. Vérifications locales (worktree `t_667bb445`, commit `ee4c1bf`)

- `pnpm prettier --check` sur les fichiers modifiés : OK.
- `pnpm eslint` sur `apps/web/src/features/checkout`, la page checkout et le spec E2E : OK.
- `pnpm --filter @passness/web typecheck` : OK.
- `pnpm --filter @passness/web test` : 129 fichiers / 803 tests passés, 138 ignorés (dont les 6 nouveaux tests `payment-form-helpers.test.ts`).
- `pnpm check:scripts` : OK.
- Déploiement Preview Vercel du commit : `https://passness-staging-lhyt505jk-passness.vercel.app` (deployment GitHub `8695184197`, statut `success` à `22:52:56Z`) ; le chunk client servi contient bien `payment-form-error`, `defaultValues` et `billingDetails`.

## 4. Exécution officielle du test Playwright (sans clic Link)

```bash
PASSNESS_STRIPE_ELEMENTS_E2E=1 \
E2E_BASE_URL=https://passness-staging-lhyt505jk-passness.vercel.app \
E2E_STORAGE_STATE=<fichier local non versionné, cookie de session staging adapté à l'hôte Preview> \
E2E_DESTINATION_PUBLIC_ID=e25dc3a4-3521-42b5-ba2c-7978ab24e4dd \
E2E_START_DATE=2032-12-10 E2E_END_DATE=2032-12-12 \
pnpm --filter @passness/web test:browser:stripe-elements
```

Résultat : `1 passed (32.9s)` (2026-12-19, fin `22:54:16Z`), log :
`Stripe Elements UI payment confirmed — draftId=baeff89b-7a4b-4802-82d3-5adbdda361c3`.
Aucun clic sur le bandeau Link, aucune erreur affichée.

## 5. Preuve de l'exécution officielle (base staging relevée à `22:54–22:56Z`, API Stripe à `22:55Z`)

| Élément | ID | Statut observé | Horodatage UTC |
| --- | --- | --- | --- |
| Brouillon | `baeff89b-7a4b-4802-82d3-5adbdda361c3` | `CONVERTED` (créé `HELD`, période client `2032-12-10T07:00Z → 2032-12-11T19:00Z`) | créé `22:53:55.892Z`, màj `22:54:18.861Z` |
| Hold (bloc) | `897fbe82-2671-41f2-aa7a-98a20057007b` | `type=HOLD`, `status=CONVERTED`, `inventory_item_id=e014e364-a7f0-4230-92cd-3f88d246f576` | bloqué `2032-12-10T06:30Z → 2032-12-11T19:30Z`, créé `22:53:55.892Z` |
| Allocation | `52710e0a-ee8a-4606-8e6c-33e44a93ff0c` | `CONVERTED` | — |
| Paiement | `c6c782ed-32ac-4465-94b5-d6a68433754b` | `SUCCEEDED`, `18190` c `EUR`, `environment=TEST` | créé `22:54:06.952Z`, `succeeded_at=22:54:18.861Z` |
| Tentative | `02012af8-fb53-46a8-ae83-a3b265e3ee8f` (n°1) | `SUCCEEDED`, `provider_status=succeeded`, `last_provider_error_code=null` | `22:54:06.952Z → 22:54:18.861Z` |
| PaymentIntent | `pi_3UoWVyBT4FohmAAF0CpL7CZ5` | `succeeded`, `amount=18190`, `currency=eur`, `livemode=false`, `payment_method_types=[card]`, `application_fee_amount=3400`, `transfer_data.destination=acct_1U8kqIBbIm8xCazs` | `succeeded` `22:54:18Z` (API Stripe) |
| Charge | `ch_3UoWVyBT4FohmAAF0Zx0TIII` | `succeeded`, `paid=true`, carte `visa` (test) | `created=1797720854` (`22:54:14Z`) |
| Événement Stripe | `evt_3UoWVyBT4FohmAAF0xGUxkvK` | `payment_intent.succeeded`, `livemode=false`, `pending_webhooks=0` | `created=1797720855` (`22:54:15Z`) |
| Webhook applicatif | `4a583375-3259-4a1f-a7fc-071fa12619ad` (`payment_webhook_events`) | `event_type=payment_intent.succeeded`, `status=PROCESSED`, `failure_code=null` | reçu `22:54:18.310Z`, traité `22:54:18.861Z` |
| Réservation | `78406a5e-2473-4c28-b003-75a02726bd49` | `CONFIRMED`, total `17000` c / client `18190` c, `payment_id=c6c782ed…`, `draft_id=baeff89b…` | `confirmed_at=22:54:18.861Z` |
| Bloc `BOOKING` | `8ec7598b-812b-4195-8acb-7bcbd84a6afd` | `type=BOOKING`, `status=ACTIVE`, `inventory_item_id=e014e364-a7f0-4230-92cd-3f88d246f576`, `source_id=78406a5e…` | bloqué `2032-12-10T06:30Z → 2032-12-11T19:30Z`, créé `22:54:18.861Z` |
| Outbox | `4c793d63-4249-47c9-8938-480886255608` | `BOOKING_CONFIRMED` `v1` — `PENDING` au relevé `22:56Z` (`attempt_count=0`) ; le worker staging tourne toutes les 15 min | créé `22:54:18.861Z` |

Contrôles complémentaires : `payment_webhook_events.status=PROCESSED`, `bookings.status=CONFIRMED`, `inventory_blocks` `HOLD` `CONVERTED` + `BOOKING/ACTIVE` sur le même `inventory_item_id` (`e014e364…`, `LYON-E2E-001`), `payments.status=SUCCEEDED`, `payment_attempts.status=SUCCEEDED`, `payment_intent.succeeded` `pending_webhooks=0` côté Stripe.

## 6. Artefacts staging créés par cette carte (pour nettoyage — carte `t_df5ecf64`)

Tous les créneaux portent sur `LYON-E2E-001` (`e014e364-a7f0-4230-92cd-3f88d246f576`) sauf les PaymentIntents de spike sans destination (compte plateforme uniquement, sans effet en base). Aucun nettoyage exécuté.

| Origine | Brouillon | Réservation | PI / événement | Autres IDs |
| --- | --- | --- | --- | --- |
| **Test officiel** (2032-12-10 → 11) | `baeff89b-7a4b-4802-82d3-5adbdda361c3` `CONVERTED` | `78406a5e-2473-4c28-b003-75a02726bd49` `CONFIRMED` | `pi_3UoWVyBT4FohmAAF0CpL7CZ5` / `evt_3UoWVyBT4FohmAAF0xGUxkvK` | blocs `897fbe82-2671-41f2-aa7a-98a20057007b` (HOLD), `8ec7598b-812b-4195-8acb-7bcbd84a6afd` (BOOKING) ; paiement `c6c782ed-32ac-4465-94b5-d6a68433754b` ; tentative `02012af8-fb53-46a8-ae83-a3b265e3ee8f` ; allocation `52710e0a-ee8a-4606-8e6c-33e44a93ff0c` ; webhook `4a583375-3259-4a1f-a7fc-071fa12619ad` ; outbox `4c793d63-4249-47c9-8938-480886255608` |
| Vérification fonctionnelle 1 (2032-10-10 → 11) — booking confirmé pendant la mise au point | `3593d435-7f41-4f9a-8148-e45062ffd86b` `CONVERTED` | `64eed13e-6ec6-4d20-90ee-d83d167462f9` `CONFIRMED` | `pi_3UoWK6BT4FohmAAF1JkYkkvl` / `evt_3UoWK6BT4FohmAAF1DMW6HHb` | blocs `926bc172-34b2-4bbd-ae00-4ca60333c331` (HOLD), `dbd6557e-2116-40c6-8344-6d886b69734c` (BOOKING) ; paiement `19e9f505-8e4f-4e8e-8090-e27c911eafd6` ; tentative `6f3d49d1-f4a2-4d46-8837-cfab5f36abf5` ; allocation `ac679c09-de1e-4694-9f79-3ebde1aa4e76` ; webhook `7a677e16-551e-40c4-93ba-d10e6a2ce09b` ; outbox `30dc84c1-13a8-4962-b539-59a6de0e3c29` (`PROCESSED` `22:54:22Z`) |
| Vérification fonctionnelle 2 (2032-11-10 → 11) — booking confirmé pendant la mise au point | `ef078d87-98de-4f20-b66a-2f076cd22424` `CONVERTED` | `69fde13f-8e7a-48f9-843d-16ef54574766` `CONFIRMED` | `pi_3UoWMFBT4FohmAAF0nQqc8V4` / `evt_3UoWMFBT4FohmAAF0XAeO0Qa` | blocs `33c79ca1-057d-40e2-a4a0-49e6e74a26cf` (HOLD), `b70dbd08-d72c-451a-944c-bf89ca054977` (BOOKING) ; paiement `0b5d7efa-9789-442f-8461-a80a812d3e7e` ; tentative `50c359bd-be5a-4ad7-9875-bc8b58e55c73` ; allocation `25cec222-b1a8-4a98-a499-7e64ac32df29` ; webhook `d0aba8c6-195b-4830-9fa0-ecdbeb1fe22f` ; outbox `29c9e8b0-3563-4b3f-bf65-68addb1c0805` (`PROCESSED` `22:54:22Z`) |
| Résidu non payé 1 (2032-05-10 → 11) | `0f11e768-74a7-47c0-9ff1-4c97e60e4901` `PAYMENT_PROCESSING` | aucun | `pi_3UoW55BT4FohmAAF1IXCTnxP` (`requires_payment_method`) | hold `16778c9d-f755-4d48-8463-defcd43a05fe` `PAYMENT_PROCESSING` ; paiement `1c8a0ee3-0ace-42fe-83a7-7675c750caee` `REQUIRES_PAYMENT_METHOD` ; tentative `07903665-9a74-4f4c-a480-bfa9cff6da75` |
| Résidu non payé 2 (2032-06-10 → 11) | `a65a4208-b361-4468-ba10-7734b2e3fa8d` `PAYMENT_PROCESSING` | aucun | `pi_3UoW7IBT4FohmAAF2jXYadfo` (`requires_payment_method`) | hold `05099121-68bc-4509-a1f7-09c9124b82a4` ; paiement `bd2a2add-8076-4f2f-a0fe-7fbd7b95feab` ; tentative `f739dca9-b7a3-4c50-9e42-27fc76f73740` |
| Résidu non payé 3 (2032-07-10 → 11) | `3dc07e78-35ce-4505-bfc1-d0f106a14fe4` `PAYMENT_PROCESSING` | aucun | `pi_3UoWA9BT4FohmAAF2OdUsFhE` (`requires_payment_method`) | hold `7435c688-226b-4463-894e-c4ea8db0eeda` ; paiement `84e7f541-8b11-4e54-9650-d707971c1d25` ; tentative `fe20ffc0-2bea-4c4e-934f-7c3b9589f58e` |
| Résidu non payé 4 (2032-08-10 → 11) | `3358f539-3046-4577-9b26-42fdddb53b56` `PAYMENT_PROCESSING` | aucun | `pi_3UoWC6BT4FohmAAF0hy6J4bC` (`requires_payment_method`) | hold `2a125640-ca3f-46f8-94d1-1bdbfdb1db90` ; paiement `2bd35a83-f223-4d9d-a213-a473ebf88e07` ; tentative `ba202149-5479-4537-a880-a3069a805b2a` |

PaymentIntents de spike Stripe.js (compte plateforme `acct_1U4rKkBT4FohmAAF`, sans `transfer_data`, montant `18190` EUR, carte test, `metadata.spike=t_667bb445_*`) : `pi_3UoW1VBT4FohmAAF0wzRRP59`, `pi_3UoW6BBT4FohmAAF1Xtj5dHq`, `pi_3UoW6BBT4FohmAAF2OWaQXhR`, `pi_3UoW8vBT4FohmAAF0nFUL7NK`, `pi_3UoW8wBT4FohmAAF1T5ZIgZ0` (`succeeded`) ; `pi_3UoW1WBT4FohmAAF2I7oMtDm`, `pi_3UoW6BBT4FohmAAF1AybI9xt` (`requires_payment_method`, non confirmés). Aucune écriture base Passness ni webhook (pas de `transfer_data`).

## 7. Limites et corrections

- **Correction du constat précédent** : le PV `pv-checkout-stripe-elements-ui-2026-12-19.md` § 4 attribuait l'échec à une erreur de validation Stripe au message vide ; ce PV documente la cause réelle (alerte vide = route announcer Next.js, clic Playwright hors cible pendant le redimensionnement de l'iframe Stripe, absence de préremplissage e-mail et fallback `??` perfectible). Le § 4 du PV parent est annoté en conséquence.
- Deux bookings de vérification (`64eed13e…`, `69fde13f…`) ont été confirmés pendant la mise au point (analyse instrumentée sur staging) : ils sont listés au § 6 pour nettoyage, comme les quatre résidus non payés.
- Aucune production, aucun merge #94 ; la branche a été poussée uniquement pour obtenir un déploiement Preview Vercel du projet `passness-staging` (mêmes variables d'environnement staging, Stripe TEST, Neon staging). Le cookie de session staging utilisé par le test est un fichier local hors dépôt.
- `outbox_events` du booking officiel était encore `PENDING` au relevé `22:56Z` ; les webhooks et la réservation sont, eux, `PROCESSED`/`CONFIRMED`.
