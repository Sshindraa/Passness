import { describe, expect, it } from 'vitest';
import * as Sentry from '@sentry/nextjs';

describe('instrumentation Next sans SENTRY_DSN', () => {
  it('register et onRequestError restent des no-op sans lever ni créer de client', async () => {
    delete process.env.SENTRY_DSN;
    process.env.NEXT_RUNTIME = 'nodejs';

    const instrumentation = await import('../../instrumentation');
    const server = await import('./server');

    await expect(instrumentation.register()).resolves.toBeUndefined();
    expect(Sentry.getClient()).toBeUndefined();
    expect(server.initServerObservability({})).toEqual({ status: 'disabled' });

    await expect(
      instrumentation.onRequestError(
        new Error('boom alice@example.com'),
        { path: '/fr/checkout?token=secret', method: 'POST', headers: { cookie: 'session=abc' } },
        {
          routerKind: 'App Router',
          routePath: '/fr/checkout/[draftId]',
          routeType: 'route',
          revalidateReason: undefined,
        },
      ),
    ).resolves.toBeUndefined();
    expect(Sentry.getClient()).toBeUndefined();
  });

  it('ignore le runtime edge', async () => {
    process.env.NEXT_RUNTIME = 'edge';
    const instrumentation = await import('../../instrumentation');
    await expect(instrumentation.register()).resolves.toBeUndefined();
  });
});
