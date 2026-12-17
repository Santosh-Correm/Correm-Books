/** CSV with a header row; non-numeric values that start with = + - @ are prefixed with ' (spreadsheet formula injection). */
export function toCsv(rows: readonly Record<string, string | number | null>[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0] ?? {});
  const cell = (v: string | number | null) => {
    let s = v === null ? '' : String(v);
    // A plain number (e.g. -100.00) cannot be a formula; anything else starting with = + - @ is neutralised.
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => cell(r[h] ?? null)).join(','))].join('\r\n') + '\r\n';
}
