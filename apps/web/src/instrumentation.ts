/**
 * Instrumentation serveur Next.js : capture centralisée des exceptions
 * (route handlers, server actions, RSC) via le SDK Sentry compatible Better
 * Stack.
 *
 * Runtime Node uniquement. Sans `SENTRY_DSN`, `initServerObservability()` est
 * un no-op et aucun appel réseau n'est effectué. Toute erreur d'observabilité
 * est avalée : elle ne doit jamais modifier le démarrage ni la réponse métier.
 */

type RequestErrorContext = Readonly<{
  routerKind: 'Pages Router' | 'App Router';
  routePath: string;
  routeType: 'render' | 'route' | 'action' | 'proxy';
  renderSource?: 'react-server-components' | 'react-server-components-payload' | 'server-rendering';
  revalidateReason: 'on-demand' | 'stale' | undefined;
}>;

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  try {
    const { initServerObservability } = await import('./lib/observability/server');
    initServerObservability();
  } catch {
    // Fail-open : la capture d'observabilité ne bloque jamais le démarrage.
  }
}

export async function onRequestError(
  error: unknown,
  _request: Readonly<{ path: string; method: string; headers: NodeJS.Dict<string | string[]> }>,
  context: RequestErrorContext,
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  try {
    const { captureNextRequestError } = await import('./lib/observability/server');
    // Seule la route normalisée est transmise : jamais request (headers,
    // cookies, query string, corps).
    captureNextRequestError(error, context.routePath);
  } catch {
    // Fail-open : une erreur d'observabilité ne doit jamais remonter.
  }
}
