import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');

interface ReceivedRequest {
  url: string;
  headers: NodeJS.Dict<string | string[]>;
  body: string;
}

interface LocalReceiver {
  readonly dsn: string;
  readonly requests: ReceivedRequest[];
  reset(): void;
  close(): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decodeBody(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    return gunzipSync(buffer).toString('utf8');
  }
  return buffer.toString('utf8');
}

async function startLocalReceiver(): Promise<LocalReceiver> {
  const requests: ReceivedRequest[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      requests.push({
        url: request.url ?? '',
        headers: request.headers,
        body: decodeBody(Buffer.concat(chunks)),
      });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"id":"local-receiver"}');
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Récepteur local : adresse invalide');
  }

  return {
    dsn: `http://publickey@127.0.0.1:${address.port}/1`,
    requests,
    reset: () => {
      requests.length = 0;
    },
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => (error ? rejectClose(error) : resolveClose()));
      }),
  };
}

interface EnvelopeItemHeader {
  readonly type?: unknown;
}

/**
 * Extrait les événements d'une enveloppe Sentry (JSON délimité par lignes :
 * en-tête d'enveloppe, puis pour chaque élément en-tête + payload).
 */
function extractEnvelopeEvents(body: string): Array<Record<string, unknown>> {
  const lines = body.split('\n');
  const events: Array<Record<string, unknown>> = [];
  let index = 1; // la première ligne est l'en-tête d'enveloppe

  while (index < lines.length) {
    const headerLine = lines[index];
    index += 1;
    if (!headerLine || !headerLine.trim()) continue;

    let itemHeader: EnvelopeItemHeader;
    try {
      const parsed: unknown = JSON.parse(headerLine);
      if (!isRecord(parsed)) continue;
      itemHeader = parsed;
    } catch {
      continue;
    }

    const payloadLine = lines[index];
    index += 1;
    if (itemHeader.type !== 'event' || typeof payloadLine !== 'string') continue;

    try {
      const payload: unknown = JSON.parse(payloadLine);
      if (isRecord(payload)) events.push(payload);
    } catch {
      // Payload non JSON : ignoré.
    }
  }

  return events;
}

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
    return keys;
  }
  if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      keys.push(key);
      collectKeys(child, keys);
    }
  }
  return keys;
}

const FORBIDDEN_KEYS = new Set([
  'user',
  'request',
  'extra',
  'breadcrumbs',
  'contexts',
  'cookies',
  'headers',
  'data',
  'query_string',
  'vars',
  'context_line',
  'pre_context',
  'post_context',
  'abs_path',
  'server_name',
  'modules',
  'mechanism',
  'ip_address',
  'email',
  'phone',
]);

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  'environment',
  'event_id',
  'exception',
  'level',
  'logentry',
  'message',
  'platform',
  'release',
  'sdk',
  'tags',
  'timestamp',
]);

function expectNoForbiddenKeys(value: unknown): void {
  for (const key of collectKeys(value)) {
    expect(FORBIDDEN_KEYS.has(key), `champ interdit transmis : ${key}`).toBe(false);
  }
}

function expectOnlyAllowedTopLevelKeys(event: Record<string, unknown>): void {
  for (const key of Object.keys(event)) {
    expect(ALLOWED_TOP_LEVEL_KEYS.has(key), `clé inattendue transmise : ${key}`).toBe(true);
  }
}

interface ProbeRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runProbe(overrides: Readonly<Record<string, string | undefined>>): Promise<ProbeRun> {
  const env: Record<string, string | undefined> = {};
  const cleared = new Set(['SENTRY_DSN', 'VERCEL_ENV', 'VERCEL_GIT_COMMIT_SHA', 'NODE_ENV']);
  for (const [key, value] of Object.entries(process.env)) {
    if (cleared.has(key) || value === undefined) continue;
    // Un `pnpm -r` parent exporte npm_config_recursive / PNPM_SCRIPT_SRC_DIR :
    // les retirer garantit un pnpm enfant identique à une invocation directe.
    if (/^(?:npm_|pnpm_)/i.test(key)) continue;
    env[key] = value;
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) env[key] = value;
  }

  return new Promise<ProbeRun>((resolveRun) => {
    const child = spawn('pnpm', ['--silent', '--filter', '@passness/web', 'observability:probe'], {
      cwd: REPO_ROOT,
      env: env as NodeJS.ProcessEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => resolveRun({ code, stdout, stderr }));
  });
}

const PII = {
  email: 'alice@example.com',
  phone: '6 12 34 56 78',
  iban: 'FR76 3000 6000 0112 3456 7890 189',
  password: 'hunter2-password',
  cookie: 'secret-cookie-value',
  token: 'secret-token-value',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6ImFsaWNlQGV4YW1wbGUuY29tIn0.signature',
  signedUrlSignature: 'deadbeefsignature',
} as const;

function expectNoPii(serialized: string): void {
  for (const value of Object.values(PII)) {
    expect(serialized).not.toContain(value);
  }
  expect(serialized).not.toContain('alice');
  expect(serialized).not.toContain('X-Amz');
  expect(serialized).not.toContain('Bearer');
}

describe('observabilité serveur — récepteur HTTP local', () => {
  let receiver: LocalReceiver;

  beforeAll(async () => {
    receiver = await startLocalReceiver();
  });

  afterAll(async () => {
    await receiver.close();
  });

  beforeEach(() => {
    receiver.reset();
  });

  it('sans SENTRY_DSN : la sonde sort disabled en code 0 sans aucun appel réseau', async () => {
    const result = await runProbe({});

    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe('disabled');
    expect(result.stderr).toBe('');
    expect(receiver.requests).toHaveLength(0);
  });

  it('avec un DSN local : la sonde envoie un unique événement scrubbé et affiche sent', async () => {
    const result = await runProbe({
      SENTRY_DSN: receiver.dsn,
      VERCEL_ENV: 'production',
      VERCEL_GIT_COMMIT_SHA: 'ABCDEF0123456789',
    });

    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe('sent');
    expect(result.stderr).toBe('');
    expect(result.stdout).not.toContain(receiver.dsn);
    expect(result.stdout).not.toContain('publickey');

    const events = receiver.requests.flatMap((request) => extractEnvelopeEvents(request.body));
    expect(events).toHaveLength(1);
    const event = events[0]!;

    expect(event.platform).toBe('node');
    expect(event.level).toBe('info');
    expect(event.release).toBe('abcdef0123456789');
    expect(event.environment).toBe('production');
    expect(event.tags).toEqual({ route: '/observability-probe', runtime: 'nodejs' });
    const probeMessage =
      isRecord(event.logentry) && typeof event.logentry.message === 'string'
        ? event.logentry.message
        : event.message;
    expect(probeMessage).toBe('Passness observability synthetic probe');
    expect(typeof event.timestamp).toBe('number');
    expectOnlyAllowedTopLevelKeys(event);
    expectNoForbiddenKeys(event);
    expectNoPii(receiver.requests.map((request) => request.body).join('\n'));
  });

  it('avec un DSN local : onRequestError capture une exception scrubbée sans headers ni PII', async () => {
    process.env.SENTRY_DSN = receiver.dsn;
    process.env.VERCEL_ENV = 'production';
    process.env.VERCEL_GIT_COMMIT_SHA = 'ABCDEF0123456789';
    process.env.NEXT_RUNTIME = 'nodejs';

    const instrumentation = await import('../../instrumentation');
    await instrumentation.register();

    const error = new TypeError(
      `Paiement refusé pour ${PII.email} tél +33 ${PII.phone} IBAN ${PII.iban} password=${PII.password} token=${PII.token} url https://bucket.r2.dev/contract.pdf?X-Amz-Signature=${PII.signedUrlSignature}`,
    );

    await instrumentation.onRequestError(
      error,
      {
        path: `/fr/checkout/abc?email=${encodeURIComponent(PII.email)}&token=${PII.token}`,
        method: 'POST',
        headers: {
          cookie: `session=${PII.cookie}`,
          authorization: `Bearer ${PII.jwt}`,
          'x-user-email': PII.email,
        },
      },
      {
        routerKind: 'App Router',
        routePath: '/fr/checkout/[draftId]',
        routeType: 'route',
        revalidateReason: undefined,
      },
    );

    const server = await import('./server');
    await server.flushObservability(2000);

    const events = receiver.requests.flatMap((request) => extractEnvelopeEvents(request.body));
    expect(events).toHaveLength(1);
    const event = events[0]!;

    expect(event.release).toBe('abcdef0123456789');
    expect(event.environment).toBe('production');
    expect(event.tags).toEqual({ route: '/fr/checkout/[draftId]', runtime: 'nodejs' });
    expect(eventExceptionType(event)).toBe('TypeError');

    const serialized = JSON.stringify(event);
    expect(serialized).toContain('[redacted-email]');
    expect(serialized).toContain('[redacted-phone]');
    expect(serialized).toContain('[redacted-iban]');
    expect(serialized).not.toContain('X-Amz');
    expectNoPii(serialized);
    expectOnlyAllowedTopLevelKeys(event);
    expectNoForbiddenKeys(event);
    expect(receiver.requests.map((request) => request.body).join('\n')).not.toContain(PII.email);
    expect(resultHeadersSanitized(event)).toBe(true);
  });

  it('avec un DSN local : un scope hostile (user, extra, tags, contexts) ne fuit pas', async () => {
    const sentry = await import('@sentry/nextjs');
    const server = await import('./server');

    sentry.withScope((scope) => {
      scope.setUser({ email: PII.email, username: 'Jean Dupont', ip_address: '203.0.113.42' });
      scope.setExtra('password', PII.password);
      scope.setExtra('token', PII.token);
      scope.setTag('email', PII.email);
      scope.setContext('nextjs', { request_path: `/fr/checkout?email=${PII.email}` });
      sentry.captureMessage('scope hostile alice@example.com');
    });
    await server.flushObservability(2000);

    const events = receiver.requests.flatMap((request) => extractEnvelopeEvents(request.body));
    const event = events.find((candidate) => {
      const serialized = JSON.stringify(candidate);
      return serialized.includes('scope hostile');
    });
    expect(event).toBeDefined();
    if (!event) throw new Error('Événement scope hostile manquant');
    expect(JSON.stringify(event)).toContain('scope hostile [redacted-email]');
    expectOnlyAllowedTopLevelKeys(event);
    expectNoForbiddenKeys(event);
    expectNoPii(JSON.stringify(event));
    expectNoPii(receiver.requests.map((request) => request.body).join('\n'));
  });
});

function eventExceptionType(event: Record<string, unknown>): unknown {
  const exception = event.exception;
  if (!isRecord(exception) || !Array.isArray(exception.values)) return undefined;
  const first: unknown = exception.values[0];
  return isRecord(first) ? first.type : undefined;
}

function resultHeadersSanitized(event: Record<string, unknown>): boolean {
  for (const key of collectKeys(event)) {
    if (key === 'headers' || key === 'cookies' || key === 'request') return false;
  }
  return true;
}
