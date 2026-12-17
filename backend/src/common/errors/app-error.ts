/**
 * The single error type the API exposes. Anything else that reaches the error
 * handler is translated (database errors) or treated as an internal failure
 * that is logged and never shown to the client.
 *
 * Every code is listed here so the API catalogue documents them in one place
 * (docs/api/API_SPECIFICATION.md §3).
 */
export type ErrorCode =
  // Request problems
  | 'BAD_REQUEST'
  | 'VALIDATION_FAILED'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  // Identity and access
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NO_ACCESS'
  | 'CSRF_REJECTED'
  | 'SIGNATURE_INVALID'
  | 'ORGANISATION_DELETED'
  | 'RATE_LIMITED'
  // Records and state
  | 'RESOURCE_NOT_FOUND'
  | 'DUPLICATE_RECORD'
  | 'CONFLICT'
  | 'CONCURRENT_UPDATE'
  | 'INVALID_STATE_TRANSITION'
  | 'BUSINESS_RULE_VIOLATION'
  | 'IDEMPOTENCY_KEY_REQUIRED'
  | 'IDEMPOTENCY_KEY_REUSED'
  // Platform
  | 'INTEGRATION_FAILED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export interface ErrorDetail {
  path?: string;
  message: string;
  code?: string;
}

export type ErrorDetails = ErrorDetail[] | Record<string, unknown>;

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: ErrorDetails,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, details?: ErrorDetail[]) => new AppError(400, 'BAD_REQUEST', message, details);

export const validationFailed = (details: ErrorDetail[]) => new AppError(400, 'VALIDATION_FAILED', 'The request is not valid.', details);

export const unauthenticated = (message = 'Sign-in required.') => new AppError(401, 'UNAUTHENTICATED', message);

export const forbidden = (message = 'You do not have permission to perform this action.') => new AppError(403, 'FORBIDDEN', message);

export const noAccess = (noAccessUrl: string | undefined, reason: string) =>
  new AppError(403, 'NO_ACCESS', 'Your organisation does not have access to CORREM BOOKS.', {
    reason,
    ...(noAccessUrl ? { noAccessUrl } : {}),
  });

export const notFound = (entity = 'Resource') => new AppError(404, 'RESOURCE_NOT_FOUND', `${entity} not found.`);

export const conflict = (message: string, details?: ErrorDetails) => new AppError(409, 'CONFLICT', message, details);

export const duplicate = (message: string, details?: ErrorDetails) => new AppError(409, 'DUPLICATE_RECORD', message, details);

/** A document or record cannot move from its current status to the requested one. */
export const invalidTransition = (entity: string, from: string, to: string) =>
  new AppError(409, 'INVALID_STATE_TRANSITION', `${entity} cannot change from ${from} to ${to}.`, { from, to });

/** A request that is well-formed but breaks a business rule (unbalanced journal, closed period, …). */
export const businessRule = (rule: string, message: string, details?: Record<string, unknown>) =>
  new AppError(422, 'BUSINESS_RULE_VIOLATION', message, { rule, ...details });

export const organisationDeleted = () => new AppError(410, 'ORGANISATION_DELETED', 'This organisation has been deleted.');

export const serviceUnavailable = (message = 'The service is temporarily unavailable. Please retry shortly.') =>
  new AppError(503, 'SERVICE_UNAVAILABLE', message);
