import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CRON_PATHS, resolveCronTargetUrl, runScheduledJobs } from './index.mjs';

test('normalise une URL HTTPS publique sans query ni slash final', () => {
  assert.equal(
    resolveCronTargetUrl('https://passness.com/base/?ignored=true#fragment'),
    'https://passness.com/base',
  );
});

test('refuse une URL locale ou non HTTPS', () => {
  assert.throws(() => resolveCronTargetUrl('http://localhost:3000'));
  assert.throws(() => resolveCronTargetUrl('https://127.0.0.1'));
  assert.throws(() => resolveCronTargetUrl('http://production.example'));
});

test('refuse une cible ou un secret absent', async () => {
  await assert.rejects(() =>
    runScheduledJobs({ CRON_SECRET: 'secret' }, async () => new Response()),
  );
  await assert.rejects(() =>
    runScheduledJobs(
      { CRON_TARGET_URL: 'https://production.example', CRON_SECRET: '' },
      async () => new Response(),
    ),
  );
});

test('appelle les quatre routes séquentiellement avec le secret partagé', async () => {
  const calls = [];
  const logs = [];
  const results = await runScheduledJobs(
    { CRON_TARGET_URL: 'https://production.example/', CRON_SECRET: 'test-secret' },
    async (url, init) => {
      calls.push({ url, init });
      return new Response(null, { status: 200 });
    },
    { info: (_event, result) => logs.push(result), error: () => assert.fail('unexpected error') },
  );

  assert.deepEqual(
    calls.map((call) => call.url),
    CRON_PATHS.map((path) => `https://production.example${path}`),
  );
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-secret');
  assert.equal(calls[0].init.headers['User-Agent'], 'passness-production-cron/1');
  assert.deepEqual(
    results,
    CRON_PATHS.map((path) => ({ path, status: 200, ok: true })),
  );
  assert.equal(logs.length, CRON_PATHS.length);
});

test('appelle toutes les routes et échoue si une route répond en erreur', async () => {
  const calls = [];
  const logs = [];
  await assert.rejects(
    () =>
      runScheduledJobs(
        { CRON_TARGET_URL: 'https://production.example', CRON_SECRET: 'test-secret' },
        async (url) => {
          calls.push(url);
          return new Response(null, { status: url.endsWith(CRON_PATHS[1]) ? 500 : 200 });
        },
        { info: () => {}, error: (_event, result) => logs.push(result) },
      ),
    /route cron production a échoué/,
  );
  assert.equal(calls.length, CRON_PATHS.length);
  assert.equal(logs.length, 1);
});

// ─────────────────────────────────────────────────────────────────────────────
// Heartbeat de liveness (HEARTBEAT_URL)
// ─────────────────────────────────────────────────────────────────────────────

const HEARTBEAT_URL = 'https://uptime.example/api/v1/heartbeat/hb_secret_token_123456';

function createCaptureLogger() {
  const logs = [];
  return {
    logs,
    logger: {
      info: (...args) => logs.push(args),
      error: (...args) => logs.push(args),
    },
  };
}

test('4×200 avec HEARTBEAT_URL → 1 seul ping POST après les 4 routes, aucun secret loggé', async () => {
  const calls = [];
  const { logs, logger } = createCaptureLogger();
  const results = await runScheduledJobs(
    {
      CRON_TARGET_URL: 'https://production.example',
      CRON_SECRET: 'test-secret',
      HEARTBEAT_URL,
    },
    async (url, init) => {
      calls.push({ url, method: init?.method ?? 'GET' });
      return new Response(null, { status: 200 });
    },
    logger,
  );

  assert.deepEqual(
    calls.map((call) => call.url),
    [...CRON_PATHS.map((path) => `https://production.example${path}`), HEARTBEAT_URL],
  );
  assert.equal(calls.at(-1).method, 'POST');
  assert.equal(results.length, CRON_PATHS.length);
  assert.equal(logs.length, CRON_PATHS.length);

  const serializedLogs = JSON.stringify(logs);
  assert.ok(!serializedLogs.includes(HEARTBEAT_URL));
  assert.ok(!serializedLogs.includes('hb_secret_token_123456'));
  assert.ok(!serializedLogs.includes('uptime.example'));
});

test('1 route en échec → 0 ping heartbeat', async () => {
  const calls = [];
  const { logs, logger } = createCaptureLogger();
  await assert.rejects(
    () =>
      runScheduledJobs(
        {
          CRON_TARGET_URL: 'https://production.example',
          CRON_SECRET: 'test-secret',
          HEARTBEAT_URL,
        },
        async (url) => {
          calls.push(url);
          return new Response(null, { status: url.endsWith(CRON_PATHS[2]) ? 503 : 200 });
        },
        logger,
      ),
    /route cron production a échoué/,
  );

  assert.equal(calls.length, CRON_PATHS.length);
  assert.ok(!calls.includes(HEARTBEAT_URL));
  assert.equal(logs.length, CRON_PATHS.length);
  assert.ok(!JSON.stringify(logs).includes(HEARTBEAT_URL));
});

test('erreur réseau du heartbeat avalée, URL et erreur absentes des logs', async () => {
  const calls = [];
  const { logs, logger } = createCaptureLogger();
  const results = await runScheduledJobs(
    {
      CRON_TARGET_URL: 'https://production.example',
      CRON_SECRET: 'test-secret',
      HEARTBEAT_URL,
    },
    async (url) => {
      calls.push(url);
      if (url === HEARTBEAT_URL) {
        throw new Error(`heartbeat network down ${HEARTBEAT_URL}`);
      }
      return new Response(null, { status: 200 });
    },
    logger,
  );

  assert.equal(results.length, CRON_PATHS.length);
  assert.equal(calls.length, CRON_PATHS.length + 1);
  assert.equal(logs.length, CRON_PATHS.length);
  const serializedLogs = JSON.stringify(logs);
  assert.ok(!serializedLogs.includes(HEARTBEAT_URL));
  assert.ok(!serializedLogs.includes('heartbeat network down'));
  assert.ok(!serializedLogs.includes('hb_secret_token_123456'));
});

test('réponse non 2xx du heartbeat avalée sans crash', async () => {
  const { logger, logs } = createCaptureLogger();
  const results = await runScheduledJobs(
    {
      CRON_TARGET_URL: 'https://production.example',
      CRON_SECRET: 'test-secret',
      HEARTBEAT_URL,
    },
    async (url) => new Response(null, { status: url === HEARTBEAT_URL ? 500 : 200 }),
    logger,
  );
  assert.equal(results.length, CRON_PATHS.length);
  assert.equal(logs.length, CRON_PATHS.length);
  assert.ok(!JSON.stringify(logs).includes(HEARTBEAT_URL));
});

test('HEARTBEAT_URL absente ou vide/invalide → no-op sans ping', async () => {
  for (const heartbeatUrl of [undefined, '', '   ', 'not-a-url', 'http://uptime.example/hb']) {
    const calls = [];
    await runScheduledJobs(
      {
        CRON_TARGET_URL: 'https://production.example',
        CRON_SECRET: 'test-secret',
        ...(heartbeatUrl === undefined ? {} : { HEARTBEAT_URL: heartbeatUrl }),
      },
      async (url) => {
        calls.push(url);
        return new Response(null, { status: 200 });
      },
      { info: () => {}, error: () => {} },
    );
    assert.equal(calls.length, CRON_PATHS.length);
    assert.deepEqual(
      calls,
      CRON_PATHS.map((path) => `https://production.example${path}`),
    );
  }
});
