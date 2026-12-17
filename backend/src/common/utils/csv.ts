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

export class CsvParseError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = 'CsvParseError';
  }
}

/**
 * Parses RFC 4180 CSV: comma-separated, fields optionally in double quotes
 * (a quote inside is doubled), CRLF or LF line ends, an optional UTF-8 BOM.
 * Blank lines are dropped. Returns rows of raw strings (no trimming).
 */
export function parseCsv(text: string, options: { maxRows?: number } = {}): string[][] {
  const src = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let i = 0;
  const endRow = () => {
    row.push(field);
    field = '';
    if (!(row.length === 1 && row[0] === '')) {
      rows.push(row);
      if (options.maxRows !== undefined && rows.length > options.maxRows) throw new CsvParseError(`The file has more than ${String(options.maxRows)} rows.`, line);
    }
    row = [];
  };
  while (i < src.length) {
    const c = src.charAt(i);
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        const next = src[i];
        if (next !== undefined && next !== ',' && next !== '\n' && next !== '\r') throw new CsvParseError('Unexpected character after a closing quote.', line);
        continue;
      }
      if (c === '\n') line++;
      field += c;
      i++;
      continue;
    }
    if (c === '"') {
      if (field !== '') throw new CsvParseError('A quote can only start a field.', line);
      quoted = true;
      i++;
    } else if (c === ',') {
      row.push(field);
      field = '';
      i++;
    } else if (c === '\r' || c === '\n') {
      endRow();
      i += c === '\r' && src[i + 1] === '\n' ? 2 : 1;
      line++;
    } else {
      field += c;
      i++;
    }
  }
  if (quoted) throw new CsvParseError('A quoted field is not closed.', line);
  if (field !== '' || row.length > 0) endRow();
  return rows;
}
