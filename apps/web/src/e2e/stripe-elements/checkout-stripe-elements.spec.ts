import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Preuve E2E du paiement réel par Stripe Payment Element (carte de test publique Stripe).
 *
 * Portée : environnement TEST uniquement (staging Passness ou serveur local avec Stripe TEST).
 * Aucune carte réelle : la carte utilisée est la carte de test publique Stripe documentée dans
 * `docs/implementation/stripe-test-setup.md` (`4242 4242 4242 4242`).
 *
 * Prérequis :
 * - application joignable via `E2E_BASE_URL` et configurée avec Stripe TEST ;
 * - session authentifiée fournie via `E2E_STORAGE_STATE` (staging : Turnstile interactif)
 *   ou identifiants `E2E_USER_EMAIL` / `E2E_USER_PASSWORD` (local/CI sans Turnstile) ;
 * - `E2E_DESTINATION_PUBLIC_ID`, `E2E_START_DATE`, `E2E_END_DATE` : créneau libre pour
 *   un exemplaire publié.
 *
 * Parcours : `/fr/search` → offre → « Réserver » (hold) → `/checkout/<draft>` →
 * « Initier le paiement » → saisie carte de test dans le Payment Element → « Paiement confirmé ! »,
 * sans aucune interaction avec le bandeau Link (l'e-mail client est prérempli dans le
 * Payment Element et une erreur de validation Stripe est toujours rendue avec un message non vide).
 * Les preuves base (webhook `payment_intent.succeeded` `PROCESSED`, booking `CONFIRMED`,
 * bloc `BOOKING` sur le même exemplaire) sont relevées hors test dans le PV daté : ce test
 * ne se connecte pas à PostgreSQL.
 *
 * Exécution :
 *   PASSNESS_STRIPE_ELEMENTS_E2E=1 E2E_BASE_URL=... E2E_STORAGE_STATE=... \
 *   E2E_DESTINATION_PUBLIC_ID=... E2E_START_DATE=2031-08-11 E2E_END_DATE=2031-08-13 \
 *   pnpm --filter @passness/web test:browser:stripe-elements
 */

const TEST_CARD_NUMBER = '4242 4242 4242 4242';
const TEST_CARD_EXPIRY = '12/34';
const TEST_CARD_CVC = '123';
const TEST_CARD_POSTAL_CODE = '69002';

const storageStatePath = process.env.E2E_STORAGE_STATE;
test.use(storageStatePath ? { storageState: storageStatePath } : {});

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} est requis pour le parcours Stripe Elements.`);
  return value;
}

function buildSearchPath(): string {
  const query = new URLSearchParams({
    destinationPublicId: requiredEnv('E2E_DESTINATION_PUBLIC_ID'),
    intent: 'DAY_RANGE',
    startDate: requiredEnv('E2E_START_DATE'),
    endDateExclusive: requiredEnv('E2E_END_DATE'),
  });
  return `/fr/search?${query.toString()}`;
}

async function signInThroughUi(page: Page): Promise<void> {
  const email = process.env.E2E_USER_EMAIL;
  const password = process.env.E2E_USER_PASSWORD;
  if (!email || !password) {
    throw new Error(
      'E2E_STORAGE_STATE ou E2E_USER_EMAIL/E2E_USER_PASSWORD requis pour authentifier le navigateur.',
    );
  }
  await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 20_000 });
}

/**
 * Le Payment Element (iframe Stripe) redimensionne son cadre quand il affiche ou masque
 * des champs : un clic immédiat peut viser une position devenue obsolète. On amène le
 * bouton dans le viewport puis on attend que sa position soit stable avant de cliquer.
 */
async function scrollAndWaitForStableButton(button: Locator): Promise<void> {
  await button.scrollIntoViewIfNeeded();
  let previousBox = await button.boundingBox();
  await expect
    .poll(
      async () => {
        const currentBox = await button.boundingBox();
        const stable =
          previousBox !== null &&
          currentBox !== null &&
          Math.abs(currentBox.y - previousBox.y) < 1 &&
          Math.abs(currentBox.height - previousBox.height) < 1;
        previousBox = currentBox;
        return stable;
      },
      { timeout: 10_000, intervals: [200, 300, 400] },
    )
    .toBe(true);
}

/**
 * Attend « Paiement confirmé ! » et échoue explicitement si une erreur applicative est
 * affichée, en particulier si elle était vide (défaut historique : alerte `role=alert` vide).
 */
async function expectPaymentConfirmed(page: Page): Promise<void> {
  const successHeading = page.getByRole('heading', { name: 'Paiement confirmé !' });
  const inlineError = page.locator('[data-testid="payment-form-error"]');
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await successHeading.isVisible().catch(() => false)) return;
    if ((await inlineError.count()) > 0) {
      const message = (await inlineError.innerText()).trim();
      if (message.length === 0) {
        throw new Error('Le formulaire de paiement a rendu une alerte vide.');
      }
      throw new Error(`Le paiement a échoué : ${message}`);
    }
    await page.waitForTimeout(250);
  }
  throw new Error('Le paiement n’a pas été confirmé dans le délai imparti.');
}

test.describe('Checkout — paiement via Stripe Payment Element (TEST)', () => {
  test.skip(
    process.env.PASSNESS_STRIPE_ELEMENTS_E2E !== '1',
    'Définir PASSNESS_STRIPE_ELEMENTS_E2E=1 pour lancer ce parcours Stripe TEST.',
  );

  test('recherche → Réserver → hold → checkout → carte test Stripe → paiement confirmé', async ({
    page,
  }, testInfo) => {
    const startDate = requiredEnv('E2E_START_DATE');
    const endDateExclusive = requiredEnv('E2E_END_DATE');

    if (!storageStatePath) {
      await signInThroughUi(page);
    }

    // Offre → Réserver : crée le brouillon et le hold sur un exemplaire.
    await page.goto(buildSearchPath(), { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/1 offre disponible/i).first()).toBeVisible({ timeout: 30_000 });
    await page
      .getByRole('link', { name: /Voir l’offre et réserver/i })
      .first()
      .click();
    await page.waitForURL(/\/offers\//, { timeout: 30_000 });
    await expect(page.locator('#booking-start-date')).toHaveValue(startDate);
    await expect(page.locator('#booking-end-date')).toHaveValue(endDateExclusive);
    await page.getByRole('button', { name: 'Réserver', exact: true }).click();
    await page.waitForURL(/\/checkout\//, { timeout: 30_000 });

    const draftId = page.url().match(/\/checkout\/([0-9a-f-]{36})/)?.[1] ?? null;
    expect(draftId, 'identifiant de brouillon dans l’URL de checkout').not.toBeNull();
    if (!draftId) throw new Error('URL de checkout sans identifiant de brouillon.');
    await expect(page.locator('#checkout-heading')).toBeVisible({ timeout: 20_000 });

    // Initiation du paiement : crée le PaymentIntent TEST et monte le Payment Element.
    await page.getByRole('button', { name: 'Initier le paiement' }).click();

    // Le titre de l'iframe Stripe est localisé (« Secure payment input frame » en, « Cadre de
    // saisie sécurisé pour le paiement » en fr) ; les champs sont repérés par `autocomplete`.
    const paymentFrame = page.frameLocator(
      'iframe[title*="Secure payment input frame"], iframe[title*="Cadre de saisie sécurisé"]',
    );
    const cardNumber = paymentFrame.locator('input[autocomplete="cc-number"]');
    await expect(cardNumber).toBeVisible({ timeout: 60_000 });
    await cardNumber.click();
    await cardNumber.fill(TEST_CARD_NUMBER);
    const expiry = paymentFrame.locator('input[autocomplete="cc-exp"]');
    await expiry.click();
    await expiry.fill(TEST_CARD_EXPIRY);
    const cvc = paymentFrame.locator('input[autocomplete="cc-csc"]');
    await cvc.click();
    await cvc.fill(TEST_CARD_CVC);
    const postalCode = paymentFrame.locator('input[autocomplete="postal-code"]').first();
    if ((await postalCode.count()) > 0) {
      await postalCode.click();
      await postalCode.fill(TEST_CARD_POSTAL_CODE);
    }

    // Aucune interaction avec le bandeau Link : l'e-mail client est prérempli dans le
    // Payment Element (`defaultValues.billingDetails.email`) et le paiement carte invité
    // doit aboutir directement. On attend simplement que le bouton soit stable dans le
    // viewport (l'iframe Stripe a fini ses redimensionnements) avant de cliquer.
    const submitButton = page.getByRole('button', { name: /^Payer / });
    await expect(submitButton).toBeEnabled({ timeout: 30_000 });
    await scrollAndWaitForStableButton(submitButton);
    await submitButton.click();
    await expectPaymentConfirmed(page);

    testInfo.annotations.push({ type: 'draftId', description: draftId });
    await testInfo.attach('checkout-success', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    console.log(`Stripe Elements UI payment confirmed — draftId=${draftId} url=${page.url()}`);
  });
});
