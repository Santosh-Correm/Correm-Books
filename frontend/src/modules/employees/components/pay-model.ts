import { z } from 'zod';
import { Decimal, dec, toAmount } from '@/utils/money';

/**
 * Pay components as entered by the user. The only arithmetic here is sums
 * (gross = earnings, net = gross − deductions), shown as a preview; the
 * backend computes the saved figures, including any statutory deductions
 * (worked out on the server from the organisation's own settings, never here).
 */
export const AMOUNT = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;

/** "1,250.50" or "₹ 1250.5" as typed → "1250.50"-style text the backend accepts (no floats involved). */
export const cleanAmount = (v: string) => v.replace(/[,\s₹]/g, '');

export const payComponentSchema = z.object({
  kind: z.enum(['earning', 'deduction']),
  name: z.string().trim().min(1, 'Name the component').max(60, 'At most 60 characters'),
  amount: z.string().refine((v) => AMOUNT.test(cleanAmount(v)), 'Enter an amount of 0 or more with up to 2 decimals'),
  /** Earning counted in PF wages (ignored on deductions). */
  pfWage: z.boolean(),
});

export type PayComponentValue = z.infer<typeof payComponentSchema>;

export const emptyComponent = (kind: 'earning' | 'deduction'): PayComponentValue => ({ kind, name: '', amount: '', pfWage: false });

const amountOf = (v: string): Decimal => {
  const s = cleanAmount(v);
  return AMOUNT.test(s) ? dec(s) : new Decimal(0);
};

export interface PayPreview {
  gross: string;
  deductions: string;
  net: string;
  negative: boolean;
}

/** Preview of gross, deductions and net from what is typed so far (invalid amounts count as 0). */
export function previewPay(components: readonly Pick<PayComponentValue, 'kind' | 'amount'>[]): PayPreview {
  let gross = new Decimal(0);
  let deductions = new Decimal(0);
  for (const c of components) {
    if (c.kind === 'earning') gross = gross.plus(amountOf(c.amount));
    else deductions = deductions.plus(amountOf(c.amount));
  }
  const net = gross.minus(deductions);
  return { gross: toAmount(gross), deductions: toAmount(deductions), net: toAmount(net), negative: net.isNegative() && !net.isZero() };
}

export function previewTotals(lines: readonly PayPreview[]): PayPreview {
  const gross = lines.reduce((a, l) => a.plus(l.gross), new Decimal(0));
  const deductions = lines.reduce((a, l) => a.plus(l.deductions), new Decimal(0));
  const net = gross.minus(deductions);
  return { gross: toAmount(gross), deductions: toAmount(deductions), net: toAmount(net), negative: net.isNegative() && !net.isZero() };
}

/** Components → the backend's body (the PF-wage flag only on earnings that have it). */
export const componentsToBody = (list: readonly PayComponentValue[]) =>
  list.map((c) => ({ kind: c.kind, name: c.name.trim(), amount: cleanAmount(c.amount), ...(c.kind === 'earning' && c.pfWage ? { pfWage: true } : {}) }));

/**
 * Saved components (amounts "30000.00") → editable rows. Statutory rows of a
 * run are left out: the server works them out again on every save.
 */
export const componentsToForm = (list: readonly { kind: 'earning' | 'deduction'; name: string; amount: string; pfWage?: boolean; statutoryCode?: string | null }[]): PayComponentValue[] =>
  list.filter((c) => !c.statutoryCode).map((c) => ({ kind: c.kind, name: c.name, amount: c.amount, pfWage: c.kind === 'earning' && c.pfWage === true }));

/** Walks a react-hook-form errors object along a dotted path ("lines.0.components.1.amount"). */
export function errorAt(errors: unknown, path: string): string | undefined {
  let cur: unknown = errors;
  for (const part of path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  if (cur && typeof cur === 'object' && 'message' in cur && typeof cur.message === 'string') return cur.message;
  return undefined;
}
