/**
 * Credit notes (Module 3) and vendor credits (Module 4) across modules:
 * document → GST → posting (mirror of the invoice/bill) → application to open
 * documents → refunds → void, with ledger, GST summary and ageing checks.
 * Uses the dedicated test organisation 9001 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let gst18: string;
let pettyCash: string;
let customer: string;
let otherCustomer: string;
let vendor: string;

interface Doc {
  id: string;
  status: string;
  version: number;
  total: string;
  balanceDue: string;
  amountPaid: string;
  creditsApplied: string;
}
interface Credit {
  id: string;
  status: string;
  version: number;
  total: string;
  taxTotal: string;
  amountApplied: string;
  amountRefunded: string;
  balance: string;
  applications: { id: string; amount: string }[];
  refunds: { id: string; amount: string; status: string }[];
}
interface JournalLine {
  account: { name: string; systemKey?: string | null };
  debit: string;
  credit: string;
  customerId: string | null;
  vendorId: string | null;
  taxComponent: string | null;
}

let keySeq = 0;
const idem = () => ({ 'Idempotency-Key': `credit-test-${String(Date.now())}-${String(++keySeq)}` });
const service = (rate: string) => ({ description: 'Consulting services', hsnSac: '998311', quantity: '1', rate, taxRateId: gst18 });
const supplies = (rate: string) => ({ description: 'Office supplies', quantity: '1', rate, taxRateId: gst18 });

async function approve<T extends { id: string; version: number }>(path: string, body: Record<string, unknown>): Promise<T> {
  const d = await admin.ok<T>(admin.post(path, body), 201);
  return admin.ok<T>(admin.post(`${path}/${d.id}/approve`, { version: d.version }));
}

async function postingOf(sourceType: string, sourceId: string): Promise<JournalLine[]> {
  const list = await admin.ok<{ id: string; source: { id: string | null }; reversalOfId: string | null }[]>(admin.get(`/journals?sourceType=${sourceType}&sourceId=${sourceId}`));
  const original = list.find((j) => j.source.id === sourceId && !j.reversalOfId);
  if (!original) throw new Error(`no posting for ${sourceType} ${sourceId}`);
  return (await admin.ok<{ lines: JournalLine[] }>(admin.get(`/journals/${original.id}`))).lines;
}

const sides = (lines: JournalLine[], pred: (l: JournalLine) => boolean) => lines.filter(pred).map((l) => [l.debit, l.credit]);

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  await admin.registerForGst('27');
  gst18 = await admin.taxRateId('GST 18%');
  pettyCash = await admin.accountId('petty_cash');
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Thane Traders', gstTreatment: 'registered_business', gstin: testGstin('27', 'AAACT1234Q') }), 201)).id;
  otherCustomer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Nashik Foods', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
  vendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Pune Supplies', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCS1234E') }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('credit notes (sales)', () => {
  let invoice: Doc;
  let note: Credit;

  it('posts the exact mirror of an invoice: Dr income + Output GST, Cr Accounts Receivable', async () => {
    invoice = await approve<Doc>('/invoices', { customerId: customer, invoiceDate: '2026-11-02', lines: [service('10000')] });
    expect(invoice.total).toBe('11800.00');
    note = await approve<Credit>('/credit-notes', { customerId: customer, invoiceId: invoice.id, creditNoteDate: '2026-11-05', reason: 'Fee correction', lines: [service('2000')] });
    expect(note).toMatchObject({ status: 'open', total: '2360.00', taxTotal: '360.00', balance: '2360.00' });
    const lines = await postingOf('credit_note', note.id);
    expect(sides(lines, (l) => l.customerId === customer)).toEqual([['0.00', '2360.00']]);
    expect(sides(lines, (l) => l.taxComponent === 'cgst')).toEqual([['180.00', '0.00']]);
    expect(sides(lines, (l) => l.taxComponent === 'sgst')).toEqual([['180.00', '0.00']]);
    expect(sides(lines, (l) => l.account.name === 'Sales')).toEqual([['2000.00', '0.00']]);
  });

  it('refuses a reference to another customer’s invoice and a date before the invoice', async () => {
    await admin.fails(admin.post('/credit-notes', { customerId: otherCustomer, invoiceId: invoice.id, lines: [service('10')] }), 422, 'invoice_other_customer');
    await admin.fails(admin.post('/credit-notes', { customerId: customer, invoiceId: invoice.id, creditNoteDate: '2026-11-01', lines: [service('10')] }), 422, 'invalid_date');
  });

  it('applies to the invoice: the invoice shows credits applied, the credit note closes', async () => {
    note = await admin.ok<Credit>(admin.post(`/credit-notes/${note.id}/applications`, { appliedDate: '2026-11-05', applications: [{ invoiceId: invoice.id, amount: '2360.00' }] }));
    expect(note).toMatchObject({ status: 'closed', amountApplied: '2360.00', balance: '0.00' });
    const inv = await admin.ok<Doc>(admin.get(`/invoices/${invoice.id}`));
    expect(inv).toMatchObject({ status: 'partially_paid', amountPaid: '0.00', creditsApplied: '2360.00', balanceDue: '9440.00' });
  });

  it('cannot apply more than the balance, nor to another customer’s invoice', async () => {
    const other = await approve<Doc>('/invoices', { customerId: otherCustomer, invoiceDate: '2026-11-02', lines: [service('100')] });
    const small = await approve<Credit>('/credit-notes', { customerId: customer, creditNoteDate: '2026-11-06', lines: [service('100')] });
    await admin.fails(admin.post(`/credit-notes/${small.id}/applications`, { applications: [{ invoiceId: invoice.id, amount: '200.00' }] }), 422, 'over_allocation');
    await admin.fails(admin.post(`/credit-notes/${small.id}/applications`, { applications: [{ invoiceId: other.id, amount: '10.00' }] }), 422, 'invoice_other_customer');
    await admin.fails(admin.post(`/credit-notes/${note.id}/applications`, { applications: [{ invoiceId: invoice.id, amount: '1.00' }] }), 422, 'credit_note_not_open');
  });

  it('removing an application makes the invoice due again and reopens the credit note', async () => {
    const appId = note.applications[0]?.id ?? '';
    note = await admin.ok<Credit>(admin.delete(`/credit-notes/${note.id}/applications/${appId}`));
    expect(note).toMatchObject({ status: 'open', amountApplied: '0.00', balance: '2360.00' });
    expect(await admin.ok<Doc>(admin.get(`/invoices/${invoice.id}`))).toMatchObject({ status: 'approved', creditsApplied: '0.00', balanceDue: '11800.00' });
  });

  it('refunds are idempotent money movements: Dr Accounts Receivable, Cr cash', async () => {
    const body = { refundDate: '2026-11-07', amount: '1000.00', mode: 'cash', paidFromAccountId: pettyCash };
    await admin.fails(admin.post(`/credit-notes/${note.id}/refunds`, body), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    const headers = idem();
    const first = await admin.post(`/credit-notes/${note.id}/refunds`, body, headers);
    expect(first.status).toBe(201);
    const replay = await admin.post(`/credit-notes/${note.id}/refunds`, body, headers);
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    note = await admin.ok<Credit>(admin.get(`/credit-notes/${note.id}`));
    expect(note).toMatchObject({ amountRefunded: '1000.00', balance: '1360.00', status: 'open' });
    expect(note.refunds).toHaveLength(1);
    const lines = await postingOf('credit_note_refund', note.refunds[0]?.id ?? '');
    expect(sides(lines, (l) => l.customerId === customer)).toEqual([['1000.00', '0.00']]);
    expect(sides(lines, (l) => l.account.name === 'Petty Cash')).toEqual([['0.00', '1000.00']]);
    await admin.fails(admin.post(`/credit-notes/${note.id}/refunds`, { ...body, amount: '5000.00' }, idem()), 422, 'over_allocation');
  });

  it('a credit note in use cannot be voided; after the refund is voided it can (posting reversed)', async () => {
    await admin.fails(admin.post(`/credit-notes/${note.id}/void`, { reason: 'Issued in error' }), 422, 'credit_note_in_use');
    note = await admin.ok<Credit>(admin.post(`/credit-notes/${note.id}/refunds/${note.refunds[0]?.id ?? ''}/void`, { reason: 'Cheque bounced' }));
    expect(note).toMatchObject({ amountRefunded: '0.00', balance: '2360.00' });
    note = await admin.ok<Credit>(admin.post(`/credit-notes/${note.id}/void`, { reason: 'Issued in error' }));
    expect(note.status).toBe('void');
    const entries = await admin.ok<{ reversalOfId: string | null }[]>(admin.get(`/journals?sourceType=credit_note&sourceId=${note.id}`));
    expect(entries.filter((e) => e.reversalOfId !== null)).toHaveLength(1);
  });

  it('staff can draft a credit note but not approve it', async () => {
    const staff = await Books.signIn(rt, 'staff', '9001');
    const d = await staff.ok<Credit>(staff.post('/credit-notes', { customerId: customer, lines: [service('50')] }), 201);
    await staff.fails(staff.post(`/credit-notes/${d.id}/approve`, { version: d.version }), 403, 'FORBIDDEN');
  });

  it('concurrent applications of one credit note never exceed its balance', async () => {
    const a = await approve<Doc>('/invoices', { customerId: customer, invoiceDate: '2026-11-08', lines: [service('1000')] });
    const b = await approve<Doc>('/invoices', { customerId: customer, invoiceDate: '2026-11-08', lines: [service('1000')] });
    const cn = await approve<Credit>('/credit-notes', { customerId: customer, creditNoteDate: '2026-11-08', lines: [service('1000')] });
    const results = await Promise.all([
      admin.post(`/credit-notes/${cn.id}/applications`, { appliedDate: '2026-11-08', applications: [{ invoiceId: a.id, amount: '1180.00' }] }),
      admin.post(`/credit-notes/${cn.id}/applications`, { appliedDate: '2026-11-08', applications: [{ invoiceId: b.id, amount: '1180.00' }] }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    const after = await admin.ok<Credit>(admin.get(`/credit-notes/${cn.id}`));
    expect(after).toMatchObject({ amountApplied: '1180.00', balance: '0.00', status: 'closed' });
  });
});

describe('vendor credits (purchases)', () => {
  let bill: Doc;

  it('posts the mirror of a bill: Dr Accounts Payable, Cr expense + Input GST; applies to the bill', async () => {
    bill = await approve<Doc>('/bills', { vendorId: vendor, billNumber: 'PS-77', billDate: '2026-11-02', lines: [supplies('10000')] });
    const vc = await approve<Credit>('/vendor-credits', { vendorId: vendor, billId: bill.id, vendorReference: 'PS-CN-1', vendorCreditDate: '2026-11-04', lines: [supplies('1000')] });
    expect(vc).toMatchObject({ status: 'open', total: '1180.00', balance: '1180.00' });
    const lines = await postingOf('vendor_credit', vc.id);
    expect(sides(lines, (l) => l.vendorId === vendor)).toEqual([['1180.00', '0.00']]);
    expect(sides(lines, (l) => l.taxComponent === 'cgst')).toEqual([['0.00', '90.00']]);
    const applied = await admin.ok<Credit>(admin.post(`/vendor-credits/${vc.id}/applications`, { appliedDate: '2026-11-04', applications: [{ billId: bill.id, amount: '1180.00' }] }));
    expect(applied).toMatchObject({ status: 'closed', balance: '0.00' });
    expect(await admin.ok<Doc>(admin.get(`/bills/${bill.id}`))).toMatchObject({ status: 'partially_paid', amountPaid: '0.00', creditsApplied: '1180.00', balanceDue: '10620.00' });
  });

  it('a reverse-charge vendor credit reverses the RCM liability and the input credit', async () => {
    const vc = await approve<Credit>('/vendor-credits', { vendorId: vendor, reverseCharge: true, vendorCreditDate: '2026-11-04', lines: [supplies('1000')] });
    expect(vc.total).toBe('1000.00');
    const lines = await postingOf('vendor_credit', vc.id);
    expect(sides(lines, (l) => l.vendorId === vendor)).toEqual([['1000.00', '0.00']]);
    expect(sides(lines, (l) => l.taxComponent === 'cgst').sort()).toEqual([['0.00', '90.00'], ['90.00', '0.00']]);
  });

  it('a refund received posts Dr cash / Cr Accounts Payable', async () => {
    const vc = await approve<Credit>('/vendor-credits', { vendorId: vendor, vendorCreditDate: '2026-11-05', lines: [supplies('500')] });
    const after = await admin.ok<Credit>(admin.post(`/vendor-credits/${vc.id}/refunds`, { refundDate: '2026-11-06', amount: '590.00', mode: 'cash', depositAccountId: pettyCash }, idem()), 201);
    expect(after).toMatchObject({ status: 'closed', amountRefunded: '590.00', balance: '0.00' });
    const lines = await postingOf('vendor_credit_refund', after.refunds[0]?.id ?? '');
    expect(sides(lines, (l) => l.vendorId === vendor)).toEqual([['0.00', '590.00']]);
    expect(sides(lines, (l) => l.account.name === 'Petty Cash')).toEqual([['590.00', '0.00']]);
  });
});

describe('reports stay consistent with credits', () => {
  it('trial balance balances; GST summary nets credit notes and vendor credits', async () => {
    const tb = await admin.ok<{ balanced: boolean; totalDebit: string; totalCredit: string }>(admin.get('/reports/trial-balance?asOf=2026-11-30'));
    expect(tb.balanced).toBe(true);
    expect(tb.totalDebit).toBe(tb.totalCredit);
    const gst = await admin.ok<{ byComponent: { component: string; outputTax: string; inputTaxCredit: string; reverseChargeTax: string }[] }>(admin.get('/reports/gst-summary?from=2026-11-01&to=2026-11-30'));
    const cgst = gst.byComponent.find((c) => c.component === 'cgst');
    // Output: invoices 900 + 9 (100) + 90 + 90 = 1089; credit notes still approved: 9 (100) + 90 (1000); the voided one is reversed.
    expect(cgst?.outputTax).toBe('990.00');
    // Input: bill 900 − vendor credit 90 − RCM vendor credit 90 − vendor credit 45 = 675.
    expect(cgst?.inputTaxCredit).toBe('675.00');
    expect(cgst?.reverseChargeTax).toBe('-90.00');
  });

  it('receivables ageing counts credits applied and reconciles to the ledger', async () => {
    const ageing = await admin.ok<{ documents: { number: string; balance: string }[]; reconciliation: { ledgerBalance: string; documentsOutstanding: string } }>(admin.get('/reports/receivables-ageing?asOf=2026-11-30'));
    const inv = ageing.documents.find((d) => d.balance === '11800.00');
    expect(inv).toBeDefined();
    // The unapplied 118.00 credit note is the only non-document item on AR as of 30 Nov
    // (a credit applied after that date would still count as unapplied on 30 Nov).
    const diff = Number(ageing.reconciliation.ledgerBalance) - Number(ageing.reconciliation.documentsOutstanding);
    expect(diff.toFixed(2)).toBe('-118.00');
  });
});
