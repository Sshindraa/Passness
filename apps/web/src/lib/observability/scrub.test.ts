import { describe, expect, it } from 'vitest';
import { normalizeErrorType, normalizeRoute, scrubSentryEvent, scrubText } from './scrub';

const SETTINGS = { release: 'abcdef0123456789', environment: 'production' } as const;

const ALLOWED_KEYS = new Set([
  'event_id',
  'timestamp',
  'platform',
  'level',
  'release',
  'environment',
  'tags',
  'route',
  'runtime',
  'exception',
  'values',
  'type',
  'value',
  'stacktrace',
  'frames',
  'filename',
  'function',
  'lineno',
  'colno',
  'in_app',
  'logentry',
  'message',
]);

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
    return keys;
  }
  if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      keys.push(key);
      collectKeys(child, keys);
    }
  }
  return keys;
}

function expectOnlyWhitelistedKeys(value: unknown): void {
  for (const key of collectKeys(value)) {
    expect(ALLOWED_KEYS.has(key), `clé hors whitelist : ${key}`).toBe(true);
  }
}

describe('scrubSentryEvent', () => {
  it('conserve uniquement la whitelist et supprime tous les champs interdits', () => {
    const hostileEvent = {
      event_id: '0123456789ABCDEF0123456789ABCDEF',
      timestamp: 1797785005.123,
      platform: 'javascript',
      level: 'error',
      release: 'attacker-release',
      environment: 'attacker-env',
      user: {
        id: 'user_123',
        email: 'alice@example.com',
        name: 'Jean Dupont',
        ip_address: '203.0.113.42',
      },
      request: {
        url: 'https://app.passness.example/checkout?email=alice%40example.com&token=secret-token',
        headers: { cookie: 'session=secret-cookie', authorization: 'Bearer ***' },
        cookies: { session: 'secret-cookie' },
        data: { email: 'alice@example.com', password: 'hunter2' },
        query_string: 'token=secret-token',
      },
      extra: { email: 'alice@example.com' },
      breadcrumbs: [
        {
          message: 'clic alice@example.com',
          data: { phone: '+33 6 12 34 56 78' },
        },
      ],
      contexts: {
        trace: { trace_id: 'trace-id' },
        runtime: { name: 'node' },
      },
      tags: {
        route: '/fr/checkout/[draftId]?email=alice@example.com',
        runtime: 'browser',
        email: 'alice@example.com',
        team: 'ops',
      },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'boom',
            mechanism: { type: 'onunhandledrejection', data: { foo: 'bar' } },
            stacktrace: {
              frames: [
                {
                  filename: '/Users/hamza/Projects/Passness/apps/web/src/app/api/checkout/route.ts',
                  abs_path: '/Users/hamza/Projects/Passness/apps/web/src/app/api/checkout/route.ts',
                  function: 'POST',
                  lineno: 12,
                  colno: 4,
                  vars: { email: 'alice@example.com' },
                  context_line: 'const email = "alice@example.com";',
                  pre_context: ['const secret = "x";'],
                  post_context: ['send(email);'],
                },
              ],
            },
          },
        ],
      },
      modules: { fs: '1.0.0' },
      server_name: 'host-123',
      sdk: { name: 'sentry.javascript.nextjs', version: '10.78.2' },
    };
    const snapshot = structuredClone(hostileEvent);

    const scrubbed = scrubSentryEvent(hostileEvent, SETTINGS);

    expect(scrubbed).toEqual({
      event_id: '0123456789abcdef0123456789abcdef',
      timestamp: 1797785005.123,
      platform: 'node',
      level: 'error',
      release: 'abcdef0123456789',
      environment: 'production',
      tags: { route: '/fr/checkout/[draftId]', runtime: 'nodejs' },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'boom',
            stacktrace: {
              frames: [
                {
                  filename: 'apps/web/src/app/api/checkout/route.ts',
                  function: 'POST',
                  lineno: 12,
                  colno: 4,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
    });
    expectOnlyWhitelistedKeys(scrubbed);
    // L'entrée n'est jamais mutée.
    expect(hostileEvent).toEqual(snapshot);
  });

  it('scrubbe un message de sonde sans PII et force release/environnement', () => {
    const scrubbed = scrubSentryEvent(
      {
        timestamp: 1797785005,
        level: 'info',
        logentry: { message: 'Passness observability synthetic probe' },
        tags: { route: 'observability-probe' },
        user: { email: 'alice@example.com' },
      },
      SETTINGS,
    );

    expect(scrubbed).toEqual({
      timestamp: 1797785005,
      platform: 'node',
      level: 'info',
      release: 'abcdef0123456789',
      environment: 'production',
      tags: { route: '/observability-probe', runtime: 'nodejs' },
      logentry: { message: 'Passness observability synthetic probe' },
    });
    expectOnlyWhitelistedKeys(scrubbed);
  });

  it('filtre les piles applicatives et supprime les données de frames', () => {
    const scrubbed = scrubSentryEvent(
      {
        timestamp: 1797785005,
        level: 'error',
        exception: {
          values: [
            {
              type: 'RangeError',
              value: 'bad',
              stacktrace: {
                frames: [
                  {
                    filename: '/Users/hamza/Projects/Passness/node_modules/.pnpm/lib/index.js',
                    function: 'lib',
                    lineno: 1,
                  },
                  {
                    filename: 'node:internal/process/task_queues',
                    function: 'run',
                    lineno: 2,
                  },
                  {
                    filename: 'webpack-internal:///(rsc)/./app/page.tsx',
                    function: 'Page',
                  },
                  {
                    filename:
                      '/Users/hamza/Projects/Passness/apps/web/src/lib/observability/scrub.ts',
                    function: 'scrubText',
                    lineno: 120,
                    colno: 3,
                    vars: { token: 'secret' },
                    context_line: 'const secret = "x";',
                  },
                  {
                    filename: 'src/app/actions/checkout.ts',
                    function: 'checkout alice@example.com',
                    lineno: 42,
                    colno: 7,
                  },
                ],
              },
            },
          ],
        },
      },
      SETTINGS,
    );

    const frames = scrubbed.exception?.values?.[0]?.stacktrace?.frames ?? [];
    expect(frames).toEqual([
      {
        filename: 'apps/web/src/lib/observability/scrub.ts',
        function: 'scrubText',
        lineno: 120,
        colno: 3,
        in_app: true,
      },
      {
        filename: 'src/app/actions/checkout.ts',
        function: 'checkout _redacted-email_',
        lineno: 42,
        colno: 7,
        in_app: true,
      },
    ]);
    expect(JSON.stringify(scrubbed)).not.toContain('alice@example.com');
    expect(JSON.stringify(scrubbed)).not.toContain('secret');
    expectOnlyWhitelistedKeys(scrubbed);
  });

  it('ne laisse fuiter aucune PII simulée dans le payload sérialisé', () => {
    const piiValues = [
      'alice@example.com',
      'Jean Dupont',
      '6 12 34 56 78',
      'FR76 3000 6000 0112 3456 7890 189',
      'secret-token',
      'secret-cookie',
      'hunter2',
      'eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6ImFsaWNlQGV4YW1wbGUuY29tIn0.signature',
      'deadbeefsignature',
      'AKIAIOSFODNN7EXAMPLE',
      '203.0.113.42',
    ];

    const scrubbed = scrubSentryEvent(
      {
        event_id: '0123456789abcdef0123456789abcdef',
        timestamp: 1797785005,
        level: 'error',
        user: { email: 'alice@example.com', name: 'Jean Dupont', ip_address: '203.0.113.42' },
        request: {
          url: 'https://s3.eu.example/contract.pdf?X-Amz-Signature=deadbeefsignature&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE',
          headers: { authorization: 'Bearer ***' },
          cookies: { session: 'secret-cookie' },
          data: { password: 'hunter2' },
        },
        extra: { token: 'secret-token' },
        tags: {
          route: '/fr/offers/[id]?email=alice@example.com',
          runtime: 'nodejs',
          email: 'alice@example.com',
        },
        exception: {
          values: [
            {
              type: 'Error',
              value:
                'Échec pour alice@example.com, tél +33 6 12 34 56 78, IBAN FR76 3000 6000 0112 3456 7890 189, token=secret-token, cookie: *** Authorization: Bearer *** jeton eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6ImFsaWNlQGV4YW1wbGUuY29tIn0.signature, url https://s3.eu.example/contract.pdf?X-Amz-Signature=deadbeefsignature',
              stacktrace: {
                frames: [
                  {
                    filename: '/Users/hamza/Projects/Passness/apps/web/src/lib/x.ts',
                    function: 'handler alice@example.com',
                    lineno: 10,
                    colno: 2,
                    vars: { password: 'hunter2' },
                    context_line: 'throw new Error("alice@example.com");',
                  },
                ],
              },
            },
          ],
        },
      },
      SETTINGS,
    );

    const serialized = JSON.stringify(scrubbed);
    for (const pii of piiValues) {
      expect(serialized, `PII résiduelle : ${pii}`).not.toContain(pii);
      expect(serialized).not.toContain(encodeURIComponent(pii));
    }
    expect(serialized).not.toContain('alice');
    expect(serialized).not.toContain('Dupont');
    expect(serialized).not.toContain('X-Amz');
    expect(serialized).not.toContain('Bearer');
    expect(serialized).toContain('[redacted-email]');
    expect(serialized).toContain('[redacted-phone]');
    expect(serialized).toContain('[redacted-iban]');
    expect(serialized).toContain('[redacted-token]');
    expect(serialized).toContain('https://s3.eu.example/contract.pdf');
    expect(serialized).toContain('/fr/offers/[id]');
    expectOnlyWhitelistedKeys(scrubbed);
  });

  it('reste fail-open sur une entrée non objet', () => {
    const scrubbed = scrubSentryEvent(null, SETTINGS);
    expect(scrubbed.platform).toBe('node');
    expect(scrubbed.level).toBe('error');
    expect(scrubbed.tags).toEqual({ route: 'unknown', runtime: 'nodejs' });
    expect(scrubbed.release).toBe('abcdef0123456789');
    expect(scrubbed.environment).toBe('production');
    expect(scrubbed.timestamp).toBeGreaterThan(0);
    expectOnlyWhitelistedKeys(scrubbed);
  });
});

describe('scrubText', () => {
  it('caviarde e-mail, téléphone, IBAN, token, bearer, URL signée et nom', () => {
    const scrubbed = scrubText(
      'Échec pour alice@example.com — tél +33 6 12 34 56 78 — IBAN FR76 3000 6000 0112 3456 7890 189 — Authorization: Bearer *** — token=sk_live_1234567890abcdef — jeton eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6ImFsaWNlQGV4YW1wbGUuY29tIn0.signature — url https://bucket.r2.dev/contract.pdf?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE — name: Jean Dupont',
    );

    expect(scrubbed).not.toContain('alice@example.com');
    expect(scrubbed).not.toContain('6 12 34 56 78');
    expect(scrubbed).not.toContain('FR76');
    expect(scrubbed).not.toContain('X-Amz');
    expect(scrubbed).not.toContain('deadbeef');
    expect(scrubbed).not.toContain('sk_live_');
    expect(scrubbed).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(scrubbed).not.toContain('Jean Dupont');
    expect(scrubbed).toContain('[redacted-email]');
    expect(scrubbed).toContain('[redacted-phone]');
    expect(scrubbed).toContain('[redacted-iban]');
    expect(scrubbed).toContain('[redacted-token]');
    expect(scrubbed).toContain('[redacted-name]');
    expect(scrubbed).toContain('https://bucket.r2.dev/contract.pdf');
  });

  it('caviarde les téléphones nationaux et internationaux compacts', () => {
    for (const phone of ['06 12 34 56 78', '0612345678', '+33612345678', '(555) 123-4567']) {
      const scrubbed = scrubText(`appeler ${phone} maintenant`);
      expect(scrubbed).not.toContain(phone);
      expect(scrubbed).toContain('[redacted-phone]');
    }
  });

  it('préserve le texte normal, les dates et les numéros de ligne', () => {
    expect(scrubText('Passness observability synthetic probe')).toBe(
      'Passness observability synthetic probe',
    );
    expect(scrubText('échec le 2026-12-20 (version 1.2.3)')).toBe(
      'échec le 2026-12-20 (version 1.2.3)',
    );
    expect(scrubText('at handler (apps/web/src/app/actions/checkout.ts:120:34)')).toBe(
      'at handler (apps/web/src/app/actions/checkout.ts:120:34)',
    );
    expect(scrubText(42)).toBe('');
    expect(scrubText(undefined)).toBe('');
  });
});

describe('normalizeRoute', () => {
  it('retire query string, fragment et origine', () => {
    expect(normalizeRoute('/fr/offers/123?email=alice@example.com#top')).toBe('/fr/offers/[id]');
    expect(normalizeRoute('https://passness.example/fr/users/alice@example.com?token=x')).toBe(
      '/fr/users/[redacted-email]',
    );
  });

  it('remplace les identifiants dynamiques et conserve les placeholders Next', () => {
    expect(normalizeRoute('/fr/users/550e8400-e29b-41d4-a716-446655440000')).toBe('/fr/users/[id]');
    expect(normalizeRoute('/fr/orgs/org_2abcDEF1234567890')).toBe('/fr/orgs/[id]');
    expect(normalizeRoute('/[locale]/offers/[publicProductId]')).toBe(
      '/[locale]/offers/[publicProductId]',
    );
  });

  it('retourne unknown pour les valeurs absentes ou invalides', () => {
    expect(normalizeRoute(undefined)).toBe('unknown');
    expect(normalizeRoute('')).toBe('unknown');
    expect(normalizeRoute(42)).toBe('unknown');
    expect(normalizeRoute('https://')).toBe('unknown');
  });
});

describe('normalizeErrorType', () => {
  it('accepte un type d’erreur sûr et rejette le reste', () => {
    expect(normalizeErrorType('TypeError')).toBe('TypeError');
    expect(normalizeErrorType(new RangeError('boom'))).toBe('RangeError');
    expect(normalizeErrorType('Error alice@example.com')).toBe('Error');
    expect(normalizeErrorType(undefined)).toBe('Error');
    expect(normalizeErrorType({})).toBe('Error');
  });
});
