import { Percent } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { GSTIN_MESSAGES, gstinProblem, isPlaceOfSupply, isValidPan } from '../domain/gst-identifiers.js';

/** GSTIN field: upper-cased, format, state, embedded PAN and check character validated. */
export const GstinSchema = z
  .string()
  .trim()
  .toUpperCase()
  .superRefine((v, ctx) => {
    const problem = gstinProblem(v);
    if (problem) ctx.addIssue({ code: 'custom', message: GSTIN_MESSAGES[problem] });
  })
  .openapi({ example: '27AAPFU0939F1ZV' });

export const PanSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isValidPan, 'PAN must be 5 letters, 4 digits and a letter (the 4th letter is the holder type).')
  .openapi({ example: 'AAPFU0939F' });

export const PlaceOfSupplySchema = z.string().refine(isPlaceOfSupply, 'Use a valid two-digit GST state code.').openapi({ example: '27' });

export const TaxRateListQuery = z.object({ active: z.enum(['true', 'false']).default('false').transform((v) => v === 'true') });

export const TaxRateCreateBody = z
  .object({ name: z.string().trim().min(1).max(100), kind: z.enum(['gst', 'exempt', 'nil_rated', 'non_gst', 'zero_rated']), ratePercent: Percent })
  .strict();

export const TaxRateUpdateBody = z
  .object({ name: z.string().trim().min(1).max(100).optional(), isActive: z.boolean().optional(), ratePercent: Percent.optional() })
  .strict();

export const GstinCheckBody = z.object({ gstin: z.string().trim().toUpperCase().max(20) }).strict();
