import { describe, expect, it } from 'vitest';
import { buildPaymentElementOptions, resolvePaymentErrorMessage } from './payment-form-helpers';

describe('resolvePaymentErrorMessage', () => {
  it('conserve un message Stripe non vide', () => {
    expect(resolvePaymentErrorMessage('Votre numéro de carte est incomplet.', 'fallback')).toBe(
      'Votre numéro de carte est incomplet.',
    );
  });

  it('retombe sur le fallback si le message est vide, blanc ou absent', () => {
    expect(resolvePaymentErrorMessage('', 'Vérifiez les informations.')).toBe(
      'Vérifiez les informations.',
    );
    expect(resolvePaymentErrorMessage('   ', 'Vérifiez les informations.')).toBe(
      'Vérifiez les informations.',
    );
    expect(resolvePaymentErrorMessage(undefined, 'Vérifiez les informations.')).toBe(
      'Vérifiez les informations.',
    );
    expect(resolvePaymentErrorMessage(null, 'Vérifiez les informations.')).toBe(
      'Vérifiez les informations.',
    );
  });

  it('nettoie les espaces autour d’un message non vide', () => {
    expect(resolvePaymentErrorMessage('  Carte refusée.  ', 'fallback')).toBe('Carte refusée.');
  });
});

describe('buildPaymentElementOptions', () => {
  it('préremplit billingDetails.email avec l’e-mail client', () => {
    const options = buildPaymentElementOptions('  delivered@resend.dev ');
    expect(options).toEqual({
      layout: 'tabs',
      defaultValues: { billingDetails: { email: 'delivered@resend.dev' } },
    });
  });

  it('omet defaultValues si l’e-mail est absent ou vide', () => {
    expect(buildPaymentElementOptions('')).toEqual({ layout: 'tabs' });
    expect(buildPaymentElementOptions('   ')).toEqual({ layout: 'tabs' });
    expect(buildPaymentElementOptions(null)).toEqual({ layout: 'tabs' });
    expect(buildPaymentElementOptions(undefined)).toEqual({ layout: 'tabs' });
  });
});
