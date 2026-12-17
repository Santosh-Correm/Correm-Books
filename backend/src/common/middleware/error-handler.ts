import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../errors/app-error.js';
import { translateDatabaseError } from '../errors/database-errors.js';
import type { Logger } from '../logging/logger.js';

interface BodyParserError {
  type?: string;
}

/** Maps known non-AppError failures to safe client errors. Returns null for unknown errors. */
function translate(err: unknown): AppError | null {
  const bp = err as BodyParserError;
  if (bp.type === 'entity.parse.failed') return new AppError(400, 'BAD_REQUEST', 'Request body is not valid JSON.');
  if (bp.type === 'entity.too.large') return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
  if (bp.type === 'encoding.unsupported' || bp.type === 'charset.unsupported') {
    return new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported request encoding.');
  }
  return translateDatabaseError(err);
}

/**
 * Final error handler. Clients get
 *   { success: false, error: { code, message, details, requestId } }
 * Stack traces and internal messages are logged, never returned.
 */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req, res, _next) => {
    const appError = err instanceof AppError ? err : translate(err);
    const requestId = req.requestId;
    if (!appError) {
      logger.error({ err, requestId, method: req.method, path: req.path }, 'unhandled error');
    } else if (appError.status >= 500) {
      logger.error({ code: appError.code, requestId, path: req.path, cause: err === appError ? undefined : (err as Error).message }, appError.message);
    } else if (err !== appError) {
      logger.info({ code: appError.code, requestId, path: req.path }, 'database constraint mapped to client error');
    }
    if (res.headersSent) {
      // A streamed response failed part-way; the only safe signal left is closing the connection.
      res.destroy();
      return;
    }
    res.status(appError?.status ?? 500).json({
      success: false,
      error: {
        code: appError?.code ?? 'INTERNAL_ERROR',
        message: appError?.message ?? 'An unexpected error occurred. Please try again; if it persists, contact support with the request id.',
        details: appError?.details ?? null,
        requestId,
      },
    });
  };
}

export function apiNotFound(): RequestHandler {
  return (req, _res, next) => {
    next(new AppError(404, 'RESOURCE_NOT_FOUND', `No route for ${req.method} ${req.path}.`));
  };
}
