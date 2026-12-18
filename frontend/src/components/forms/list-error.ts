/**
 * The message for a whole list field (e.g. "Only one contact person can be
 * primary", "Add at least one line"). The zod resolver files a list-level issue
 * under `root`; `setError('lines', …)` puts it on the list itself. Read both, or
 * the form says "marked below" and nothing is marked.
 */
export function listErrorMessage(err: { message?: unknown; root?: { message?: unknown } } | undefined): string | undefined {
  const m = err?.root?.message ?? err?.message;
  return typeof m === 'string' && m !== '' ? m : undefined;
}
