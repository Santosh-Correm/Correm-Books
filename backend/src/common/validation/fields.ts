import { isValidIsoDate } from '../utils/dates.js';
import { z } from '../../openapi/zod.js';

/**
 * Field schemas shared by every module's validators. Money, quantities and
 * rates travel as decimal strings — never JSON numbers, which lose precision.
 */

/** Non-negative amount in rupees with at most 2 decimals, e.g. "59000.00". */
export const Money = z
  .string()
  .regex(/^(0|[1-9]\d{0,14})(\.\d{1,2})?$/, 'Use a non-negative amount with up to 2 decimals, as a string (e.g. "1250.50").')
  .openapi({ example: '59000.00' });

/** Strictly positive amount. */
export const PositiveMoney = Money.refine((v) => Number(v) > 0 || /[1-9]/.test(v), 'Amount must be greater than zero.');

/** Quantity with up to 6 decimals. */
export const Quantity = z
  .string()
  .regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, 'Use a quantity with up to 6 decimals, as a string.')
  .openapi({ example: '1' });

/** Unit price with up to 4 decimals. */
export const UnitRate = z
  .string()
  .regex(/^(0|[1-9]\d{0,14})(\.\d{1,4})?$/, 'Use a rate with up to 4 decimals, as a string.')
  .openapi({ example: '50000' });

/** Percentage 0–100 with up to 4 decimals. */
export const Percent = z
  .string()
  .regex(/^(100(\.0{1,4})?|[1-9]?\d(\.\d{1,4})?)$/, 'Use a percentage between 0 and 100, as a string.')
  .openapi({ example: '18' });

/** Calendar date, YYYY-MM-DD. */
export const IsoDate = z
  .string()
  .refine((v) => isValidIsoDate(v), 'Use a valid date in YYYY-MM-DD format.')
  .openapi({ example: '2026-12-17', format: 'date' });

export const Email = z.email().max(254);
export const Phone = z.string().trim().regex(/^[+0-9 ()-]{6,20}$/, 'Use a valid phone number.');
export const ShortText = z.string().trim().min(1).max(200);
export const OptionalText = (max = 2000) => z.string().trim().max(max).optional().nullable();
export const Uuid = z.uuid();
export const IdParam = z.object({ id: z.uuid() });

/** Sort parameter: field name, '-' prefix for descending. */
export function sortParam<T extends string>(fields: readonly [T, ...T[]], fallback: NoInfer<`${'-' | ''}${T}`>) {
  const values = fields.flatMap((f) => [f, `-${f}`]) as [string, ...string[]];
  return z
    .enum(values)
    .default(fallback)
    .transform((v) => ({ field: v.replace(/^-/, '') as T, direction: v.startsWith('-') ? ('desc' as const) : ('asc' as const) }));
}
