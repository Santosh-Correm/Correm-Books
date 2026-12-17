import { pino, type Logger } from 'pino';
import type { AppConfig } from '../../config/env.js';

export type { Logger };

/**
 * Paths that must never reach log output. Pino replaces them with [REDACTED].
 * Wildcards cover one level of nesting; secrets deeper than that must not be
 * logged as objects in the first place.
 */
const REDACT_PATHS = [
  'password',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'accountNumber',
  'appSecret',
  'authorization',
  'cookie',
  '*.password',
  '*.secret',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.apiKey',
  '*.accountNumber',
  '*.appSecret',
  '*.authorization',
  '*.cookie',
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-suite-signature"]',
  'req.headers["idempotency-key"]',
  'res.headers["set-cookie"]',
];

/**
 * Error serializer: logs only the fields needed to diagnose a failure. Driver
 * errors carry live objects (a pg error references its client, including the
 * connection password), so nothing else of an error object is ever logged.
 */
export function serializeError(value: unknown): Record<string, unknown> {
  if (!(value instanceof Error)) return { message: String(value) };
  const e = value as Error & { code?: unknown; meta?: unknown; status?: unknown; cause?: unknown };
  const out: Record<string, unknown> = { type: e.name, message: e.message, stack: e.stack };
  if (typeof e.code === 'string' || typeof e.code === 'number') out.code = e.code;
  if (typeof e.status === 'number') out.status = e.status;
  const meta = e.meta as { modelName?: unknown; target?: unknown; driverAdapterError?: { cause?: { originalCode?: unknown; kind?: unknown } } } | undefined;
  if (meta && typeof meta === 'object') {
    out.meta = {
      modelName: typeof meta.modelName === 'string' ? meta.modelName : undefined,
      sqlState: meta.driverAdapterError?.cause?.originalCode,
      kind: meta.driverAdapterError?.cause?.kind,
    };
  }
  if (e.cause instanceof Error) out.cause = serializeError(e.cause);
  return out;
}

export function createLogger(config: Pick<AppConfig, 'app' | 'log' | 'env'>): Logger {
  return pino({
    level: config.log.level,
    base: { app: config.app.id, version: config.app.version, env: config.env },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    serializers: { err: serializeError, error: serializeError },
    ...(config.log.pretty
      ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l' } } }
      : {}),
  });
}

/** Shows enough of a token to correlate log lines without revealing it. */
export function maskToken(value: string | undefined | null): string {
  if (!value) return '';
  if (value.length <= 8) return '****';
  return `${value.slice(0, 4)}…(${String(value.length)})`;
}

const SENSITIVE_QUERY_PARAMS = new Set(['token', 'state', 'nonce', 'code', 'assertion', 'id_token', 'signature']);

/** Removes credential-bearing query parameters (e.g. the SSO callback token) from a URL before logging. */
export function sanitizeUrlForLog(url: string): string {
  const q = url.indexOf('?');
  if (q === -1) return url;
  const params = new URLSearchParams(url.slice(q + 1));
  for (const key of [...params.keys()]) {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) params.set(key, '[REDACTED]');
  }
  const qs = params.toString();
  return qs ? `${url.slice(0, q)}?${qs}` : url.slice(0, q);
}
