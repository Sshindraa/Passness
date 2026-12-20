import { describe, expect, it } from 'vitest';
import * as Sentry from '@sentry/nextjs';
import {
  captureNextRequestError,
  captureServerException,
  flushObservability,
  initServerObservability,
  sendObservabilityProbe,
} from './server';

describe('observabilité désactivée sans SENTRY_DSN', () => {
  it('ne crée aucun client, ne lève pas et n’appelle rien', async () => {
    expect(initServerObservability({})).toEqual({ status: 'disabled' });
    expect(Sentry.getClient()).toBeUndefined();

    expect(() => captureServerException(new Error('boom'), '/fr/checkout/[draftId]')).not.toThrow();
    expect(() =>
      captureNextRequestError(new Error('boom'), '/fr/checkout/[draftId]'),
    ).not.toThrow();

    await expect(sendObservabilityProbe({})).resolves.toBe('disabled');
    await expect(sendObservabilityProbe({ SENTRY_DSN: '' })).resolves.toBe('disabled');
    await expect(sendObservabilityProbe({ SENTRY_DSN: 'not-a-valid-dsn' })).resolves.toBe(
      'disabled',
    );
    await expect(flushObservability(50)).resolves.toBe(true);

    expect(Sentry.getClient()).toBeUndefined();
  });

  it('reste fail-open après une tentative d’initialisation avec un DSN invalide', () => {
    expect(initServerObservability({ SENTRY_DSN: 'https://sans-cle@host/' })).toEqual({
      status: 'disabled',
    });
    expect(Sentry.getClient()).toBeUndefined();
  });
});
