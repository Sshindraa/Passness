/**
 * Scrub strict et whitelist des événements d'observabilité du worker.
 *
 * Toute donnée transmise au récepteur centralisé passe par `scrubSentryEvent`.
 * Le résultat est reconstruit depuis une whitelist fermée : type d'erreur,
 * message nettoyé, pile applicative, release, environnement, timestamp et tags
 * fermés (`component`, `runtime`, `pipeline`, `failure_code`, `mechanism`).
 * Tout le reste (`user`, `request`, `extra`, `breadcrumbs`, `contexts`,
 * `cookies`, `headers`, `data`, etc.) est supprimé, et les PII/secrets connus
 * dans les chaînes libres sont caviardés.
 */

import { WORKER_FAILURE_CODES } from '../failure-codes.js';
import type { WorkerFailureCode } from '../failure-codes.js';

export interface ObservabilityScrubSettings {
  readonly release: string;
  readonly environment: string;
}

export type ObservabilityLevel = 'fatal' | 'error' | 'warning' | 'log' | 'info' | 'debug';

export type WorkerPipelineTag = 'documents' | 'emails' | 'finalizer' | 'notifications';
export type WorkerMechanismTag = 'uncaughtException' | 'unhandledRejection';

export interface SanitizedWorkerTags {
  readonly component: 'worker';
  readonly runtime: 'nodejs';
  readonly pipeline?: WorkerPipelineTag;
  readonly failure_code?: WorkerFailureCode;
  readonly mechanism?: WorkerMechanismTag;
}

export interface SanitizedStackFrame {
  readonly filename: string;
  readonly function?: string;
  readonly lineno?: number;
  readonly colno?: number;
  readonly in_app?: true;
}

export interface SanitizedExceptionValue {
  readonly type: string;
  readonly value: string;
  readonly stacktrace?: { readonly frames: readonly SanitizedStackFrame[] };
}

export interface SanitizedSentryEvent {
  readonly event_id?: string;
  readonly timestamp: number;
  readonly platform: 'node';
  readonly level: ObservabilityLevel;
  readonly release: string;
  readonly environment: string;
  readonly tags: SanitizedWorkerTags;
  readonly exception?: { readonly values: readonly SanitizedExceptionValue[] };
  readonly logentry?: { readonly message: string };
  readonly message?: string;
}

const MAX_TEXT_LENGTH = 2048;
const MAX_FILENAME_LENGTH = 200;
const MAX_FRAMES = 25;
const MAX_EXCEPTION_VALUES = 5;
const REDACTED = '[redacted]';

const RELEASE_PATTERN = /^[0-9a-f]{7,64}$/;
const ENVIRONMENT_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const EVENT_ID_PATTERN = /^[0-9a-f]{32}$/i;
const ERROR_TYPE_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$.<>\[\] ]{0,63}$/;
const LEVELS: ReadonlySet<string> = new Set(['fatal', 'error', 'warning', 'log', 'info', 'debug']);
const PIPELINES: ReadonlySet<string> = new Set([
  'documents',
  'emails',
  'finalizer',
  'notifications',
]);
const MECHANISMS: ReadonlySet<string> = new Set(['uncaughtException', 'unhandledRejection']);
const FAILURE_CODES: ReadonlySet<string> = new Set(WORKER_FAILURE_CODES);

// URLs : on garde origine + chemin, sans credentials, query string ni fragment.
// Les segments de chemin ressemblant à des jetons sont caviardés (ex. URL de
// heartbeat Better Stack `.../heartbeat/<token>`).
const URL_PATTERN = /https?:\/\/[^\s"'<>]+/gi;
// En-têtes d'autorisation libres : schéma + jeton caviardés.
const AUTHORIZATION_PATTERN =
  /\b(authorization|proxy-authorization)\b\s*[:=]\s*(?:(?:Bearer|Basic|Digest)\s+[^\s,;]+|[^\s,;]+)/gi;
// Cookies libres : paires nom=valeur caviardées.
const COOKIE_PATTERN =
  /\b(cookie|set-cookie)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)(?:\s*;\s*[^\s,;]+)*/gi;
// Affectations sensibles libres : token=..., signature=..., password=...
const SECRET_ASSIGNMENT_PATTERN =
  /\b(token|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|apikey|secret|password|passwd|pwd|signature|sig|x-amz-signature|x-amz-credential|x-amz-security-token|session(?:id)?|csrf)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;
// Identifiants métier libres : bookingId=..., userId=..., order_id: ...
const ID_ASSIGNMENT_PATTERN =
  /\b((?:booking|draft|payment|user|organization|customer|order|outbox|document|notification|refund|session|account)[_-]?id)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g;
const KNOWN_TOKEN_PATTERN =
  /\b(?:(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}|re_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})\b/g;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g;
const IBAN_PATTERN = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/gi;
const INTERNATIONAL_PHONE_PATTERN =
  /(?<![\w])(?:\+\d{1,3}[\s.-]?(?:\(?\d{1,4}\)?[\s.-]?){1,}\d{2,4}|\+\d{8,15})(?![\w])/g;
const NATIONAL_PHONE_PATTERN = /(?<![A-Za-z0-9])(?:\(?\d{2,4}\)?[\s.-]){2,}\d{2,4}(?![A-Za-z0-9])/g;
const COMPACT_FR_PHONE_PATTERN = /(?<![\d])0\d(?:[\s.-]?\d{2}){4}(?![\d])/g;
const LABELED_NAME_PATTERN =
  /(?<![.\w])(full[_-]?name|first[_-]?name|last[_-]?name|display[_-]?name|name|nom|pr[ée]nom)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\n,;]+)/gi;
const LONG_TOKEN_PATTERN = /(?<![A-Za-z0-9_+/=-])[A-Za-z0-9_+/=-]{32,}(?![A-Za-z0-9_+/=-])/g;

const UUID_SEGMENT_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROUTE_PLACEHOLDER_PATTERN = /^\[\[?\.{0,3}[A-Za-z0-9_-]+\]?\]$/;
const STACK_PATH_PATTERN = /^[A-Za-z0-9_./\-[\]]+$/;
const APP_PATH_MARKERS = ['apps/', 'packages/', 'src/', 'dist/'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function looksLikeIban(candidate: string): boolean {
  const compact = candidate.replace(/\s+/g, '');
  if (compact.length < 15 || compact.length > 34) return false;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/i.test(compact)) return false;
  return compact.replace(/\D/g, '').length >= 6;
}

function looksLikePhone(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:$|[T\s])/.test(trimmed)) return false;
  if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

function sanitizeUrlPath(pathname: string): string {
  const segments = pathname.split('/');
  const sanitized = segments.map((segment) => {
    if (!segment) return '';
    if (UUID_SEGMENT_PATTERN.test(segment)) return '[id]';
    if (/^\d+$/.test(segment)) return '[id]';
    if (segment.length >= 12 && /[A-Za-z]/.test(segment) && /\d/.test(segment)) {
      return '[redacted]';
    }
    return segment;
  });
  return sanitized.join('/');
}

function scrubUrl(match: string): string {
  try {
    const url = new URL(match);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '[redacted-url]';
    const path = url.pathname === '/' ? '' : sanitizeUrlPath(url.pathname);
    // `url.host` exclut déjà username/password ; query et fragment sont abandonnés.
    return `${url.protocol}//${url.host}${path}`;
  } catch {
    return '[redacted-url]';
  }
}

/**
 * Caviarde les PII et secrets connus d'une chaîne libre (message d'erreur,
 * nom de fonction, fragment de pile, tag).
 */
export function scrubText(value: unknown): string {
  if (typeof value !== 'string') return '';
  let text = value.replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
  if (text.length > MAX_TEXT_LENGTH * 4) text = text.slice(0, MAX_TEXT_LENGTH * 4);

  text = text.replace(URL_PATTERN, scrubUrl);
  text = text.replace(
    AUTHORIZATION_PATTERN,
    (_match: string, name: string) => `${name}=${REDACTED}`,
  );
  text = text.replace(COOKIE_PATTERN, (_match: string, name: string) => `${name}=${REDACTED}`);
  text = text.replace(
    SECRET_ASSIGNMENT_PATTERN,
    (_match: string, name: string) => `${name}=${REDACTED}`,
  );
  text = text.replace(
    ID_ASSIGNMENT_PATTERN,
    (_match: string, name: string) => `${name}=[redacted-id]`,
  );
  text = text.replace(BEARER_PATTERN, `Bearer ${REDACTED}`);
  text = text.replace(JWT_PATTERN, '[redacted-token]');
  text = text.replace(KNOWN_TOKEN_PATTERN, '[redacted-token]');
  text = text.replace(EMAIL_PATTERN, '[redacted-email]');
  text = text.replace(IBAN_PATTERN, (candidate: string) =>
    looksLikeIban(candidate) ? '[redacted-iban]' : candidate,
  );
  text = text.replace(INTERNATIONAL_PHONE_PATTERN, (candidate: string) =>
    looksLikePhone(candidate) ? '[redacted-phone]' : candidate,
  );
  text = text.replace(NATIONAL_PHONE_PATTERN, (candidate: string) =>
    looksLikePhone(candidate) ? '[redacted-phone]' : candidate,
  );
  text = text.replace(COMPACT_FR_PHONE_PATTERN, (candidate: string) =>
    looksLikePhone(candidate) ? '[redacted-phone]' : candidate,
  );
  text = text.replace(
    LABELED_NAME_PATTERN,
    (_match: string, label: string) => `${label}=[redacted-name]`,
  );
  text = text.replace(LONG_TOKEN_PATTERN, (candidate: string) =>
    /\d/.test(candidate) ? '[redacted-token]' : candidate,
  );

  return text.length > MAX_TEXT_LENGTH ? text.slice(0, MAX_TEXT_LENGTH) : text;
}

/**
 * Normalise une route : pas de query string, pas de fragment, pas d'origine,
 * segments dynamiques remplacés par `[id]`, caractères hors whitelist remplacés.
 */
export function normalizeRoute(route: unknown): string {
  if (typeof route !== 'string') return 'unknown';
  let value = route.trim();
  if (!value) return 'unknown';

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      return 'unknown';
    }
  }

  const withoutQuery = value.split(/[?#]/, 1)[0] ?? '';
  if (!withoutQuery) return 'unknown';

  const withLeadingSlash = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
  const segments = withLeadingSlash
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .split('/');

  const normalized = segments.map((segment) => {
    if (!segment) return '';
    if (ROUTE_PLACEHOLDER_PATTERN.test(segment)) return segment;
    if (UUID_SEGMENT_PATTERN.test(segment)) return '[id]';
    if (/^\d+$/.test(segment)) return '[id]';

    const scrubbed = scrubText(segment);
    if (scrubbed.length >= 12 && /^[A-Za-z0-9_-]+$/.test(scrubbed) && /\d/.test(scrubbed)) {
      return '[id]';
    }
    return scrubbed.replace(/[^A-Za-z0-9_./[\]~()-]/g, '_');
  });

  let result = normalized.join('/');
  if (!result.startsWith('/')) result = `/${result}`;
  if (result.length > 200) result = result.slice(0, 200);
  return result || 'unknown';
}

export function normalizeErrorType(value: unknown): string {
  const raw = typeof value === 'string' ? value : value instanceof Error ? value.name : 'Error';
  const trimmed = raw.trim();
  return ERROR_TYPE_PATTERN.test(trimmed) ? trimmed : 'Error';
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

function normalizeLevel(value: unknown): ObservabilityLevel {
  return typeof value === 'string' && LEVELS.has(value) ? (value as ObservabilityLevel) : 'error';
}

function normalizeTimestamp(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const seconds = value > 1e12 ? value / 1000 : value;
    return Math.round(seconds * 1000) / 1000;
  }
  if (typeof value === 'string') {
    const milliseconds = Date.parse(value);
    if (Number.isFinite(milliseconds) && milliseconds > 0) {
      return Math.round((milliseconds / 1000) * 1000) / 1000;
    }
  }
  return Math.floor(Date.now() / 1000);
}

function normalizeStackFilename(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw
    .trim()
    .replace(/^file:\/\//i, '')
    .replace(/\\/g, '/');
  if (!value) return null;
  if (value.includes('node_modules/')) return null;
  if (/^(?:node:|internal\/|\[internal\]|<anonymous>)/i.test(value)) return null;

  let relative: string | null = null;
  for (const marker of APP_PATH_MARKERS) {
    const index = value.indexOf(marker);
    if (index !== -1) {
      relative = value.slice(index);
      break;
    }
  }
  if (!relative) return null;

  if (!STACK_PATH_PATTERN.test(relative)) {
    relative = scrubText(relative).replace(/[^A-Za-z0-9_./\-[\]]/g, '_');
    if (!relative) return null;
  }
  if (relative.length > MAX_FILENAME_LENGTH) {
    relative = relative.slice(relative.length - MAX_FILENAME_LENGTH);
  }
  return relative || null;
}

function normalizeFunctionName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = scrubText(raw).trim();
  if (!cleaned) return undefined;
  const restricted = cleaned.replace(/[^A-Za-z0-9_$.<>\- ]/g, '_').slice(0, 120);
  return restricted || undefined;
}

function sanitizeFrame(frame: unknown): SanitizedStackFrame | null {
  if (!isRecord(frame)) return null;
  const filename = normalizeStackFilename(frame.filename ?? frame.abs_path);
  if (!filename) return null;

  const result: {
    filename: string;
    function?: string;
    lineno?: number;
    colno?: number;
    in_app?: true;
  } = { filename };

  const functionName = normalizeFunctionName(frame.function ?? frame.functionName);
  if (functionName !== undefined) result.function = functionName;
  if (typeof frame.lineno === 'number' && Number.isSafeInteger(frame.lineno) && frame.lineno > 0) {
    result.lineno = frame.lineno;
  }
  if (typeof frame.colno === 'number' && Number.isSafeInteger(frame.colno) && frame.colno > 0) {
    result.colno = frame.colno;
  }
  result.in_app = true;
  return result;
}

function sanitizeExceptionValue(value: unknown): SanitizedExceptionValue | null {
  if (!isRecord(value)) return null;

  const result: {
    type: string;
    value: string;
    stacktrace?: { frames: SanitizedStackFrame[] };
  } = {
    type: normalizeErrorType(value.type),
    value: scrubText(typeof value.value === 'string' ? value.value : ''),
  };

  const stacktrace = value.stacktrace;
  if (isRecord(stacktrace) && Array.isArray(stacktrace.frames)) {
    const frames = stacktrace.frames
      .map(sanitizeFrame)
      .filter((frame): frame is SanitizedStackFrame => frame !== null)
      .slice(-MAX_FRAMES);
    if (frames.length > 0) result.stacktrace = { frames };
  }

  return result;
}

function buildTags(raw: unknown): SanitizedWorkerTags {
  const source = isRecord(raw) ? raw : {};
  const result: {
    component: 'worker';
    runtime: 'nodejs';
    pipeline?: WorkerPipelineTag;
    failure_code?: WorkerFailureCode;
    mechanism?: WorkerMechanismTag;
  } = { component: 'worker', runtime: 'nodejs' };

  if (typeof source.pipeline === 'string' && PIPELINES.has(source.pipeline)) {
    result.pipeline = source.pipeline as WorkerPipelineTag;
  }
  if (typeof source.failure_code === 'string' && FAILURE_CODES.has(source.failure_code)) {
    result.failure_code = source.failure_code as WorkerFailureCode;
  }
  if (typeof source.mechanism === 'string' && MECHANISMS.has(source.mechanism)) {
    result.mechanism = source.mechanism as WorkerMechanismTag;
  }
  return result;
}

/**
 * Reconstruit un événement Sentry depuis une whitelist fermée. Ne mute jamais
 * l'entrée et ne recopie aucun champ inconnu.
 */
export function scrubSentryEvent(
  event: unknown,
  settings: ObservabilityScrubSettings,
): SanitizedSentryEvent {
  const source = isRecord(event) ? event : {};

  const result: {
    event_id?: string;
    timestamp: number;
    platform: 'node';
    level: ObservabilityLevel;
    release: string;
    environment: string;
    tags: SanitizedWorkerTags;
    exception?: { values: SanitizedExceptionValue[] };
    logentry?: { message: string };
    message?: string;
  } = {
    timestamp: normalizeTimestamp(source.timestamp),
    platform: 'node',
    level: normalizeLevel(source.level),
    release: normalizeRelease(settings.release),
    environment: normalizeEnvironment(settings.environment),
    tags: buildTags(source.tags),
  };

  if (typeof source.event_id === 'string' && EVENT_ID_PATTERN.test(source.event_id)) {
    result.event_id = source.event_id.toLowerCase();
  }

  if (isRecord(source.exception) && Array.isArray(source.exception.values)) {
    const values = source.exception.values
      .map(sanitizeExceptionValue)
      .filter((value): value is SanitizedExceptionValue => value !== null)
      .slice(0, MAX_EXCEPTION_VALUES);
    if (values.length > 0) result.exception = { values };
  }

  if (isRecord(source.logentry) && typeof source.logentry.message === 'string') {
    result.logentry = { message: scrubText(source.logentry.message) };
  }

  if (typeof source.message === 'string') {
    result.message = scrubText(source.message);
  }

  return result;
}
