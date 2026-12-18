import { describe, expect, it } from 'vitest';
import {
  CUSTOM_FREQUENCY,
  describeFrequency,
  emptyRecurringBillForm,
  FREQUENCY_PRESETS,
  frequencyOf,
  hasDueBill,
  placeholderBillNumber,
  presetKeyOf,
  profileToForm,
  recurringBillFormSchema,
  scheduleSummary,
  toRecurringBillBody,
  type RecurringBill,
} from '../recurring-bill-model';

const line = { description: 'Office rent', quantity: '1', rate: '25000' };

function saved(extra: Partial<RecurringBill> = {}): RecurringBill {
  return {
    id: 'p1', profileNumber: 'RB-00007', profileName: 'Office rent', vendor: { id: 'v1', displayName: 'Pune Estates' },
    frequencyUnit: 'month', frequencyInterval: 3, schedule: 'Every 3 months', startDate: '2026-12-01', endDate: '2026-12-10', nextRunDate: null, lastRunDate: '2026-12-01',
    status: 'expired', autoApprove: true, total: '29500.00', lastError: null, version: 4, paymentTermDays: 15, orderNumber: 'LEASE-7', sourceOfSupply: '27', supplyType: 'intra_state',
    gstTreatment: 'registered_business', vendorGstin: null, reverseCharge: false, taxInclusive: false, subTotal: '25000.00', discountTotal: '0.00', taxableTotal: '25000.00',
    cgstTotal: '2250.00', sgstTotal: '2250.00', igstTotal: '0.00', taxTotal: '4500.00', roundOff: '0.00', notes: 'Rent', lastErrorAt: null, stoppedAt: null, createdAt: '2026-12-01T05:00:00Z',
    lines: [{ lineNumber: 1, itemId: null, description: 'Office rent', hsnSac: '997212', quantity: '1.000000', unit: null, rate: '25000.00', discountType: null, discountValue: null, taxRateId: 't18', taxRatePercent: '18.0000', accountId: 'a1', grossAmount: '25000.00', discountAmount: '0.00', taxableAmount: '25000.00', cgstAmount: '2250.00', sgstAmount: '2250.00', igstAmount: '0.00', totalAmount: '29500.00' }],
    runs: [], runCount: 1,
    ...extra,
  };
}

describe('"Repeat every" presets', () => {
  it('cover Zoho’s choices and map to unit and interval; anything else is Custom', () => {
    expect(FREQUENCY_PRESETS.map((p) => p.label)).toEqual(['Week', '2 Weeks', 'Month', '2 Months', '3 Months', '6 Months', 'Year', '2 Years', '3 Years']);
    expect(frequencyOf({ frequencyPreset: 'month-6', customInterval: '9', customUnit: 'week' })).toEqual({ unit: 'month', interval: 6 });
    expect(frequencyOf({ frequencyPreset: CUSTOM_FREQUENCY, customInterval: '5', customUnit: 'week' })).toEqual({ unit: 'week', interval: 5 });
    expect(presetKeyOf('year', 2)).toBe('year-2');
    expect(presetKeyOf('week', 3)).toBe(CUSTOM_FREQUENCY);
  });

  it('are worded as the backend words its schedule', () => {
    expect(describeFrequency('month', 1)).toBe('Every month');
    expect(describeFrequency('month', 3)).toBe('Every 3 months');
    expect(describeFrequency('week', 2)).toBe('Every 2 weeks');
    expect(scheduleSummary({ status: 'active', frequencyUnit: 'year', frequencyInterval: 1, nextRunDate: '2027-01-18', endDate: null })).toBe('Every year · next bill 18 Jan 2027');
    expect(scheduleSummary({ status: 'stopped', frequencyUnit: 'week', frequencyInterval: 1, nextRunDate: '2027-01-18', endDate: null })).toBe('Every week · stopped (no bills until resumed)');
    expect(scheduleSummary({ status: 'expired', frequencyUnit: 'month', frequencyInterval: 2, nextRunDate: null, endDate: '2026-12-31' })).toBe('Every 2 months · expired (ended 31 Dec 2026)');
  });
});

describe('form', () => {
  it('builds the body from a preset or a custom schedule; empty terms mean the vendor’s', () => {
    const v = { ...emptyRecurringBillForm('v1', '2026-12-18'), profileName: '  Rent ', state: '27', frequencyPreset: 'month-3', lines: [{ ...emptyRecurringBillForm().lines[0], ...line }] } as Parameters<typeof toRecurringBillBody>[0];
    const body = toRecurringBillBody(v);
    expect(body).toMatchObject({ profileName: 'Rent', vendorId: 'v1', frequencyUnit: 'month', frequencyInterval: 3, startDate: '2026-12-18', endDate: null, paymentTermDays: null, autoApprove: false, sourceOfSupply: '27', reverseCharge: false });
    const custom = toRecurringBillBody({ ...v, frequencyPreset: CUSTOM_FREQUENCY, customInterval: '10', customUnit: 'week', neverExpires: false, endDate: '2027-06-30', paymentTermDays: '30', createAs: 'approved' });
    expect(custom).toMatchObject({ frequencyUnit: 'week', frequencyInterval: 10, endDate: '2027-06-30', paymentTermDays: 30, autoApprove: true });
  });

  it('checks the custom number, the end date and reverse charge with tax-inclusive rates', () => {
    const base = { ...emptyRecurringBillForm('v1', '2026-12-18'), profileName: 'Rent', state: '27', lines: [{ ...emptyRecurringBillForm().lines[0], ...line }] };
    const issues = (v: object) => (recurringBillFormSchema.safeParse(v).error?.issues ?? []).map((i) => i.path.join('.'));
    expect(issues(base)).toEqual([]);
    expect(issues({ ...base, frequencyPreset: CUSTOM_FREQUENCY, customInterval: '100' })).toEqual(['customInterval']);
    expect(issues({ ...base, neverExpires: false, endDate: '' })).toEqual(['endDate']);
    expect(issues({ ...base, neverExpires: false, endDate: '2026-12-01' })).toEqual(['endDate']);
    expect(issues({ ...base, reverseCharge: true, taxInclusive: true })).toEqual(['taxInclusive']);
  });

  it('creates Open (approved) bills by default for people who may approve bills, drafts for everyone else (Zoho default)', () => {
    expect(emptyRecurringBillForm('v1', '2026-12-18', { mayApprove: true }).createAs).toBe('approved');
    expect(emptyRecurringBillForm('v1', '2026-12-18', { mayApprove: false }).createAs).toBe('draft');
    expect(toRecurringBillBody({ ...emptyRecurringBillForm('v1', '2026-12-18', { mayApprove: true }), profileName: 'Rent', state: '27' }).autoApprove).toBe(true);
    // A clone keeps the source's choice, unless the person may not approve bills.
    const labels = { items: new Map<string, string>(), accounts: new Map<string, string>() };
    expect(profileToForm(saved(), labels, { clone: true, today: '2026-12-18', mayApprove: false }).createAs).toBe('draft');
    expect(profileToForm(saved(), labels, { clone: true, today: '2026-12-18', mayApprove: true }).createAs).toBe('approved');
    expect(profileToForm(saved({ autoApprove: false }), labels, { clone: true, today: '2026-12-18', mayApprove: true }).createAs).toBe('draft');
    // Editing shows what is saved, whoever edits.
    expect(profileToForm(saved(), labels, { mayApprove: false }).createAs).toBe('approved');
  });

  it('a clone is named "(copy)", starts today and drops an end date that has passed', () => {
    const labels = { items: new Map<string, string>(), accounts: new Map([['a1', '5000 · Rent']]) };
    const c = profileToForm(saved(), labels, { clone: true, today: '2026-12-18' });
    expect(c).toMatchObject({ profileName: 'Office rent (copy)', partyId: 'v1', frequencyPreset: 'month-3', startDate: '2026-12-18', endDate: '', neverExpires: false, paymentTermDays: '15', createAs: 'approved', orderNumber: 'LEASE-7', state: '27' });
    expect(c.lines[0]).toMatchObject({ description: 'Office rent', accountLabel: '5000 · Rent' });
    const edit = profileToForm(saved(), labels);
    expect(edit).toMatchObject({ profileName: 'Office rent', startDate: '2026-12-01', endDate: '2026-12-10' });
  });
});

describe('due bills and numbering', () => {
  it('a bill is due when an active profile’s next date is today or earlier', () => {
    expect(hasDueBill({ status: 'active', nextRunDate: '2026-12-18' }, '2026-12-18')).toBe(true);
    expect(hasDueBill({ status: 'active', nextRunDate: '2026-12-19' }, '2026-12-18')).toBe(false);
    expect(hasDueBill({ status: 'stopped', nextRunDate: '2026-12-01' }, '2026-12-18')).toBe(false);
    expect(hasDueBill({ status: 'expired', nextRunDate: null }, '2026-12-18')).toBe(false);
  });

  it('generated bills carry the profile number and the bill date', () => {
    expect(placeholderBillNumber('RB-00007', '2026-12-18')).toBe('RB-00007/20261218');
  });
});
