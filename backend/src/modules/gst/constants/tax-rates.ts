import type { TaxKind } from '../../../generated/tenant/client.js';

/**
 * Starting tax rates for a new organisation. These are selectable records,
 * not tax law: every organisation can add, rename or deactivate them, and the
 * applicable rate for an item is the user's choice per item (HSN/SAC).
 *
 * The list covers the GST rates in the schedule including those in use before
 * the rate rationalisation effective 22 September 2025 (12% and 28%), which
 * remain needed for documents dated before it. The owner should confirm the
 * active set (DECISION_LOG D-15).
 */
export const DEFAULT_TAX_RATES: readonly { name: string; kind: TaxKind; ratePercent: string }[] = [
  { name: 'GST 0%', kind: 'gst', ratePercent: '0' },
  { name: 'GST 0.25%', kind: 'gst', ratePercent: '0.25' },
  { name: 'GST 3%', kind: 'gst', ratePercent: '3' },
  { name: 'GST 5%', kind: 'gst', ratePercent: '5' },
  { name: 'GST 12%', kind: 'gst', ratePercent: '12' },
  { name: 'GST 18%', kind: 'gst', ratePercent: '18' },
  { name: 'GST 28%', kind: 'gst', ratePercent: '28' },
  { name: 'GST 40%', kind: 'gst', ratePercent: '40' },
  { name: 'Exempt', kind: 'exempt', ratePercent: '0' },
  { name: 'Nil Rated', kind: 'nil_rated', ratePercent: '0' },
  { name: 'Non-GST Supply', kind: 'non_gst', ratePercent: '0' },
  { name: 'Zero Rated (Export / SEZ)', kind: 'zero_rated', ratePercent: '0' },
];
