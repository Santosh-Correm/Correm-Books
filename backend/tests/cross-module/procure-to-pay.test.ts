/**
 * Workflow B (cross-module): Vendor → Bill → approval/posting (input tax,
 * reverse charge) → Vendor payment → Allocation → Ledger → Reports.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantClient } from '../../src/database/prisma-client.js';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let db: TenantClient;
let gst18: string;
let pettyCash: string;
let registeredVendor: string;
let unregisteredVendor: string;

interface Bill {
  id: string;
  billNumber: string;
  status: string;
  version: number;
  reverseCharge: boolean;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  taxTotal: string;
  total: string;
  balanceDue: string;
}
interface JournalLine {
  account: { name: string };
  debit: string;
  credit: string;
  vendorId: string | null;
  taxComponent: string | null;
}

let keySeq = 0;
const idem = () => ({ 'Idempotency-Key': `bill-test-${String(Date.now())}-${String(++keySeq)}` });
const supplies = (rate: string, extra: Record<string, unknown> = {}) => ({ description: 'Office supplies', quantity: '1', rate, taxRateId: gst18, ...extra });

async function approvedBill(body: Record<string, unknown>): Promise<Bill> {
  const d = await admin.ok<Bill>(admin.post('/bills', body), 201);
  return admin.ok<Bill>(admin.post(`/bills/${d.id}/approve`, { version: d.version }));
}

async function postingOf(sourceType: string, sourceId: string): Promise<JournalLine[]> {
  const list = await admin.ok<{ id: string; source: { type: string; id: string | null }; reversalOfId: string | null }[]>(admin.get(`/journals?sourceType=${sourceType}&sourceId=${sourceId}`));
  const original = list.find((j) => j.source.id === sourceId && !j.reversalOfId);
  if (!original) throw new Error(`no posting for ${sourceType} ${sourceId}`);
  return (await admin.ok<{ lines: JournalLine[] }>(admin.get(`/journals/${original.id}`))).lines;
}

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  await admin.registerForGst('27');
  const { rows } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
  db = await rt.tenants.get(Number(rows[0]?.id));
  gst18 = await admin.taxRateId('GST 18%');
  pettyCash = await admin.accountId('petty_cash');
  registeredVendor = (
    await admin.ok<{ id: string }>(
      admin.post('/vendors', {
        displayName: 'Pune Stationers',
        gstTreatment: 'registered_business',
        gstin: testGstin('27', 'AABCP1234D'),
        bankAccounts: [{ accountHolderName: 'Pune Stationers', bankName: 'Test Bank', ifsc: 'TEST0001234', accountNumber: '123456789012', isPrimary: true }],
      }),
      201,
    )
  ).id;
  unregisteredVendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Local Transporter', gstTreatment: 'unregistered_business', sourceOfSupply: '27' }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('vendor bank details', () => {
  it('stores account numbers encrypted and returns them masked', async () => {
    const v = await admin.ok<{ bankAccounts: { accountNumberMasked?: string; accountNumber?: string }[] }>(admin.get(`/vendors/${registeredVendor}`));
    expect(JSON.stringify(v)).not.toContain('123456789012');
    expect(JSON.stringify(v)).toContain('9012');
    const raw = await db.$queryRaw<{ enc: string; last4: string }[]>`SELECT account_number_encrypted AS enc, account_number_last4 AS last4 FROM vendor_bank_accounts`;
    expect(raw).toHaveLength(1);
    expect(raw[0]?.enc).not.toContain('123456789012');
    expect(raw[0]?.last4).toBe('9012');
  });
});

describe('bills', () => {
  it('a regular bill claims input tax: Dr expense + Input CGST/SGST, Cr Accounts Payable (vendor)', async () => {
    const bill = await approvedBill({ vendorId: registeredVendor, billNumber: 'PS/2026/001', billDate: '2026-11-03', lines: [supplies('10000')] });
    expect(bill).toMatchObject({ status: 'open', cgstTotal: '900.00', sgstTotal: '900.00', total: '11800.00', balanceDue: '11800.00' });
    const lines = await postingOf('bill', bill.id);
    const by = (pred: (l: JournalLine) => boolean) => lines.filter(pred).map((l) => [l.debit, l.credit]);
    expect(by((l) => l.taxComponent === 'cgst')).toEqual([['900.00', '0.00']]);
    expect(by((l) => l.vendorId === registeredVendor)).toEqual([['0.00', '11800.00']]);
  });

  it('refuses the same vendor bill number twice (duplicate entry), but not for another vendor', async () => {
    await admin.fails(admin.post('/bills', { vendorId: registeredVendor, billNumber: 'PS/2026/001', billDate: '2026-11-04', lines: [supplies('1')] }), 409);
    await admin.ok(admin.post('/bills', { vendorId: unregisteredVendor, billNumber: 'PS/2026/001', billDate: '2026-11-04', lines: [{ description: 'Freight', quantity: '1', rate: '1' }] }), 201);
  });

  it('an unregistered vendor cannot charge GST', async () => {
    await admin.fails(admin.post('/bills', { vendorId: unregisteredVendor, billNumber: 'LT-9', billDate: '2026-11-05', lines: [supplies('1000')] }), 422, 'gst_not_applicable');
  });

  it('reverse charge: tax is payable by us, claimed as input, and excluded from the vendor total', async () => {
    const bill = await approvedBill({ vendorId: unregisteredVendor, billNumber: 'LT-10', billDate: '2026-11-06', reverseCharge: true, lines: [supplies('10000', { description: 'Goods transport' })] });
    expect(bill).toMatchObject({ reverseCharge: true, taxTotal: '1800.00', total: '10000.00', balanceDue: '10000.00' });
    const lines = await postingOf('bill', bill.id);
    const rcm = lines.filter((l) => l.account.name.includes('Reverse Charge'));
    expect(rcm.map((l) => [l.taxComponent, l.credit]).sort()).toEqual([
      ['cgst', '900.00'],
      ['sgst', '900.00'],
    ]);
    expect(lines.filter((l) => l.vendorId === unregisteredVendor).map((l) => l.credit)).toEqual(['10000.00']);
  });

  it('drafts are editable; open bills are not; voiding an unpaid bill reverses its posting', async () => {
    const d = await admin.ok<Bill>(admin.post('/bills', { vendorId: registeredVendor, billNumber: 'PS/2026/002', billDate: '2026-11-07', lines: [supplies('100')] }), 201);
    const e = await admin.ok<Bill>(admin.put(`/bills/${d.id}`, { version: d.version, lines: [supplies('200')] }));
    expect(e.total).toBe('236.00');
    const open = await admin.ok<Bill>(admin.post(`/bills/${d.id}/approve`, { version: e.version }));
    await admin.fails(admin.put(`/bills/${d.id}`, { version: open.version, lines: [supplies('1')] }), 409, 'INVALID_STATE_TRANSITION');
    const voided = await admin.ok<Bill>(admin.post(`/bills/${d.id}/void`, { reason: 'wrong vendor' }));
    expect(voided.status).toBe('void');
  });
});

describe('vendor payments', () => {
  it('records a payment once per Idempotency-Key and settles the bill', async () => {
    const bill = await approvedBill({ vendorId: registeredVendor, billNumber: 'PS/2026/003', billDate: '2026-11-08', lines: [supplies('5000')] });
    const body = { vendorId: registeredVendor, paymentDate: '2026-11-20', amount: '5900.00', mode: 'cash', paidThroughAccountId: pettyCash, allocations: [{ billId: bill.id, amount: '5900.00' }] };
    const headers = idem();
    const first = await admin.post('/vendor-payments', body, headers);
    const retry = await admin.post('/vendor-payments', body, headers);
    expect([first.status, retry.status]).toEqual([201, 201]);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(await admin.ok<Bill>(admin.get(`/bills/${bill.id}`))).toMatchObject({ status: 'paid', balanceDue: '0.00' });
    const payments = await admin.ok<unknown[]>(admin.get(`/vendor-payments?vendorId=${registeredVendor}`));
    expect(payments).toHaveLength(1);
  });

  it('refuses a non-payment account as the paid-through account', async () => {
    const expense = await admin.accountId('general_expense');
    await admin.fails(admin.post('/vendor-payments', { vendorId: registeredVendor, paymentDate: '2026-11-20', amount: '1.00', mode: 'cash', paidThroughAccountId: expense }, idem()), 422);
  });

  it('partial payment, then void restores the balance', async () => {
    const bill = await approvedBill({ vendorId: registeredVendor, billNumber: 'PS/2026/004', billDate: '2026-11-09', lines: [supplies('1000')] });
    const pay = await admin.ok<{ id: string }>(
      admin.post('/vendor-payments', { vendorId: registeredVendor, paymentDate: '2026-11-21', amount: '500.00', mode: 'bank_transfer', paidThroughAccountId: pettyCash, allocations: [{ billId: bill.id, amount: '500.00' }] }, idem()),
      201,
    );
    expect(await admin.ok<Bill>(admin.get(`/bills/${bill.id}`))).toMatchObject({ status: 'partially_paid', balanceDue: '680.00' });
    await admin.fails(admin.post(`/bills/${bill.id}/void`, { reason: 'x'.repeat(5) }), 409);
    await admin.ok(admin.post(`/vendor-payments/${pay.id}/void`, { reason: 'payment reversed by bank' }));
    expect(await admin.ok<Bill>(admin.get(`/bills/${bill.id}`))).toMatchObject({ status: 'open', balanceDue: '1180.00' });
  });
});

describe('payables reports reconcile with the ledger', () => {
  it('ageing, vendor balances, GST summary, balance sheet and cash flow', async () => {
    const ageing = await admin.ok<{ reconciliation: { difference: string; ledgerBalance: string }; totals: { total: string } }>(admin.get('/reports/payables-ageing?asOf=2026-12-31'));
    expect(ageing.reconciliation.difference).toBe('0.00');
    const balances = await admin.ok<{ total: string; rows: { partyId: string; balance: string }[] }>(admin.get('/reports/vendor-balances?asOf=2026-12-31'));
    expect(balances.total).toBe(ageing.reconciliation.ledgerBalance);

    const gst = await admin.ok<{ byComponent: { component: string; inputTaxCredit: string; reverseChargeTax: string; outputTax: string; netPayable: string }[] }>(
      admin.get('/reports/gst-summary?from=2026-11-01&to=2026-11-30'),
    );
    const cgst = gst.byComponent.find((c) => c.component === 'cgst');
    // input: 900 (PS/001) + 900 (LT-10 RCM) + 450 (PS/003) + 90 (PS/004); voided PS/002 nets to zero.
    expect(cgst).toMatchObject({ outputTax: '0.00', reverseChargeTax: '900.00', inputTaxCredit: '2340.00', netPayable: '-1440.00' });

    expect((await admin.ok<{ balanced: boolean }>(admin.get('/reports/balance-sheet?asOf=2026-12-31'))).balanced).toBe(true);
    expect((await admin.ok<{ reconciled: boolean }>(admin.get('/reports/cash-flow?from=2026-04-01&to=2026-12-31'))).reconciled).toBe(true);
    expect((await admin.ok<{ balanced: boolean }>(admin.get('/accounting/integrity'))).balanced).toBe(true);
  });
});

describe('remaining purchase routes', () => {
  it('bill list/delete, vendor payment detail and later allocation, purchases register', async () => {
    const d = await admin.ok<Bill>(admin.post('/bills', { vendorId: registeredVendor, billNumber: 'PS/2026/DRAFT', billDate: '2026-11-15', lines: [supplies('10')] }), 201);
    expect((await admin.ok<{ id: string }[]>(admin.get(`/bills?status=draft&vendorId=${registeredVendor}`))).map((b) => b.id)).toContain(d.id);
    expect((await admin.delete(`/bills/${d.id}`)).status).toBe(204);

    const bill = await approvedBill({ vendorId: registeredVendor, billNumber: 'PS/2026/005', billDate: '2026-11-16', lines: [supplies('2000')] }); // 2,360
    const balanceOf = async () =>
      (await admin.ok<{ rows: { partyId: string; balance: string }[] }>(admin.get('/reports/vendor-balances?asOf=2026-12-31'))).rows.find((r) => r.partyId === registeredVendor)?.balance ?? '0.00';
    const before = await balanceOf();
    const pay = await admin.ok<{ id: string; unusedAmount: string }>(
      admin.post('/vendor-payments', { vendorId: registeredVendor, paymentDate: '2026-11-22', amount: '3000.00', mode: 'upi', paidThroughAccountId: pettyCash }, idem()),
      201,
    );
    expect(pay.unusedAmount).toBe('3000.00');
    await admin.fails(admin.post(`/vendor-payments/${pay.id}/allocations`, { allocations: [{ billId: bill.id, amount: '2360.01' }] }), 422, 'over_allocation');
    const allocated = await admin.ok<{ unusedAmount: string; allocations: { billId: string }[] }>(admin.post(`/vendor-payments/${pay.id}/allocations`, { allocations: [{ billId: bill.id, amount: '2360.00' }] }));
    expect(allocated).toMatchObject({ unusedAmount: '640.00', allocations: [{ billId: bill.id }] });
    expect(await admin.ok<{ id: string }>(admin.get(`/vendor-payments/${pay.id}`))).toMatchObject({ id: pay.id });
    expect((await admin.ok<Bill>(admin.get(`/bills/${bill.id}`))).status).toBe('paid');

    const register = await admin.ok<{ rows: { partyId: string; total: string }[] }>(admin.get('/reports/purchases-by-vendor?from=2026-04-01&to=2026-12-31'));
    expect(register.rows.find((r) => r.partyId === registeredVendor)).toBeDefined();
    // The ledger moves by the full payment when it is recorded (the unused 640 is an advance); allocation does not post.
    const after = await balanceOf();
    expect((Number(before) - Number(after)).toFixed(2)).toBe('3000.00');
  });
});
