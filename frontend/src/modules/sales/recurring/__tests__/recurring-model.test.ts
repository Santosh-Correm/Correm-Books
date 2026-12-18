import { describe, expect, it } from 'vitest';
import {
  CUSTOM_FREQUENCY,
  FREQUENCY_PRESETS,
  describeFrequency,
  emptyRecurringForm,
  frequencyOf,
  hasDueInvoice,
  presetKeyOf,
  profileToForm,
  recurringFormSchema,
  scheduleSummary,
  toRecurringBody,
  type RecurringFormValues,
  type RecurringProfile,
} from '../recurring-model';

const line = {
  id: 'l1', lineNumber: 1, itemId: 'item-1', description: 'Monthly retainer', hsnSac: '998311', quantity: '1.000', unit: 'nos', rate: '25000.0000',
  discountType: null, discountValue: null, taxRateId: 'gst18', taxRatePercent: '18', accountId: 'acc-sales', grossAmount: '25000.00', discountAmount: '0.00',
  taxableAmount: '25000.00', cgstAmount: '2250.00', sgstAmount: '2250.00', igstAmount: '0.00', totalAmount: '29500.00',
};

function profile(over: Partial<RecurringProfile> = {}): RecurringProfile {
  return {
    id: 'p1', profileName: 'Acme retainer', customer: { id: 'c1', displayName: 'Acme Traders' }, frequencyUnit: 'month', frequencyInterval: 3, frequency: 'Every 3 months',
    startDate: '2026-12-01', endDate: '2027-06-30', nextRunDate: '2027-03-01', lastRunDate: '2026-12-01', status: 'active', autoApprove: true, total: '29500.00',
    lastError: null, version: 4, paymentTermDays: 30, orderNumber: 'PO-77', placeOfSupply: '29', supplyType: 'intra_state', gstTreatment: 'registered_business',
    customerGstin: null, taxInclusive: false, subTotal: '25000.00', discountTotal: '0.00', taxableTotal: '25000.00', cgstTotal: '2250.00', sgstTotal: '2250.00',
    igstTotal: '0.00', taxTotal: '4500.00', roundOff: '0.00', notes: 'Thanks', terms: null, lastErrorAt: null, stoppedAt: null, createdAt: '2026-11-30T10:00:00.000Z',
    lines: [line], runCount: 1, runs: [], ...over,
  };
}

const labels = { items: new Map([['item-1', 'Retainer']]), accounts: new Map([['acc-sales', 'Sales']]) };

function valid(over: Partial<RecurringFormValues> = {}): RecurringFormValues {
  return { ...emptyRecurringForm('c1'), profileName: 'Retainer', startDate: '2026-12-18', lines: [{ ...emptyRecurringForm().lines[0]!, description: 'Fee', rate: '100' }], ...over };
}

describe('"Repeat every" presets (Zoho wording)', () => {
  it('offers Zoho’s nine choices in order', () => {
    expect(FREQUENCY_PRESETS.map((p) => p.label)).toEqual(['Week', '2 Weeks', 'Month', '2 Months', '3 Months', '6 Months', 'Year', '2 Years', '3 Years']);
  });

  it('maps a schedule to its preset, or to Custom', () => {
    expect(presetKeyOf('month', 3)).toBe('month-3');
    expect(presetKeyOf('week', 2)).toBe('week-2');
    expect(presetKeyOf('week', 3)).toBe(CUSTOM_FREQUENCY);
    expect(presetKeyOf('month', 4)).toBe(CUSTOM_FREQUENCY);
  });

  it('describes the schedule like the server does', () => {
    expect(describeFrequency('month', 1)).toBe('Every month');
    expect(describeFrequency('month', 3)).toBe('Every 3 months');
    expect(describeFrequency('week', 2)).toBe('Every 2 weeks');
    expect(describeFrequency('year', 1)).toBe('Every year');
  });

  it('reads a preset or the custom number and unit', () => {
    expect(frequencyOf({ frequencyPreset: 'month-6', customInterval: '9', customUnit: 'week' })).toEqual({ unit: 'month', interval: 6 });
    expect(frequencyOf({ frequencyPreset: CUSTOM_FREQUENCY, customInterval: '5', customUnit: 'week' })).toEqual({ unit: 'week', interval: 5 });
  });
});

describe('schedule summary', () => {
  it('shows the next invoice date for an active profile', () => {
    expect(scheduleSummary({ status: 'active', frequencyUnit: 'month', frequencyInterval: 1, nextRunDate: '2027-01-18', endDate: null })).toBe('Every month · next invoice 18 Jan 2027');
  });

  it('says when it is stopped or expired', () => {
    expect(scheduleSummary({ status: 'stopped', frequencyUnit: 'month', frequencyInterval: 3, nextRunDate: '2027-01-18', endDate: null })).toBe('Every 3 months · stopped (no invoices until resumed)');
    expect(scheduleSummary({ status: 'expired', frequencyUnit: 'year', frequencyInterval: 1, nextRunDate: null, endDate: '2026-12-31' })).toBe('Every year · expired (ended 31 Dec 2026)');
  });

  it('offers "Create due invoices now" only for an active profile with an invoice dated today or earlier', () => {
    expect(hasDueInvoice({ status: 'active', nextRunDate: '2026-12-18' }, '2026-12-18')).toBe(true);
    expect(hasDueInvoice({ status: 'active', nextRunDate: '2026-12-10' }, '2026-12-18')).toBe(true);
    expect(hasDueInvoice({ status: 'active', nextRunDate: '2026-12-19' }, '2026-12-18')).toBe(false);
    expect(hasDueInvoice({ status: 'stopped', nextRunDate: '2026-12-01' }, '2026-12-18')).toBe(false);
    expect(hasDueInvoice({ status: 'expired', nextRunDate: null }, '2026-12-18')).toBe(false);
  });
});

describe('form rules', () => {
  it('accepts a complete profile', () => {
    expect(recurringFormSchema.safeParse(valid()).success).toBe(true);
  });

  it('needs an end date unless "Never expires", and not before the start', () => {
    const noEnd = recurringFormSchema.safeParse(valid({ neverExpires: false, endDate: '' }));
    expect(noEnd.success).toBe(false);
    expect(noEnd.error?.issues.map((i) => i.path.join('.'))).toContain('endDate');
    const early = recurringFormSchema.safeParse(valid({ neverExpires: false, endDate: '2026-12-17' }));
    expect(early.error?.issues.find((i) => i.path[0] === 'endDate')?.message).toBe('Cannot be before the start date');
    expect(recurringFormSchema.safeParse(valid({ neverExpires: false, endDate: '2026-12-18' })).success).toBe(true);
  });

  it('checks the custom interval only when Custom is chosen', () => {
    expect(recurringFormSchema.safeParse(valid({ frequencyPreset: CUSTOM_FREQUENCY, customInterval: '0' })).success).toBe(false);
    expect(recurringFormSchema.safeParse(valid({ frequencyPreset: CUSTOM_FREQUENCY, customInterval: '100' })).success).toBe(false);
    expect(recurringFormSchema.safeParse(valid({ frequencyPreset: CUSTOM_FREQUENCY, customInterval: '99' })).success).toBe(true);
    expect(recurringFormSchema.safeParse(valid({ frequencyPreset: 'month-1', customInterval: '' })).success).toBe(true);
  });

  it('limits payment terms to 3650 days', () => {
    expect(recurringFormSchema.safeParse(valid({ paymentTermDays: '3651' })).success).toBe(false);
    expect(recurringFormSchema.safeParse(valid({ paymentTermDays: '45' })).success).toBe(true);
  });
});

describe('request body', () => {
  it('sends the chosen schedule, null for "Never expires" and customer terms, and never amounts', () => {
    const body = toRecurringBody(valid({ frequencyPreset: 'month-3', paymentTermDays: '', createAs: 'approved', state: '29', orderNumber: '  ', notes: ' Hi ' }));
    expect(body).toMatchObject({ profileName: 'Retainer', customerId: 'c1', frequencyUnit: 'month', frequencyInterval: 3, startDate: '2026-12-18', endDate: null, paymentTermDays: null, autoApprove: true, placeOfSupply: '29', orderNumber: null, notes: 'Hi', terms: null });
    expect(body).not.toHaveProperty('total');
    expect(body.lines[0]).not.toHaveProperty('totalAmount');
  });

  it('sends the end date, custom schedule and profile terms when set', () => {
    const body = toRecurringBody(valid({ frequencyPreset: CUSTOM_FREQUENCY, customInterval: '10', customUnit: 'week', neverExpires: false, endDate: '2027-12-31', paymentTermDays: '0', createAs: 'draft' }));
    expect(body).toMatchObject({ frequencyUnit: 'week', frequencyInterval: 10, endDate: '2027-12-31', paymentTermDays: 0, autoApprove: false });
    expect(body).not.toHaveProperty('placeOfSupply');
  });
});

describe('editing and cloning a saved profile', () => {
  it('puts every saved field back into the form', () => {
    const f = profileToForm(profile(), labels, { today: '2026-12-18' });
    expect(f).toMatchObject({ profileName: 'Acme retainer', partyId: 'c1', partyLabel: 'Acme Traders', frequencyPreset: 'month-3', startDate: '2026-12-01', endDate: '2027-06-30', neverExpires: false, paymentTermDays: '30', createAs: 'approved', orderNumber: 'PO-77', state: '29', notes: 'Thanks', terms: '' });
    expect(f.lines[0]).toMatchObject({ itemId: 'item-1', itemLabel: 'Retainer', accountLabel: 'Sales', quantity: '1', rate: '25000', taxRateId: 'gst18', orderLineId: null });
  });

  it('shows a non-preset schedule as Custom', () => {
    const f = profileToForm(profile({ frequencyUnit: 'week', frequencyInterval: 3 }), labels);
    expect(f).toMatchObject({ frequencyPreset: CUSTOM_FREQUENCY, customInterval: '3', customUnit: 'week' });
  });

  it('clones with "(copy)" in the name, starting today, keeping a future end date', () => {
    const f = profileToForm(profile(), labels, { clone: true, today: '2026-12-18' });
    expect(f).toMatchObject({ profileName: 'Acme retainer (copy)', startDate: '2026-12-18', endDate: '2027-06-30', neverExpires: false, createAs: 'approved' });
  });

  it('clones without an end date that has already passed, and keeps the name within 100 characters', () => {
    const f = profileToForm(profile({ endDate: '2026-12-01', profileName: 'x'.repeat(100) }), labels, { clone: true, today: '2026-12-18' });
    expect(f.endDate).toBe('');
    expect(f.neverExpires).toBe(false);
    expect(f.profileName).toHaveLength(100);
    expect(recurringFormSchema.safeParse(f).success).toBe(false);
  });

  it('a profile that never expires', () => {
    expect(profileToForm(profile({ endDate: null, paymentTermDays: null, autoApprove: false }), labels)).toMatchObject({ neverExpires: true, endDate: '', paymentTermDays: '', createAs: 'draft' });
  });
});
