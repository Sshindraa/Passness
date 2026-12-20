/**
 * Configuration serveur de la capture centralisée des exceptions (SDK Sentry
 * compatible Better Stack).
 *
 * `SENTRY_DSN` est la seule variable d'activation. Absente, vide ou invalide,
 * l'observabilité reste désactivée (fail-open) : aucun SDK n'est initialisé et
 * aucun appel réseau n'est effectué. Le DSN n'est jamais journalisé.
 */

export const OBSERVABILITY_DSN_ENV = 'SENTRY_DSN';

export interface ObservabilityConfig {
  readonly dsn: string;
  readonly release: string;
  readonly environment: string;
  readonly runtime: 'nodejs';
}

type EnvRecord = Readonly<Record<string, string | undefined>>;

const DSN_PROJECT_PATTERN = /^\/\d{1,20}$/;
const DSN_KEY_PATTERN = /^\w+$/;
const RELEASE_PATTERN = /^[0-9a-f]{7,64}$/;
const ENVIRONMENT_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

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

function normalizeRelease(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const candidate = value.trim().toLowerCase();
  return RELEASE_PATTERN.test(candidate) ? candidate : 'unknown';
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
export function resolveObservabilityConfig(
  env: EnvRecord = process.env,
): ObservabilityConfig | null {
  const dsn = parseDsn(env[OBSERVABILITY_DSN_ENV]);
  if (!dsn) return null;

  return {
    dsn,
    release: normalizeRelease(env.VERCEL_GIT_COMMIT_SHA),
    environment: normalizeEnvironment(env.VERCEL_ENV?.trim() || env.NODE_ENV),
    runtime: 'nodejs',
  };
}

export function isObservabilityConfigured(env: EnvRecord = process.env): boolean {
  return resolveObservabilityConfig(env) !== null;
}
