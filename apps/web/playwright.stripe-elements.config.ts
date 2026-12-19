import { defineConfig } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

/**
 * Configuration dédiée au parcours de paiement réel via Stripe Payment Element
 * (carte de test publique Stripe, environnement Stripe TEST uniquement).
 *
 * Ce parcours est volontairement hors de la suite `playwright.config.ts` :
 * il exige une application joignable (staging ou serveur local), une session
 * authentifiée et des clés Stripe TEST. Il ne démarre aucun serveur local.
 *
 * Exemple :
 *   PASSNESS_STRIPE_ELEMENTS_E2E=1 \
 *   E2E_BASE_URL=https://passness-staging.vercel.app \
 *   E2E_STORAGE_STATE=/chemin/vers/storage-state.json \
 *   E2E_DESTINATION_PUBLIC_ID=<destination> \
 *   E2E_START_DATE=2031-08-11 E2E_END_DATE=2031-08-13 \
 *   pnpm --filter @passness/web test:browser:stripe-elements
 */
export default defineConfig({
  testDir: './src/e2e/stripe-elements',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  reporter: [['list']],
  use: {
    baseURL,
    locale: 'fr-FR',
    viewport: { width: 1280, height: 1000 },
    trace: 'retain-on-failure',
  },
});
