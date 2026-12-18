/**
 * Purchase returns (Module 4) across modules: approved bill → return line by
 * line (quantities limited by what was billed and already returned) → goods
 * returned (nothing posted) → draft vendor credit made from the return →
 * approval posts the debit note; voiding / deleting that vendor credit frees
 * the return. Test organisations 9001/9002 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let gst18: string;
let vendor: string;

interface Bill {
  id: string;
  billNumber: string;
  status: string;
  version: number;
  lines: { lineNumber: number; description: string; quantity: string }[];
}
interface Return {
  id: string;
  purchaseReturnNumber: string;
  status: string;
  credited: boolean;
  version: number;
  returnDate: string;
  bill: { id: string; billNumber: string };
  vendor: { id: string };
  vendorCredit: { id: string; vendorCreditNumber: string; status: string } | null;
  subTotal: string;
  discountTotal: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  taxTotal: string;
  total: string;
  reverseCharge: boolean;
  lines: { lineNumber: number; billLineId: string; description: string; quantity: string; rate: string; discountType: string | null; discountValue: string | null; taxRatePercent: string | null; taxableAmount: string; totalAmount: string }[];
}
interface Returnable {
  billId: string;
  returnable: boolean;
  lines: { billLineId: string; lineNumber: number; billed: string; returned: string; returnable: string }[];
}
interface VendorCredit {
  id: string;
  vendorCreditNumber: string;
  status: string;
  version: number;
  total: string;
  reason: string | null;
  bill: { id: string } | null;
  lines: { description: string; quantity: string; rate: string }[];
}
interface JournalLine {
  account: { name: string };
  debit: string;
  credit: string;
  vendorId: string | null;
  taxComponent: string | null;
}

const supplies = (description: string, quantity: string, rate: string, extra: Record<string, unknown> = {}) => ({ description, quantity, rate, taxRateId: gst18, ...extra });

async function approvedBill(billNumber: string, lines: Record<string, unknown>[], extra: Record<string, unknown> = {}): Promise<Bill> {
  const d = await admin.ok<Bill>(admin.post('/bills', { vendorId: vendor, billNumber, billDate: '2026-11-02', lines, ...extra }), 201);
  return admin.ok<Bill>(admin.post(`/bills/${d.id}/approve`, { version: d.version }));
}

async function billLineIds(billId: string): Promise<string[]> {
  const q = await admin.ok<Returnable>(admin.get(`/bills/${billId}/returnable-quantities`));
  return q.lines.map((l) => l.billLineId);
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
  vendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Pune Supplies', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCS1234E') }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('creating returns against bills', () => {
  let bill: Bill;
  let lines: string[];

  beforeAll(async () => {
    bill = await approvedBill('PR-B1', [supplies('Steel shelving', '10', '1000'), supplies('Packing tape', '20', '50')]);
    lines = await billLineIds(bill.id);
  });

  it('values the returned goods as billed (rate, GST) and posts nothing', async () => {
    const r = await admin.ok<Return>(admin.post('/purchase-returns', { billId: bill.id, returnDate: '2026-11-05', reason: 'Damaged in transit', lines: [{ billLineId: lines[0], quantity: '2' }] }), 201);
    expect(r.purchaseReturnNumber).toMatch(/^PRT-\d+$/);
    expect(r).toMatchObject({ status: 'draft', credited: false, vendorCredit: null, returnDate: '2026-11-05', subTotal: '2000.00', taxableTotal: '2000.00', cgstTotal: '180.00', sgstTotal: '180.00', total: '2360.00' });
    expect(r.vendor.id).toBe(vendor);
    expect(r.lines).toMatchObject([{ lineNumber: 1, billLineId: lines[0], description: 'Steel shelving', quantity: '2', rate: '1000', taxRatePercent: '18' }]);
    const journals = await admin.ok<unknown[]>(admin.get(`/journals?sourceType=purchase_return&sourceId=${r.id}`));
    expect(journals).toEqual([]);
    // Drafts count against what can still be returned.
    const q = await admin.ok<Returnable>(admin.get(`/bills/${bill.id}/returnable-quantities`));
    expect(q.returnable).toBe(true);
    expect(q.lines.map((l) => [l.billed, l.returned, l.returnable])).toEqual([['10', '2', '8'], ['20', '0', '20']]);
    // Editing that draft leaves its own quantities out of "returned".
    const own = await admin.ok<Returnable>(admin.get(`/bills/${bill.id}/returnable-quantities?excludePurchaseReturnId=${r.id}`));
    expect(own.lines[0]).toMatchObject({ returned: '0', returnable: '10' });
  });

  it('never returns more than billed minus other returns that are not void', async () => {
    const e = await admin.fails(admin.post('/purchase-returns', { billId: bill.id, lines: [{ billLineId: lines[0], quantity: '9' }] }), 422, 'return_quantity_exceeded');
    expect(e.details).toMatchObject({ billed: '10', alreadyReturned: '2', returnable: '8', requested: '9' });
    const second = await admin.ok<Return>(admin.post('/purchase-returns', { billId: bill.id, lines: [{ billLineId: lines[0], quantity: '8' }, { billLineId: lines[1], quantity: '20' }] }), 201);
    await admin.fails(admin.post('/purchase-returns', { billId: bill.id, lines: [{ billLineId: lines[1], quantity: '0.5' }] }), 422, 'return_quantity_exceeded');
    // Deleting a draft frees its quantities again.
    await admin.ok(admin.delete(`/purchase-returns/${second.id}`), 204);
    const q = await admin.ok<Returnable>(admin.get(`/bills/${bill.id}/returnable-quantities`));
    expect(q.lines.map((l) => l.returnable)).toEqual(['8', '20']);
  });

  it('refuses draft and void bills, lines of other bills, repeated lines, zero quantities and dates before the bill', async () => {
    const draft = await admin.ok<Bill>(admin.post('/bills', { vendorId: vendor, billNumber: 'PR-DRAFT', billDate: '2026-11-02', lines: [supplies('Chairs', '4', '500')] }), 201);
    const draftLines = await billLineIds(draft.id);
    await admin.fails(admin.post('/purchase-returns', { billId: draft.id, lines: [{ billLineId: draftLines[0], quantity: '1' }] }), 422, 'bill_not_approved');
    expect((await admin.ok<Returnable>(admin.get(`/bills/${draft.id}/returnable-quantities`))).returnable).toBe(false);
    await admin.fails(admin.post('/purchase-returns', { billId: bill.id, lines: [{ billLineId: draftLines[0], quantity: '1' }] }), 422, 'bill_line_unknown');
    await admin.fails(admin.post('/purchase-returns', { billId: bill.id, lines: [{ billLineId: lines[1], quantity: '1' }, { billLineId: lines[1], quantity: '1' }] }), 422, 'bill_line_repeated');
    await admin.fails(admin.post('/purchase-returns', { billId: bill.id, lines: [{ billLineId: lines[1], quantity: '0' }] }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/purchase-returns', { billId: bill.id, returnDate: '2026-11-01', lines: [{ billLineId: lines[1], quantity: '1' }] }), 422, 'invalid_date');
    await admin.fails(admin.post('/purchase-returns', { billId: '00000000-0000-7000-8000-000000000000', lines: [{ billLineId: lines[1], quantity: '1' }] }), 422, 'bill_unknown');
    const toVoid = await approvedBill('PR-VOID', [supplies('Desk', '1', '900')]);
    await admin.ok(admin.post(`/bills/${toVoid.id}/void`, { reason: 'Entered twice' }));
    await admin.fails(admin.post('/purchase-returns', { billId: toVoid.id, lines: [{ billLineId: (await billLineIds(toVoid.id))[0], quantity: '1' }] }), 422, 'bill_not_approved');
  });

  it('concurrent returns of one bill line never exceed the billed quantity', async () => {
    const b = await approvedBill('PR-RACE', [supplies('Monitors', '10', '100')]);
    const [line] = await billLineIds(b.id);
    const results = await Promise.all([
      admin.post('/purchase-returns', { billId: b.id, lines: [{ billLineId: line, quantity: '6' }] }),
      admin.post('/purchase-returns', { billId: b.id, lines: [{ billLineId: line, quantity: '6' }] }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    const q = await admin.ok<Returnable>(admin.get(`/bills/${b.id}/returnable-quantities`));
    expect(q.lines[0]).toMatchObject({ returned: '6', returnable: '4' });
  });

  it('shares a fixed bill discount by quantity; a reverse-charge return excludes the tax from its total', async () => {
    const b = await approvedBill('PR-DISC', [supplies('Printer', '4', '1000', { discountType: 'amount', discountValue: '100' })]);
    const [line] = await billLineIds(b.id);
    const r = await admin.ok<Return>(admin.post('/purchase-returns', { billId: b.id, lines: [{ billLineId: line, quantity: '1' }] }), 201);
    expect(r.lines[0]).toMatchObject({ discountType: 'amount', discountValue: '25' });
    expect(r).toMatchObject({ subTotal: '1000.00', discountTotal: '25.00', taxableTotal: '975.00', total: '1150.50' });
    const rcm = await approvedBill('PR-RCM', [supplies('Legal services', '1', '10000')], { reverseCharge: true });
    const rr = await admin.ok<Return>(admin.post('/purchase-returns', { billId: rcm.id, lines: [{ billLineId: (await billLineIds(rcm.id))[0], quantity: '1' }] }), 201);
    expect(rr).toMatchObject({ reverseCharge: true, taxTotal: '1800.00', total: '10000.00' });
  });

  it('lists returns by bill, vendor, status and number', async () => {
    const page = await admin.get(`/purchase-returns?billId=${bill.id}`);
    expect(page.status).toBe(200);
    const rows = (page.body as { data: Return[]; meta: { total: number } }).data;
    expect(rows.every((r) => r.bill.id === bill.id)).toBe(true);
    expect((page.body as { meta: { total: number } }).meta.total).toBe(rows.length);
    const search = await admin.ok<Return[]>(admin.get(`/purchase-returns?search=PR-B1&status=draft`));
    expect(search.length).toBeGreaterThan(0);
    expect(search.every((r) => r.bill.billNumber === 'PR-B1' && r.status === 'draft')).toBe(true);
    await admin.fails(admin.get('/purchase-returns?status=open'), 400, 'VALIDATION_FAILED');
  });
});

describe('lifecycle and the vendor credit', () => {
  let bill: Bill;
  let line: string;
  let ret: Return;

  beforeAll(async () => {
    bill = await approvedBill('PR-LIFE', [supplies('Office chairs', '5', '2000')]);
    [line] = (await billLineIds(bill.id)) as [string];
  });

  it('edits a draft (version-checked), then marks the goods returned', async () => {
    ret = await admin.ok<Return>(admin.post('/purchase-returns', { billId: bill.id, returnDate: '2026-11-03', lines: [{ billLineId: line, quantity: '1' }] }), 201);
    ret = await admin.ok<Return>(admin.put(`/purchase-returns/${ret.id}`, { version: ret.version, reason: 'Wrong colour', lines: [{ billLineId: line, quantity: '2' }] }));
    expect(ret).toMatchObject({ status: 'draft', total: '4720.00' });
    await admin.fails(admin.put(`/purchase-returns/${ret.id}`, { version: 1, notes: 'stale' }), 409, 'CONCURRENT_UPDATE');
    await admin.fails(admin.post(`/purchase-returns/${ret.id}/void`, { version: ret.version, reason: 'Not needed' }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/purchase-returns/${ret.id}/vendor-credit`), 422, 'purchase_return_not_returned');
    ret = await admin.ok<Return>(admin.post(`/purchase-returns/${ret.id}/mark-returned`, { version: ret.version }));
    expect(ret).toMatchObject({ status: 'returned', credited: false });
    await admin.fails(admin.put(`/purchase-returns/${ret.id}`, { version: ret.version, notes: 'late' }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.delete(`/purchase-returns/${ret.id}`), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/purchase-returns/${ret.id}/mark-returned`, { version: ret.version }), 409, 'INVALID_STATE_TRANSITION');
    expect(await admin.ok<unknown[]>(admin.get(`/journals?sourceType=purchase_return&sourceId=${ret.id}`))).toEqual([]);
  });

  it('makes a draft vendor credit from the return: the return shows as credited', async () => {
    const vc = await admin.ok<VendorCredit>(admin.post(`/purchase-returns/${ret.id}/vendor-credit`), 201);
    expect(vc).toMatchObject({ status: 'draft', total: '4720.00', reason: `Purchase return ${ret.purchaseReturnNumber}`, bill: { id: bill.id } });
    expect(vc.lines).toMatchObject([{ description: 'Office chairs', quantity: '2', rate: '2000' }]);
    ret = await admin.ok<Return>(admin.get(`/purchase-returns/${ret.id}`));
    expect(ret).toMatchObject({ status: 'credited', credited: true, vendorCredit: { id: vc.id, vendorCreditNumber: vc.vendorCreditNumber, status: 'draft' } });
    expect((await admin.ok<Return[]>(admin.get(`/purchase-returns?billId=${bill.id}&status=credited`))).map((r) => r.id)).toEqual([ret.id]);
    expect(await admin.ok<Return[]>(admin.get(`/purchase-returns?billId=${bill.id}&status=returned`))).toEqual([]);
    await admin.fails(admin.post(`/purchase-returns/${ret.id}/vendor-credit`), 422, 'purchase_return_credited');
    await admin.fails(admin.post(`/purchase-returns/${ret.id}/void`, { version: ret.version, reason: 'Changed mind' }), 422, 'purchase_return_credited');

    // Deleting that draft vendor credit clears the link: the return is no longer credited.
    await admin.ok(admin.delete(`/vendor-credits/${vc.id}`), 204);
    ret = await admin.ok<Return>(admin.get(`/purchase-returns/${ret.id}`));
    expect(ret).toMatchObject({ status: 'returned', credited: false, vendorCredit: null });
  });

  it('approving the vendor credit posts the debit note; voiding it frees the return again', async () => {
    const vc = await admin.ok<VendorCredit>(admin.post(`/purchase-returns/${ret.id}/vendor-credit`), 201);
    const approved = await admin.ok<VendorCredit>(admin.post(`/vendor-credits/${vc.id}/approve`, { version: vc.version }));
    expect(approved.status).toBe('open');
    const lines = await postingOf('vendor_credit', vc.id);
    expect(sides(lines, (l) => l.vendorId === vendor)).toEqual([['4720.00', '0.00']]);
    expect(sides(lines, (l) => l.taxComponent === 'cgst')).toEqual([['0.00', '360.00']]);
    expect(sides(lines, (l) => l.taxComponent === 'sgst')).toEqual([['0.00', '360.00']]);
    expect((await admin.ok<Return>(admin.get(`/purchase-returns/${ret.id}`))).status).toBe('credited');

    await admin.ok(admin.post(`/vendor-credits/${vc.id}/void`, { reason: 'Vendor refused the return' }));
    ret = await admin.ok<Return>(admin.get(`/purchase-returns/${ret.id}`));
    expect(ret).toMatchObject({ status: 'returned', credited: false, vendorCredit: { id: vc.id, status: 'void' } });
    // Not credited any more: it can be voided, which frees its quantities.
    ret = await admin.ok<Return>(admin.post(`/purchase-returns/${ret.id}/void`, { version: ret.version, reason: 'Vendor refused the return' }));
    expect(ret.status).toBe('void');
    const q = await admin.ok<Returnable>(admin.get(`/bills/${bill.id}/returnable-quantities`));
    expect(q.lines[0]).toMatchObject({ returned: '0', returnable: '5' });
  });

  it('a draft whose bill was voided since cannot be marked returned', async () => {
    const b = await approvedBill('PR-LATEVOID', [supplies('Lamp', '2', '300')]);
    const r = await admin.ok<Return>(admin.post('/purchase-returns', { billId: b.id, lines: [{ billLineId: (await billLineIds(b.id))[0], quantity: '1' }] }), 201);
    await admin.ok(admin.post(`/bills/${b.id}/void`, { reason: 'Duplicate bill' }));
    await admin.fails(admin.post(`/purchase-returns/${r.id}/mark-returned`, { version: r.version }), 422, 'bill_not_approved');
  });
});

describe('access', () => {
  it('viewers can read but not create; staff can draft but not mark returned', async () => {
    const b = await approvedBill('PR-ROLES', [supplies('Paper', '10', '20')]);
    const [line] = await billLineIds(b.id);
    const viewer = await Books.signIn(rt, 'viewer', '9001');
    await viewer.fails(viewer.post('/purchase-returns', { billId: b.id, lines: [{ billLineId: line, quantity: '1' }] }), 403, 'FORBIDDEN');
    expect((await viewer.get('/purchase-returns')).status).toBe(200);
    const staff = await Books.signIn(rt, 'staff', '9001');
    const r = await staff.ok<Return>(staff.post('/purchase-returns', { billId: b.id, lines: [{ billLineId: line, quantity: '1' }] }), 201);
    await staff.fails(staff.post(`/purchase-returns/${r.id}/mark-returned`, { version: r.version }), 403, 'FORBIDDEN');
    expect((await viewer.get(`/purchase-returns/${r.id}`)).status).toBe(200);
  });

  it('another organisation sees none of it (404)', async () => {
    const b = await approvedBill('PR-TENANT', [supplies('Ink', '3', '40')]);
    const r = await admin.ok<Return>(admin.post('/purchase-returns', { billId: b.id, lines: [{ billLineId: (await billLineIds(b.id))[0], quantity: '1' }] }), 201);
    const beta = await Books.signIn(rt, 'beta-admin', '9002');
    await beta.fails(beta.get(`/purchase-returns/${r.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.get(`/bills/${b.id}/returnable-quantities`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post(`/purchase-returns/${r.id}/mark-returned`, { version: r.version }), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.delete(`/purchase-returns/${r.id}`), 404, 'RESOURCE_NOT_FOUND');
    expect(await beta.ok<Return[]>(beta.get('/purchase-returns'))).toEqual([]);
    expect((await admin.ok<Return>(admin.get(`/purchase-returns/${r.id}`))).status).toBe('draft');
  });
});
