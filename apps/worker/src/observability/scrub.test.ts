import { describe, expect, it } from 'vitest';
import { normalizeErrorType, scrubSentryEvent, scrubText } from './scrub.js';

const SETTINGS = { release: 'abcdef0123456789', environment: 'production' } as const;

const PII = {
  email: 'alice@example.com',
  phone: '6 12 34 56 78',
  iban: 'FR76 3000 6000 0112 3456 7890 189',
  password: 'hunter2-password',
  token: 'secret-token-value',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMIn0.signature',
  signedUrlSignature: 'deadbeefsignature',
  bookingId: 'bk_123456',
  heartbeatToken: 'abcdef1234567890abcdef',
} as const;

function expectNoPii(serialized: string): void {
  for (const value of Object.values(PII)) {
    expect(serialized).not.toContain(value);
  }
  expect(serialized).not.toContain('alice');
  expect(serialized).not.toContain('X-Amz');
  expect(serialized).not.toContain('hunter2');
  expect(serialized).not.toContain('secret-token-value');
}

describe('scrubSentryEvent — whitelist fermée', () => {
  it('reconstruit uniquement les champs autorisés et supprime tout objet métier', () => {
    const event = {
      event_id: 'ABCDEF0123456789ABCDEF0123456789',
      timestamp: 1797787190,
      level: 'error',
      tags: {
        pipeline: 'documents',
        failure_code: 'STORAGE_PUT_FAILED',
        mechanism: 'uncaughtException',
        email: PII.email,
        bookingId: PII.bookingId,
        hostile: 'payload',
      },
      user: { id: 'user_123', email: PII.email, ip_address: '203.0.113.42' },
      request: { headers: { cookie: 'session=secret' }, query_string: PII.token },
      extra: { payload: { booking: { id: PII.bookingId, email: PII.email } } },
      breadcrumbs: [{ message: PII.email }],
      contexts: { trace: { data: PII.token } },
      cookies: { session: 'secret-cookie-value' },
      headers: { authorization: `Bearer ${PII.jwt}` },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'boom',
            stacktrace: {
              frames: [
                { filename: '/Users/hamza/x/node_modules/lib/index.js', function: 'lib' },
                { filename: 'node:internal/process/task_queues', function: 'run' },
              ],
            },
          },
        ],
      },
    };

    const output = scrubSentryEvent(event, SETTINGS);
    const serialized = JSON.stringify(output);

    expect(output.event_id).toBe('abcdef0123456789abcdef0123456789');
    expect(output.platform).toBe('node');
    expect(output.level).toBe('error');
    expect(output.release).toBe('abcdef0123456789');
    expect(output.environment).toBe('production');
    expect(output.timestamp).toBe(1797787190);
    expect(output.tags).toEqual({
      component: 'worker',
      runtime: 'nodejs',
      pipeline: 'documents',
      failure_code: 'STORAGE_PUT_FAILED',
      mechanism: 'uncaughtException',
    });
    expect(Object.keys(output).sort()).toEqual(
      [
        'environment',
        'event_id',
        'exception',
        'level',
        'platform',
        'release',
        'tags',
        'timestamp',
      ].sort(),
    );
    expect(serialized).not.toContain('user_123');
    expect(serialized).not.toContain('203.0.113.42');
    expect(serialized).not.toContain('payload');
    expect(serialized).not.toContain('secret-cookie-value');
    expect(serialized).not.toContain('trace');
    expect(serialized).not.toContain('lib/index.js');
    expect(serialized).not.toContain('node:internal');
    expectNoPii(serialized);
  });

  it('supprime les tags inconnus ou invalides', () => {
    const output = scrubSentryEvent(
      {
        tags: {
          pipeline: 'unknown-pipeline',
          failure_code: 'NOT_A_CODE',
          mechanism: 'somethingElse',
          email: PII.email,
        },
      },
      SETTINGS,
    );

    expect(output.tags).toEqual({ component: 'worker', runtime: 'nodejs' });
    expect(JSON.stringify(output)).not.toContain(PII.email);
  });

  it('remplace release/environnement invalides par unknown et normalise le timestamp', () => {
    const output = scrubSentryEvent(
      {
        timestamp: '2026-12-20T18:00:00.000Z',
        level: 'not-a-level',
        event_id: 'invalid',
      },
      { release: 'not-hex', environment: 'prod/eu' },
    );

    expect(output.release).toBe('unknown');
    expect(output.environment).toBe('unknown');
    expect(output.level).toBe('error');
    expect(output.event_id).toBeUndefined();
    expect(output.timestamp).toBe(Date.parse('2026-12-20T18:00:00.000Z') / 1000);
  });

  it('ne conserve que les frames applicatives de la pile', () => {
    const output = scrubSentryEvent(
      {
        exception: {
          values: [
            {
              type: 'Error',
              value: 'boom',
              stacktrace: {
                frames: [
                  {
                    filename: 'file:///Users/hamza/Projects/Passness/apps/worker/src/index.ts',
                    function: 'startWorker',
                    lineno: 42,
                    colno: 7,
                    abs_path: '/Users/hamza/Projects/Passness/apps/worker/src/index.ts',
                    context_line: 'const secret = process.env.SENTRY_DSN',
                    vars: { token: PII.token },
                  },
                  {
                    filename: '/Users/hamza/Projects/Passness/node_modules/@sentry/node/index.js',
                    function: 'capture',
                    lineno: 1,
                  },
                  { filename: 'node:internal/modules/cjs/loader', function: 'Module._load' },
                  { filename: '/app/dist/index.js', function: 'main', lineno: 12, colno: 3 },
                ],
              },
            },
          ],
        },
      },
      SETTINGS,
    );

    const values = output.exception?.values ?? [];
    expect(values).toHaveLength(1);
    const frames = values[0]?.stacktrace?.frames ?? [];
    expect(frames).toEqual([
      {
        filename: 'apps/worker/src/index.ts',
        function: 'startWorker',
        lineno: 42,
        colno: 7,
        in_app: true,
      },
      { filename: 'dist/index.js', function: 'main', lineno: 12, colno: 3, in_app: true },
    ]);
    const serialized = JSON.stringify(output);
    expect(serialized).not.toContain('abs_path');
    expect(serialized).not.toContain('context_line');
    expect(serialized).not.toContain('vars');
    expect(serialized).not.toContain('SENTRY_DSN');
    expect(serialized).not.toContain('node_modules');
  });
});

describe('scrubText — PII, identifiants, jetons et URLs signées', () => {
  it('caviarde e-mail, téléphone, IBAN, mot de passe, jeton, JWT et identifiant métier', () => {
    const raw = [
      `client ${PII.email}`,
      `tél +33 ${PII.phone}`,
      `IBAN ${PII.iban}`,
      `password=${PII.password}`,
      `token=${PII.token}`,
      `Bearer ${PII.jwt}`,
      `bookingId=${PII.bookingId}`,
      `userId: user_987654321`,
    ].join(' | ');

    const scrubbed = scrubText(raw);

    expect(scrubbed).toContain('[redacted-email]');
    expect(scrubbed).toContain('[redacted-phone]');
    expect(scrubbed).toContain('[redacted-iban]');
    expect(scrubbed).toContain('password=[redacted]');
    expect(scrubbed).toContain('token=[redacted]');
    expect(scrubbed).toContain('Bearer [redacted]');
    expect(scrubbed).toContain('bookingId=[redacted-id]');
    expect(scrubbed).toContain('userId=[redacted-id]');
    expectNoPii(scrubbed);
  });

  it('caviarde query string, credentials et jeton de chemin des URLs', () => {
    const signedUrl = `https://bucket.r2.dev/contract.pdf?X-Amz-Signature=${PII.signedUrlSignature}&X-Amz-Credential=abc`;
    const heartbeatUrl = `https://uptime.betterstack.com/api/v1/heartbeat/${PII.heartbeatToken}?token=${PII.token}`;
    const credentialsUrl = 'https://user:pass@example.com/path/file.pdf';

    const scrubbed = scrubText(`download ${signedUrl} ping ${heartbeatUrl} cred ${credentialsUrl}`);

    expect(scrubbed).toContain('https://bucket.r2.dev/contract.pdf');
    expect(scrubbed).not.toContain('X-Amz');
    expect(scrubbed).not.toContain(PII.signedUrlSignature);
    expect(scrubbed).toContain('https://uptime.betterstack.com/api/v1/heartbeat/[redacted]');
    expect(scrubbed).not.toContain(PII.heartbeatToken);
    expect(scrubbed).not.toContain(PII.token);
    expect(scrubbed).not.toContain('user:pass');
  });

  it('tronque les textes trop longs et refuse les non-chaînes', () => {
    expect(scrubText(undefined)).toBe('');
    expect(scrubText({ email: PII.email })).toBe('');
    expect(scrubText('a'.repeat(5000))).toHaveLength(2048);
  });

  it('normalise les types d’erreur inconnus', () => {
    expect(normalizeErrorType('TypeError')).toBe('TypeError');
    expect(normalizeErrorType('bad type\ninjection')).toBe('Error');
    expect(normalizeErrorType(undefined)).toBe('Error');
  });
});
