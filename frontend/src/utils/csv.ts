/**
 * RFC 4180 CSV parser (same rules as the backend's): comma-separated, fields in
 * optional double quotes (a quote inside is doubled), CRLF or LF, optional BOM.
 * Blank lines are dropped. Throws CsvError with the line number on bad input.
 */
export class CsvError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = 'CsvError';
  }
}

export function parseCsv(text: string, maxRows = 1001): string[][] {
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
      if (rows.length > maxRows) throw new CsvError(`The file has more than ${String(maxRows - 1)} rows.`, line);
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
        if (next !== undefined && next !== ',' && next !== '\n' && next !== '\r') throw new CsvError('Unexpected character after a closing quote.', line);
        continue;
      }
      if (c === '\n') line++;
      field += c;
      i++;
      continue;
    }
    if (c === '"') {
      if (field !== '') throw new CsvError('A quote can only start a field.', line);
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
  if (quoted) throw new CsvError('A quoted field is not closed.', line);
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

/** Rows as objects keyed by the header row (headers trimmed; cells trimmed; a leading ' from formula protection removed). */
export function csvRecords(text: string, maxRows = 1000): { headers: string[]; records: Record<string, string>[] } {
  const [head, ...body] = parseCsv(text, maxRows + 1);
  if (!head) return { headers: [], records: [] };
  const headers = head.map((h) => h.trim());
  const records = body.map((r) => {
    const o: Record<string, string> = {};
    headers.forEach((h, i) => {
      const v = (r[i] ?? '').trim();
      o[h] = /^'[=+\-@]/.test(v) ? v.slice(1) : v;
    });
    return o;
  });
  return { headers, records };
}
