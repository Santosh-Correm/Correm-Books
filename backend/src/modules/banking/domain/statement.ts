import { createHash } from 'node:crypto';
import { dec, toAmountString } from '../../../common/money/money.js';
import { isValidIsoDate } from '../../../common/utils/dates.js';

/** Largest statement accepted in one import. */
export const MAX_STATEMENT_ROWS = 5000;

/** Date layouts found in Indian bank statement exports. */
export const STATEMENT_DATE_FORMATS = ['YYYY-MM-DD', 'DD/MM/YYYY', 'DD-MM-YYYY', 'DD.MM.YYYY', 'DD/MM/YY', 'DD-MMM-YYYY', 'DD MMM YYYY', 'MM/DD/YYYY'] as const;
export type StatementDateFormat = (typeof STATEMENT_DATE_FORMATS)[number];

/** Which CSV columns (by header, case-insensitive) hold what. */
export interface StatementColumns {
  date: string;
  description: string;
  reference?: string | undefined;
  /** Separate money-out / money-in columns (the usual Indian layout)… */
  withdrawal?: string | undefined;
  deposit?: string | undefined;
  /** …or one signed column: negative, "(…)" or a "Dr" suffix is money out. */
  amount?: string | undefined;
  dateFormat: StatementDateFormat;
}

export interface StatementRow {
  date: string;
  description: string;
  reference: string | null;
  direction: 'deposit' | 'withdrawal';
  amount: string;
}

export type RowResult = { ok: true; row: StatementRow } | { ok: false; error: string } | { ok: 'skip' };

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');

/** A statement date in the given layout, as YYYY-MM-DD; null when it is not a real date. */
export function parseStatementDate(raw: string, format: StatementDateFormat): string | null {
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
      const sep = format[2] === '.' ? '\\.' : format[2];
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
  const iso = `${String(y)}-${pad(m)}-${pad(d)}`;
  return isValidIsoDate(iso) ? iso : null;
}

/**
 * A statement amount: "1,23,456.78", "₹ 500", "INR 500.5", "(250.00)",
 * "250.00 Dr" / "250.00 Cr", "-75". Returns the signed value with 2 decimals,
 * '' for an empty cell, null when it is not an amount (or has more than 2 decimals).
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
  return toAmountString(negative ? value.negated() : value);
}

/** Header positions of the mapped columns; a message for each column that is missing. */
export function locateColumns(header: readonly string[], columns: StatementColumns): { index: Record<string, number>; missing: string[] } {
  const norm = header.map((h) => h.trim().toLowerCase());
  const index: Record<string, number> = {};
  const missing: string[] = [];
  const wanted: [string, string | undefined, boolean][] = [
    ['date', columns.date, true],
    ['description', columns.description, true],
    ['reference', columns.reference, false],
    ['withdrawal', columns.withdrawal, false],
    ['deposit', columns.deposit, false],
    ['amount', columns.amount, false],
  ];
  for (const [key, name, required] of wanted) {
    if (name === undefined) {
      if (required) missing.push(key);
      continue;
    }
    const i = norm.indexOf(name.trim().toLowerCase());
    if (i < 0) missing.push(`${key} ("${name}")`);
    else index[key] = i;
  }
  return { index, missing };
}

/** One data row of the statement: a line, a reason it is invalid, or 'skip' (no amount, e.g. a balance row). */
export function readStatementRow(cells: readonly string[], index: Record<string, number>, dateFormat: StatementDateFormat): RowResult {
  const cell = (key: string) => {
    const i = index[key];
    return i === undefined ? '' : (cells[i] ?? '').trim();
  };
  const description = cell('description').replace(/\s+/g, ' ');
  const reference = cell('reference') || null;
  let signed: string;
  if (index['amount'] !== undefined) {
    const a = parseStatementAmount(cell('amount'));
    if (a === null) return { ok: false, error: `Amount "${cell('amount')}" is not a valid amount.` };
    signed = a;
  } else {
    const w = parseStatementAmount(cell('withdrawal'));
    const d = parseStatementAmount(cell('deposit'));
    if (w === null) return { ok: false, error: `Withdrawal "${cell('withdrawal')}" is not a valid amount.` };
    if (d === null) return { ok: false, error: `Deposit "${cell('deposit')}" is not a valid amount.` };
    const out = w === '' ? dec('0') : dec(w).abs();
    const inn = d === '' ? dec('0') : dec(d).abs();
    if (out.gt(0) && inn.gt(0)) return { ok: false, error: 'A row cannot have both a withdrawal and a deposit.' };
    signed = toAmountString(inn.minus(out));
  }
  if (signed === '' || dec(signed).isZero()) return { ok: 'skip' };
  const date = parseStatementDate(cell('date'), dateFormat);
  if (!date) return { ok: false, error: `Date "${cell('date')}" does not match ${dateFormat}.` };
  if (!description) return { ok: false, error: 'The description is empty.' };
  if (description.length > 500) return { ok: false, error: 'The description is longer than 500 characters.' };
  if (reference && reference.length > 100) return { ok: false, error: 'The reference is longer than 100 characters.' };
  const value = dec(signed);
  return { ok: true, row: { date, description, reference, direction: value.isNegative() ? 'withdrawal' : 'deposit', amount: toAmountString(value.abs()) } };
}

/**
 * Duplicate-detection hashes. Identical rows within one file (two equal
 * charges on one day) are told apart by their occurrence number, so
 * re-importing the same or an overlapping statement skips exactly the rows
 * already imported.
 */
export function dedupeHashes(rows: readonly StatementRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const key = [r.date, r.direction, r.amount, r.description.toLowerCase(), (r.reference ?? '').toLowerCase()].join('|');
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return createHash('sha256').update(`${key}|${String(n)}`).digest('hex');
  });
}
