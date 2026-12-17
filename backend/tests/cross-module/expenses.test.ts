/**
 * Expenses (Module 10) across modules: GST computation → approval workflow →
 * posting through the ledger → employee reimbursement (idempotent, once only)
 * → void, with trial balance and GST summary checks.
 * Uses the dedicated test organisation 9001 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let staff: Books;
let gst18: string;
let pettyCash: string;
let travel: string;
let supplies: string;
let localVendor: string;
let karnatakaVendor: string;
let unregisteredVendor: string;
let customer: string;

interface Expense {
  id: string;
  status: string;
  version: number;
  paidBy: string;
  total: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  supplyType: string;
  rejectionReason: string | null;
  reimbursement: { date: string; paidFromAccountId: string | null } | null;
  lines: { description: string; amount: string; taxableAmount: string }[];
}
interface JournalLine {
  account: { id: string; name: string };
  debit: string;
  credit: string;
  taxComponent: string | null;
}
interface Journal {
  id: string;
  source: { id: string | null };
  reversalOfId: string | null;
}

let keySeq = 0;
const idem = (key?: string) => ({ 'Idempotency-Key': key ?? `expense-test-${String(Date.now())}-${String(++keySeq)}` });

async function journalsOf(sourceType: string, sourceId: string): Promise<Journal[]> {
  return admin.ok<Journal[]>(admin.get(`/journals?sourceType=${sourceType}&sourceId=${sourceId}`));
}

async function postingOf(sourceType: string, sourceId: string): Promise<JournalLine[]> {
  const original = (await journalsOf(sourceType, sourceId)).find((j) => j.source.id === sourceId && !j.reversalOfId);
  if (!original) throw new Error(`no posting for ${sourceType} ${sourceId}`);
  return (await admin.ok<{ lines: JournalLine[] }>(admin.get(`/journals/${original.id}`))).lines;
}

const line = (l: JournalLine) => [l.account.name, l.debit, l.credit];

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  staff = await Books.signIn(rt, 'staff', '9001');
  await admin.registerForGst('27');
  gst18 = await admin.taxRateId('GST 18%');
  pettyCash = await admin.accountId('petty_cash');
  travel = await admin.accountId('Travel Expense');
  supplies = await admin.accountId('Office Supplies');
  localVendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Mumbai Cabs', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCM1234C') }), 201)).id;
  karnatakaVendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Bengaluru Hotels', gstTreatment: 'registered_business', gstin: testGstin('29', 'AABCB1234H') }), 201)).id;
  unregisteredVendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Corner Tea Stall', gstTreatment: 'unregistered_business', sourceOfSupply: '27' }), 201)).id;
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Thane Traders', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('company-paid expenses', () => {
  let expense: Expense;

  it('computes GST on the server and posts at approval: Dr expense + Input GST, Cr paid-through account', async () => {
    expense = await admin.ok<Expense>(
      admin.post('/expenses', { expenseDate: '2026-11-05', paidBy: 'company', paidThroughAccountId: pettyCash, vendorId: localVendor, reference: 'CAB-77', lines: [{ accountId: travel, amount: '1000', taxRateId: gst18 }] }),
      201,
    );
    expect(expense).toMatchObject({ status: 'draft', supplyType: 'intra_state', taxableTotal: '1000.00', cgstTotal: '90.00', sgstTotal: '90.00', igstTotal: '0.00', total: '1180.00' });
    expect(expense.lines[0]?.description).toBe('Travel Expense');
    expect(await journalsOf('expense', expense.id)).toHaveLength(0);

    expense = await admin.ok<Expense>(admin.post(`/expenses/${expense.id}/submit`, { version: expense.version }));
    expect(expense.status).toBe('submitted');
    expense = await admin.ok<Expense>(admin.post(`/expenses/${expense.id}/approve`, { version: expense.version }));
    expect(expense.status).toBe('approved');

    const lines = await postingOf('expense', expense.id);
    expect(lines.map(line)).toEqual(
      expect.arrayContaining([
        ['Travel Expense', '1000.00', '0.00'],
        ['Input CGST', '90.00', '0.00'],
        ['Input SGST', '90.00', '0.00'],
        ['Petty Cash', '0.00', '1180.00'],
      ]),
    );
    expect(lines.filter((l) => l.taxComponent).map((l) => l.taxComponent).sort()).toEqual(['cgst', 'sgst']);
  });

  it('uses IGST for a supplier in another state and splits lines across categories', async () => {
    const e = await admin.ok<Expense>(
      admin.post('/expenses', {
        expenseDate: '2026-11-06', paidBy: 'company', paidThroughAccountId: pettyCash, vendorId: karnatakaVendor,
        lines: [{ accountId: travel, amount: '2000', taxRateId: gst18, description: 'Hotel stay' }, { accountId: supplies, amount: '500' }],
      }),
      201,
    );
    expect(e).toMatchObject({ supplyType: 'inter_state', igstTotal: '360.00', cgstTotal: '0.00', total: '2860.00' });
    const approved = await admin.ok<Expense>(admin.post(`/expenses/${e.id}/approve`, { version: e.version }));
    expect(approved.status).toBe('approved');
    expect((await postingOf('expense', e.id)).map(line)).toEqual(
      expect.arrayContaining([['Travel Expense', '2000.00', '0.00'], ['Office Supplies', '500.00', '0.00'], ['Input IGST', '360.00', '0.00'], ['Petty Cash', '0.00', '2860.00']]),
    );
  });

  it('refuses edits after approval and voids by reversing the posting on the expense date', async () => {
    await admin.fails(admin.put(`/expenses/${expense.id}`, { version: expense.version, reference: 'changed' }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.delete(`/expenses/${expense.id}`), 409, 'INVALID_STATE_TRANSITION');
    const voided = await admin.ok<Expense>(admin.post(`/expenses/${expense.id}/void`, { reason: 'Duplicate entry' }));
    expect(voided.status).toBe('void');
    const journals = await journalsOf('expense', expense.id);
    expect(journals.filter((j) => j.reversalOfId)).toHaveLength(1);
    await admin.fails(admin.post(`/expenses/${expense.id}/void`, { reason: 'again' }), 409, 'INVALID_STATE_TRANSITION');
  });
});

describe('validation', () => {
  let base: { expenseDate: string; lines: { accountId: string; amount: string }[] };
  beforeAll(() => {
    base = { expenseDate: '2026-11-07', lines: [{ accountId: travel, amount: '100' }] };
  });

  it('requires the right payer details', async () => {
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'company' }), 422, 'paid_through_required');
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'employee' }), 422, 'employee_required');
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'employee', employeeName: 'Asha', paidThroughAccountId: pettyCash }), 422, 'paid_through_not_allowed');
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: pettyCash, employeeName: 'Asha' }), 422, 'employee_not_allowed');
  });

  it('refuses accounts that cannot be used and GST from a supplier who cannot charge it', async () => {
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: travel }), 422, 'account_not_allowed');
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: await admin.accountId('input_igst') }), 422, 'account_not_allowed');
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: pettyCash, lines: [{ accountId: await admin.accountId('input_cgst'), amount: '100' }] }), 422, 'account_not_allowed');
    await admin.fails(
      admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: pettyCash, vendorId: unregisteredVendor, lines: [{ accountId: travel, amount: '100', taxRateId: gst18 }] }),
      422,
      'gst_not_applicable',
    );
    const untaxed = await admin.ok<Expense>(admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: pettyCash, vendorId: unregisteredVendor }), 201);
    expect(untaxed.total).toBe('100.00');
  });

  it('requires a customer for a billable expense', async () => {
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: pettyCash, billable: true }), 422, 'customer_required');
    const billable = await admin.ok<Expense & { customer: { id: string } | null; billable: boolean }>(admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: pettyCash, billable: true, customerId: customer }), 201);
    expect(billable.billable).toBe(true);
    expect(billable.customer?.id).toBe(customer);
    const list = await admin.ok<{ id: string }[]>(admin.get(`/expenses?billable=true&customerId=${customer}`));
    expect(list.map((e) => e.id)).toContain(billable.id);
  });

  it('rejects malformed input before any business rule', async () => {
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: pettyCash, lines: [{ accountId: travel, amount: '10.555' }] }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'company', paidThroughAccountId: pettyCash, lines: [] }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/expenses', { ...base, paidBy: 'someone' }), 400, 'VALIDATION_FAILED');
  });
});

describe('employee-paid expenses: approval workflow and reimbursement', () => {
  let claim: Expense;

  it('lets staff record and submit a claim but not approve it', async () => {
    claim = await staff.ok<Expense>(
      staff.post('/expenses', { expenseDate: '2026-11-10', paidBy: 'employee', employeeName: 'Asha Patil', vendorId: localVendor, lines: [{ accountId: travel, amount: '500', taxRateId: gst18 }] }),
      201,
    );
    expect(claim.total).toBe('590.00');
    claim = await staff.ok<Expense>(staff.post(`/expenses/${claim.id}/submit`, { version: claim.version }));
    expect(claim.status).toBe('submitted');
    await staff.fails(staff.post(`/expenses/${claim.id}/approve`, { version: claim.version }), 403, 'FORBIDDEN');
    await staff.fails(staff.post(`/expenses/${claim.id}/reject`, { version: claim.version, reason: 'no' }), 403, 'FORBIDDEN');
  });

  it('is rejected with a reason, corrected (back to draft) and resubmitted', async () => {
    await admin.fails(admin.post(`/expenses/${claim.id}/reject`, { version: claim.version + 1, reason: 'Stale version' }), 409, 'CONCURRENT_UPDATE');
    claim = await admin.ok<Expense>(admin.post(`/expenses/${claim.id}/reject`, { version: claim.version, reason: 'Attach the receipt amount without tip' }));
    expect(claim).toMatchObject({ status: 'rejected', rejectionReason: 'Attach the receipt amount without tip' });
    await admin.fails(admin.post(`/expenses/${claim.id}/approve`, { version: claim.version }), 409, 'INVALID_STATE_TRANSITION');
    claim = await staff.ok<Expense>(staff.put(`/expenses/${claim.id}`, { version: claim.version, lines: [{ accountId: travel, amount: '400', taxRateId: gst18 }] }));
    expect(claim).toMatchObject({ status: 'draft', rejectionReason: null, total: '472.00' });
    claim = await staff.ok<Expense>(staff.post(`/expenses/${claim.id}/submit`, { version: claim.version }));
  });

  it('posts the claim as owed to the employee when approved', async () => {
    await staff.fails(staff.post(`/expenses/${claim.id}/reimbursement`, { paidFromAccountId: pettyCash }, idem()), 403, 'FORBIDDEN');
    await admin.fails(admin.post(`/expenses/${claim.id}/reimbursement`, { paidFromAccountId: pettyCash }, idem()), 409, 'INVALID_STATE_TRANSITION');
    claim = await admin.ok<Expense>(admin.post(`/expenses/${claim.id}/approve`, { version: claim.version }));
    expect((await postingOf('expense', claim.id)).map(line)).toEqual(
      expect.arrayContaining([['Travel Expense', '400.00', '0.00'], ['Input CGST', '36.00', '0.00'], ['Input SGST', '36.00', '0.00'], ['Employee Reimbursements', '0.00', '472.00']]),
    );
  });

  it('reimburses exactly once: a retry with the same key replays, a second reimbursement is refused', async () => {
    await admin.fails(admin.post(`/expenses/${claim.id}/reimbursement`, { paidFromAccountId: pettyCash }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    await admin.fails(admin.post(`/expenses/${claim.id}/reimbursement`, { paidFromAccountId: pettyCash, reimbursementDate: '2026-11-09' }, idem()), 422, 'invalid_date');
    const key = idem();
    const first = await admin.ok<Expense>(admin.post(`/expenses/${claim.id}/reimbursement`, { paidFromAccountId: pettyCash, reimbursementDate: '2026-11-20' }, key), 201);
    expect(first).toMatchObject({ status: 'reimbursed', reimbursement: { date: '2026-11-20', paidFromAccountId: pettyCash } });
    const replay = await admin.ok<Expense>(admin.post(`/expenses/${claim.id}/reimbursement`, { paidFromAccountId: pettyCash, reimbursementDate: '2026-11-20' }, key), 201);
    expect(replay.version).toBe(first.version);
    await admin.fails(admin.post(`/expenses/${claim.id}/reimbursement`, { paidFromAccountId: pettyCash, reimbursementDate: '2026-11-20' }, idem()), 422, 'already_reimbursed');
    expect(await journalsOf('expense_reimbursement', claim.id)).toHaveLength(1);
    expect((await postingOf('expense_reimbursement', claim.id)).map(line)).toEqual([
      ['Employee Reimbursements', '472.00', '0.00'],
      ['Petty Cash', '0.00', '472.00'],
    ]);
    claim = first;
  });

  it('cannot void a reimbursed expense until the reimbursement is voided; then it can be reimbursed again', async () => {
    await admin.fails(admin.post(`/expenses/${claim.id}/void`, { reason: 'Wrong claim' }), 422, 'expense_reimbursed');
    claim = await admin.ok<Expense>(admin.post(`/expenses/${claim.id}/reimbursement/void`, { reason: 'Cheque bounced' }));
    expect(claim).toMatchObject({ status: 'approved', reimbursement: null });
    const again = await admin.ok<Expense>(admin.post(`/expenses/${claim.id}/reimbursement`, { paidFromAccountId: pettyCash, reimbursementDate: '2026-11-25' }, idem()), 201);
    expect(again.status).toBe('reimbursed');
    const journals = await journalsOf('expense_reimbursement', claim.id);
    expect(journals).toHaveLength(3); // first, its reversal, the second
    expect(journals.filter((j) => j.reversalOfId)).toHaveLength(1);
  });

  it('serialises concurrent reimbursements: exactly one succeeds', async () => {
    let e = await admin.ok<Expense>(admin.post('/expenses', { expenseDate: '2026-11-12', paidBy: 'employee', employeeName: 'Ravi Kumar', lines: [{ accountId: supplies, amount: '250' }] }), 201);
    e = await admin.ok<Expense>(admin.post(`/expenses/${e.id}/approve`, { version: e.version }));
    const results = await Promise.all([1, 2].map(() => admin.post(`/expenses/${e.id}/reimbursement`, { paidFromAccountId: pettyCash, reimbursementDate: '2026-11-21' }, idem())));
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await journalsOf('expense_reimbursement', e.id)).toHaveLength(1);
  });

  it('serialises concurrent approvals: exactly one posting', async () => {
    const e = await admin.ok<Expense>(admin.post('/expenses', { expenseDate: '2026-11-13', paidBy: 'company', paidThroughAccountId: pettyCash, lines: [{ accountId: supplies, amount: '75' }] }), 201);
    const results = await Promise.all([1, 2].map(() => admin.post(`/expenses/${e.id}/approve`, { version: e.version })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await journalsOf('expense', e.id)).toHaveLength(1);
  });
});

describe('reports', () => {
  it('keep the books balanced and include expense input tax in the GST summary', async () => {
    const tb = await admin.ok<{ balanced: boolean; totalDebit: string; totalCredit: string; rows: { name: string; debit: string; credit: string }[] }>(admin.get('/reports/trial-balance?asOf=2026-11-30'));
    expect(tb.balanced).toBe(true);
    expect(tb.totalDebit).toBe(tb.totalCredit);
    // Every approved employee claim is reimbursed, so nothing is owed to employees.
    const owed = tb.rows.find((r) => r.name === 'Employee Reimbursements');
    expect(owed === undefined || (owed.debit === '0.00' && owed.credit === '0.00')).toBe(true);

    const gst = await admin.ok<{ byComponent: { component: string; inputTaxCredit: string }[] }>(admin.get('/reports/gst-summary?from=2026-11-01&to=2026-11-30'));
    const input = Object.fromEntries(gst.byComponent.map((c) => [c.component, c.inputTaxCredit]));
    // CGST: 36 (claim; the 90 of the voided expense was reversed). IGST: 360.
    expect(input).toMatchObject({ cgst: '36.00', sgst: '36.00', igst: '360.00' });
  });
});
