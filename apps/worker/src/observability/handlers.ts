/**
 * Handlers de dernier recours du worker : `uncaughtException` et
 * `unhandledRejection`.
 *
 * Chaque erreur est transmise au reporter Sentry scrubbé, puis un message
 * générique (sans message brut, stack ni PII) est journalisé, les événements
 * sont flushés avec un délai borné, puis le processus s'arrête en code 1 pour
 * laisser Docker le redémarrer. Toute défaillance d'observabilité est avalée.
 */

import { captureWorkerException, flushWorkerObservability } from './sentry.js';
import type { WorkerMechanismTag } from './scrub.js';

export interface ProcessErrorEmitter {
  on(event: 'uncaughtException', listener: (error: unknown) => void): void;
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
  removeListener(event: 'uncaughtException', listener: (error: unknown) => void): void;
  removeListener(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
}

const processErrorEmitter: ProcessErrorEmitter = {
  on(event, listener) {
    if (event === 'uncaughtException') {
      process.on('uncaughtException', listener as (error: Error) => void);
    } else {
      process.on('unhandledRejection', listener);
    }
  },
  removeListener(event, listener) {
    if (event === 'uncaughtException') {
      process.removeListener('uncaughtException', listener as (error: Error) => void);
    } else {
      process.removeListener('unhandledRejection', listener);
    }
  },
};

export interface ProcessErrorHandlerOptions {
  readonly emitter?: ProcessErrorEmitter;
  readonly capture?: (error: unknown, mechanism: WorkerMechanismTag) => void;
  readonly flush?: (timeoutMs?: number) => Promise<boolean>;
  readonly exit?: (code: number) => void;
  readonly reportFatal?: (message: string) => void;
  readonly flushTimeoutMs?: number;
}

const FATAL_MESSAGES: Record<WorkerMechanismTag, string> = {
  uncaughtException: 'Worker: uncaughtException — arrêt du processus.',
  unhandledRejection: 'Worker: unhandledRejection — arrêt du processus.',
};

/**
 * Traite une erreur fatale : capture scrubbée, log générique, flush borné,
 * puis sortie code 1. Ne lève jamais.
 */
export async function handleProcessError(
  error: unknown,
  mechanism: WorkerMechanismTag,
  options: ProcessErrorHandlerOptions = {},
): Promise<void> {
  const capture =
    options.capture ??
    ((capturedError: unknown, mechanism: WorkerMechanismTag) =>
      captureWorkerException(capturedError, { mechanism }));
  const flush = options.flush ?? flushWorkerObservability;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const reportFatal = options.reportFatal ?? ((message: string) => console.error(message));
  const flushTimeoutMs = options.flushTimeoutMs ?? 2000;

  try {
    capture(error, mechanism);
  } catch {
    // Best-effort.
  }
  try {
    reportFatal(FATAL_MESSAGES[mechanism]);
  } catch {
    // Best-effort.
  }
  try {
    await flush(flushTimeoutMs);
  } catch {
    // Best-effort.
  }
  try {
    exit(1);
  } catch {
    // Best-effort.
  }
}

/**
 * Installe les handlers `uncaughtException` / `unhandledRejection`.
 * Retourne une fonction de désinstallation idempotente.
 */
export function installProcessErrorHandlers(options: ProcessErrorHandlerOptions = {}): () => void {
  const emitter = options.emitter ?? processErrorEmitter;

  const onUncaughtException = (error: unknown): void => {
    void handleProcessError(error, 'uncaughtException', options);
  };
  const onUnhandledRejection = (reason: unknown): void => {
    void handleProcessError(reason, 'unhandledRejection', options);
  };

  emitter.on('uncaughtException', onUncaughtException);
  emitter.on('unhandledRejection', onUnhandledRejection);

  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    emitter.removeListener('uncaughtException', onUncaughtException);
    emitter.removeListener('unhandledRejection', onUnhandledRejection);
  };
}
