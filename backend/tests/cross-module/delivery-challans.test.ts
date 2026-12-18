/**
 * Delivery challans (Module 3): goods sent without a sale. Nothing is ever
 * posted; a challan becomes a draft invoice in one step, and "invoiced" is
 * derived from that invoice (voiding it frees the challan, deleting the draft
 * removes the link). State machine, refusals, list filters, events,
 * permissions and organisation isolation. Uses test organisations 9001/9002.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantClient } from '../../src/database/prisma-client.js';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let db: TenantClient;
let admin: Books;
let staff: Books;
let viewer: Books;
let beta: Books;
let gst18: string;
let customer: string;
let otherCustomer: string;

interface Challan {
  id: string;
  challanNumber: string;
  challanType: string;
  challanDate: string;
  reference: string | null;
  status: string;
  displayStatus: string;
  invoiced: boolean;
  editable: boolean;
  version: number;
  total: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  customer: { id: string; displayName: string };
  invoice: { id: string; invoiceNumber: string; status: string } | null;
  issuedAt: string | null;
  deliveredAt: string | null;
  returnedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  lines: { description: string; quantity: string; rate: string; totalAmount: string }[];
}
interface Invoice {
  id: string;
  invoiceNumber: string;
  status: string;
  version: number;
  total: string;
  invoiceDate: string;
  orderNumber: string | null;
  customer: { id: string };
  lines: { description: string; quantity: string; rate: string }[];
}

const widgets = (quantity = '10') => ({ description: 'Steel widgets', hsnSac: '7326', quantity, rate: '500', taxRateId: gst18 });
const draft = (body: Record<string, unknown> = {}) =>
  admin.ok<Challan>(admin.post('/delivery-challans', { customerId: customer, challanDate: '2026-11-01', challanType: 'job_work', lines: [widgets()], ...body }), 201);
const get = (id: string) => admin.ok<Challan>(admin.get(`/delivery-challans/${id}`));
const step = async (c: Challan, verb: 'issue' | 'deliver' | 'return' | 'reopen') => admin.ok<Challan>(admin.post(`/delivery-challans/${c.id}/${verb}`, { version: c.version }));
const journalCount = () => db.journalEntry.count();

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  staff = await Books.signIn(rt, 'staff', '9001');
  viewer = await Books.signIn(rt, 'viewer', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  await admin.registerForGst('27');
  const { rows } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
  db = await rt.tenants.get(Number(rows[0]?.id));
  gst18 = await admin.taxRateId('GST 18%');
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Thane Fabricators', gstTreatment: 'registered_business', gstin: testGstin('27', 'AAACT5678Q') }), 201)).id;
  otherCustomer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Nashik Job Works', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('delivery challan lifecycle', () => {
  it('computes GST like a sales order, numbers from the DC- series, posts nothing, and moves draft → open → delivered → returned (and back to open)', async () => {
    const journals = await journalCount();
    let c = await draft({ reference: 'JW-101' });
    expect(c.challanNumber).toMatch(/^DC-/);
    expect(c).toMatchObject({ status: 'draft', displayStatus: 'draft', invoiced: false, editable: true, challanType: 'job_work', total: '5900.00', taxableTotal: '5000.00', cgstTotal: '450.00', sgstTotal: '450.00' });

    await admin.fails(admin.post(`/delivery-challans/${c.id}/deliver`, { version: c.version }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/delivery-challans/${c.id}/return`, { version: c.version }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/delivery-challans/${c.id}/reopen`, { version: c.version }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/delivery-challans/${c.id}/invoice`, {}), 422, 'challan_not_open');
    await admin.fails(admin.post(`/delivery-challans/${c.id}/issue`, { version: c.version + 1 }), 409, 'CONCURRENT_UPDATE');

    c = await step(c, 'issue');
    expect(c).toMatchObject({ status: 'open', displayStatus: 'open', editable: true });
    expect(c.issuedAt).not.toBeNull();
    await admin.fails(admin.post(`/delivery-challans/${c.id}/issue`, { version: c.version }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/delivery-challans/${c.id}/reopen`, { version: c.version }), 409, 'INVALID_STATE_TRANSITION');

    // An open challan that is not invoiced can still be edited (lines recomputed on the server).
    c = await admin.ok<Challan>(admin.put(`/delivery-challans/${c.id}`, { version: c.version, lines: [widgets('4')], challanType: 'supply_on_approval' }));
    expect(c).toMatchObject({ status: 'open', challanType: 'supply_on_approval', total: '2360.00' });

    c = await step(c, 'deliver');
    expect(c).toMatchObject({ status: 'delivered', displayStatus: 'delivered' });
    expect(c.deliveredAt).not.toBeNull();
    await admin.fails(admin.post(`/delivery-challans/${c.id}/deliver`, { version: c.version }), 409, 'INVALID_STATE_TRANSITION');

    // "Convert to Open" undoes the delivery.
    c = await step(c, 'reopen');
    expect(c).toMatchObject({ status: 'open', deliveredAt: null });
    c = await step(await step(c, 'deliver'), 'return');
    expect(c).toMatchObject({ status: 'returned', displayStatus: 'returned', editable: false });
    expect(c.returnedAt).not.toBeNull();
    await admin.fails(admin.put(`/delivery-challans/${c.id}`, { version: c.version, reference: 'X' }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/delivery-challans/${c.id}/invoice`, {}), 422, 'challan_not_open');
    await admin.fails(admin.post(`/delivery-challans/${c.id}/void`, { version: c.version, reason: 'Wrong' }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.delete(`/delivery-challans/${c.id}`), 409, 'INVALID_STATE_TRANSITION');

    c = await step(c, 'reopen');
    expect(c).toMatchObject({ status: 'open', returnedAt: null, deliveredAt: null, editable: true });

    expect(await journalCount()).toBe(journals);
  });

  it('deletes drafts only, refuses to void a draft, and voids an open challan with a reason', async () => {
    const d = await draft();
    await admin.fails(admin.post(`/delivery-challans/${d.id}/void`, { version: d.version, reason: 'Not needed' }), 409, 'INVALID_STATE_TRANSITION');
    expect((await admin.delete(`/delivery-challans/${d.id}`)).status).toBe(204);
    await admin.fails(admin.get(`/delivery-challans/${d.id}`), 404, 'RESOURCE_NOT_FOUND');

    const open = await step(await draft(), 'issue');
    await admin.fails(admin.delete(`/delivery-challans/${open.id}`), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/delivery-challans/${open.id}/void`, { version: open.version, reason: 'x' }), 400, 'VALIDATION_FAILED');
    const voided = await admin.ok<Challan>(admin.post(`/delivery-challans/${open.id}/void`, { version: open.version, reason: 'Customer cancelled the job' }));
    expect(voided).toMatchObject({ status: 'void', displayStatus: 'void', voidReason: 'Customer cancelled the job', editable: false });
    expect(voided.voidedAt).not.toBeNull();
    await admin.fails(admin.post(`/delivery-challans/${open.id}/invoice`, {}), 422, 'challan_not_open');
    await admin.fails(admin.post(`/delivery-challans/${open.id}/reopen`, { version: voided.version }), 409, 'INVALID_STATE_TRANSITION');
  });

  it('refuses an inactive customer when the challan is marked as open', async () => {
    const tmp = await admin.ok<{ id: string; version: number }>(admin.post('/customers', { displayName: 'Soon Inactive Traders', gstTreatment: 'consumer', placeOfSupply: '27' }), 201);
    const c = await draft({ customerId: tmp.id });
    await admin.ok(admin.post(`/customers/${tmp.id}/status`, { version: tmp.version, status: 'inactive' }));
    await admin.fails(admin.post(`/delivery-challans/${c.id}/issue`, { version: c.version }), 422, 'customer_inactive');
  });
});

describe('delivery challan → invoice', () => {
  let challan: Challan;
  let first: Invoice;

  it('converts an open challan into a linked draft invoice carrying its customer, lines and prices', async () => {
    const journals = await journalCount();
    challan = await step(await draft({ reference: 'DC-REF-7', lines: [widgets('3'), { description: 'Packing', quantity: '1', rate: '250', taxRateId: gst18 }] }), 'issue');
    first = await admin.ok<Invoice>(admin.post(`/delivery-challans/${challan.id}/invoice`, { invoiceDate: '2026-11-05' }), 201);
    expect(first).toMatchObject({ status: 'draft', invoiceDate: '2026-11-05', orderNumber: 'DC-REF-7', total: challan.total, customer: { id: customer } });
    expect(first.lines.map((l) => [l.description, l.quantity, l.rate])).toEqual([
      ['Steel widgets', '3', '500'],
      ['Packing', '1', '250'],
    ]);
    challan = await get(challan.id);
    expect(challan).toMatchObject({ status: 'open', displayStatus: 'invoiced', invoiced: true, editable: false, invoice: { id: first.id, invoiceNumber: first.invoiceNumber, status: 'draft' } });
    expect(await journalCount()).toBe(journals);
  });

  it('refuses to edit, return, void, reopen or invoice again while invoiced; marking it delivered is still allowed', async () => {
    await admin.fails(admin.put(`/delivery-challans/${challan.id}`, { version: challan.version, reference: 'X' }), 422, 'challan_invoiced');
    await admin.fails(admin.post(`/delivery-challans/${challan.id}/return`, { version: challan.version }), 422, 'challan_invoiced');
    await admin.fails(admin.post(`/delivery-challans/${challan.id}/void`, { version: challan.version, reason: 'Mistake' }), 422, 'challan_invoiced');
    await admin.fails(admin.post(`/delivery-challans/${challan.id}/invoice`, {}), 422, 'challan_invoiced');
    challan = await step(challan, 'deliver');
    expect(challan).toMatchObject({ status: 'delivered', displayStatus: 'invoiced', invoiced: true });
    await admin.fails(admin.post(`/delivery-challans/${challan.id}/reopen`, { version: challan.version }), 422, 'challan_invoiced');
  });

  it('lists it under the derived "invoiced" status and not under open / delivered', async () => {
    const invoiced = await admin.ok<Challan[]>(admin.get('/delivery-challans?status=invoiced'));
    expect(invoiced.map((c) => c.id)).toContain(challan.id);
    expect(invoiced.every((c) => c.invoiced && c.displayStatus === 'invoiced')).toBe(true);
    const delivered = await admin.ok<Challan[]>(admin.get('/delivery-challans?status=delivered'));
    expect(delivered.map((c) => c.id)).not.toContain(challan.id);
  });

  it('is freed when its invoice is voided (after approval posted it) and can be invoiced again', async () => {
    const approved = await admin.ok<Invoice>(admin.post(`/invoices/${first.id}/approve`, { version: first.version }));
    expect(approved.status).toBe('approved');
    expect((await get(challan.id)).invoiced).toBe(true);
    await admin.ok(admin.post(`/invoices/${first.id}/void`, { reason: 'Billed the wrong rate' }));
    challan = await get(challan.id);
    expect(challan).toMatchObject({ status: 'delivered', displayStatus: 'delivered', invoiced: false, editable: true, invoice: { id: first.id, status: 'void' } });
    const delivered = await admin.ok<Challan[]>(admin.get('/delivery-challans?status=delivered'));
    expect(delivered.map((c) => c.id)).toContain(challan.id);

    const second = await admin.ok<Invoice>(admin.post(`/delivery-challans/${challan.id}/invoice`, {}), 201);
    expect(second.id).not.toBe(first.id);
    challan = await get(challan.id);
    expect(challan).toMatchObject({ invoiced: true, invoice: { id: second.id, status: 'draft' } });

    // Deleting the draft invoice removes the link (ON DELETE SET NULL); the challan can be invoiced again.
    expect((await admin.delete(`/invoices/${second.id}`)).status).toBe(204);
    challan = await get(challan.id);
    expect(challan).toMatchObject({ status: 'delivered', displayStatus: 'delivered', invoiced: false, invoice: null, editable: true });
    const returned = await step(challan, 'return');
    expect(returned.status).toBe('returned');
  });

  it('makes the invoice and the link together: a refused invoice leaves the challan untouched', async () => {
    const c = await step(await draft(), 'issue');
    await admin.fails(admin.post(`/delivery-challans/${c.id}/invoice`, { invoiceDate: '2026-02-30' }), 400, 'VALIDATION_FAILED');
    const tmp = await admin.ok<{ id: string; version: number }>(admin.post('/customers', { displayName: 'Paused Buyer', gstTreatment: 'consumer', placeOfSupply: '27' }), 201);
    const other = await step(await draft({ customerId: tmp.id }), 'issue');
    await admin.ok(admin.post(`/customers/${tmp.id}/status`, { version: tmp.version, status: 'inactive' }));
    await admin.fails(admin.post(`/delivery-challans/${other.id}/invoice`, {}), 422, 'customer_inactive');
    expect(await get(other.id)).toMatchObject({ invoiced: false, invoice: null, version: other.version });
  });

  it('records the lifecycle in the outbox and the audit history', async () => {
    const events = await db.outboxEvent.findMany({ where: { aggregateId: challan.id }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], select: { eventType: true } });
    expect(events.map((e) => e.eventType)).toEqual([
      'sales.delivery_challan.issued',
      'sales.delivery_challan.invoiced',
      'sales.delivery_challan.delivered',
      'sales.delivery_challan.invoiced',
      'sales.delivery_challan.returned',
    ]);
    const audit = await db.auditLog.findMany({ where: { entityType: 'delivery_challan', entityId: challan.id }, select: { action: true } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['delivery_challan.created', 'delivery_challan.issued', 'delivery_challan.invoiced', 'delivery_challan.returned']));
  });
});

describe('delivery challan lists', () => {
  it('filters by challan type, customer, dates and search', async () => {
    const gas = await draft({ customerId: otherCustomer, challanType: 'supply_of_liquid_gas', challanDate: '2026-10-15', reference: 'GAS-CYL-9' });
    const byType = await admin.ok<Challan[]>(admin.get('/delivery-challans?challanType=supply_of_liquid_gas'));
    expect(byType.map((c) => c.id)).toEqual([gas.id]);
    const byCustomer = await admin.ok<Challan[]>(admin.get(`/delivery-challans?customerId=${otherCustomer}`));
    expect(byCustomer.map((c) => c.id)).toEqual([gas.id]);
    const byDate = await admin.ok<Challan[]>(admin.get('/delivery-challans?from=2026-10-01&to=2026-10-31'));
    expect(byDate.map((c) => c.id)).toEqual([gas.id]);
    const bySearch = await admin.ok<Challan[]>(admin.get('/delivery-challans?search=cyl-9'));
    expect(bySearch.map((c) => c.id)).toEqual([gas.id]);
    const drafts = await admin.ok<Challan[]>(admin.get(`/delivery-challans?status=draft&customerId=${otherCustomer}`));
    expect(drafts.map((c) => c.id)).toEqual([gas.id]);
    const page = await admin.get('/delivery-challans?pageSize=2&page=1');
    expect((page.body as { data: unknown[]; meta: { pageSize: number; total: number } }).data).toHaveLength(2);
    expect((page.body as { meta: { pageSize: number; total: number } }).meta.total).toBeGreaterThan(2);
    await admin.fails(admin.get('/delivery-challans?status=closed'), 400, 'VALIDATION_FAILED');
  });
});

describe('delivery challan access', () => {
  it('keeps organisations apart: another organisation sees nothing and gets 404', async () => {
    const c = await draft();
    await beta.fails(beta.get(`/delivery-challans/${c.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post(`/delivery-challans/${c.id}/issue`, { version: c.version }), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.put(`/delivery-challans/${c.id}`, { version: c.version, reference: 'hijack' }), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.delete(`/delivery-challans/${c.id}`), 404, 'RESOURCE_NOT_FOUND');
    expect(await beta.ok<Challan[]>(beta.get('/delivery-challans'))).toEqual([]);
    // Another organisation's customer cannot be used either.
    await beta.fails(beta.post('/delivery-challans', { customerId: customer, challanType: 'others', lines: [{ description: 'x', quantity: '1', rate: '1' }] }), 422, 'customer_unknown');
    expect(await get(c.id)).toMatchObject({ status: 'draft', version: c.version });
  });

  it('lets a viewer read only, and staff work but not void or delete', async () => {
    await viewer.fails(viewer.post('/delivery-challans', { customerId: customer, challanType: 'others', lines: [widgets('1')] }), 403, 'FORBIDDEN');
    expect(Array.isArray(await viewer.ok<Challan[]>(viewer.get('/delivery-challans')))).toBe(true);
    const c = await staff.ok<Challan>(staff.post('/delivery-challans', { customerId: customer, challanType: 'others', lines: [widgets('1')] }), 201);
    await viewer.fails(viewer.post(`/delivery-challans/${c.id}/issue`, { version: c.version }), 403, 'FORBIDDEN');
    await staff.fails(staff.delete(`/delivery-challans/${c.id}`), 403, 'FORBIDDEN');
    const open = await staff.ok<Challan>(staff.post(`/delivery-challans/${c.id}/issue`, { version: c.version }));
    await staff.fails(staff.post(`/delivery-challans/${c.id}/void`, { version: open.version, reason: 'Not needed' }), 403, 'FORBIDDEN');
  });
});
