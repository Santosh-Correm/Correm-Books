import { describe, expect, it } from 'vitest';
import { emptyPartyForm, partyFormSchema, type PartyFormValues } from '../party-form-model';

const form = (over: Partial<PartyFormValues>): PartyFormValues => ({ ...emptyPartyForm(), displayName: 'Acme Traders', gstTreatment: 'registered_business', gstin: '27AAPFU0939F1ZV', ...over });
const issues = (v: PartyFormValues) => {
  const r = partyFormSchema.safeParse(v);
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
};

describe('party form rules (mirror the backend GST rules)', () => {
  it('accepts a consistent registered business', () => {
    expect(issues(form({ pan: 'AAPFU0939F', state: '27' }))).toEqual({});
  });

  it('requires a GSTIN for registered treatments and refuses one for unregistered', () => {
    expect(issues(form({ gstin: '' }))).toHaveProperty('gstin');
    expect(issues(form({ gstTreatment: 'consumer' }))).toHaveProperty('gstin');
    expect(issues(form({ gstTreatment: 'consumer', gstin: '' }))).toEqual({});
  });

  it('checks the PAN and state against the GSTIN', () => {
    expect(issues(form({ pan: 'ABCDE1234F' }))).toHaveProperty('pan');
    expect(issues(form({ state: '29' }))).toHaveProperty('state');
    // A special economic zone may be in another state than its GSTIN
    expect(issues(form({ gstTreatment: 'special_economic_zone', state: '29' }))).toEqual({});
  });

  it('checks the PAN holder type (4th letter) as the backend does', () => {
    const consumer = (pan: string) => issues(form({ gstTreatment: 'consumer', gstin: '', pan }));
    expect(consumer('ABCPK1234F')).toEqual({});
    expect(consumer('abcpk1234f')).toEqual({});
    expect(consumer('ABCDE1234F')).toHaveProperty('pan', 'PAN must be 5 letters, 4 digits and a letter (the 4th letter is the holder type).');
    expect(consumer('ABCP1234F')).toHaveProperty('pan');
  });

  it('puts overseas parties in state 96', () => {
    expect(issues(form({ gstTreatment: 'overseas', gstin: '', state: '27' }))).toHaveProperty('state');
    expect(issues(form({ gstTreatment: 'overseas', gstin: '', state: '96' }))).toEqual({});
  });

  it('needs a date for an opening balance', () => {
    expect(issues(form({ openingBalance: '15000' }))).toHaveProperty('openingBalanceDate');
    expect(issues(form({ openingBalance: '15000', openingBalanceDate: '2026-03-31' }))).toEqual({});
  });

  it('allows only one primary contact', () => {
    const c = { salutation: '', firstName: 'A', lastName: '', email: '', phone: '', mobile: '', designation: '', department: '', isPrimary: true };
    expect(issues(form({ contacts: [c, { ...c, firstName: 'B' }] }))).toHaveProperty('contacts');
  });
});
