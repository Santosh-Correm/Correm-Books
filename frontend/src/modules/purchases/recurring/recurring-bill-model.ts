import { z } from 'zod';
import type { components } from '@/api/schema';
import { emptyLine, fromSavedLine, lineSchema, toLineBody, type LineValue } from '@/components/common/document-lines';
import { formatDate, todayIso } from '@/utils/dates';

/**
 * Recurring bill profiles (Zoho's "Recurring Bills"): the form model, Zoho's
 * "Repeat every" presets, and the wording shared by list and detail. Pure
 * functions: amounts stay strings, dates "YYYY-MM-DD".
 */

export type RecurringBill = components['schemas']['RecurringBill'];
export type RecurringBillSummary = components['schemas']['RecurringBillSummary'];
export type FrequencyUnit = RecurringBill['frequencyUnit'];

export const FREQUENCY_UNITS: { value: FrequencyUnit; label: string }[] = [
  { value: 'week', label: 'Week(s)' },
  { value: 'month', label: 'Month(s)' },
  { value: 'year', label: 'Year(s)' },
];

/** Zoho's "Repeat every" choices; anything else is "Custom" (every N weeks / months / years). */
export const FREQUENCY_PRESETS = [
  { key: 'week-1', label: 'Week', unit: 'week', interval: 1 },
  { key: 'week-2', label: '2 Weeks', unit: 'week', interval: 2 },
  { key: 'month-1', label: 'Month', unit: 'month', interval: 1 },
  { key: 'month-2', label: '2 Months', unit: 'month', interval: 2 },
  { key: 'month-3', label: '3 Months', unit: 'month', interval: 3 },
  { key: 'month-6', label: '6 Months', unit: 'month', interval: 6 },
  { key: 'year-1', label: 'Year', unit: 'year', interval: 1 },
  { key: 'year-2', label: '2 Years', unit: 'year', interval: 2 },
  { key: 'year-3', label: '3 Years', unit: 'year', interval: 3 },
] as const satisfies readonly { key: string; label: string; unit: FrequencyUnit; interval: number }[];
export const CUSTOM_FREQUENCY = 'custom';

export function presetKeyOf(unit: FrequencyUnit, interval: number): string {
  return FREQUENCY_PRESETS.find((p) => p.unit === unit && p.interval === interval)?.key ?? CUSTOM_FREQUENCY;
}

/** "Every month", "Every 3 months" — the backend's own wording (its `schedule` field). */
export function describeFrequency(unit: FrequencyUnit, interval: number): string {
  return interval === 1 ? `Every ${unit}` : `Every ${String(interval)} ${unit}s`;
}

/** One line for the profile: "Every month · next bill 18 Jan 2027". */
export function scheduleSummary(p: Pick<RecurringBillSummary, 'status' | 'frequencyUnit' | 'frequencyInterval' | 'nextRunDate' | 'endDate'>): string {
  const every = describeFrequency(p.frequencyUnit, p.frequencyInterval);
  if (p.status === 'stopped') return `${every} · stopped (no bills until resumed)`;
  if (p.status === 'expired' || !p.nextRunDate) return `${every} · expired${p.endDate ? ` (ended ${formatDate(p.endDate)})` : ''}`;
  return `${every} · next bill ${formatDate(p.nextRunDate)}`;
}

/** The number a generated bill gets until the vendor's own number is entered: "RB-00007/20261218". */
export function placeholderBillNumber(profileNumber: string, date: string): string {
  return `${profileNumber}/${date.replaceAll('-', '')}`;
}

export const recurringBillFormSchema = z
  .object({
    profileName: z.string().trim().min(1, 'Enter a profile name').max(100, 'At most 100 characters'),
    partyId: z.string().min(1, 'Choose a vendor'),
    partyLabel: z.string().optional(),
    frequencyPreset: z.string().min(1),
    customInterval: z.string(),
    customUnit: z.enum(['week', 'month', 'year']),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the start date'),
    endDate: z.string(),
    neverExpires: z.boolean(),
    paymentTermDays: z.string().regex(/^$|^\d{1,4}$/, 'Enter days'),
    createAs: z.enum(['draft', 'approved']),
    orderNumber: z.string().trim().max(100, 'At most 100 characters'),
    state: z.string(),
    reverseCharge: z.boolean(),
    taxInclusive: z.boolean(),
    notes: z.string().trim().max(2000, 'At most 2000 characters'),
    lines: z.array(lineSchema).min(1, 'Add at least one line').max(200, 'At most 200 lines'),
  })
  .superRefine((v, ctx) => {
    if (v.frequencyPreset === CUSTOM_FREQUENCY && !/^([1-9]|[1-9]\d)$/.test(v.customInterval)) ctx.addIssue({ code: 'custom', path: ['customInterval'], message: 'Enter a number from 1 to 99' });
    if (!v.neverExpires && !v.endDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Enter the end date, or choose “Never expires”' });
    if (!v.neverExpires && v.endDate && v.endDate < v.startDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Cannot be before the start date' });
    if (v.paymentTermDays !== '' && Number(v.paymentTermDays) > 3650) ctx.addIssue({ code: 'custom', path: ['paymentTermDays'], message: 'At most 3650 days' });
    if (v.reverseCharge && v.taxInclusive) ctx.addIssue({ code: 'custom', path: ['taxInclusive'], message: 'Reverse-charge bills are entered at the price before tax.' });
  });

export type RecurringBillFormValues = z.infer<typeof recurringBillFormSchema>;

/**
 * A new profile. Like Zoho Books, bills are created as Open (approved) by
 * default — for people who may approve bills; everyone else gets drafts.
 */
export function emptyRecurringBillForm(partyId = '', today = todayIso(), opts: { mayApprove?: boolean } = {}): RecurringBillFormValues {
  return {
    profileName: '',
    partyId,
    frequencyPreset: 'month-1',
    customInterval: '1',
    customUnit: 'month',
    startDate: today,
    endDate: '',
    neverExpires: true,
    paymentTermDays: '',
    createAs: opts.mayApprove ? 'approved' : 'draft',
    orderNumber: '',
    state: '',
    reverseCharge: false,
    taxInclusive: false,
    notes: '',
    lines: [emptyLine()],
  };
}

/** The schedule the form describes (a preset, or the custom number and unit). */
export function frequencyOf(v: Pick<RecurringBillFormValues, 'frequencyPreset' | 'customInterval' | 'customUnit'>): { unit: FrequencyUnit; interval: number } {
  const preset = FREQUENCY_PRESETS.find((p) => p.key === v.frequencyPreset);
  return preset ? { unit: preset.unit, interval: preset.interval } : { unit: v.customUnit, interval: Number(v.customInterval) };
}

const nul = (s: string) => (s.trim() === '' ? null : s.trim());

/** The create / update body (amounts are never sent: the server computes them). */
export function toRecurringBillBody(v: RecurringBillFormValues) {
  const f = frequencyOf(v);
  return {
    profileName: v.profileName.trim(),
    vendorId: v.partyId,
    frequencyUnit: f.unit,
    frequencyInterval: f.interval,
    startDate: v.startDate,
    endDate: v.neverExpires ? null : v.endDate,
    paymentTermDays: v.paymentTermDays === '' ? null : Number(v.paymentTermDays),
    autoApprove: v.createAs === 'approved',
    orderNumber: nul(v.orderNumber),
    ...(v.state ? { sourceOfSupply: v.state } : {}),
    reverseCharge: v.reverseCharge,
    taxInclusive: v.taxInclusive,
    notes: nul(v.notes),
    lines: v.lines.map(toLineBody),
  };
}

/**
 * A saved profile as form values. As a clone ("Clone" action) it gets the
 * name "<name> (copy)", starts today, and drops an end date that has passed
 * (the form then asks for a new one, or "Never expires"); someone who may not
 * approve bills (`mayApprove: false`) clones it as creating drafts.
 */
export function profileToForm(
  p: RecurringBill,
  labels: { items: Map<string, string>; accounts: Map<string, string> },
  opts: { clone?: boolean; today?: string; mayApprove?: boolean } = {},
): RecurringBillFormValues {
  const today = opts.today ?? todayIso();
  const endPassed = !!p.endDate && p.endDate < today;
  return {
    profileName: opts.clone ? `${p.profileName} (copy)`.slice(0, 100) : p.profileName,
    partyId: p.vendor.id,
    partyLabel: p.vendor.displayName,
    frequencyPreset: presetKeyOf(p.frequencyUnit, p.frequencyInterval),
    customInterval: String(p.frequencyInterval),
    customUnit: p.frequencyUnit,
    startDate: opts.clone ? today : p.startDate,
    endDate: opts.clone && endPassed ? '' : (p.endDate ?? ''),
    neverExpires: p.endDate === null,
    paymentTermDays: p.paymentTermDays === null ? '' : String(p.paymentTermDays),
    createAs: p.autoApprove && !(opts.clone && opts.mayApprove === false) ? 'approved' : 'draft',
    orderNumber: p.orderNumber ?? '',
    state: p.sourceOfSupply,
    reverseCharge: p.reverseCharge,
    taxInclusive: p.taxInclusive,
    notes: p.notes ?? '',
    lines: p.lines.map((l): LineValue => {
      const v = fromSavedLine(l);
      const itemLabel = v.itemId ? labels.items.get(v.itemId) : undefined;
      const accountLabel = v.accountId ? labels.accounts.get(v.accountId) : undefined;
      return { ...v, orderLineId: null, ...(itemLabel ? { itemLabel } : {}), ...(accountLabel ? { accountLabel } : {}) };
    }),
  };
}

/** Whether "Create due bills now" has something to do (an occurrence dated today or earlier). */
export function hasDueBill(p: Pick<RecurringBillSummary, 'status' | 'nextRunDate'>, today = todayIso()): boolean {
  return p.status === 'active' && !!p.nextRunDate && p.nextRunDate <= today;
}
