import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseClient } from '@passness/database';
import type {
  DocumentRenderer,
  DocumentPipelineResult,
  ObjectStorage,
  TransactionalEmailSender,
  TransactionalEmailPipelineResult,
} from '@passness/core';
import { runTransactionalDocumentsWorkerCycle } from '../worker-cycle.js';
import type { WorkerDependencies } from '../worker-cycle.js';
import { CapturingWorkerLogger } from '../logger.js';
import { InMemoryMetricsCollector } from '../metrics.js';
import type { EmailDeliveryFinalizerResult } from '../email-delivery-finalizer.js';
import { createWorkerDependenciesFromEnv } from '../index.js';
import {
  OBSERVABILITY_WORKER_HEARTBEAT_URL_ENV,
  WORKER_HEARTBEAT_TIMEOUT_MS,
  createWorkerHeartbeat,
  resolveWorkerHeartbeatUrl,
} from './heartbeat.js';

const HEARTBEAT_TOKEN = 'hb_secret_token_1234567890abcdef';
const SECRET_URL_PATH = `/api/v1/heartbeat/${HEARTBEAT_TOKEN}?token=${HEARTBEAT_TOKEN}`;

interface RecordedRequest {
  method: string | undefined;
  url: string | undefined;
  userAgent: string | string[] | undefined;
}

interface StubServer {
  readonly url: string;
  readonly requests: RecordedRequest[];
  close(): Promise<void>;
}

async function startStubServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<StubServer> {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((request, response) => {
    requests.push({
      method: request.method,
      url: request.url,
      userAgent: request.headers['user-agent'],
    });
    handler(request, response);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Stub heartbeat : adresse invalide');
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.closeAllConnections?.();
        server.close((error) => (error ? rejectClose(error) : resolveClose()));
      }),
  };
}

function spyOnConsole(): { calls: string[]; restore: () => void } {
  const calls: string[] = [];
  const spies = (['info', 'log', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      calls.push(args.map((arg) => String(arg)).join(' '));
    }),
  );
  return {
    calls,
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

const emptyDocResult: DocumentPipelineResult = {
  claimedCount: 0,
  completedCount: 0,
  failedCount: 0,
  rescheduledCount: 0,
  leaseLostCount: 0,
  anomalies: [],
};

const emptyEmailResult: TransactionalEmailPipelineResult = {
  claimedCount: 0,
  sentCount: 0,
  failedCount: 0,
  manualReviewCount: 0,
  leaseLostCount: 0,
  anomalies: [],
};

const emptyFinalizerResult: EmailDeliveryFinalizerResult = {
  inspectedCount: 0,
  finalizedCount: 0,
  cutoffCount: 0,
  uncertainCount: 0,
  inconsistentCount: 0,
};

function createStubDeps(overrides?: {
  docPipeline?: () => Promise<DocumentPipelineResult>;
  emailPipeline?: () => Promise<TransactionalEmailPipelineResult>;
  pingHeartbeat?: WorkerDependencies['pingHeartbeat'];
  reportPipelineFailure?: WorkerDependencies['reportPipelineFailure'];
}): { deps: WorkerDependencies; logger: CapturingWorkerLogger } {
  const logger = new CapturingWorkerLogger();
  const base: WorkerDependencies = {
    db: {} as DatabaseClient,
    renderer: {} as DocumentRenderer,
    storage: {} as ObjectStorage,
    sender: {} as TransactionalEmailSender,
    logger,
    metrics: new InMemoryMetricsCollector(),
    executeDocumentPipeline: async () =>
      overrides?.docPipeline ? overrides.docPipeline() : emptyDocResult,
    executeTransactionalEmailPipeline: async () =>
      overrides?.emailPipeline ? overrides.emailPipeline() : emptyEmailResult,
    executeEmailFinalizer: async () => emptyFinalizerResult,
  };
  return {
    logger,
    deps: {
      ...base,
      ...(overrides?.pingHeartbeat ? { pingHeartbeat: overrides.pingHeartbeat } : {}),
      ...(overrides?.reportPipelineFailure
        ? { reportPipelineFailure: overrides.reportPipelineFailure }
        : {}),
    },
  };
}

describe('heartbeat worker — configuration et fail-open', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('URL absente, vide ou invalide → no-op sans appel réseau', async () => {
    expect(resolveWorkerHeartbeatUrl({})).toBeNull();
    expect(resolveWorkerHeartbeatUrl({ [OBSERVABILITY_WORKER_HEARTBEAT_URL_ENV]: '' })).toBeNull();
    expect(
      resolveWorkerHeartbeatUrl({ [OBSERVABILITY_WORKER_HEARTBEAT_URL_ENV]: '   ' }),
    ).toBeNull();
    expect(
      resolveWorkerHeartbeatUrl({ [OBSERVABILITY_WORKER_HEARTBEAT_URL_ENV]: 'not-a-url' }),
    ).toBeNull();
    expect(
      resolveWorkerHeartbeatUrl({
        [OBSERVABILITY_WORKER_HEARTBEAT_URL_ENV]: 'ftp://example.com/hb',
      }),
    ).toBeNull();

    const fetchImpl = vi.fn();
    const heartbeat = createWorkerHeartbeat({ url: null, fetchImpl: fetchImpl as never });
    expect(heartbeat.enabled).toBe(false);
    await expect(heartbeat.ping()).resolves.toBe('skipped');
    expect(fetchImpl).not.toHaveBeenCalled();

    const absent = createWorkerHeartbeat({
      url: resolveWorkerHeartbeatUrl({}),
      fetchImpl: fetchImpl as never,
    });
    expect(absent.enabled).toBe(false);
    await expect(absent.ping()).resolves.toBe('skipped');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('timeout configuré borné à 3 secondes maximum', () => {
    expect(WORKER_HEARTBEAT_TIMEOUT_MS).toBe(3000);
  });

  it('POST reçu par un serveur local, URL et jeton absents des logs', async () => {
    const server = await startStubServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('ok');
    });
    const consoleSpy = spyOnConsole();
    try {
      const url = `${server.url}${SECRET_URL_PATH}`;
      const heartbeat = createWorkerHeartbeat({ url });
      expect(heartbeat.enabled).toBe(true);

      await expect(heartbeat.ping()).resolves.toBe('sent');

      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]).toMatchObject({
        method: 'POST',
        url: SECRET_URL_PATH,
        userAgent: 'passness-worker/1',
      });
      const logs = consoleSpy.calls.join('\n');
      expect(logs).not.toContain('127.0.0.1');
      expect(logs).not.toContain(HEARTBEAT_TOKEN);
      expect(logs).not.toContain(SECRET_URL_PATH);
    } finally {
      consoleSpy.restore();
      await server.close();
    }
  });

  it('statut non 2xx avalé sans crash', async () => {
    const server = await startStubServer((_request, response) => {
      response.writeHead(500, { 'content-type': 'text/plain' });
      response.end('boom');
    });
    const consoleSpy = spyOnConsole();
    try {
      const heartbeat = createWorkerHeartbeat({ url: `${server.url}${SECRET_URL_PATH}` });
      await expect(heartbeat.ping()).resolves.toBe('failed');
      expect(server.requests).toHaveLength(1);
      expect(consoleSpy.calls.join('\n')).not.toContain(HEARTBEAT_TOKEN);
      expect(consoleSpy.calls.join('\n')).not.toContain('127.0.0.1');
    } finally {
      consoleSpy.restore();
      await server.close();
    }
  });

  it('timeout court sur serveur qui ne répond jamais : avalé sans crash', async () => {
    const server = await startStubServer(() => {
      // Ne répond jamais volontairement.
    });
    const consoleSpy = spyOnConsole();
    try {
      const heartbeat = createWorkerHeartbeat({
        url: `${server.url}${SECRET_URL_PATH}`,
        timeoutMs: 50,
      });
      const start = Date.now();
      await expect(heartbeat.ping()).resolves.toBe('failed');
      expect(Date.now() - start).toBeLessThan(2000);
      expect(server.requests).toHaveLength(1);
      expect(consoleSpy.calls.join('\n')).not.toContain(HEARTBEAT_TOKEN);
    } finally {
      consoleSpy.restore();
      await server.close();
    }
  });

  it('erreur réseau (fetch rejette avec URL/jeton dans le message) avalée sans log', async () => {
    const consoleSpy = spyOnConsole();
    try {
      const url = `https://uptime.example${SECRET_URL_PATH}`;
      const fetchImpl = vi.fn(async () => {
        throw new Error(`ECONNREFUSED ${url}`);
      });
      const heartbeat = createWorkerHeartbeat({ url, fetchImpl: fetchImpl as never });
      await expect(heartbeat.ping()).resolves.toBe('failed');
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      const logs = consoleSpy.calls.join('\n');
      expect(logs).not.toContain(HEARTBEAT_TOKEN);
      expect(logs).not.toContain('uptime.example');
      expect(logs).not.toContain(SECRET_URL_PATH);
    } finally {
      consoleSpy.restore();
    }
  });

  it('createWorkerDependenciesFromEnv câble OBSERVABILITY_WORKER_HEARTBEAT_URL', async () => {
    const server = await startStubServer((_request, response) => {
      response.writeHead(200);
      response.end('ok');
    });
    const consoleSpy = spyOnConsole();
    try {
      const runtime = await createWorkerDependenciesFromEnv({
        env: {
          DATABASE_URL: 'postgresql://user:pass@localhost:5432/testdb',
          R2_ACCOUNT_ID: 'abcdef123456',
          R2_ACCESS_KEY_ID: 'testaccesskey',
          R2_SECRET_ACCESS_KEY: 'testsecretkey',
          R2_BUCKET_NAME: 'test-bucket',
          RESEND_API_KEY: 're_testkey123',
          RESEND_FROM_EMAIL: 'noreply@example.com',
          RESEND_BOOKING_CONFIRMED_TEMPLATE_ID: 'tmpl_123456',
          [OBSERVABILITY_WORKER_HEARTBEAT_URL_ENV]: `${server.url}${SECRET_URL_PATH}`,
        },
      });

      expect(typeof runtime.dependencies.pingHeartbeat).toBe('function');
      await runtime.dependencies.pingHeartbeat?.();
      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]?.method).toBe('POST');

      const logs = consoleSpy.calls.join('\n');
      expect(logs).not.toContain(HEARTBEAT_TOKEN);
      expect(logs).not.toContain(SECRET_URL_PATH);
      await runtime.shutdown();
    } finally {
      consoleSpy.restore();
      await server.close();
    }
  });
});

describe('heartbeat worker — fin de cycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1 ping par cycle réussi, même si un pipeline échoue', async () => {
    const server = await startStubServer((_request, response) => {
      response.writeHead(200);
      response.end('ok');
    });
    const consoleSpy = spyOnConsole();
    try {
      const heartbeat = createWorkerHeartbeat({ url: `${server.url}${SECRET_URL_PATH}` });
      const { deps, logger } = createStubDeps({ pingHeartbeat: () => heartbeat.ping() });

      await runTransactionalDocumentsWorkerCycle(deps, { batchLimit: 5 });
      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]?.method).toBe('POST');

      const failing = createStubDeps({
        docPipeline: async () => {
          throw new Error('pipeline documents down');
        },
        pingHeartbeat: () => heartbeat.ping(),
      });
      const result = await runTransactionalDocumentsWorkerCycle(failing.deps, { batchLimit: 5 });
      expect(result.documents).toEqual({ kind: 'GLOBAL_FAILURE', failureCode: 'UNKNOWN_ERROR' });
      expect(server.requests).toHaveLength(2);

      const logs = `${logger.serialized()}\n${failing.logger.serialized()}\n${consoleSpy.calls.join('\n')}`;
      expect(logs).not.toContain(HEARTBEAT_TOKEN);
      expect(logs).not.toContain(SECRET_URL_PATH);
      expect(logs).not.toContain('127.0.0.1');
    } finally {
      consoleSpy.restore();
      await server.close();
    }
  });

  it('un heartbeat qui rejette ou lève n’altère pas le cycle', async () => {
    const { deps: rejectingDeps } = createStubDeps({
      pingHeartbeat: async () => {
        throw new Error('heartbeat down');
      },
    });
    const result = await runTransactionalDocumentsWorkerCycle(rejectingDeps, { batchLimit: 5 });
    expect(result.documents).toEqual(emptyDocResult);
    expect(result.emails).toEqual(emptyEmailResult);

    const { deps: throwingDeps } = createStubDeps({
      pingHeartbeat: () => {
        throw new Error('sync heartbeat failure');
      },
    });
    await expect(
      runTransactionalDocumentsWorkerCycle(throwingDeps, { batchLimit: 5 }),
    ).resolves.toBeDefined();
  });

  it('reportPipelineFailure reçoit uniquement des champs fermés et fail-open', async () => {
    const reports: unknown[] = [];
    const { deps } = createStubDeps({
      docPipeline: async () => {
        throw new Error('secret payload alice@example.com');
      },
      emailPipeline: async () => {
        throw new Error('email pipeline boom');
      },
      reportPipelineFailure: (report) => {
        reports.push(report);
      },
    });

    await runTransactionalDocumentsWorkerCycle(deps, { batchLimit: 5 });
    expect(reports).toEqual([
      { pipeline: 'documents', failureCode: 'UNKNOWN_ERROR' },
      { pipeline: 'emails', failureCode: 'UNKNOWN_ERROR' },
    ]);
    expect(JSON.stringify(reports)).not.toContain('alice');

    const { deps: throwingReporterDeps } = createStubDeps({
      docPipeline: async () => {
        throw new Error('boom');
      },
      reportPipelineFailure: () => {
        throw new Error('reporter down');
      },
    });
    await expect(
      runTransactionalDocumentsWorkerCycle(throwingReporterDeps, { batchLimit: 5 }),
    ).resolves.toBeDefined();
  });
});
