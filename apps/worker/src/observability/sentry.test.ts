import { createServer, type Server } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as Sentry from '@sentry/node';
import {
  captureWorkerException,
  captureWorkerPipelineFailure,
  flushWorkerObservability,
  initWorkerObservability,
} from './sentry.js';
import {
  handleProcessError,
  installProcessErrorHandlers,
  type ProcessErrorEmitter,
} from './handlers.js';
import { startWorker } from '../index.js';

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

function extractEnvelopeEvents(body: string): Array<Record<string, unknown>> {
  const lines = body.split('\n');
  const events: Array<Record<string, unknown>> = [];
  let index = 1;

  while (index < lines.length) {
    const headerLine = lines[index];
    index += 1;
    if (!headerLine || !headerLine.trim()) continue;

    let itemHeader: Record<string, unknown>;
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
      // Ignoré.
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

function expectNoPii(serialized: string): void {
  for (const value of Object.values(PII)) {
    expect(serialized).not.toContain(value);
  }
  expect(serialized).not.toContain('alice');
  expect(serialized).not.toContain('X-Amz');
  expect(serialized).not.toContain('Bearer');
}

function expectSanitizedEvent(event: Record<string, unknown>): void {
  for (const key of collectKeys(event)) {
    expect(FORBIDDEN_KEYS.has(key), `champ interdit transmis : ${key}`).toBe(false);
  }
  for (const key of Object.keys(event)) {
    expect(ALLOWED_TOP_LEVEL_KEYS.has(key), `clé inattendue transmise : ${key}`).toBe(true);
  }
}

function eventExceptionType(event: Record<string, unknown>): unknown {
  const exception = event.exception;
  if (!isRecord(exception) || !Array.isArray(exception.values)) return undefined;
  const first: unknown = exception.values[0];
  return isRecord(first) ? first.type : undefined;
}

class FakeEmitter implements ProcessErrorEmitter {
  private readonly listeners = new Map<string, Array<(payload: unknown) => void>>();

  on(
    event: 'uncaughtException' | 'unhandledRejection',
    listener: (payload: unknown) => void,
  ): void {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
  }

  removeListener(
    event: 'uncaughtException' | 'unhandledRejection',
    listener: (payload: unknown) => void,
  ): void {
    const list = this.listeners.get(event) ?? [];
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
    this.listeners.set(event, list);
  }

  emit(event: 'uncaughtException' | 'unhandledRejection', payload: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload);
  }

  listenerCount(event: 'uncaughtException' | 'unhandledRejection'): number {
    return (this.listeners.get(event) ?? []).length;
  }
}

describe('observabilité worker — récepteur HTTP local', () => {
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

  it('initialise Sentry seulement avec un DSN valide et capture une exception scrubbée', async () => {
    expect(initWorkerObservability({ SENTRY_DSN: 'not-a-dsn' })).toEqual({ status: 'disabled' });
    expect(initWorkerObservability({ SENTRY_DSN: receiver.dsn, NODE_ENV: 'production' })).toEqual({
      status: 'enabled',
    });
    expect(Sentry.getClient()).toBeDefined();

    const error = new TypeError(
      `Paiement refusé pour ${PII.email} tél +33 ${PII.phone} IBAN ${PII.iban} password=${PII.password} token=${PII.token} bookingId=${PII.bookingId} url https://bucket.r2.dev/contract.pdf?X-Amz-Signature=${PII.signedUrlSignature} heartbeat https://uptime.betterstack.com/api/v1/heartbeat/${PII.heartbeatToken}?token=${PII.token}`,
    );
    captureWorkerException(error, { mechanism: 'uncaughtException' });
    await flushWorkerObservability(2000);

    const events = receiver.requests.flatMap((request) => extractEnvelopeEvents(request.body));
    expect(events).toHaveLength(1);
    const event = events[0]!;

    expect(event.platform).toBe('node');
    expect(event.level).toBe('error');
    expect(event.release).toBe('unknown');
    expect(event.environment).toBe('production');
    expect(event.tags).toEqual({
      component: 'worker',
      runtime: 'nodejs',
      mechanism: 'uncaughtException',
    });
    expect(eventExceptionType(event)).toBe('TypeError');

    const serialized = JSON.stringify(event);
    expect(serialized).toContain('[redacted-email]');
    expect(serialized).toContain('[redacted-phone]');
    expect(serialized).toContain('[redacted-iban]');
    expect(serialized).toContain('[redacted-id]');
    expect(serialized).toContain('heartbeat/[redacted]');
    expectSanitizedEvent(event);
    expectNoPii(serialized);
    expectNoPii(receiver.requests.map((request) => request.body).join('\n'));

    // La pile applicative est conservée (frames du test) mais pas de chemins node_modules.
    const exceptionValues =
      isRecord(event.exception) && Array.isArray(event.exception.values)
        ? event.exception.values
        : [];
    const firstValue = exceptionValues[0];
    if (isRecord(firstValue) && isRecord(firstValue.stacktrace)) {
      const frames = Array.isArray(firstValue.stacktrace.frames)
        ? firstValue.stacktrace.frames
        : [];
      expect(frames.length).toBeGreaterThan(0);
      for (const frame of frames) {
        if (isRecord(frame) && typeof frame.filename === 'string') {
          expect(frame.filename).not.toContain('node_modules');
          expect(frame.filename.startsWith('/')).toBe(false);
        }
      }
    }
  });

  it('un scope hostile (user, extra, tags, contexts) ne fuit pas', async () => {
    Sentry.withScope((scope) => {
      scope.setUser({ email: PII.email, username: 'Jean Dupont', ip_address: '203.0.113.42' });
      scope.setExtra('payload', { bookingId: PII.bookingId, token: PII.token });
      scope.setTag('email', PII.email);
      scope.setContext('business', { email: PII.email, bookingId: PII.bookingId });
      Sentry.captureMessage(`scope hostile ${PII.email}`);
    });
    await flushWorkerObservability(2000);

    const events = receiver.requests.flatMap((request) => extractEnvelopeEvents(request.body));
    const event = events.find((candidate) => JSON.stringify(candidate).includes('scope hostile'));
    expect(event).toBeDefined();
    if (!event) throw new Error('Événement scope hostile manquant');

    expect(JSON.stringify(event)).toContain('scope hostile [redacted-email]');
    expect(event.tags).toEqual({ component: 'worker', runtime: 'nodejs' });
    expectSanitizedEvent(event);
    expectNoPii(JSON.stringify(event));
    expectNoPii(receiver.requests.map((request) => request.body).join('\n'));
  });

  it('capture un échec de pipeline avec des tags fermés seulement', async () => {
    captureWorkerPipelineFailure({ pipeline: 'emails', failureCode: 'EMAIL_SEND_FAILED' });
    await flushWorkerObservability(2000);

    const events = receiver.requests.flatMap((request) => extractEnvelopeEvents(request.body));
    expect(events).toHaveLength(1);
    const event = events[0]!;

    expect(event.level).toBe('error');
    expect(event.tags).toEqual({
      component: 'worker',
      runtime: 'nodejs',
      pipeline: 'emails',
      failure_code: 'EMAIL_SEND_FAILED',
    });
    const message =
      isRecord(event.logentry) && typeof event.logentry.message === 'string'
        ? event.logentry.message
        : event.message;
    expect(message).toBe('Worker pipeline failed');
    expect(event.exception).toBeUndefined();
    expectSanitizedEvent(event);
    expect(JSON.stringify(event)).not.toContain('alice');
  });

  it('handlers uncaughtException et unhandledRejection : capture scrubbée, log générique, exit 1', async () => {
    const emitter = new FakeEmitter();
    const exitCodes: number[] = [];
    const waiters: Array<(code: number) => void> = [];
    const fatalMessages: string[] = [];

    const waitForExit = (): Promise<number> =>
      new Promise((resolve) => {
        waiters.push(resolve);
      });

    const dispose = installProcessErrorHandlers({
      emitter,
      exit: (code) => {
        exitCodes.push(code);
        const waiter = waiters.shift();
        waiter?.(code);
      },
      reportFatal: (message) => fatalMessages.push(message),
    });

    expect(emitter.listenerCount('uncaughtException')).toBe(1);
    expect(emitter.listenerCount('unhandledRejection')).toBe(1);

    const firstExit = waitForExit();
    emitter.emit(
      'uncaughtException',
      new Error(`crash ${PII.email} token=${PII.token} bookingId=${PII.bookingId}`),
    );
    await expect(firstExit).resolves.toBe(1);

    const secondExit = waitForExit();
    emitter.emit('unhandledRejection', {
      email: PII.email,
      bookingId: PII.bookingId,
      payload: { token: PII.token },
    });
    await expect(secondExit).resolves.toBe(1);

    expect(exitCodes).toEqual([1, 1]);
    expect(fatalMessages).toEqual([
      'Worker: uncaughtException — arrêt du processus.',
      'Worker: unhandledRejection — arrêt du processus.',
    ]);

    const events = receiver.requests.flatMap((request) => extractEnvelopeEvents(request.body));
    expect(events).toHaveLength(2);
    expect(events[0]!.tags).toMatchObject({
      component: 'worker',
      runtime: 'nodejs',
      mechanism: 'uncaughtException',
    });
    expect(events[1]!.tags).toMatchObject({
      component: 'worker',
      runtime: 'nodejs',
      mechanism: 'unhandledRejection',
    });
    expect(eventExceptionType(events[0]!)).toBe('Error');
    expect(eventExceptionType(events[1]!)).toBe('NonErrorValue');
    expect(JSON.stringify(events[1])).toContain('Non-Error value');
    for (const event of events) expectSanitizedEvent(event);
    expectNoPii(JSON.stringify(events));
    expectNoPii(fatalMessages.join('\n'));
    expectNoPii(receiver.requests.map((request) => request.body).join('\n'));

    dispose();
    dispose();
    expect(emitter.listenerCount('uncaughtException')).toBe(0);
    expect(emitter.listenerCount('unhandledRejection')).toBe(0);
  });

  it('handleProcessError reste fail-open si capture, log, flush et exit échouent', async () => {
    await expect(
      handleProcessError(new Error('boom'), 'uncaughtException', {
        capture: () => {
          throw new Error('capture fail');
        },
        flush: async () => {
          throw new Error('flush fail');
        },
        exit: () => {
          throw new Error('exit fail');
        },
        reportFatal: () => {
          throw new Error('log fail');
        },
      }),
    ).resolves.toBeUndefined();
  });

  it('startWorker initialise Sentry depuis l’env et installe/retire les handlers', async () => {
    const uncaughtBefore = process.listenerCount('uncaughtException');
    const rejectionBefore = process.listenerCount('unhandledRejection');
    let handlersInstalledDuringLoop = false;

    const runLoop = async (): Promise<void> => {
      handlersInstalledDuringLoop =
        process.listenerCount('uncaughtException') === uncaughtBefore + 1 &&
        process.listenerCount('unhandledRejection') === rejectionBefore + 1;
      captureWorkerException(new Error(`loop crash ${PII.email}`), {
        mechanism: 'uncaughtException',
      });
    };

    await startWorker({
      env: { SENTRY_DSN: receiver.dsn, NODE_ENV: 'production' },
      runLoop: runLoop as never,
      createRuntime: async () => ({
        dependencies: {} as never,
        shutdown: async () => {},
      }),
    });

    expect(handlersInstalledDuringLoop).toBe(true);
    expect(process.listenerCount('uncaughtException')).toBe(uncaughtBefore);
    expect(process.listenerCount('unhandledRejection')).toBe(rejectionBefore);

    const events = receiver.requests.flatMap((request) => extractEnvelopeEvents(request.body));
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0])).toContain('loop crash [redacted-email]');
    expect(events[0]!.tags).toMatchObject({
      component: 'worker',
      runtime: 'nodejs',
      mechanism: 'uncaughtException',
    });
    expectSanitizedEvent(events[0]!);
    expectNoPii(receiver.requests.map((request) => request.body).join('\n'));
  });
});
