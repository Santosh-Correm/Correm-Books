import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';

const format = z.enum(['json', 'csv']).default('json').openapi({ description: 'csv downloads the report (requires the reports export permission)' });

export const PeriodQuery = z.object({
  from: IsoDate.optional().openapi({ description: 'Defaults to the start of the financial year containing "to"' }),
  to: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  format,
});

export const AsOfQuery = z.object({ asOf: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }), format });

export const AgeingQuery = z.object({
  asOf: IsoDate.optional(),
  intervalDays: z.coerce.number().int().min(1).max(365).default(15),
  intervals: z.coerce.number().int().min(1).max(12).default(4),
  format,
});

export const GeneralLedgerQuery = PageQuerySchema.extend({
  accountId: z.uuid(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  format,
});
