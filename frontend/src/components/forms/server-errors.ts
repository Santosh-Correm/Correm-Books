import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { asApiError } from '@/api/errors';

/**
 * Puts the backend's field issues (VALIDATION_FAILED, DUPLICATE_RECORD) on the
 * matching form fields. Backend paths look like "body.addresses.0.line1"; `map`
 * renames the first segment (e.g. placeOfSupply → state). Returns how many
 * issues were attached; the caller shows a toast for anything else.
 */
export function applyServerErrors<T extends FieldValues>(err: unknown, setError: UseFormSetError<T>, map: Record<string, string> = {}): number {
  let n = 0;
  for (const issue of asApiError(err).fieldIssues) {
    if (!issue.path) continue;
    const parts = issue.path.split('.');
    if (parts[0] === 'body') parts.shift();
    if (parts[0] === 'query' || parts[0] === 'params' || parts.length === 0) continue;
    const first = parts[0] ?? '';
    parts[0] = map[first] ?? first;
    setError(parts.join('.') as Path<T>, { type: 'server', message: issue.message });
    n++;
  }
  return n;
}
