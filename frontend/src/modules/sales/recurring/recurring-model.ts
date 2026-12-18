import { z } from 'zod';
import type { components } from '@/api/schema';
import { emptyLine, fromSavedLine, lineSchema, toLineBody, type LineValue } from '@/components/common/document-lines';
import { formatDate, todayIso } from '@/utils/dates';

/**
 * Recurring invoice profiles (Zoho's "Recurring Invoices"): the form model,
 * Zoho's "Repeat every" presets, and the wording shared by list and detail.
 * Pure functions: amounts stay strings, dates "YYYY-MM-DD".
 */

export type RecurringProfile = components['schemas']['RecurringInvoice'];
export type RecurringSummary = components['schemas']['RecurringInvoiceSummary'];
export type FrequencyUnit = RecurringProfile['frequencyUnit'];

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

/** "Every month", "Every 3 months" — the backend's own wording. */
export function describeFrequency(unit: FrequencyUnit, interval: number): string {
  return interval === 1 ? `Every ${unit}` : `Every ${String(interval)} ${unit}s`;
}

/** One line for the profile: "Every month · next invoice 18 Jan 2027". */
export function scheduleSummary(p: Pick<RecurringSummary, 'status' | 'frequencyUnit' | 'frequencyInterval' | 'nextRunDate' | 'endDate'>): string {
  const every = describeFrequency(p.frequencyUnit, p.frequencyInterval);
  if (p.status === 'stopped') return `${every} · stopped (no invoices until resumed)`;
  if (p.status === 'expired' || !p.nextRunDate) return `${every} · expired${p.endDate ? ` (ended ${formatDate(p.endDate)})` : ''}`;
  return `${every} · next invoice ${formatDate(p.nextRunDate)}`;
}

export const recurringFormSchema = z
  .object({
    profileName: z.string().trim().min(1, 'Enter a profile name').max(100, 'At most 100 characters'),
    partyId: z.string().min(1, 'Choose a customer'),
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
    taxInclusive: z.boolean(),
    notes: z.string().trim().max(2000, 'At most 2000 characters'),
    terms: z.string().trim().max(5000, 'At most 5000 characters'),
    lines: z.array(lineSchema).min(1, 'Add at least one line').max(200, 'At most 200 lines'),
  })
  .superRefine((v, ctx) => {
    if (v.frequencyPreset === CUSTOM_FREQUENCY && !/^([1-9]|[1-9]\d)$/.test(v.customInterval)) ctx.addIssue({ code: 'custom', path: ['customInterval'], message: 'Enter a number from 1 to 99' });
    if (!v.neverExpires && !v.endDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Enter the end date, or choose “Never expires”' });
    if (!v.neverExpires && v.endDate && v.endDate < v.startDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Cannot be before the start date' });
    if (v.paymentTermDays !== '' && Number(v.paymentTermDays) > 3650) ctx.addIssue({ code: 'custom', path: ['paymentTermDays'], message: 'At most 3650 days' });
  });

export type RecurringFormValues = z.infer<typeof recurringFormSchema>;

export function emptyRecurringForm(partyId = ''): RecurringFormValues {
  return {
    profileName: '',
    partyId,
    frequencyPreset: 'month-1',
    customInterval: '1',
    customUnit: 'month',
    startDate: todayIso(),
    endDate: '',
    neverExpires: true,
    paymentTermDays: '',
    createAs: 'draft',
    orderNumber: '',
    state: '',
    taxInclusive: false,
    notes: '',
    terms: '',
    lines: [emptyLine()],
  };
}

/** The schedule the form describes (a preset, or the custom number and unit). */
export function frequencyOf(v: Pick<RecurringFormValues, 'frequencyPreset' | 'customInterval' | 'customUnit'>): { unit: FrequencyUnit; interval: number } {
  const preset = FREQUENCY_PRESETS.find((p) => p.key === v.frequencyPreset);
  return preset ? { unit: preset.unit, interval: preset.interval } : { unit: v.customUnit, interval: Number(v.customInterval) };
}

const nul = (s: string) => (s.trim() === '' ? null : s.trim());

/** The create / update body (amounts are never sent: the server computes them). */
export function toRecurringBody(v: RecurringFormValues) {
  const f = frequencyOf(v);
  return {
    profileName: v.profileName.trim(),
    customerId: v.partyId,
    frequencyUnit: f.unit,
    frequencyInterval: f.interval,
    startDate: v.startDate,
    endDate: v.neverExpires ? null : v.endDate,
    paymentTermDays: v.paymentTermDays === '' ? null : Number(v.paymentTermDays),
    autoApprove: v.createAs === 'approved',
    orderNumber: nul(v.orderNumber),
    ...(v.state ? { placeOfSupply: v.state } : {}),
    taxInclusive: v.taxInclusive,
    notes: nul(v.notes),
    terms: nul(v.terms),
    lines: v.lines.map(toLineBody),
  };
}

/**
 * A saved profile as form values. As a clone ("Clone" action) it gets a new
 * name, starts today, and drops an end date that has already passed.
 */
export function profileToForm(p: RecurringProfile, labels: { items: Map<string, string>; accounts: Map<string, string> }, opts: { clone?: boolean; today?: string } = {}): RecurringFormValues {
  const today = opts.today ?? todayIso();
  const preset = presetKeyOf(p.frequencyUnit, p.frequencyInterval);
  const endPassed = !!p.endDate && p.endDate < today;
  return {
    profileName: opts.clone ? `${p.profileName} (copy)`.slice(0, 100) : p.profileName,
    partyId: p.customer.id,
    partyLabel: p.customer.displayName,
    frequencyPreset: preset,
    customInterval: String(p.frequencyInterval),
    customUnit: p.frequencyUnit,
    startDate: opts.clone ? today : p.startDate,
    endDate: opts.clone && endPassed ? '' : (p.endDate ?? ''),
    neverExpires: p.endDate === null,
    paymentTermDays: p.paymentTermDays === null ? '' : String(p.paymentTermDays),
    createAs: p.autoApprove ? 'approved' : 'draft',
    orderNumber: p.orderNumber ?? '',
    state: p.placeOfSupply,
    taxInclusive: p.taxInclusive,
    notes: p.notes ?? '',
    terms: p.terms ?? '',
    lines: p.lines.map((l): LineValue => {
      const v = fromSavedLine(l);
      const itemLabel = v.itemId ? labels.items.get(v.itemId) : undefined;
      const accountLabel = v.accountId ? labels.accounts.get(v.accountId) : undefined;
      return { ...v, orderLineId: null, ...(itemLabel ? { itemLabel } : {}), ...(accountLabel ? { accountLabel } : {}) };
    }),
  };
}

/** Whether "Create due invoices now" has something to do (an occurrence dated today or earlier). */
export function hasDueInvoice(p: Pick<RecurringSummary, 'status' | 'nextRunDate'>, today = todayIso()): boolean {
  return p.status === 'active' && !!p.nextRunDate && p.nextRunDate <= today;
}
