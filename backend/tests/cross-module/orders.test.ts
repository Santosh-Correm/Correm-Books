/**
 * Order documents across modules: estimate → (invoice | sales order) →
 * partial invoices linked line by line → automatic close / reopen on void;
 * purchase order → bills the same way. Quantities can never be billed twice,
 * nothing is posted until an invoice or bill is approved, and permissions /
 * organisation isolation hold. Uses the dedicated test organisations 9001/9002.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let staff: Books;
let beta: Books;
let gst18: string;
let customer: string;
let otherCustomer: string;
let vendor: string;

interface OrderLine {
  id: string;
  description: string;
  quantity: string;
  discountValue: string | null;
  quantityOnDocuments: string;
  quantityBilled: string;
  quantityRemaining: string;
}
interface SalesOrder {
  id: string;
  salesOrderNumber: string;
  status: string;
  version: number;
  total: string;
  taxableTotal: string;
  invoicedStatus: string;
  autoClosed: boolean;
  estimate: { id: string; estimateNumber: string } | null;
  invoices: { id: string; invoiceNumber: string; status: string }[];
  lines: OrderLine[];
}
interface Estimate {
  id: string;
  estimateNumber: string;
  status: string;
  version: number;
  total: string;
  invoices: { id: string }[];
  salesOrders: { id: string }[];
}
interface Invoice {
  id: string;
  invoiceNumber: string;
  status: string;
  version: number;
  total: string;
  taxableTotal: string;
  estimateId: string | null;
  salesOrderId: string | null;
  orderNumber: string | null;
  lines: { description: string; quantity: string; discountValue: string | null; salesOrderLineId: string | null }[];
}
interface PurchaseOrder {
  id: string;
  purchaseOrderNumber: string;
  status: string;
  version: number;
  total: string;
  billedStatus: string;
  autoClosed: boolean;
  lines: OrderLine[];
}
interface Bill {
  id: string;
  status: string;
  version: number;
  total: string;
  purchaseOrderId: string | null;
  orderNumber: string | null;
  lines: { quantity: string; purchaseOrderLineId: string | null }[];
}

const widgets = (quantity = '10') => ({ description: 'Steel widgets', hsnSac: '7326', quantity, rate: '500', taxRateId: gst18 });
const installation = (quantity = '4', discount = '400') => ({ description: 'Installation', hsnSac: '998729', quantity, rate: '1000', discountType: 'amount', discountValue: discount, taxRateId: gst18 });
const supplies = (quantity = '10') => ({ description: 'Packing material', hsnSac: '4819', quantity, rate: '200', taxRateId: gst18 });

async function approvedInvoice(body: Record<string, unknown>): Promise<Invoice> {
  const d = await admin.ok<Invoice>(admin.post('/invoices', body), 201);
  return admin.ok<Invoice>(admin.post(`/invoices/${d.id}/approve`, { version: d.version }));
}
const so = (id: string) => admin.ok<SalesOrder>(admin.get(`/sales-orders/${id}`));
const po = (id: string) => admin.ok<PurchaseOrder>(admin.get(`/purchase-orders/${id}`));

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  staff = await Books.signIn(rt, 'staff', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  await admin.registerForGst('27');
  gst18 = await admin.taxRateId('GST 18%');
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Thane Traders', gstTreatment: 'registered_business', gstin: testGstin('27', 'AAACT1234Q') }), 201)).id;
  otherCustomer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Nashik Foods', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
  vendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Pune Supplies', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCS1234E') }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('estimates', () => {
  it('computes GST like an invoice, posts nothing, and follows draft → sent → accepted', async () => {
    const e = await admin.ok<Estimate>(admin.post('/estimates', { customerId: customer, estimateDate: '2026-11-01', expiryDate: '2026-11-15', lines: [widgets(), installation()] }), 201);
    expect(e.estimateNumber).toMatch(/^EST-/);
    expect(e).toMatchObject({ status: 'draft', total: '10148.00' }); // 8600 taxable + 18% (CGST 774 + SGST 774)
    expect(await admin.ok<unknown[]>(admin.get(`/journals?sourceType=estimate&sourceId=${e.id}`))).toEqual([]);
    const sent = await admin.ok<Estimate>(admin.post(`/estimates/${e.id}/mark-sent`, { version: e.version }));
    expect(sent.status).toBe('sent');
    await admin.fails(admin.post(`/estimates/${e.id}/mark-sent`, { version: sent.version }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/estimates/${e.id}/accept`, { version: e.version }), 409, 'CONCURRENT_UPDATE');
    const accepted = await admin.ok<Estimate>(admin.post(`/estimates/${e.id}/accept`, { version: sent.version }));
    expect(accepted.status).toBe('accepted');
    await admin.fails(admin.put(`/estimates/${e.id}`, { version: accepted.version, reference: 'X' }), 409, 'INVALID_STATE_TRANSITION');
  });

  it('refuses to convert an expired estimate the customer did not accept in time', async () => {
    const e = await admin.ok<Estimate>(admin.post('/estimates', { customerId: customer, estimateDate: '2026-11-01', expiryDate: '2026-11-10', lines: [widgets('1')] }), 201);
    await admin.fails(admin.post(`/estimates/${e.id}/convert`, { to: 'invoice', date: '2026-12-01' }), 422, 'estimate_expired');
    const accepted = await admin.ok<Estimate>(admin.post(`/estimates/${e.id}/accept`, { version: e.version }));
    const r = await admin.ok<{ documentType: string; documentId: string }>(admin.post(`/estimates/${accepted.id}/convert`, { to: 'invoice', date: '2026-12-01' }), 201);
    expect(r.documentType).toBe('invoice');
  });

  it('converts into a draft invoice carrying the estimate; deleting that draft makes the estimate accepted again', async () => {
    const e = await admin.ok<Estimate>(admin.post('/estimates', { customerId: customer, estimateDate: '2026-11-02', reference: 'RFQ-77', lines: [widgets('2')] }), 201);
    const r = await admin.ok<{ estimate: Estimate; documentType: string; documentId: string; documentNumber: string }>(admin.post(`/estimates/${e.id}/convert`, { to: 'invoice', date: '2026-11-03' }), 201);
    expect(r.estimate).toMatchObject({ status: 'converted', invoices: [{ id: r.documentId }] });
    const inv = await admin.ok<Invoice>(admin.get(`/invoices/${r.documentId}`));
    expect(inv).toMatchObject({ status: 'draft', estimateId: e.id, orderNumber: 'RFQ-77', total: r.estimate.total });
    await admin.fails(admin.post(`/estimates/${e.id}/convert`, { to: 'sales_order' }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.delete(`/estimates/${e.id}`), 409, 'INVALID_STATE_TRANSITION');
    expect((await admin.delete(`/invoices/${inv.id}`)).status).toBe(204);
    const again = await admin.ok<Estimate>(admin.get(`/estimates/${e.id}`));
    expect(again).toMatchObject({ status: 'accepted', invoices: [] });
  });
});

describe('estimate decline and lists', () => {
  it('a declined estimate cannot be converted; lists filter by status and customer', async () => {
    const e = await admin.ok<Estimate>(admin.post('/estimates', { customerId: otherCustomer, estimateDate: '2026-11-12', lines: [widgets('2')] }), 201);
    const declined = await admin.ok<Estimate>(admin.post(`/estimates/${e.id}/decline`, { version: e.version }));
    expect(declined.status).toBe('declined');
    await admin.fails(admin.post(`/estimates/${e.id}/convert`, { to: 'invoice' }), 409, 'INVALID_STATE_TRANSITION');
    const mine = await admin.ok<Estimate[]>(admin.get(`/estimates?customerId=${otherCustomer}`));
    expect(mine.map((x) => x.id)).toEqual([e.id]);
    const declinedOnes = await admin.ok<Estimate[]>(admin.get('/estimates?status=declined'));
    expect(declinedOnes.map((x) => x.id)).toContain(e.id);
    expect((await admin.ok<Estimate[]>(admin.get('/estimates?status=draft&customerId=' + otherCustomer)))).toEqual([]);
  });
});

describe('sales orders', () => {
  let order: SalesOrder;
  let estimate: Estimate;
  let widgetLine: OrderLine;
  let installLine: OrderLine;
  let firstInvoice: Invoice;
  let secondInvoice: Invoice;

  it('is created from an estimate, can be edited while confirmed without invoices, and is never posted', async () => {
    estimate = await admin.ok<Estimate>(admin.post('/estimates', { customerId: customer, estimateDate: '2026-11-04', lines: [widgets(), installation()] }), 201);
    const r = await admin.ok<{ documentId: string; documentNumber: string }>(admin.post(`/estimates/${estimate.id}/convert`, { to: 'sales_order', date: '2026-11-05' }), 201);
    expect(r.documentNumber).toMatch(/^SO-/);
    order = await so(r.documentId);
    expect(order).toMatchObject({ status: 'draft', total: '10148.00', invoicedStatus: 'not_invoiced', estimate: { id: estimate.id } });
    await admin.fails(admin.post(`/sales-orders/${order.id}/invoice`, {}), 422, 'sales_order_not_open');
    order = await admin.ok<SalesOrder>(admin.post(`/sales-orders/${order.id}/confirm`, { version: order.version }));
    expect(order.status).toBe('confirmed');
    order = await admin.ok<SalesOrder>(admin.put(`/sales-orders/${order.id}`, { version: order.version, reference: 'PO-THANE-12' }));
    [widgetLine, installLine] = order.lines as [OrderLine, OrderLine];
    expect(widgetLine).toMatchObject({ quantity: '10', quantityRemaining: '10', quantityBilled: '0' });
    expect(await admin.ok<unknown[]>(admin.get(`/journals?sourceType=sales_order&sourceId=${order.id}`))).toEqual([]);
  });

  it('invoices part of the order line by line and refuses to invoice more than was ordered', async () => {
    firstInvoice = await approvedInvoice({
      customerId: customer,
      invoiceDate: '2026-11-06',
      lines: [
        { ...widgets('6'), salesOrderLineId: widgetLine.id },
        { ...installation('1', '100'), salesOrderLineId: installLine.id },
      ],
    });
    expect(firstInvoice).toMatchObject({ salesOrderId: order.id, taxableTotal: '3900.00', total: '4602.00' });
    order = await so(order.id);
    expect(order).toMatchObject({ status: 'confirmed', invoicedStatus: 'partially_invoiced' });
    expect(order.lines[0]).toMatchObject({ quantityBilled: '6', quantityRemaining: '4' });

    await admin.fails(admin.post('/invoices', { customerId: customer, lines: [{ ...widgets('5'), salesOrderLineId: widgetLine.id }] }), 422, 'order_quantity_exceeded');
    await admin.fails(admin.post('/invoices', { customerId: customer, lines: [{ ...widgets('0'), salesOrderLineId: widgetLine.id }] }), 422, 'line_invalid'); // quantity must be more than zero
    await admin.fails(admin.post('/invoices', { customerId: otherCustomer, lines: [{ ...widgets('1'), salesOrderLineId: widgetLine.id }] }), 422, 'sales_order_other_customer');
    await admin.fails(admin.post('/invoices', { customerId: customer, lines: [{ ...widgets('1'), salesOrderLineId: '00000000-0000-4000-8000-000000000000' }] }), 422, 'sales_order_line_unknown');
    await admin.fails(admin.put(`/sales-orders/${order.id}`, { version: order.version, notes: 'late change' }), 422, 'order_invoiced');
    await admin.fails(admin.post(`/sales-orders/${order.id}/void`, { version: order.version, reason: 'Customer cancelled' }), 422, 'order_invoiced');
  });

  it('creates a draft invoice for what is left, carrying over what is left of a fixed discount, and counts drafts as taken', async () => {
    secondInvoice = await admin.ok<Invoice>(admin.post(`/sales-orders/${order.id}/invoice`, { invoiceDate: '2026-11-08' }), 201);
    expect(secondInvoice).toMatchObject({ status: 'draft', salesOrderId: order.id, orderNumber: 'PO-THANE-12', taxableTotal: '4700.00', total: '5546.00' });
    expect(secondInvoice.lines.map((l) => [l.quantity, l.discountValue, l.salesOrderLineId])).toEqual([
      ['4', null, widgetLine.id],
      ['3', '300', installLine.id], // order discount 400, 100 used on the first invoice → 300 left
    ]);
    order = await so(order.id);
    expect(order.lines.map((l) => [l.quantityOnDocuments, l.quantityBilled, l.quantityRemaining])).toEqual([
      ['10', '6', '0'],
      ['4', '1', '0'],
    ]);
    await admin.fails(admin.post(`/sales-orders/${order.id}/invoice`, {}), 422, 'order_fully_invoiced');
    await admin.fails(admin.post(`/sales-orders/${order.id}/close`, { version: order.version }), 422, 'order_has_draft_invoices');
  });

  it('closes itself when the last invoice is approved and reopens when an invoice is voided', async () => {
    secondInvoice = await admin.ok<Invoice>(admin.post(`/invoices/${secondInvoice.id}/approve`, { version: secondInvoice.version }));
    order = await so(order.id);
    expect(order).toMatchObject({ status: 'closed', autoClosed: true, invoicedStatus: 'invoiced' });
    expect(order.invoices.map((i) => i.id).sort()).toEqual([firstInvoice.id, secondInvoice.id].sort());
    await admin.fails(admin.post(`/sales-orders/${order.id}/reopen`, { version: order.version }), 422, 'order_fully_invoiced');

    await admin.ok(admin.post(`/invoices/${secondInvoice.id}/void`, { reason: 'Wrong quantities' }));
    order = await so(order.id);
    expect(order).toMatchObject({ status: 'confirmed', autoClosed: false, invoicedStatus: 'partially_invoiced' });
    expect(order.lines[0]).toMatchObject({ quantityBilled: '6', quantityRemaining: '4' });
  });

  it('records the order lifecycle in the outbox (confirmed → closed automatically → reopened automatically)', async () => {
    const { rows: orgs } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
    const db = await rt.tenants.get(Number(orgs[0]?.id));
    const events = await db.outboxEvent.findMany({ where: { aggregateId: order.id }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], select: { eventType: true, payload: true } });
    expect(events.map((e) => [e.eventType, (e.payload as { automatic?: boolean }).automatic ?? null])).toEqual([
      ['sales.sales_order.confirmed', null],
      ['sales.sales_order.closed', true],
      ['sales.sales_order.reopened', true],
    ]);
    const converted = await db.outboxEvent.findMany({ where: { aggregateId: estimate.id }, select: { eventType: true, payload: true } });
    expect(converted).toEqual([{ eventType: 'sales.estimate.converted', payload: expect.objectContaining({ to: 'sales_order', documentId: order.id }) as unknown }]);
  });

  it('is closed and reopened by hand; an order with nothing invoiced can be voided', async () => {
    order = await admin.ok<SalesOrder>(admin.post(`/sales-orders/${order.id}/close`, { version: order.version }));
    expect(order).toMatchObject({ status: 'closed', autoClosed: false });
    await admin.fails(admin.post('/invoices', { customerId: customer, lines: [{ ...widgets('1'), salesOrderLineId: widgetLine.id }] }), 422, 'sales_order_not_open');
    order = await admin.ok<SalesOrder>(admin.post(`/sales-orders/${order.id}/reopen`, { version: order.version }));
    expect(order.status).toBe('confirmed');

    const spare = await admin.ok<SalesOrder>(admin.post('/sales-orders', { customerId: customer, orderDate: '2026-11-09', lines: [widgets('3')] }), 201);
    const confirmed = await admin.ok<SalesOrder>(admin.post(`/sales-orders/${spare.id}/confirm`, { version: spare.version }));
    const voided = await admin.ok<SalesOrder>(admin.post(`/sales-orders/${spare.id}/void`, { version: confirmed.version, reason: 'Customer cancelled' }));
    expect(voided.status).toBe('void');
    await admin.fails(admin.delete(`/sales-orders/${spare.id}`), 409, 'INVALID_STATE_TRANSITION');
  });

  it('a voided invoice gives back its quantity and its share of a fixed discount', async () => {
    const again = await admin.ok<Invoice>(admin.post(`/sales-orders/${order.id}/invoice`, {}), 201);
    expect(again.lines.map((l) => [l.quantity, l.discountValue])).toEqual([
      ['4', null],
      ['3', '300'],
    ]);
    expect((await admin.delete(`/invoices/${again.id}`)).status).toBe(204);
    expect((await so(order.id)).lines.map((l) => l.quantityRemaining)).toEqual(['4', '3']);
  });

  it('deleting a draft order converted from an estimate makes the estimate accepted again', async () => {
    const e = await admin.ok<Estimate>(admin.post('/estimates', { customerId: customer, estimateDate: '2026-11-10', lines: [widgets('1')] }), 201);
    const r = await admin.ok<{ documentId: string }>(admin.post(`/estimates/${e.id}/convert`, { to: 'sales_order' }), 201);
    expect((await admin.delete(`/sales-orders/${r.documentId}`)).status).toBe(204);
    expect((await admin.ok<Estimate>(admin.get(`/estimates/${e.id}`))).status).toBe('accepted');
  });

  it('keeps an estimate that a void order still refers to', async () => {
    const e = await admin.ok<Estimate>(admin.post('/estimates', { customerId: customer, estimateDate: '2026-11-11', lines: [widgets('1')] }), 201);
    const r = await admin.ok<{ documentId: string }>(admin.post(`/estimates/${e.id}/convert`, { to: 'sales_order' }), 201);
    const draft = await so(r.documentId);
    await admin.fails(admin.post(`/sales-orders/${draft.id}/void`, { version: draft.version, reason: 'Customer changed mind' }), 409, 'INVALID_STATE_TRANSITION'); // drafts are deleted
    const confirmed = await admin.ok<SalesOrder>(admin.post(`/sales-orders/${draft.id}/confirm`, { version: draft.version }));
    await admin.ok(admin.post(`/sales-orders/${draft.id}/void`, { version: confirmed.version, reason: 'Customer changed mind' }));
    // A void order does not release the estimate; it stays converted and cannot be deleted.
    await admin.fails(admin.delete(`/estimates/${e.id}`), 409, 'INVALID_STATE_TRANSITION');
  });

  it('lists orders by status, customer and search', async () => {
    const confirmed = await admin.ok<SalesOrder[]>(admin.get(`/sales-orders?status=confirmed&customerId=${customer}`));
    expect(confirmed.map((o) => o.id)).toContain(order.id);
    const found = await admin.ok<SalesOrder[]>(admin.get(`/sales-orders?search=${encodeURIComponent('PO-THANE')}`));
    expect(found.map((o) => o.id)).toEqual([order.id]);
    expect(await admin.ok<SalesOrder[]>(admin.get(`/sales-orders?customerId=${otherCustomer}`))).toEqual([]);
  });

  it('lets staff create and edit but not confirm, and hides orders from other organisations', async () => {
    const draft = await staff.ok<SalesOrder>(staff.post('/sales-orders', { customerId: customer, lines: [widgets('1')] }), 201);
    await staff.fails(staff.post(`/sales-orders/${draft.id}/confirm`, { version: draft.version }), 403, 'FORBIDDEN');
    await beta.fails(beta.get(`/sales-orders/${order.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.get(`/estimates/${estimate.id}`), 404, 'RESOURCE_NOT_FOUND');
    // Another organisation cannot bill this organisation's order lines, even with a customer of its own.
    await beta.fails(beta.post('/invoices', { customerId: customer, lines: [{ description: 'x', quantity: '1', rate: '1' }] }), 422, 'customer_unknown');
    const betaCustomer = (await beta.ok<{ id: string }>(beta.post('/customers', { displayName: 'Beta Buyer', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
    await beta.fails(beta.post('/invoices', { customerId: betaCustomer, lines: [{ description: 'x', quantity: '1', rate: '1', salesOrderLineId: widgetLine.id }] }), 422, 'sales_order_line_unknown');
  });
});

describe('purchase orders', () => {
  let order: PurchaseOrder;
  let bill: Bill;

  it('is issued, then billed in full from the order; the bill posts and the order closes itself', async () => {
    order = await admin.ok<PurchaseOrder>(admin.post('/purchase-orders', { vendorId: vendor, orderDate: '2026-11-03', lines: [supplies()] }), 201);
    expect(order.purchaseOrderNumber).toMatch(/^PO-/);
    expect(order).toMatchObject({ status: 'draft', total: '2360.00', billedStatus: 'not_billed' });
    await admin.fails(admin.post(`/purchase-orders/${order.id}/bill`, { billNumber: 'PS-101' }), 422, 'purchase_order_not_open');
    order = await admin.ok<PurchaseOrder>(admin.post(`/purchase-orders/${order.id}/issue`, { version: order.version }));
    expect(order.status).toBe('issued');

    bill = await admin.ok<Bill>(admin.post(`/purchase-orders/${order.id}/bill`, { billNumber: 'PS-101', billDate: '2026-11-07' }), 201);
    expect(bill).toMatchObject({ status: 'draft', purchaseOrderId: order.id, orderNumber: order.purchaseOrderNumber, total: '2360.00' });
    expect(bill.lines[0]?.purchaseOrderLineId).toBe(order.lines[0]?.id);
    expect(await admin.ok<unknown[]>(admin.get(`/journals?sourceType=bill&sourceId=${bill.id}`))).toEqual([]);
    bill = await admin.ok<Bill>(admin.post(`/bills/${bill.id}/approve`, { version: bill.version }));
    expect(bill.status).toBe('open');
    expect(await admin.ok<unknown[]>(admin.get(`/journals?sourceType=bill&sourceId=${bill.id}`))).toHaveLength(1);
    order = await po(order.id);
    expect(order).toMatchObject({ status: 'closed', autoClosed: true, billedStatus: 'billed' });
  });

  it('refuses over-billing and cancelling while bills exist; reopens when the bill is voided', async () => {
    await admin.fails(admin.post('/bills', { vendorId: vendor, billNumber: 'PS-102', lines: [{ ...supplies('1'), purchaseOrderLineId: order.lines[0]?.id }] }), 422, 'purchase_order_not_open');
    await admin.ok(admin.post(`/bills/${bill.id}/void`, { reason: 'Billed in error' }));
    order = await po(order.id);
    expect(order).toMatchObject({ status: 'issued', autoClosed: false, billedStatus: 'not_billed' });
    await admin.fails(admin.post('/bills', { vendorId: vendor, billNumber: 'PS-103', lines: [{ ...supplies('11'), purchaseOrderLineId: order.lines[0]?.id }] }), 422, 'order_quantity_exceeded');
    const partial = await admin.ok<Bill>(admin.post('/bills', { vendorId: vendor, billNumber: 'PS-104', lines: [{ ...supplies('4'), purchaseOrderLineId: order.lines[0]?.id }] }), 201);
    order = await po(order.id);
    expect(order.lines[0]).toMatchObject({ quantityOnDocuments: '4', quantityBilled: '0', quantityRemaining: '6' });
    await admin.fails(admin.post(`/purchase-orders/${order.id}/void`, { version: order.version, reason: 'Not needed' }), 422, 'order_billed');
    expect((await admin.delete(`/bills/${partial.id}`)).status).toBe(204);
    order = await po(order.id);
    const cancelled = await admin.ok<PurchaseOrder>(admin.post(`/purchase-orders/${order.id}/void`, { version: order.version, reason: 'Not needed' }));
    expect(cancelled.status).toBe('void');
  });

  it('edits drafts and unbilled issued orders, deletes drafts, closes and reopens by hand, and lists', async () => {
    const draft = await admin.ok<PurchaseOrder>(admin.post('/purchase-orders', { vendorId: vendor, orderDate: '2026-11-10', lines: [supplies('5')] }), 201);
    const edited = await admin.ok<PurchaseOrder>(admin.put(`/purchase-orders/${draft.id}`, { version: draft.version, lines: [supplies('6')] }));
    expect(edited.total).toBe('1416.00'); // 6 × 200 + 18%
    await admin.fails(admin.put(`/purchase-orders/${draft.id}`, { version: draft.version, reference: 'stale' }), 409, 'CONCURRENT_UPDATE');
    expect((await admin.delete(`/purchase-orders/${draft.id}`)).status).toBe(204);
    await admin.fails(admin.get(`/purchase-orders/${draft.id}`), 404, 'RESOURCE_NOT_FOUND');

    let po2 = await admin.ok<PurchaseOrder>(admin.post('/purchase-orders', { vendorId: vendor, orderDate: '2026-11-11', reference: 'Q-77', lines: [supplies('2')] }), 201);
    po2 = await admin.ok<PurchaseOrder>(admin.post(`/purchase-orders/${po2.id}/issue`, { version: po2.version }));
    po2 = await admin.ok<PurchaseOrder>(admin.put(`/purchase-orders/${po2.id}`, { version: po2.version, expectedDeliveryDate: '2026-11-20' }));
    expect(po2.status).toBe('issued');
    await admin.fails(admin.delete(`/purchase-orders/${po2.id}`), 409, 'INVALID_STATE_TRANSITION');
    po2 = await admin.ok<PurchaseOrder>(admin.post(`/purchase-orders/${po2.id}/close`, { version: po2.version }));
    expect(po2).toMatchObject({ status: 'closed', autoClosed: false });
    await admin.fails(admin.post(`/purchase-orders/${po2.id}/bill`, { billNumber: 'PS-200' }), 422, 'purchase_order_not_open');
    po2 = await admin.ok<PurchaseOrder>(admin.post(`/purchase-orders/${po2.id}/reopen`, { version: po2.version }));
    expect(po2.status).toBe('issued');
    const listed = await admin.ok<PurchaseOrder[]>(admin.get(`/purchase-orders?vendorId=${vendor}&status=issued&search=Q-77`));
    expect(listed.map((x) => x.id)).toEqual([po2.id]);
    await staff.fails(staff.post(`/purchase-orders/${po2.id}/close`, { version: po2.version }), 403, 'FORBIDDEN');
  });

  it('is invisible to other organisations', async () => {
    await beta.fails(beta.get(`/purchase-orders/${order.id}`), 404, 'RESOURCE_NOT_FOUND');
  });
});
