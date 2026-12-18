import { dec, toAmount } from '@/utils/money';
import type { DateFormat, StatementColumns } from './api';

/**
 * Client-side preview of a bank statement import. The rules mirror the
 * backend's statement reader (backend/src/modules/banking/domain/statement.ts)
 * so problems show before anything is sent; the backend reads the file again
 * and its answer is the one that counts.
 */

/** Largest statement the API accepts in one import. */
export const MAX_STATEMENT_ROWS = 5000;
/** The API's limit on the CSV text (request bodies are limited to 1 MB). */
export const MAX_CSV_CHARS = 900_000;

export const DATE_FORMATS: readonly DateFormat[] = ['DD/MM/YYYY', 'DD-MM-YYYY', 'DD.MM.YYYY', 'DD/MM/YY', 'DD-MMM-YYYY', 'DD MMM YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY'];

export const DATE_FORMAT_EXAMPLE: Record<DateFormat, string> = {
  'DD/MM/YYYY': '31/03/2026',
  'DD-MM-YYYY': '31-03-2026',
  'DD.MM.YYYY': '31.03.2026',
  'DD/MM/YY': '31/03/26',
  'DD-MMM-YYYY': '31-Mar-2026',
  'DD MMM YYYY': '31 Mar 2026',
  'YYYY-MM-DD': '2026-03-31',
  'MM/DD/YYYY': '03/31/2026',
};

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');

function validIso(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= last;
}

/** A statement date in the given layout as YYYY-MM-DD, or null. */
export function parseStatementDate(raw: string, format: DateFormat): string | null {
  const v = raw.trim();
  let y: number;
  let m: number;
  let d: number;
  let match: RegExpExecArray | null;
  switch (format) {
    case 'YYYY-MM-DD':
      match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
      if (!match) return null;
      [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
      break;
    case 'DD/MM/YYYY':
    case 'DD-MM-YYYY':
    case 'DD.MM.YYYY': {
      const sep = format[2] === '.' ? '\\.' : (format[2] ?? '/');
      match = new RegExp(`^(\\d{1,2})${sep}(\\d{1,2})${sep}(\\d{4})$`).exec(v);
      if (!match) return null;
      [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
      break;
    }
    case 'DD/MM/YY':
      match = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(v);
      if (!match) return null;
      [d, m, y] = [Number(match[1]), Number(match[2]), 2000 + Number(match[3])];
      break;
    case 'DD-MMM-YYYY':
    case 'DD MMM YYYY': {
      match = (format === 'DD-MMM-YYYY' ? /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/ : /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/).exec(v);
      const month = match ? MONTHS[match[2]?.toLowerCase() ?? ''] : undefined;
      if (!match || month === undefined) return null;
      [d, m, y] = [Number(match[1]), month, Number(match[3])];
      break;
    }
    case 'MM/DD/YYYY':
      match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
      if (!match) return null;
      [m, d, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
      break;
  }
  return validIso(y, m, d) ? `${String(y)}-${pad(m)}-${pad(d)}` : null;
}

/**
 * A statement amount ("1,23,456.78", "₹ 500", "(250.00)", "250.00 Dr", "-75")
 * as a signed 2-decimal string; '' for an empty cell; null when invalid.
 */
export function parseStatementAmount(raw: string): string | null {
  let v = raw.trim().replace(/^(₹|INR|Rs\.?)\s*/i, '');
  if (v === '' || v === '-') return '';
  let negative = false;
  const suffix = /\s*(dr|cr)\.?$/i.exec(v);
  if (suffix) {
    negative = suffix[1]?.toLowerCase() === 'dr';
    v = v.slice(0, suffix.index).trim();
  }
  if (/^\(.*\)$/.test(v)) {
    negative = !negative;
    v = v.slice(1, -1).trim();
  }
  if (v.startsWith('-')) {
    negative = !negative;
    v = v.slice(1).trim();
  } else if (v.startsWith('+')) {
    v = v.slice(1).trim();
  }
  if (!/^\d{1,3}(,\d{2,3})*(\.\d+)?$|^\d+(\.\d+)?$/.test(v)) return null;
  const digits = v.replace(/,/g, '');
  if (/\.\d{3,}$/.test(digits) && !/\.\d{2}0+$/.test(digits)) return null;
  const value = dec(digits);
  return toAmount(negative ? value.negated() : value);
}

export interface PreviewRow {
  /** Data row number (1 = the first row after the header), as the backend reports it. */
  row: number;
  date: string | null;
  description: string;
  reference: string | null;
  direction: 'deposit' | 'withdrawal' | null;
  amount: string | null;
  status: 'ok' | 'skip' | 'error';
  error?: string;
}

export interface Preview {
  rows: PreviewRow[];
  ok: number;
  skipped: number;
  errors: PreviewRow[];
  missing: string[];
}

function indexOf(header: readonly string[], name: string | undefined): number | undefined {
  if (name === undefined) return undefined;
  const i = header.findIndex((h) => h.trim().toLowerCase() === name.trim().toLowerCase());
  return i < 0 ? undefined : i;
}

/** Reads every data row with the chosen mapping. */
export function previewStatement(header: readonly string[], data: readonly string[][], columns: StatementColumns): Preview {
  const idx = {
    date: indexOf(header, columns.date),
    description: indexOf(header, columns.description),
    reference: indexOf(header, columns.reference),
    withdrawal: indexOf(header, columns.withdrawal),
    deposit: indexOf(header, columns.deposit),
    amount: indexOf(header, columns.amount),
  };
  const missing: string[] = [];
  if (idx.date === undefined) missing.push('Date');
  if (idx.description === undefined) missing.push('Description');
  if (columns.reference !== undefined && idx.reference === undefined) missing.push('Reference');
  if (idx.amount === undefined && idx.withdrawal === undefined && idx.deposit === undefined) missing.push('Amount, or Withdrawal and Deposit');
  if (missing.length) return { rows: [], ok: 0, skipped: 0, errors: [], missing };

  const rows = data.map((cells, i): PreviewRow => {
    const cell = (k: keyof typeof idx) => {
      const at = idx[k];
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const base = { row: i + 1, description: cell('description').replace(/\s+/g, ' '), reference: cell('reference') || null, date: null, direction: null, amount: null };
    let signed: string;
    if (idx.amount !== undefined) {
      const a = parseStatementAmount(cell('amount'));
      if (a === null) return { ...base, status: 'error', error: `Amount "${cell('amount')}" is not a valid amount.` };
      signed = a;
    } else {
      const w = parseStatementAmount(cell('withdrawal'));
      const d = parseStatementAmount(cell('deposit'));
      if (w === null) return { ...base, status: 'error', error: `Withdrawal "${cell('withdrawal')}" is not a valid amount.` };
      if (d === null) return { ...base, status: 'error', error: `Deposit "${cell('deposit')}" is not a valid amount.` };
      const out = w === '' ? dec('0') : dec(w).abs();
      const inn = d === '' ? dec('0') : dec(d).abs();
      if (out.gt(0) && inn.gt(0)) return { ...base, status: 'error', error: 'A row cannot have both a withdrawal and a deposit.' };
      signed = toAmount(inn.minus(out));
    }
    if (signed === '' || dec(signed).isZero()) return { ...base, status: 'skip' };
    const date = parseStatementDate(cell('date'), columns.dateFormat);
    if (!date) return { ...base, status: 'error', error: `Date "${cell('date')}" does not match ${columns.dateFormat}.` };
    if (!base.description) return { ...base, date, status: 'error', error: 'The description is empty.' };
    if (base.description.length > 500) return { ...base, date, status: 'error', error: 'The description is longer than 500 characters.' };
    if (base.reference && base.reference.length > 100) return { ...base, date, status: 'error', error: 'The reference is longer than 100 characters.' };
    const value = dec(signed);
    return { ...base, date, direction: value.isNegative() ? 'withdrawal' : 'deposit', amount: toAmount(value.abs()), status: 'ok' };
  });
  const errors = rows.filter((r) => r.status === 'error');
  return { rows, ok: rows.filter((r) => r.status === 'ok').length, skipped: rows.filter((r) => r.status === 'skip').length, errors, missing };
}

const GUESS: Record<'date' | 'description' | 'reference' | 'withdrawal' | 'deposit' | 'amount', RegExp[]> = {
  date: [/^(txn|tran|transaction|posting)\.? ?date$/i, /^date$/i, /date/i],
  description: [/^(narration|description|particulars|transaction details|details|remarks)$/i, /narration|description|particular|details|remark/i],
  reference: [/^(ref|reference|chq|cheque|ref no|ref\.? no\.?|chq\.? ?no\.?|cheque no\.?|chq\/ref no\.?|utr)$/i, /ref|chq|cheque|utr/i],
  withdrawal: [/^(withdrawal|withdrawals|withdrawal amt\.?|withdrawal amount|debit|debits|debit amount|dr|paid out)$/i, /withdraw|debit/i],
  deposit: [/^(deposit|deposits|deposit amt\.?|deposit amount|credit|credits|credit amount|cr|paid in)$/i, /deposit|credit/i],
  amount: [/^(amount|amt|transaction amount)$/i],
};

/** Best-effort column mapping from the header names (the user confirms it). */
export function guessColumns(header: readonly string[]): Partial<Record<keyof typeof GUESS, string>> {
  const used = new Set<string>();
  const out: Partial<Record<keyof typeof GUESS, string>> = {};
  for (const key of ['date', 'description', 'reference', 'withdrawal', 'deposit', 'amount'] as const) {
    for (const re of GUESS[key]) {
      const h = header.find((x) => !used.has(x) && re.test(x.trim()) && !(key === 'date' && /value/i.test(x) && header.some((y) => y !== x && /date/i.test(y) && !/value/i.test(y))));
      if (h !== undefined) {
        out[key] = h;
        used.add(h);
        break;
      }
    }
  }
  return out;
}

/**
 * The date layout that reads the most sample values (the first in the list on
 * a tie, so DD/MM wins over MM/DD); undefined when none reads any.
 */
export function guessDateFormat(samples: readonly string[]): DateFormat | undefined {
  const values = samples.map((s) => s.trim()).filter(Boolean).slice(0, 200);
  let best: { format: DateFormat; hits: number } | undefined;
  for (const format of DATE_FORMATS) {
    const hits = values.filter((v) => parseStatementDate(v, format) !== null).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { format, hits };
  }
  return best?.format;
}
