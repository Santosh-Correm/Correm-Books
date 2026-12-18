/** Every failure from the backend (or the network) as one typed error. */
export interface FieldIssue {
  path?: string;
  message: string;
  code?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  readonly requestId: string | undefined;

  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** The business rule name of a 422 BUSINESS_RULE_VIOLATION (e.g. "credit_limit_exceeded"). */
  get rule(): string | undefined {
    const d = this.details;
    return d && typeof d === 'object' && 'rule' in d && typeof d.rule === 'string' ? d.rule : undefined;
  }

  /** Field-level problems of a 400 VALIDATION_FAILED. */
  get fieldIssues(): FieldIssue[] {
    return Array.isArray(this.details) ? (this.details as FieldIssue[]).filter((i) => typeof i.message === 'string') : [];
  }

  get isNetwork(): boolean {
    return this.status === 0;
  }
}

interface ErrorEnvelope {
  success: false;
  error: { code: string; message: string; details?: unknown; requestId?: string };
}

function isEnvelope(body: unknown): body is ErrorEnvelope {
  if (!body || typeof body !== 'object' || !('error' in body)) return false;
  const e: unknown = body.error;
  return !!e && typeof e === 'object' && 'code' in e && typeof e.code === 'string';
}

export function toApiError(response: Response | undefined, body: unknown): ApiError {
  const status = response?.status ?? 0;
  if (isEnvelope(body)) return new ApiError(status, body.error.code, body.error.message, body.error.details, body.error.requestId);
  if (status === 0) return new ApiError(0, 'NETWORK_ERROR', 'The server could not be reached. Check your connection and try again.');
  return new ApiError(status, status >= 500 ? 'SERVER_ERROR' : 'HTTP_ERROR', `The server answered with status ${String(status)}.`);
}

/** A short, user-facing sentence for an error (never a stack trace). */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403 && err.code === 'FORBIDDEN') return 'You do not have permission to do this.';
    if (err.code === 'CONCURRENT_UPDATE') return 'Someone else changed this record. Reload it and try again.';
    if (err.code === 'RATE_LIMITED') return 'Too many requests. Wait a moment and try again.';
    if (err.code === 'TIMEOUT') return 'The server took too long to answer. Try again.';
    return err.message;
  }
  if (err instanceof Error && err.name === 'AbortError') return 'The request was cancelled.';
  return 'Something went wrong. Try again.';
}

/** Any thrown value as an ApiError (non-API failures become a network-style error with a safe message). */
export function asApiError(err: unknown): ApiError {
  return err instanceof ApiError ? err : new ApiError(0, 'NETWORK_ERROR', errorMessage(err));
}
