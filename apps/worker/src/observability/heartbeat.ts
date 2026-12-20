/**
 * Heartbeat de liveness du worker vers Better Stack.
 *
 * `OBSERVABILITY_WORKER_HEARTBEAT_URL` est optionnelle : absente, vide ou
 * invalide, `ping()` est un no-op sans appel réseau. Quand elle est définie,
 * un POST est émis à la fin de chaque cycle, avec un timeout court (≤ 3 s).
 * Toute erreur réseau, timeout ou statut non 2xx est avalé : le heartbeat est
 * strictement fail-open et ne journalise jamais l'URL ni son jeton.
 */

export const OBSERVABILITY_WORKER_HEARTBEAT_URL_ENV = 'OBSERVABILITY_WORKER_HEARTBEAT_URL';
export const WORKER_HEARTBEAT_TIMEOUT_MS = 3000;
const USER_AGENT = 'passness-worker/1';

export type WorkerHeartbeatStatus = 'sent' | 'failed' | 'skipped';

export interface WorkerHeartbeat {
  readonly enabled: boolean;
  ping(): Promise<WorkerHeartbeatStatus>;
}

type EnvRecord = Readonly<Record<string, string | undefined>>;

function parseHeartbeatUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function resolveWorkerHeartbeatUrl(env: EnvRecord = process.env): string | null {
  return parseHeartbeatUrl(env[OBSERVABILITY_WORKER_HEARTBEAT_URL_ENV]);
}

export interface CreateWorkerHeartbeatOptions {
  readonly url?: string | null;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export function createWorkerHeartbeat(options: CreateWorkerHeartbeatOptions = {}): WorkerHeartbeat {
  const url = parseHeartbeatUrl(options.url);
  const requestedTimeout = options.timeoutMs ?? WORKER_HEARTBEAT_TIMEOUT_MS;
  const safeTimeout = Number.isFinite(requestedTimeout)
    ? Math.min(Math.max(1, Math.floor(requestedTimeout)), WORKER_HEARTBEAT_TIMEOUT_MS)
    : WORKER_HEARTBEAT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    enabled: url !== null,
    async ping(): Promise<WorkerHeartbeatStatus> {
      if (!url) return 'skipped';

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), safeTimeout);
      try {
        const response = await fetchImpl(url, {
          method: 'POST',
          headers: { 'User-Agent': USER_AGENT },
          signal: controller.signal,
        });
        return response && response.ok === true ? 'sent' : 'failed';
      } catch {
        return 'failed';
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
