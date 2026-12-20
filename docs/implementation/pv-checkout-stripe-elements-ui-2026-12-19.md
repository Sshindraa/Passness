# PV — Paiement checkout via Stripe Payment Element UI (carte de test) → CONFIRMED même exemplaire

- **Date d'exécution** : 2026-12-19. Exécution officielle du test Playwright `21:23:04 UTC` (fin du run `21:23:43Z` ; confirmation enregistrée en base à `21:23:44.943Z`) ; mise au point du parcours et constat Stripe Link `21:00–21:22 UTC`.
- **Environnement** : staging uniquement — Vercel `passness-staging`, branche Neon staging, Stripe TEST (compte plateforme `acct_1U4rKkBT4FohmAAF`), compte client synthétique `delivered@resend.dev`, carte de test publique Stripe (documentée dans `docs/implementation/stripe-test-setup.md`). Aucune production, aucun paiement LIVE, aucun merge #94, aucun push, aucun secret dans ce PV.
- **SHA testé** : `173f97249110ed19bd2bcc784f08d346a8a2982a` (branche `staging`, PR #94 ouverte non fusionnée).
- **Résultat** : **prouvé par l'UI** — offre → Réserver → hold → `/checkout/<draft>` → saisie carte test dans le Stripe Payment Element → `confirmPayment` → écran « Paiement confirmé ! » → webhook `payment_intent.succeeded` `PROCESSED` → `bookings.status=CONFIRMED` → bloc `BOOKING/ACTIVE` sur le même exemplaire `LYON-E2E-001` (`e014e364-a7f0-4230-92cd-3f88d246f576`).

## 1. Test automatisé livré

- `apps/web/src/e2e/stripe-elements/checkout-stripe-elements.spec.ts` : parcours Playwright complet (recherche → offre → « Réserver » → checkout → « Initier le paiement » → remplissage du Payment Element → « Paiement confirmé ! »), carte de test publique Stripe uniquement, aucun secret en dur.
- `apps/web/playwright.stripe-elements.config.ts` : configuration dédiée (hors suite `playwright.config.ts` et hors CI par défaut, app Stripe TEST requise).
- `apps/web/package.json` : script `test:browser:stripe-elements`.
- Authentification : `E2E_STORAGE_STATE` (session staging du compte synthétique, fichier local non versionné — Turnstile interactif sur `/sign-in`) ou `E2E_USER_EMAIL` / `E2E_USER_PASSWORD` (connexion UI classique pour un environnement local/CI sans Turnstile).
- Paramètres de recherche : `E2E_DESTINATION_PUBLIC_ID`, `E2E_START_DATE`, `E2E_END_DATE` sur un créneau libre.
- Vérifications exécutées dans le worktree `t_97fb403d` : `prettier --check`, `eslint`, `pnpm --filter @passness/web typecheck`, `pnpm check:scripts`, `pnpm test:scripts` (5/5) — OK.
- Exécution officielle (staging, créneau `2031-11-10 → 2031-11-12`, 0 bloc sur l'exemplaire avant lancement) :

```bash
PASSNESS_STRIPE_ELEMENTS_E2E=1 \
E2E_BASE_URL=https://passness-staging.vercel.app \
E2E_STORAGE_STATE=<fichier local non versionné> \
E2E_DESTINATION_PUBLIC_ID=e25dc3a4-3521-42b5-ba2c-7978ab24e4dd \
E2E_START_DATE=2031-11-10 E2E_END_DATE=2031-11-12 \
pnpm --filter @passness/web test:browser:stripe-elements
```

Résultat : `1 passed (37.4s)` (2026-12-19T21:23:04Z → 21:23:43Z), log :
`Stripe Elements UI payment confirmed — draftId=ea492758-dd55-42af-aa75-be506b9633bc`.

## 2. Preuve de l'exécution officielle (relevés base `2026-12-19T21:23:51Z`, API Stripe `21:24Z`)

| Élément | ID | Statut observé | Horodatage UTC |
| --- | --- | --- | --- |
| Brouillon | `ea492758-dd55-42af-aa75-be506b9633bc` | `CONVERTED` (créé `HELD`, période client `2031-11-10T07:00Z → 2031-11-11T19:00Z`, `expires_at=21:33:19.549Z`) | créé `21:23:19.549Z`, màj `21:23:44.943Z` |
| Hold (bloc) | `d70eab70-ba56-42ff-9937-cbbf18162dc1` | `type=HOLD`, `status=CONVERTED`, `inventory_item_id=e014e364-a7f0-4230-92cd-3f88d246f576` | bloqué `2031-11-10T06:30Z → 2031-11-11T19:30Z` |
| Allocation | `584608f5-f104-4106-8ad8-bc4fe97c9fb6` | `CONVERTED` | — |
| Paiement | `ebab7d74-863c-4e09-94b0-2ffd55ed6be6` | `SUCCEEDED`, `18190` c `EUR`, `environment=TEST` | `succeeded_at=21:23:44.943Z` |
| Tentative | `b0c2c351-2b00-486f-a549-6fe93e7e8b3b` (n°1) | `SUCCEEDED`, `provider_status=succeeded`, `failure_code=null` | `21:23:44.943Z` |
| PaymentIntent | `pi_3UoV6HBT4FohmAAF24cIh50k` | `succeeded`, `amount=18190`, `currency=eur`, `livemode=false`, `application_fee_amount=3400`, `transfer_data.destination=acct_1U8kqIBbIm8xCazs`, `payment_method_types=[card]` | `created=21:23:33Z` (API Stripe) |
| Charge | `ch_3UoV6HBT4FohmAAF2knOjCQS` | `succeeded`, `paid=true`, carte `visa` (test) | `created=21:23:41Z` (API Stripe) |
| Événement Stripe | `evt_3UoV6HBT4FohmAAF2xPIsquu` | `payment_intent.succeeded`, `livemode=false`, `pending_webhooks=0` | `created=21:23:42Z` |
| Webhook applicatif | `6fec4d5f-7caf-4297-a422-92a780af7844` (`payment_webhook_events`) | `event_type=payment_intent.succeeded`, `status=PROCESSED`, `failure_code=null` | reçu `21:23:44.380Z`, traité `21:23:44.943Z` |
| Réservation | `77837540-53f4-4f4d-8caf-5a9f33538893` | `CONFIRMED`, total `17000` c / client `18190` c, `payment_id=ebab7d74…`, `draft_id=ea492758…` | `confirmed_at=21:23:44.943Z` |
| Bloc `BOOKING` | `05bca7de-7863-4a17-9054-ba3c68fa3754` | `type=BOOKING`, `status=ACTIVE`, `inventory_item_id=e014e364-a7f0-4230-92cd-3f88d246f576`, `source_id=77837540…` | bloqué `2031-11-10T06:30Z → 2031-11-11T19:30Z` |
| Outbox | `82d765b6-e89d-4d57-9654-7ff4ee31fc08` | `BOOKING_CONFIRMED` `v1`, `PROCESSED`, `attempt_count=2` ; 4/4 effets `COMPLETED` (`GENERATE_CONFIRMATION`, `GENERATE_CONTRACT`, `GENERATE_RECEIPT`, `SEND_EMAIL`) | créé `21:23:44.943Z`, traité `21:24:13.704Z` |
| Notification client (info) | `c9aaa020-b7d5-486b-8132-11e4b1942aca` | `booking_confirmed_customer`, `SENT` vers `delivered@resend.dev` (sink) | `sent_at=21:24:13.704Z` |

Contrôles complémentaires : `payment_webhook_events.status=PROCESSED`, `bookings.status=CONFIRMED`, `inventory_blocks` `HOLD` `CONVERTED` + nouveau `BOOKING/ACTIVE` sur le même `inventory_item_id` (`e014e364…`, `LYON-E2E-001`), `payments.status=SUCCEEDED`, `payment_attempts.status=SUCCEEDED`, `payment_intent.succeeded` `pending_webhooks=0` côté Stripe.

## 3. Capture expurgée

- `checkout-stripe-elements-success.png` (espace de travail `t_97fb403d/evidence/`, joint à la carte) : écran « Paiement confirmé ! » de la réservation `e3493963-d708-402d-9cc5-06769aa2cb56` (exécution de mise au point du `2026-12-19T21:07:05Z`, même écran validé par l'assertion du test officiel). Aucune donnée de carte, aucun e-mail, aucun identifiant sensible visible.

## 4. Constat UX initial — Stripe Link / `elements.submit()` (corrigé par la carte `t_667bb445`)

> **Correction du 2026-12-19 (carte `t_667bb445`, PV `pv-checkout-link-fix-2026-12-19.md`)** : l'analyse ci-dessous attribuait l'échec à une erreur de validation Stripe au message vide. L'instrumentation de `Stripe()` / `elements.submit()` / `confirmPayment()` montre que l'alerte `<p role="alert">` vide observée par les sondes Playwright était `#__next-route-announcer__` (route announcer Next.js, toujours présent et vide) et que le clic Playwright sur « Payer » n'atteignait pas le bouton (hors viewport, iframe Stripe en cours de redimensionnement après saisie carte) : `elements.submit()` n'était jamais appelé. Le correctif `ee4c1bf` préremplit l'e-mail client dans le Payment Element (`defaultValues.billingDetails.email`, le bandeau Link disparaît), garantit des messages d'erreur non vides et garde le formulaire monté sur erreur de validation ; le test Playwright n'effectue plus de clic sur le bandeau Link.

- Constat initial (conservé) : avec le Payment Element tel que configuré en staging (Link activé, volet « Enregistrer mes informations pour un paiement plus rapide » pré-activé), un clic sur « Payer » sans interaction préalable avec le bandeau « Paiement sécurisé et rapide avec Link » n'aboutissait pas : aucune alerte affichée (seule l'alerte vide du route announcer Next.js était présente dans le DOM), le bouton restait actif et le PaymentIntent restait `requires_payment_method` (aucun paiement tenté). Constat reproductible (3 essais, 21:11–21:22 UTC).
- Après clic sur le bandeau Link (geste UI standard), le paiement carte invité aboutissait normalement (écran « Paiement confirmé !»). Le test automatisé effectuait ce clic ; il n'y avait ni modification applicative ni contournement du paiement.



## 5. Artefacts staging créés par cette carte (pour nettoyage — carte `t_df5ecf64`)

Aucun nettoyage exécuté. Tous les créneaux portent sur l'exemplaire `e014e364-a7f0-4230-92cd-3f88d246f576` (`LYON-E2E-001`).

| Origine | Brouillon | Réservation | PI / événement | Autres IDs |
| --- | --- | --- | --- | --- |
| **Test officiel** (2031-11-10 → 11) | `ea492758-dd55-42af-aa75-be506b9633bc` `CONVERTED` | `77837540-53f4-4f4d-8caf-5a9f33538893` `CONFIRMED` | `pi_3UoV6HBT4FohmAAF24cIh50k` / `evt_3UoV6HBT4FohmAAF2xPIsquu` | blocs `d70eab70-ba56-42ff-9937-cbbf18162dc1` (HOLD), `05bca7de-7863-4a17-9054-ba3c68fa3754` (BOOKING) ; paiement `ebab7d74-863c-4e09-94b0-2ffd55ed6be6` ; tentative `b0c2c351-2b00-486f-a549-6fe93e7e8b3b` ; allocation `584608f5-f104-4106-8ad8-bc4fe97c9fb6` ; webhook `6fec4d5f-7caf-4297-a422-92a780af7844` ; outbox `82d765b6-e89d-4d57-9654-7ff4ee31fc08` |
| Mise au point 1 (2031-07-07 → 08) | `a3689ca3-50f5-4b0c-a572-ada2994df27d` `CONVERTED` | `e3493963-d708-402d-9cc5-06769aa2cb56` `CONFIRMED` | `pi_3UoUlxBT4FohmAAF0k7JgnH2` / `evt_3UoUlxBT4FohmAAF0h6zFKTc` | blocs `ef60376d-1dca-448f-bcda-0a667e14836a` (HOLD), `d8f946a9-53de-48d6-a251-f54fc30ef072` (BOOKING) ; paiement `f7bbc2d9-b013-4535-a10d-6a3bb2473335` ; tentative `040603f7-0a03-45d3-bca5-73206d06ce46` ; allocation `45cecad3-9f1b-45b5-81f1-86ef460b4bd4` ; webhook `aea7dc8a-10c7-4e70-acdc-a80bca3b63bc` ; outbox `dbd73540-a72c-4951-a296-a9d223f0f7e9` |
| Mise au point 2 (2031-09-08 → 09) | `a5f2d390-fea7-4e4e-a1ac-a96d796b6e78` `CONVERTED` | `5f07cb18-e5aa-4e5f-bded-39a57f8dd964` `CONFIRMED` | `pi_3UoUwaBT4FohmAAF0zL9Mcjr` / `evt_3UoUwaBT4FohmAAF0iU9AFSY` | blocs `fc3f55e5-6bdf-495a-afd6-f6cd774fcfbe` (HOLD), `6592ff8b-f393-4e38-b9f9-1d1e96d51e9f` (BOOKING) ; paiement `4d964a91-9834-4c61-84c6-94786c5bea26` ; tentative `10bebe32-0a27-4ec7-a6d7-006e972bb138` ; webhook `3bc2fd32-10d0-4630-bf4d-a6dfdc9e9a26` |
| Mise au point 3 (2031-10-13 → 14) | `783a6462-cf5c-4252-986e-b0e8312c526a` `CONVERTED` | `32336642-ca25-481d-9a84-ed3b1efe25e7` `CONFIRMED` | `pi_3UoV2jBT4FohmAAF25swxstA` / `evt_3UoV2jBT4FohmAAF2mVZAlIi` | blocs `c2055568-485c-474f-9d0b-06a4ac117ca0` (HOLD), `e50cbb29-75bb-4f48-b1e0-8b29a285b95f` (BOOKING) ; paiement `920c2bff-74d1-4ed7-a779-97a4a63bb242` ; tentative `74d5ff8e-a2b8-4a12-94d2-ed56676779ad` ; webhook `a1d781dc-bc55-4e1a-868e-373508037527` |
| **Résidu non payé** (2031-08-11 → 12) — 1er essai du test interrompu avant paiement (sélecteur iframe i18n) | `e1522994-be42-4193-b17a-2ac9eae354fa` `PAYMENT_PROCESSING` | aucun | `pi_3UoUtzBT4FohmAAF2cbaK2C7` (`requires_payment_method`, jamais confirmé) | bloc `534027af-7668-4309-8378-835500717ee7` `HOLD/PAYMENT_PROCESSING` ; paiement `78d8481a-181c-42d0-b525-8105cc3c06c0` `REQUIRES_PAYMENT_METHOD` ; tentative `81c523ce-3dc5-4a6f-923f-1b8ed1e7ff3f` |

Les artefacts préexistants (smoke `27f4d030…`, brouillon QA `a533dae9…`, brouillons d'août 2026) n'ont pas été modifiés.

## 6. Limites

- Aucune action production, aucun merge #94, aucun push.
- `E2E_STORAGE_STATE` provient de la session staging du compte synthétique (Turnstile interactif) ; le mode connexion UI par identifiants du test n'a pas été exercé contre staging (prévu local/CI sans Turnstile).
- Le test Playwright vérifie l'UI jusqu'à « Paiement confirmé ! » ; les états PostgreSQL/Stripe sont relevés séparément dans ce PV.
- Nettoyage des artefacts staging non réalisé (carte `t_df5ecf64`).
