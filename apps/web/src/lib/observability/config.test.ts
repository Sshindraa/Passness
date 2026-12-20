import { describe, expect, it } from 'vitest';
import { isObservabilityConfigured, resolveObservabilityConfig } from './config';

const VALID_DSN = 'https://publickey@sentry.betterstack.com/12345';

describe('resolveObservabilityConfig', () => {
  it('désactive totalement la capture sans SENTRY_DSN ou avec un DSN vide', () => {
    expect(resolveObservabilityConfig({})).toBeNull();
    expect(resolveObservabilityConfig({ SENTRY_DSN: '' })).toBeNull();
    expect(resolveObservabilityConfig({ SENTRY_DSN: '   ' })).toBeNull();
    expect(isObservabilityConfigured({})).toBe(false);
  });

  it('refuse un DSN invalide sans lever ni effectuer d’appel', () => {
    for (const value of [
      'not-a-url',
      'ftp://publickey@sentry.betterstack.com/12345',
      'https://sentry.betterstack.com/12345',
      'https://public-key@sentry.betterstack.com/12345',
      'https://publickey@sentry.betterstack.com/abc',
      'https://publickey@/12345',
      'https://publickey@sentry.betterstack.com/',
      'https://publickey@sentry.betterstack.com/12345?x=1',
      'https://publickey@sentry.betterstack.com/12345#fragment',
      'https://publickey@sentry.betterstack.com/12345/extra',
    ]) {
      expect(resolveObservabilityConfig({ SENTRY_DSN: value })).toBeNull();
    }
  });

  it('résout un DSN valide avec release et environnement dérivés de Vercel', () => {
    expect(
      resolveObservabilityConfig({
        SENTRY_DSN: `  ${VALID_DSN}  `,
        VERCEL_GIT_COMMIT_SHA: 'ABCDEF0123456789',
        VERCEL_ENV: 'production',
        NODE_ENV: 'development',
      }),
    ).toEqual({
      dsn: VALID_DSN,
      release: 'abcdef0123456789',
      environment: 'production',
      runtime: 'nodejs',
    });
    expect(isObservabilityConfigured({ SENTRY_DSN: VALID_DSN })).toBe(true);
  });

  it('retombe sur unknown pour release et environnement absents ou hors format', () => {
    expect(resolveObservabilityConfig({ SENTRY_DSN: VALID_DSN })).toEqual({
      dsn: VALID_DSN,
      release: 'unknown',
      environment: 'unknown',
      runtime: 'nodejs',
    });

    expect(
      resolveObservabilityConfig({
        SENTRY_DSN: VALID_DSN,
        VERCEL_GIT_COMMIT_SHA: 'not-a-sha; DROP TABLE users',
        VERCEL_ENV: 'prod;evil',
        NODE_ENV: 'production',
      }),
    ).toEqual({
      dsn: VALID_DSN,
      release: 'unknown',
      // VERCEL_ENV présent mais invalide : pas de repli silencieux sur NODE_ENV.
      environment: 'unknown',
      runtime: 'nodejs',
    });

    expect(
      resolveObservabilityConfig({
        SENTRY_DSN: VALID_DSN,
        VERCEL_GIT_COMMIT_SHA: 'abc12',
        VERCEL_ENV: 'production',
        NODE_ENV: 'development',
      }),
    ).toEqual({
      dsn: VALID_DSN,
      release: 'unknown',
      environment: 'production',
      runtime: 'nodejs',
    });
  });

  it('accepte un DSN HTTP local uniquement comme configuration valide', () => {
    expect(resolveObservabilityConfig({ SENTRY_DSN: 'http://public@127.0.0.1:9000/1' })).toEqual({
      dsn: 'http://public@127.0.0.1:9000/1',
      release: 'unknown',
      environment: 'unknown',
      runtime: 'nodejs',
    });
  });
});
