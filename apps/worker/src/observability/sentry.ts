/**
 * Capture des erreurs du worker via le SDK Sentry (compatible Better Stack).
 *
 * Le SDK n'est initialisé que si `SENTRY_DSN` est présent et valide. Sans DSN,
 * toutes les fonctions de ce module sont des no-op et aucun appel réseau n'est
 * effectué. L'observabilité est strictement best-effort : aucune de ses
 * fonctions ne lève vers l'appelant. Le DSN n'est jamais journalisé.
 */

import * as Sentry from '@sentry/node';
import { scrubSentryEvent, scrubText } from './scrub.js';
import type { WorkerFailureCode } from '../failure-codes.js';
import type { WorkerMechanismTag, WorkerPipelineTag } from './scrub.js';

export const WORKER_SENTRY_DSN_ENV = 'SENTRY_DSN';

export interface WorkerObservabilityConfig {
  readonly dsn: string;
  readonly release: string;
  readonly environment: string;
}

export interface WorkerObservabilityInitResult {
  readonly status: 'enabled' | 'disabled';
}

export interface WorkerObservabilityCaptureContext {
  readonly mechanism?: WorkerMechanismTag;
}

export interface WorkerPipelineFailureReport {
  readonly pipeline: WorkerPipelineTag;
  readonly failureCode: WorkerFailureCode;
}

type EnvRecord = Readonly<Record<string, string | undefined>>;

const DSN_PROJECT_PATTERN = /^\/\d{1,20}$/;
const DSN_KEY_PATTERN = /^\w+$/;
const ENVIRONMENT_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

let activeConfig: WorkerObservabilityConfig | null = null;

function parseDsn(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!url.username || !DSN_KEY_PATTERN.test(url.username)) return null;
  if (url.password && !DSN_KEY_PATTERN.test(url.password)) return null;
  if (!url.hostname) return null;
  if (url.search || url.hash) return null;
  if (!DSN_PROJECT_PATTERN.test(url.pathname)) return null;

  return trimmed;
}

function normalizeEnvironment(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const candidate = value.trim();
  return ENVIRONMENT_PATTERN.test(candidate) ? candidate : 'unknown';
}

/**
 * Résout la configuration active, ou `null` si la capture doit rester
 * totalement désactivée. Ne lève jamais et n'expose jamais le DSN hors de
 * l'objet de configuration.
 */
export function resolveWorkerObservabilityConfig(
  env: EnvRecord = process.env,
): WorkerObservabilityConfig | null {
  const dsn = parseDsn(env[WORKER_SENTRY_DSN_ENV]);
  if (!dsn) return null;

  return {
    dsn,
    release: 'unknown',
    environment: normalizeEnvironment(env.NODE_ENV),
  };
}

export function isWorkerObservabilityConfigured(env: EnvRecord = process.env): boolean {
  return resolveWorkerObservabilityConfig(env) !== null;
}

/**
 * Initialise le client Sentry du worker. Un DSN absent, vide ou invalide laisse
 * la capture désactivée sans erreur et sans appel réseau. Le DSN n'est jamais
 * journalisé.
 */
export function initWorkerObservability(
  env: EnvRecord = process.env,
): WorkerObservabilityInitResult {
  const config = resolveWorkerObservabilityConfig(env);
  if (!config) {
    activeConfig = null;
    return { status: 'disabled' };
  }

  if (
    activeConfig &&
    activeConfig.dsn === config.dsn &&
    activeConfig.release === config.release &&
    activeConfig.environment === config.environment
  ) {
    return { status: 'enabled' };
  }

  try {
    const client = Sentry.init({
      dsn: config.dsn,
      release: config.release,
      environment: config.environment,
      tracesSampleRate: 0,
      sendDefaultPii: false,
      defaultIntegrations: false,
      integrations: [],
      skipOpenTelemetrySetup: true,
      maxBreadcrumbs: 0,
      debug: false,
      beforeBreadcrumb: () => null,
      beforeSend: (event) => scrubSentryEvent(event, config) as unknown as typeof event,
    });
    if (!client) {
      activeConfig = null;
      return { status: 'disabled' };
    }
    activeConfig = config;
    return { status: 'enabled' };
  } catch {
    activeConfig = null;
    return { status: 'disabled' };
  }
}

function normalizeCapturedError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (typeof error === 'string') {
    const safe = new Error(scrubText(error));
    safe.name = 'NonErrorRejection';
    return safe;
  }
  const safe = new Error('Non-Error value');
  safe.name = 'NonErrorValue';
  return safe;
}

/**
 * Signale une exception brute (uncaughtException / unhandledRejection). Le
 * scrub `beforeSend` reconstruit l'événement depuis la whitelist fermée : le
 * message et la pile applicative sont conservés, les PII/secrets caviardés.
 */
export function captureWorkerException(
  error: unknown,
  context: WorkerObservabilityCaptureContext = {},
): void {
  if (!activeConfig) return;
  try {
    Sentry.captureException(
      normalizeCapturedError(error),
      context.mechanism ? { tags: { mechanism: context.mechanism } } : undefined,
    );
  } catch {
    // Best-effort : l'observabilité ne doit jamais altérer le worker.
  }
}

/**
 * Signale un échec global de pipeline avec des champs fermés uniquement
 * (pipeline, failureCode). Aucun message brut, payload ou objet métier n'est
 * transmis au SDK.
 */
export function captureWorkerPipelineFailure(report: WorkerPipelineFailureReport): void {
  if (!activeConfig) return;
  try {
    Sentry.captureMessage('Worker pipeline failed', {
      level: 'error',
      tags: { pipeline: report.pipeline, failure_code: report.failureCode },
    });
  } catch {
    // Best-effort.
  }
}

export async function flushWorkerObservability(timeoutMs = 2000): Promise<boolean> {
  if (!activeConfig) return true;
  try {
    return await Sentry.flush(timeoutMs);
  } catch {
    return false;
  }
}
