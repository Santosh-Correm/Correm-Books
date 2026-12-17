import { AppError } from './app-error.js';

/**
 * Translates database failures into safe API errors. Works for Prisma client
 * errors (the original PostgreSQL SQLSTATE is in meta.driverAdapterError) and
 * for raw node-postgres errors (tooling and exports use pg directly).
 */

interface PrismaKnownError {
  name: string;
  code: string;
  meta?: {
    modelName?: string;
    driverAdapterError?: { cause?: { originalCode?: string; constraint?: { index?: string; fields?: string[] } } };
  };
}

function isPrismaKnownError(err: unknown): err is PrismaKnownError {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: unknown }).name === 'PrismaClientKnownRequestError' &&
    typeof (err as { code?: unknown }).code === 'string'
  );
}

/** User-facing messages for unique constraints, registered by the module that owns the table. */
const uniqueMessages = new Map<string, { message: string; field?: string }>();

export function registerUniqueConstraint(constraintName: string, message: string, field?: string): void {
  uniqueMessages.set(constraintName, field === undefined ? { message } : { message, field });
}

export function constraintOf(err: unknown): string | undefined {
  if (isPrismaKnownError(err)) return err.meta?.driverAdapterError?.cause?.constraint?.index;
  return (err as { constraint?: string } | null)?.constraint;
}

/** The PostgreSQL SQLSTATE behind a Prisma or node-postgres error, if any. */
export function sqlStateOf(err: unknown): string | undefined {
  if (isPrismaKnownError(err)) return err.meta?.driverAdapterError?.cause?.originalCode;
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
}

export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const unique = (isPrismaKnownError(err) && err.code === 'P2002') || sqlStateOf(err) === '23505';
  return unique && (constraint === undefined || constraintOf(err) === constraint);
}

export function translateDatabaseError(err: unknown): AppError | null {
  const prismaCode = isPrismaKnownError(err) ? err.code : undefined;
  const sqlState = sqlStateOf(err);

  if (prismaCode === 'P2002' || sqlState === '23505') {
    const known = uniqueMessages.get(constraintOf(err) ?? '');
    return new AppError(409, 'DUPLICATE_RECORD', known?.message ?? 'A record with these details already exists.', known?.field ? [{ path: known.field, message: known.message }] : undefined);
  }
  if (prismaCode === 'P2003' || sqlState === '23503') {
    return new AppError(409, 'CONFLICT', 'The record refers to, or is referred to by, another record that does not allow this change.');
  }
  if (prismaCode === 'P2025') return new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource not found.');
  if (prismaCode === 'P2034' || sqlState === '40001' || sqlState === '40P01') {
    return new AppError(409, 'CONCURRENT_UPDATE', 'The record was changed by another request at the same time. Please retry.');
  }
  if (sqlState === 'CB001') return new AppError(409, 'CONFLICT', 'This record is permanent and cannot be changed or removed.');
  // Accounting guards in the database (defence in depth behind the posting service).
  if (sqlState === 'CB002') return new AppError(422, 'BUSINESS_RULE_VIOLATION', 'The books are locked for this date.', { rule: 'period_locked' });
  if (sqlState === 'CB003') return new AppError(422, 'BUSINESS_RULE_VIOLATION', 'Journal debits and credits must be equal.', { rule: 'journal_unbalanced' });
  if (sqlState === '23514') return new AppError(422, 'BUSINESS_RULE_VIOLATION', 'A value is outside what this record allows.');
  if (sqlState === '57014') return new AppError(503, 'SERVICE_UNAVAILABLE', 'The request took too long. Please retry.');
  const name = (err as { name?: unknown } | null)?.name;
  if (name === 'PrismaClientInitializationError') return new AppError(503, 'SERVICE_UNAVAILABLE', 'The database is not reachable. Please retry shortly.');
  return null;
}
