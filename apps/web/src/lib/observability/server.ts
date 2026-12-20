/**
 * Capture serveur des exceptions via le SDK Sentry (compatible Better Stack).
 *
 * Le SDK n'est initialisé que si `SENTRY_DSN` est présent et valide. Sans DSN,
 * toutes les fonctions de ce module sont des no-op et aucun appel réseau n'est
 * effectué. L'observabilité est strictement best-effort : aucune de ses
 * fonctions ne lève vers l'appelant. Le DSN n'est jamais journalisé.
 */

import * as Sentry from '@sentry/nextjs';
import { resolveObservabilityConfig, type ObservabilityConfig } from './config';
import { normalizeRoute, scrubSentryEvent } from './scrub';

export const OBSERVABILITY_PROBE_MESSAGE = 'Passness observability synthetic probe';
export const OBSERVABILITY_PROBE_ROUTE = 'observability-probe';

type EnvRecord = Readonly<Record<string, string | undefined>>;

let activeConfig: ObservabilityConfig | null = null;
let initializationAttempted = false;

export interface ObservabilityInitResult {
  readonly status: 'enabled' | 'disabled';
}

/**
 * Initialise le client Sentry serveur une seule fois par processus. Un DSN
 * absent, vide ou invalide laisse la capture désactivée sans erreur.
 */
export function initServerObservability(env: EnvRecord = process.env): ObservabilityInitResult {
  if (initializationAttempted) {
    return { status: activeConfig ? 'enabled' : 'disabled' };
  }
  initializationAttempted = true;

  const config = resolveObservabilityConfig(env);
  if (!config) return { status: 'disabled' };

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

/**
 * Signale une exception serveur (route handler, server action, RSC) avec la
 * seule route normalisée comme contexte. Le scrub s'applique de toute façon
 * dans `beforeSend`.
 */
export function captureServerException(error: unknown, route?: string): void {
  if (!activeConfig) return;
  try {
    Sentry.withScope((scope) => {
      if (typeof route === 'string' && route.trim()) {
        scope.setTag('route', normalizeRoute(route));
      }
      Sentry.captureException(error);
    });
  } catch {
    // Best-effort : l'observabilité ne doit jamais altérer la réponse métier.
  }
}

/**
 * Hook `onRequestError` de Next.js : ne transmet jamais `request` (headers,
 * cookies, query string, corps) au SDK ; seule la route normalisée est gardée.
 */
export function captureNextRequestError(error: unknown, routePath?: string): void {
  captureServerException(error, routePath);
}

export async function flushObservability(timeoutMs = 2000): Promise<boolean> {
  if (!activeConfig) return true;
  try {
    return await Sentry.flush(timeoutMs);
  } catch {
    return false;
  }
}

/**
 * Sonde synthétique non sensible : envoie un unique événement de test via le
 * même reporter scrubbé. Ne retourne jamais que `sent` ou `disabled` et
 * n'expose jamais le DSN.
 */
export async function sendObservabilityProbe(
  env: EnvRecord = process.env,
): Promise<'sent' | 'disabled'> {
  const initialization = initServerObservability(env);
  if (initialization.status !== 'enabled') return 'disabled';

  try {
    const eventId = Sentry.captureMessage(OBSERVABILITY_PROBE_MESSAGE, {
      level: 'info',
      tags: { route: OBSERVABILITY_PROBE_ROUTE },
    });
    if (!eventId) return 'disabled';
    await flushObservability(2000);
    return 'sent';
  } catch {
    return 'disabled';
  }
}
