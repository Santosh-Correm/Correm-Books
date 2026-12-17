import { plain } from '../../../common/utils/db-values.js';
import type { TaxRate } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';

export const TaxRateDto = z
  .object({ id: z.string(), name: z.string(), kind: z.string(), ratePercent: z.string(), isActive: z.boolean() })
  .openapi('TaxRate');

export const toTaxRateDto = (t: TaxRate): z.output<typeof TaxRateDto> => ({ id: t.id, name: t.name, kind: t.kind, ratePercent: plain(t.ratePercent), isActive: t.isActive });

export const GstinCheckDto = z
  .object({
    gstin: z.string(),
    valid: z.boolean(),
    problem: z.string().nullable(),
    message: z.string().nullable(),
    stateCode: z.string().nullable(),
    stateName: z.string().nullable(),
    pan: z.string().nullable(),
    verifiedWithGstn: z.literal(false).openapi({ description: 'Always false: this is an offline structural check. Live taxpayer lookup needs a GST Suvidha Provider integration, which is not configured.' }),
  })
  .openapi('GstinCheck');

export const StateDto = z.object({ code: z.string(), name: z.string(), placeOfSupply: z.boolean() }).openapi('GstState');
