/**
 * Workflow A (cross-module): Customer → Invoice → approval/posting → Payment →
 * Allocation → Journal → Ledger → Reports, against a real organisation
 * database. Uses the dedicated test organisations 9001/9002 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let gst18: string;
let intraCustomer: string;
let interCustomer: string;

interface Invoice {
  id: string;
  invoiceNumber: string;
  status: string;
  version: number;
  total: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  amountPaid: string;
  balanceDue: string;
  supplyType: string;
}
interface Payment {
  id: string;
  paymentNumber: string;
  amount: string;
  amountApplied: string;
  unusedAmount: string;
  status: string;
  allocations: { invoiceId: string; amount: string }[];
}

const consulting = (rate: string, extra: Record<string, unknown> = {}) => ({ description: 'Consulting services', hsnSac: '998311', quantity: '1', rate, taxRateId: gst18, ...extra });

async function draft(customerId: string, invoiceDate: string, lines: unknown[]): Promise<Invoice> {
  return admin.ok<Invoice>(admin.post('/invoices', { customerId, invoiceDate, lines }), 201);
}

async function approved(customerId: string, invoiceDate: string, rate: string): Promise<Invoice> {
  const d = await draft(customerId, invoiceDate, [consulting(rate)]);
  return admin.ok<Invoice>(admin.post(`/invoices/${d.id}/approve`, { version: d.version }));
}

let keySeq = 0;
const idem = () => ({ 'Idempotency-Key': `test-key-${String(Date.now())}-${String(++keySeq)}` });

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  await admin.registerForGst('27');
  gst18 = await admin.taxRateId('GST 18%');
  intraCustomer = (
    await admin.ok<{ id: string }>(
      admin.post('/customers', { displayName: 'Mumbai Retail Pvt Ltd', gstTreatment: 'registered_business', gstin: testGstin('27', 'ABCPE1234F'), paymentTermDays: 30 }),
      201,
    )
  ).id;
  interCustomer = (
    await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Bengaluru Tech LLP', gstTreatment: 'registered_business', gstin: testGstin('29', 'AAAFB1234C') }), 201)
  ).id;
});

afterAll(async () => {
  await rt.close();
});

describe('new organisation defaults', () => {
  it('is provisioned with settings, chart of accounts, tax rates and number series', async () => {
    const settings = await admin.ok<{ baseCurrency: string; fiscalYearStartMonth: number }>(admin.get('/settings/organisation'));
    expect(settings).toMatchObject({ baseCurrency: 'INR', fiscalYearStartMonth: 4 });
    const accounts = await admin.ok<{ systemKey: string | null }[]>(admin.get('/accounts'));
    expect(accounts.filter((a) => a.systemKey).length).toBe(25);
    const series = await admin.ok<{ documentType: string }[]>(admin.get('/settings/number-series'));
    expect(series.map((s) => s.documentType)).toContain('invoice');
  });
});

describe('invoice tax computation (server-side)', () => {
  it('intra-state: ₹50,000 at 18% → CGST 4,500 + SGST 4,500 = ₹59,000', async () => {
    const inv = await draft(intraCustomer, '2026-11-01', [consulting('50000')]);
    expect(inv).toMatchObject({ status: 'draft', supplyType: 'intra_state', taxableTotal: '50000.00', cgstTotal: '4500.00', sgstTotal: '4500.00', igstTotal: '0.00', total: '59000.00', balanceDue: '59000.00' });
    expect(inv.invoiceNumber).toMatch(/^INV-\d{6}$/);
  });

  it('inter-state: IGST 9,000', async () => {
    const inv = await draft(interCustomer, '2026-11-01', [consulting('50000')]);
    expect(inv).toMatchObject({ supplyType: 'inter_state', cgstTotal: '0.00', sgstTotal: '0.00', igstTotal: '9000.00', total: '59000.00' });
  });

  it('ignores client-sent totals (strict body) and rejects invalid lines', async () => {
    await admin.fails(admin.post('/invoices', { customerId: intraCustomer, total: '1.00', lines: [consulting('100')] }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/invoices', { customerId: intraCustomer, lines: [consulting('100', { quantity: '0' })] }), 422, 'line_invalid');
    await admin.fails(admin.post('/invoices', { customerId: intraCustomer, lines: [] }), 400);
  });

  it('drafts can be edited and deleted; the number series keeps moving forward', async () => {
    const inv = await draft(intraCustomer, '2026-11-02', [consulting('1000')]);
    const edited = await admin.ok<Invoice>(admin.put(`/invoices/${inv.id}`, { version: inv.version, lines: [consulting('2000')] }));
    expect(edited.total).toBe('2360.00');
    await admin.fails(admin.put(`/invoices/${inv.id}`, { version: inv.version, lines: [consulting('3000')] }), 409, 'CONCURRENT_UPDATE');
    expect((await admin.delete(`/invoices/${inv.id}`)).status).toBe(204);
    await admin.fails(admin.get(`/invoices/${inv.id}`), 404);
  });
});

describe('approval posts to the ledger', () => {
  it('staff can draft but not approve (backend permission check)', async () => {
    const staff = await Books.signIn(rt, 'staff', '9001');
    const inv = await staff.ok<Invoice>(staff.post('/invoices', { customerId: intraCustomer, invoiceDate: '2026-11-03', lines: [consulting('100')] }), 201);
    await staff.fails(staff.post(`/invoices/${inv.id}/approve`, { version: inv.version }), 403);
    const viewer = await Books.signIn(rt, 'viewer', '9001');
    await viewer.fails(viewer.post('/invoices', { customerId: intraCustomer, lines: [consulting('100')] }), 403);
  });

  it('approval posts Dr AR / Cr Sales / Cr Output CGST+SGST, and an approved invoice is immutable', async () => {
    const inv = await approved(intraCustomer, '2026-11-05', '50000');
    expect(inv.status).toBe('approved');
    const journals = await admin.ok<{ id: string }[]>(admin.get(`/invoices/${inv.id}/journal`));
    expect(journals).toHaveLength(1);
    const entry = await admin.ok<{ lines: { debit: string; credit: string; customerId: string | null; taxComponent: string | null }[]; total: string }>(
      admin.get(`/journals/${journals[0]?.id ?? ''}`),
    );
    expect(entry.total).toBe('59000.00');
    const debits = entry.lines.filter((l) => l.debit !== '0.00');
    expect(debits).toHaveLength(1);
    expect(debits[0]).toMatchObject({ debit: '59000.00', customerId: intraCustomer });
    expect(entry.lines.filter((l) => l.taxComponent).map((l) => [l.taxComponent, l.credit]).sort()).toEqual([
      ['cgst', '4500.00'],
      ['sgst', '4500.00'],
    ]);
    await admin.fails(admin.put(`/invoices/${inv.id}`, { version: inv.version, lines: [consulting('1')] }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/invoices/${inv.id}/approve`, { version: inv.version }), 409, 'INVALID_STATE_TRANSITION');
    expect((await admin.delete(`/invoices/${inv.id}`)).status).toBe(409);
  });

  it('enforces the credit limit at approval', async () => {
    const c = await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Limited Credit Co', gstTreatment: 'consumer', placeOfSupply: '27', creditLimit: '10000.00' }), 201);
    const inv = await draft(c.id, '2026-11-06', [consulting('10000')]);
    await admin.fails(admin.post(`/invoices/${inv.id}/approve`, { version: inv.version }), 422, 'credit_limit_exceeded');
  });

  it('refuses to post into a locked period (and to void into one)', async () => {
    const early = await draft(intraCustomer, '2026-10-15', [consulting('100')]);
    const posted = await approved(intraCustomer, '2026-10-20', '100');
    await admin.ok(admin.put('/settings/lock-date', { lockDate: '2026-10-31', reason: 'October closed' }));
    try {
      await admin.fails(admin.post(`/invoices/${early.id}/approve`, { version: early.version }), 422, 'period_locked');
      await admin.fails(admin.post(`/invoices/${posted.id}/void`, { reason: 'entered twice' }), 422, 'period_locked');
    } finally {
      await admin.ok(admin.put('/settings/lock-date', { lockDate: null, reason: 'reopen for test' }));
    }
    const voided = await admin.ok<Invoice>(admin.post(`/invoices/${posted.id}/void`, { reason: 'entered twice' }));
    expect(voided.status).toBe('void');
    expect(await admin.ok<unknown[]>(admin.get(`/invoices/${posted.id}/journal`))).toHaveLength(2);
  });
});

describe('payments and allocations', () => {
  it('requires an Idempotency-Key, and a retried payment is recorded once', async () => {
    const inv = await approved(intraCustomer, '2026-11-10', '50000');
    const body = { customerId: intraCustomer, paymentDate: '2026-11-15', amount: '20000.00', mode: 'bank_transfer', allocations: [{ invoiceId: inv.id, amount: '20000.00' }] };
    await admin.fails(admin.post('/customer-payments', body), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    const headers = idem();
    const first = await admin.post('/customer-payments', body, headers);
    const retry = await admin.post('/customer-payments', body, headers);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect((retry.body as { data: Payment }).data.id).toBe((first.body as { data: Payment }).data.id);
    await admin.fails(admin.post('/customer-payments', { ...body, amount: '1.00', allocations: [] }, headers), 422, 'IDEMPOTENCY_KEY_REUSED');
    const after = await admin.ok<Invoice>(admin.get(`/invoices/${inv.id}`));
    expect(after).toMatchObject({ status: 'partially_paid', amountPaid: '20000.00', balanceDue: '39000.00' });
  });

  it('allocates later, refuses over-allocation, and voiding a payment restores the invoice', async () => {
    const inv = await approved(intraCustomer, '2026-11-11', '1000');
    const pay = await admin.ok<Payment>(admin.post('/customer-payments', { customerId: intraCustomer, paymentDate: '2026-11-20', amount: '2000.00', mode: 'upi' }, idem()), 201);
    expect(pay).toMatchObject({ amountApplied: '0.00', unusedAmount: '2000.00' });
    await admin.fails(admin.post(`/customer-payments/${pay.id}/allocations`, { allocations: [{ invoiceId: inv.id, amount: '1180.01' }] }), 422, 'over_allocation');
    const allocated = await admin.ok<Payment>(admin.post(`/customer-payments/${pay.id}/allocations`, { allocations: [{ invoiceId: inv.id, amount: '1180.00' }] }));
    expect(allocated).toMatchObject({ amountApplied: '1180.00', unusedAmount: '820.00' });
    expect((await admin.ok<Invoice>(admin.get(`/invoices/${inv.id}`))).status).toBe('paid');
    await admin.fails(admin.post(`/invoices/${inv.id}/void`, { reason: 'mistake' }), 409, 'CONFLICT');

    const voided = await admin.ok<Payment>(admin.post(`/customer-payments/${pay.id}/void`, { reason: 'cheque bounced' }));
    expect(voided).toMatchObject({ status: 'void', amountApplied: '0.00', allocations: [] });
    expect(await admin.ok<Invoice>(admin.get(`/invoices/${inv.id}`))).toMatchObject({ status: 'approved', amountPaid: '0.00', balanceDue: '1180.00' });
    await admin.fails(admin.post(`/customer-payments/${pay.id}/void`, { reason: 'again' }), 409, 'INVALID_STATE_TRANSITION');
  });

  it('refuses a payment allocated to another customer’s invoice', async () => {
    const inv = await approved(interCustomer, '2026-11-12', '100');
    await admin.fails(
      admin.post('/customer-payments', { customerId: intraCustomer, paymentDate: '2026-11-20', amount: '118.00', mode: 'cash', allocations: [{ invoiceId: inv.id, amount: '118.00' }] }, idem()),
      422,
      'invoice_other_customer',
    );
  });

  it('concurrent payments can never over-pay an invoice', async () => {
    const inv = await approved(intraCustomer, '2026-11-13', '10000'); // 11,800
    const attempt = () =>
      admin.post('/customer-payments', { customerId: intraCustomer, paymentDate: '2026-11-21', amount: '11800.00', mode: 'bank_transfer', allocations: [{ invoiceId: inv.id, amount: '11800.00' }] }, idem());
    const results = await Promise.all([attempt(), attempt(), attempt()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422, 422]);
    const after = await admin.ok<Invoice>(admin.get(`/invoices/${inv.id}`));
    expect(after).toMatchObject({ status: 'paid', amountPaid: '11800.00', balanceDue: '0.00' });
  });

  it('concurrent drafts get unique, gap-free invoice numbers', async () => {
    const made = await Promise.all(Array.from({ length: 8 }, () => draft(intraCustomer, '2026-11-14', [consulting('10')])));
    const numbers = made.map((i) => Number(i.invoiceNumber.slice(4))).sort((a, b) => a - b);
    expect(new Set(numbers).size).toBe(8);
    expect((numbers.at(-1) ?? 0) - (numbers[0] ?? 0)).toBe(7);
  });
});

describe('ledger and reports agree', () => {
  it('books balance; trial balance, P&L, balance sheet, cash flow, ageing and GST summary reconcile', async () => {
    const period = 'from=2026-04-01&to=2026-12-31';
    const integrity = await admin.ok<{ balanced: boolean; unbalancedEntries: number }>(admin.get('/accounting/integrity'));
    expect(integrity).toMatchObject({ balanced: true, unbalancedEntries: 0 });

    const tb = await admin.ok<{ balanced: boolean; totalDebit: string }>(admin.get('/reports/trial-balance?asOf=2026-12-31'));
    expect(tb.balanced).toBe(true);

    const bs = await admin.ok<{ balanced: boolean; equity: { currentYearEarnings: string } }>(admin.get('/reports/balance-sheet?asOf=2026-12-31'));
    expect(bs.balanced).toBe(true);
    const pl = await admin.ok<{ netProfit: string; sections: { key: string; total: string }[] }>(admin.get(`/reports/profit-and-loss?${period}`));
    expect(pl.netProfit).toBe(bs.equity.currentYearEarnings);
    const income = pl.sections.find((s) => s.key === 'operating_income');
    expect(Number(income?.total)).toBeGreaterThan(0);

    const cf = await admin.ok<{ reconciled: boolean }>(admin.get(`/reports/cash-flow?${period}`));
    expect(cf.reconciled).toBe(true);

    const ageing = await admin.ok<{ reconciliation: { difference: string; ledgerBalance: string } }>(admin.get('/reports/receivables-ageing?asOf=2026-12-31'));
    expect(ageing.reconciliation.difference).toBe('0.00');
    const balances = await admin.ok<{ total: string }>(admin.get('/reports/customer-balances?asOf=2026-12-31'));
    expect(balances.total).toBe(ageing.reconciliation.ledgerBalance);

    const gst = await admin.ok<{ byComponent: { component: string; outputTax: string }[]; note: string }>(admin.get(`/reports/gst-summary?${period}`));
    const cgst = gst.byComponent.find((c) => c.component === 'cgst');
    const sgst = gst.byComponent.find((c) => c.component === 'sgst');
    expect(cgst?.outputTax).toBe(sgst?.outputTax);
    expect(gst.note).toMatch(/not a GST return/);
  });

  it('exports reports as CSV only with the export permission', async () => {
    const res = await admin.get('/reports/trial-balance?asOf=2026-12-31&format=csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text.split('\r\n')[0]).toBe('code,account,type,debit,credit');
    const viewer = await Books.signIn(rt, 'viewer', '9001');
    expect((await viewer.get('/reports/trial-balance?asOf=2026-12-31')).status).toBe(200);
    expect((await viewer.get('/reports/trial-balance?asOf=2026-12-31&format=csv')).status).toBe(403);
  });
});

describe('tenant isolation', () => {
  it('another organisation gets 404 for this organisation’s invoices, payments and customers', async () => {
    const inv = await approved(intraCustomer, '2026-11-25', '100');
    const beta = await Books.signIn(rt, 'beta-admin', '9002');
    await beta.fails(beta.get(`/invoices/${inv.id}`), 404);
    await beta.fails(beta.get(`/customers/${intraCustomer}`), 404);
    await beta.fails(beta.post(`/invoices/${inv.id}/void`, { reason: 'cross-org attempt' }), 404);
    // A body that references another organisation's record is answered exactly like an unknown id: nothing is revealed.
    const line = [{ description: 'x', quantity: '1', rate: '1' }];
    const crossOrg = await beta.fails(beta.post('/invoices', { customerId: intraCustomer, lines: line }), 422, 'customer_unknown');
    const unknown = await beta.fails(beta.post('/invoices', { customerId: '01900000-0000-7000-8000-000000000000', lines: line }), 422, 'customer_unknown');
    expect(crossOrg.message).toBe(unknown.message);
    const list = await beta.ok<unknown[]>(beta.get('/invoices'));
    expect(list).toHaveLength(0);
  });
});

describe('remaining sales routes', () => {
  it('mark-sent, payment list/detail, sales register and the general ledger drill-down', async () => {
    const inv = await approved(intraCustomer, '2026-11-26', '1000');
    const sent = await admin.ok<Invoice & { sentAt: string | null }>(admin.post(`/invoices/${inv.id}/mark-sent`));
    expect(sent.status).toBe('sent');
    expect(sent.sentAt).not.toBeNull();
    const draftOnly = await draft(intraCustomer, '2026-11-26', [consulting('1')]);
    await admin.fails(admin.post(`/invoices/${draftOnly.id}/mark-sent`), 409, 'INVALID_STATE_TRANSITION');

    const pay = await admin.ok<Payment>(admin.post('/customer-payments', { customerId: intraCustomer, paymentDate: '2026-11-27', amount: '1180.00', mode: 'cheque', reference: 'CHQ 001234', allocations: [{ invoiceId: inv.id, amount: '1180.00' }] }, idem()), 201);
    expect(await admin.ok<Payment>(admin.get(`/customer-payments/${pay.id}`))).toMatchObject({ id: pay.id, amountApplied: '1180.00' });
    const list = await admin.client.get(`/api/v1/customer-payments?customerId=${intraCustomer}&status=recorded&pageSize=100`);
    expect((list.body as { data: Payment[] }).data.map((p) => p.id)).toContain(pay.id);
    expect((await admin.ok<{ status: string }[]>(admin.get('/invoices?status=paid'))).every((i) => i.status === 'paid')).toBe(true);

    const register = await admin.ok<{ rows: { partyId: string; documents: number }[] }>(admin.get('/reports/sales-by-customer?from=2026-04-01&to=2026-12-31'));
    expect(register.rows.find((r) => r.partyId === intraCustomer)?.documents).toBeGreaterThan(0);

    const ar = await admin.accountId('accounts_receivable');
    const gl = await admin.client.get(`/api/v1/reports/general-ledger?accountId=${ar}&from=2026-04-01&to=2026-12-31&pageSize=5`);
    expect(gl.status).toBe(200);
    const body = gl.body as { data: { openingBalance: string; closingBalance: string; lines: unknown[] }; meta: { total: number } };
    expect(body.data.lines.length).toBeLessThanOrEqual(5);
    expect(body.meta.total).toBeGreaterThan(5);
    const tb = await admin.ok<{ rows: { accountId: string; debit: string }[] }>(admin.get('/reports/trial-balance?asOf=2026-12-31'));
    expect(body.data.closingBalance).toBe(tb.rows.find((r) => r.accountId === ar)?.debit);
  });
});
