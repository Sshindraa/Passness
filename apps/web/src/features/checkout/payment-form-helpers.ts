import type { StripePaymentElementOptions } from '@stripe/stripe-js';

/**
 * Options du Payment Element : préremplit l'e-mail du client authentifié dans
 * `billingDetails` (recommandation Stripe pour Link) afin que le bandeau
 * d'enregistrement accéléré Link ne soit pas proposé avec un e-mail vide.
 */
export function buildPaymentElementOptions(
  customerEmail: string | null | undefined,
): StripePaymentElementOptions {
  const email = typeof customerEmail === 'string' ? customerEmail.trim() : '';
  return {
    layout: 'tabs',
    ...(email ? { defaultValues: { billingDetails: { email } } } : {}),
  };
}

/**
 * Un message d'erreur Stripe peut être `undefined`, `null`, vide ou composé
 * uniquement d'espaces : on retombe alors toujours sur un message non vide.
 */
export function resolvePaymentErrorMessage(
  message: string | null | undefined,
  fallback: string,
): string {
  const normalized = typeof message === 'string' ? message.trim() : '';
  return normalized.length > 0 ? normalized : fallback;
}
