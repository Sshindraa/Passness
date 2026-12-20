import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSessionIdentity = vi.fn();

vi.mock('@/lib/auth-session', () => ({
  getSessionIdentity: () => getSessionIdentity(),
}));

import { proxy } from './proxy';

function request(path: string, headers?: Record<string, string>): NextRequest {
  return new NextRequest(`https://passness-staging.vercel.app${path}`, {
    headers: { ...headers },
  });
}

describe('proxy — routes publiques et authentification (ADR-047)', () => {
  beforeEach(() => {
    getSessionIdentity.mockReset();
    getSessionIdentity.mockResolvedValue(null);
  });

  // Le scheduler Cloudflare appelle ces routes avec Authorization: Bearer
  // CRON_SECRET, sans session Passness. Chaque route vérifie le secret
  // elle-même (fail-closed) : le proxy ne doit pas exiger de session avant.
  it.each([
    '/api/cron/expire-holds',
    '/api/cron/reconcile-payments',
    '/api/cron/process-compensations',
    '/api/cron/process-refund-requests',
    '/api/cron/process-product-analytics',
  ])('laisse passer %s sans session (auth CRON_SECRET dans la route)', async (path) => {
    const response = await proxy(request(path, { Authorization: 'Bearer test-secret' }));

    expect(response.status).toBe(200);
    expect(getSessionIdentity).not.toHaveBeenCalled();
  });

  it('laisse passer les webhooks Stripe sans session', async () => {
    const response = await proxy(request('/api/webhooks/stripe/platform'));

    expect(response.status).toBe(200);
    expect(getSessionIdentity).not.toHaveBeenCalled();
  });

  it('refuse une API privée sans session avec 401 UNAUTHENTICATED', async () => {
    const response = await proxy(request('/api/dashboard/org-1/bookings'));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: 'UNAUTHENTICATED' });
    expect(getSessionIdentity).toHaveBeenCalledTimes(1);
  });

  it('redirige une page privée sans session vers /sign-in', async () => {
    const response = await proxy(request('/dashboard'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('/sign-in?redirect_url=%2Fdashboard');
    expect(getSessionIdentity).toHaveBeenCalledTimes(1);
  });
});
