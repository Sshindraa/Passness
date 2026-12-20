import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Sentry from '@sentry/node';
import {
  captureWorkerException,
  captureWorkerPipelineFailure,
  flushWorkerObservability,
  initWorkerObservability,
  isWorkerObservabilityConfigured,
  resolveWorkerObservabilityConfig,
} from './sentry.js';

describe('observabilité worker désactivée sans SENTRY_DSN', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ne crée aucun client, ne lève pas et n’appelle pas le réseau', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    expect(resolveWorkerObservabilityConfig({})).toBeNull();
    expect(resolveWorkerObservabilityConfig({ SENTRY_DSN: '' })).toBeNull();
    expect(resolveWorkerObservabilityConfig({ SENTRY_DSN: '   ' })).toBeNull();
    expect(resolveWorkerObservabilityConfig({ SENTRY_DSN: 'not-a-valid-dsn' })).toBeNull();
    expect(resolveWorkerObservabilityConfig({ SENTRY_DSN: 'https://example.com/' })).toBeNull();
    expect(isWorkerObservabilityConfigured({ SENTRY_DSN: '' })).toBe(false);

    expect(initWorkerObservability({})).toEqual({ status: 'disabled' });
    expect(initWorkerObservability({ SENTRY_DSN: 'not-a-valid-dsn' })).toEqual({
      status: 'disabled',
    });
    expect(Sentry.getClient()).toBeUndefined();

    expect(() => captureWorkerException(new Error('boom'))).not.toThrow();
    expect(() =>
      captureWorkerPipelineFailure({ pipeline: 'documents', failureCode: 'UNKNOWN_ERROR' }),
    ).not.toThrow();
    await expect(flushWorkerObservability(50)).resolves.toBe(true);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(Sentry.getClient()).toBeUndefined();
  });
});
