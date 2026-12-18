/**
 * Stock & warehouses: inventory tracking with FIFO valuation per item across
 * warehouses. Documents post exactly as before; stock adds its own journal per
 * source (opening stock, bill, invoice, credit note, vendor credit, inventory
 * adjustment), revalued (reversed and re-posted) when a backdated change moves
 * FIFO costs. Stock can never go below zero in any warehouse on any date,
 * transfers in transit included, and the Inventory Asset balance always equals
 * the stock valuation. Uses test organisations 9001/9002 only.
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
let vendor: string;
let inventoryAsset: string;
let cogs: string;
let openingOffset: string;
let rod: Item;
let copper: Item;
let primary: Warehouse;
let depot: Warehouse;

interface Versioned {
  id: string;
  version: number;
}
interface Item extends Versioned {
  name: string;
  trackInventory: boolean;
  inventoryAccountId: string | null;
  stockOnHand: string | null;
}
interface Warehouse extends Versioned {
  name: string;
  isPrimary: boolean;
  status: string;
}
interface Doc extends Versioned {
  status: string;
  warehouseId: string | null;
  invoiceNumber?: string;
  billNumber?: string;
}
interface ItemStock {
  stockOnHand: string;
  inTransit: string;
  totalQuantity: string;
  totalValue: string;
  averageCost: string | null;
  lowStock: boolean;
  warehouses: { warehouseId: string; quantity: string; value: string }[];
  opening: { asOfDate: string; lines: { warehouseId: string; quantity: string; unitCost: string; value: string }[] } | null;
}
interface Adjustment extends Versioned {
  adjustmentNumber: string;
  status: string;
  totalValue: string | null;
  lines: { value: string | null }[];
}
interface Transfer extends Versioned {
  transferNumber: string;
  status: string;
  receivedDate: string | null;
}
interface Valuation {
  totalValue: string;
  rows: { itemId: string; quantity: string; value: string }[];
  ledger: { balance: string; difference: string; matches: boolean } | null;
}

const rodLine = (quantity: string, rate: string) => ({ itemId: rod.id, description: 'MS rod 12mm', quantity, rate, taxRateId: gst18 });

async function approve<T extends Versioned>(path: string, body: Record<string, unknown>): Promise<T> {
  const d = await admin.ok<T>(admin.post(path, body), 201);
  return admin.ok<T>(admin.post(`${path}/${d.id}/approve`, { version: d.version }));
}
const bill = (billNumber: string, billDate: string, lines: unknown[], extra: Record<string, unknown> = {}) => approve<Doc>('/bills', { vendorId: vendor, billNumber, billDate, lines, ...extra });
const invoice = (invoiceDate: string, lines: unknown[], extra: Record<string, unknown> = {}) => approve<Doc>('/invoices', { customerId: customer, invoiceDate, lines, ...extra });
const stockOf = (itemId: string) => admin.ok<ItemStock>(admin.get(`/items/${itemId}/stock`));
const byWarehouse = (s: ItemStock, w: Warehouse) => s.warehouses.find((x) => x.warehouseId === w.id)?.quantity ?? '0';

/** The stock journals (original, reversals, re-posts) of a source, oldest first, with each one's net per account. */
async function stockJournals(sourceType: string, sourceId: string) {
  const entries = await db.journalEntry.findMany({
    where: { sourceType, sourceId },
    orderBy: { entryNumber: 'asc' },
    include: { lines: true, reversedBy: { select: { id: true } } },
  });
  return entries.map((e) => {
    const net = new Map<string, number>();
    for (const l of e.lines) net.set(l.accountId, (net.get(l.accountId) ?? 0) + Number(l.debit) - Number(l.credit));
    return { id: e.id, key: e.idempotencyKey, date: e.entryDate.toISOString().slice(0, 10), reversal: e.reversalOfId !== null, reversed: e.reversedBy !== null, net: (account: string) => (net.get(account) ?? 0).toFixed(2) };
  });
}
async function activeStockJournal(sourceType: string, sourceId: string) {
  const active = (await stockJournals(sourceType, sourceId)).filter((j) => !j.reversal && !j.reversed);
  expect(active.length).toBeLessThanOrEqual(1);
  return active[0] ?? null;
}
async function movementValueSum(): Promise<string> {
  const r = await db.stockMovement.aggregate({ _sum: { value: true } });
  return Number(r._sum.value ?? 0).toFixed(2);
}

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
  inventoryAsset = await admin.accountId('inventory_asset');
  cogs = await admin.accountId('cost_of_goods_sold');
  openingOffset = await admin.accountId('opening_balance_offset');
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Kolhapur Builders', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
  vendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Raigad Steel', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCR1234E') }), 201)).id;
  rod = await admin.ok<Item>(
    admin.post('/items', { itemType: 'goods', name: 'MS rod 12mm', unit: 'pcs', hsnSac: '7214', sellable: true, sellingPrice: '200', purchasable: true, purchasePrice: '110', taxRateId: gst18, trackInventory: true, reorderLevel: '6' }),
    201,
  );
  copper = await admin.ok<Item>(admin.post('/items', { itemType: 'goods', name: 'Copper wire', unit: 'm', hsnSac: '7408', sellable: true, sellingPrice: '50', purchasable: true, purchasePrice: '30', taxRateId: gst18, trackInventory: true }), 201);
});

afterAll(async () => {
  await rt.close();
});

describe('warehouses', () => {
  it('creates the primary warehouse when first needed, keeps exactly one active primary, and guards status and delete', async () => {
    const list = await admin.ok<Warehouse[]>(admin.get('/warehouses'));
    expect(list).toHaveLength(1);
    primary = list[0] as Warehouse;
    expect(primary).toMatchObject({ isPrimary: true, status: 'active' });

    depot = await staff.ok<Warehouse>(staff.post('/warehouses', { name: 'Pune depot', code: 'PUN', city: 'Pune', stateCode: '27' }), 201);
    expect(depot.isPrimary).toBe(false);
    await admin.fails(admin.post('/warehouses', { name: 'Pune depot' }), 409);
    await viewer.fails(viewer.post('/warehouses', { name: 'Viewer depot' }), 403);

    // Moving "primary" to another warehouse demotes the old one in the same step.
    const spare = await admin.ok<Warehouse>(admin.post('/warehouses', { name: 'Spare yard' }), 201);
    const promoted = await admin.ok<Warehouse>(admin.post(`/warehouses/${spare.id}/primary`, { version: spare.version }));
    expect(promoted.isPrimary).toBe(true);
    expect((await admin.ok<Warehouse>(admin.get(`/warehouses/${primary.id}`))).isPrimary).toBe(false);
    await admin.fails(admin.post(`/warehouses/${promoted.id}/status`, { version: promoted.version, status: 'inactive' }), 422, 'warehouse_primary');
    const back = await admin.ok<Warehouse>(admin.get(`/warehouses/${primary.id}`));
    primary = await admin.ok<Warehouse>(admin.post(`/warehouses/${primary.id}/primary`, { version: back.version }));
    expect(primary.isPrimary).toBe(true);

    // A never-used warehouse can be deleted; staff cannot delete.
    const spareNow = await admin.ok<Warehouse>(admin.get(`/warehouses/${spare.id}`));
    expect(spareNow.isPrimary).toBe(false);
    await staff.fails(staff.delete(`/warehouses/${spare.id}`), 403);
    expect((await admin.delete(`/warehouses/${spare.id}`)).status).toBe(204);
    expect((await admin.ok<Warehouse[]>(admin.get('/warehouses'))).map((w) => w.name).sort()).toEqual([primary.name, 'Pune depot'].sort());
  });
});

describe('items that track inventory', () => {
  it('defaults the inventory account, tracks goods only, and starts with no stock', async () => {
    expect(rod).toMatchObject({ trackInventory: true, inventoryAccountId: inventoryAsset, stockOnHand: '0' });
    await admin.fails(admin.post('/items', { itemType: 'service', name: 'Installation', trackInventory: true }), 422, 'inventory_tracking_goods_only');
    await admin.fails(admin.post('/items', { itemType: 'goods', name: 'Bad stock account', trackInventory: true, inventoryAccountId: cogs }), 422, 'inventory_account_not_allowed');
    const s = await stockOf(rod.id);
    expect(s).toMatchObject({ stockOnHand: '0', totalValue: '0.00', opening: null });
  });

  it('posts opening stock to Inventory Asset / Opening Balance Offset, and replacing it re-posts', async () => {
    await staff.fails(staff.put(`/items/${rod.id}/opening-stock`, { asOfDate: '2026-04-01', lines: [{ warehouseId: primary.id, quantity: '10', unitCost: '100' }] }), 403);
    let s = await admin.ok<ItemStock>(admin.put(`/items/${rod.id}/opening-stock`, { asOfDate: '2026-04-01', lines: [{ warehouseId: primary.id, quantity: '8', unitCost: '90' }] }));
    expect(s).toMatchObject({ stockOnHand: '8', totalValue: '720.00' });
    s = await admin.ok<ItemStock>(admin.put(`/items/${rod.id}/opening-stock`, { asOfDate: '2026-04-01', lines: [{ warehouseId: primary.id, quantity: '10', unitCost: '100' }] }));
    expect(s).toMatchObject({ stockOnHand: '10', totalValue: '1000.00', averageCost: '100.0000' });
    expect(s.opening?.lines).toEqual([expect.objectContaining({ warehouseId: primary.id, quantity: '10', unitCost: '100', value: '1000.00' })]);
    await admin.fails(
      admin.put(`/items/${rod.id}/opening-stock`, { asOfDate: '2026-04-01', lines: [{ warehouseId: primary.id, quantity: '1', unitCost: '1' }, { warehouseId: primary.id, quantity: '1', unitCost: '1' }] }),
      422,
      'opening_stock_duplicate_warehouse',
    );

    const journals = await stockJournals('stock_opening', rod.id);
    expect(journals.map((j) => j.key)).toEqual([`stock:opening:${rod.id}:r1`, `stock:opening:${rod.id}:r1:reversed`, `stock:opening:${rod.id}:r2`]);
    const active = await activeStockJournal('stock_opening', rod.id);
    expect(active?.net(inventoryAsset)).toBe('1000.00');
    expect(active?.net(openingOffset)).toBe('-1000.00');
    expect((await admin.ok<Item>(admin.get(`/items/${rod.id}`))).stockOnHand).toBe('10');
  });
});

describe('documents move stock at FIFO cost', () => {
  let b1: Doc;
  let i1: Doc;
  let i2: Doc;

  it('a bill brings stock in at its taxable value; an invoice books COGS at FIFO cost', async () => {
    b1 = await bill('RS-501', '2026-05-01', [rodLine('10', '120')]);
    expect(b1.warehouseId).toBe(primary.id); // empty on the draft → the primary warehouse at approval
    const billJournal = await activeStockJournal('stock_bill', b1.id);
    expect(billJournal?.net(inventoryAsset)).toBe('1200.00');
    expect(billJournal?.net(cogs)).toBe('-1200.00');

    i1 = await invoice('2026-06-01', [rodLine('15', '200')]);
    const sale = await activeStockJournal('stock_invoice', i1.id);
    expect(sale?.net(cogs)).toBe('1600.00'); // 10 × 100 + 5 × 120
    expect(sale?.net(inventoryAsset)).toBe('-1600.00');
    expect(sale?.date).toBe('2026-06-01');
    expect(await stockOf(rod.id)).toMatchObject({ stockOnHand: '5', totalValue: '600.00' });
  });

  it('a backdated bill revalues the later invoice: its stock journal is reversed and re-posted on the invoice date', async () => {
    await bill('RS-415', '2026-04-15', [rodLine('5', '80')]);
    const journals = await stockJournals('stock_invoice', i1.id);
    expect(journals.map((j) => j.key)).toEqual([`stock:invoice:${i1.id}:r1`, `stock:invoice:${i1.id}:r1:reversed`, `stock:invoice:${i1.id}:r2`]);
    expect(journals.every((j) => j.date === '2026-06-01')).toBe(true);
    const sale = await activeStockJournal('stock_invoice', i1.id);
    expect(sale?.net(cogs)).toBe('1400.00'); // 10 × 100 + 5 × 80
    expect(await stockOf(rod.id)).toMatchObject({ stockOnHand: '10', totalValue: '1200.00' });
    expect((await db.outboxEvent.count({ where: { eventType: 'inventory.stock.revalued' } })) > 0).toBe(true);
  });

  it('refuses to void a bill whose stock was sold (stock never goes below zero), leaving everything unchanged', async () => {
    i2 = await invoice('2026-07-01', [rodLine('8', '200')]);
    expect((await activeStockJournal('stock_invoice', i2.id))?.net(cogs)).toBe('960.00'); // 8 × 120
    const before = await movementValueSum();
    const error = await admin.fails(admin.post(`/bills/${b1.id}/void`, { reason: 'Entered twice' }), 422, 'insufficient_stock');
    expect(error.details).toMatchObject({ itemId: rod.id, itemName: 'MS rod 12mm', warehouseId: primary.id, date: '2026-07-01', shortBy: '8' });
    expect((await admin.ok<Doc>(admin.get(`/bills/${b1.id}`))).status).toBe('open');
    expect(await movementValueSum()).toBe(before);
  });

  it('a credit note brings returned goods back at the cost they left at', async () => {
    const cn = await approve<Doc>('/credit-notes', { customerId: customer, invoiceId: i2.id, creditNoteDate: '2026-07-10', reason: 'Returned', lines: [rodLine('3', '200')] });
    expect(cn.warehouseId).toBe(primary.id);
    const ret = await activeStockJournal('stock_credit_note', cn.id);
    expect(ret?.net(inventoryAsset)).toBe('360.00'); // 3 × 120, the invoice's FIFO cost
    expect(ret?.net(cogs)).toBe('-360.00');
    expect(await stockOf(rod.id)).toMatchObject({ stockOnHand: '5', totalValue: '600.00' });
  });

  it('a vendor credit sends goods back at FIFO cost', async () => {
    const vc = await approve<Doc>('/vendor-credits', { vendorId: vendor, billId: b1.id, vendorCreditDate: '2026-07-15', reason: 'Damaged', lines: [rodLine('2', '120')] });
    const out = await activeStockJournal('stock_vendor_credit', vc.id);
    expect(out?.net(cogs)).toBe('240.00');
    expect(out?.net(inventoryAsset)).toBe('-240.00');
    expect(await stockOf(rod.id)).toMatchObject({ stockOnHand: '3', totalValue: '360.00' });
  });

  it('turning tracking off is refused once the item has movements', async () => {
    const r = await admin.ok<Item>(admin.get(`/items/${rod.id}`));
    await admin.fails(admin.put(`/items/${rod.id}`, { version: r.version, trackInventory: false }), 422, 'inventory_tracking_in_use');
  });
});

describe('inventory adjustments', () => {
  it('adjusts quantity up (at a unit cost) and down (at FIFO), posting against the chosen account; staff cannot adjust', async () => {
    const draft = await staff.ok<Adjustment>(
      staff.post('/inventory-adjustments', { adjustmentDate: '2026-08-01', mode: 'quantity', reason: 'Stock count', reference: 'COUNT-AUG', lines: [{ itemId: rod.id, quantityAdjusted: '7', unitCost: '110' }] }),
      201,
    );
    expect(draft.adjustmentNumber).toMatch(/^ADJ-/);
    expect(draft).toMatchObject({ status: 'draft', totalValue: null });
    await staff.fails(staff.post(`/inventory-adjustments/${draft.id}/adjust`, { version: draft.version }), 403);
    await viewer.fails(viewer.post('/inventory-adjustments', { mode: 'quantity', reason: 'x', lines: [{ itemId: rod.id, quantityAdjusted: '1' }] }), 403);
    const up = await admin.ok<Adjustment>(admin.post(`/inventory-adjustments/${draft.id}/adjust`, { version: draft.version }));
    expect(up).toMatchObject({ status: 'adjusted', totalValue: '770.00' });
    await admin.fails(admin.put(`/inventory-adjustments/${up.id}`, { version: up.version, reason: 'Changed' }), 409);
    const j = await activeStockJournal('inventory_adjustment', up.id);
    expect(j?.net(inventoryAsset)).toBe('770.00');
    expect(j?.net(cogs)).toBe('-770.00');

    const down = await admin.ok<Adjustment>(admin.post('/inventory-adjustments', { adjustmentDate: '2026-08-05', mode: 'quantity', reason: 'Damaged', lines: [{ itemId: rod.id, quantityAdjusted: '-4' }] }), 201);
    const done = await admin.ok<Adjustment>(admin.post(`/inventory-adjustments/${down.id}/adjust`, { version: down.version }));
    expect(done.totalValue).toBe('-470.00'); // 3 × 120 + 1 × 110
    expect(await stockOf(rod.id)).toMatchObject({ stockOnHand: '6', totalValue: '660.00' });

    const tooMany = await admin.ok<Adjustment>(admin.post('/inventory-adjustments', { adjustmentDate: '2026-08-06', mode: 'quantity', reason: 'Theft', lines: [{ itemId: rod.id, quantityAdjusted: '-7' }] }), 201);
    const e = await admin.fails(admin.post(`/inventory-adjustments/${tooMany.id}/adjust`, { version: tooMany.version }), 422, 'insufficient_stock');
    expect(e.details).toMatchObject({ shortBy: '1', date: '2026-08-06' });
    expect((await admin.delete(`/inventory-adjustments/${tooMany.id}`)).status).toBe(204);
  });

  it('adjusts value over the stock on hand, refuses it with nothing on hand, and voiding reverses it', async () => {
    const empty = await admin.ok<Adjustment>(admin.post('/inventory-adjustments', { adjustmentDate: '2026-08-10', mode: 'value', reason: 'Revaluation', lines: [{ itemId: copper.id, valueAdjusted: '-10.00' }] }), 201);
    await admin.fails(admin.post(`/inventory-adjustments/${empty.id}/adjust`, { version: empty.version }), 422, 'stock_not_on_hand');
    await admin.fails(admin.post('/inventory-adjustments', { mode: 'value', reason: 'Mixed', lines: [{ itemId: rod.id, quantityAdjusted: '1' }] }), 422, 'adjustment_mode_mismatch');

    const temp = await admin.ok<Adjustment>(admin.post('/inventory-adjustments', { adjustmentDate: '2026-08-09', mode: 'value', reason: 'Trial', lines: [{ itemId: rod.id, valueAdjusted: '30.00' }] }), 201);
    const tempDone = await admin.ok<Adjustment>(admin.post(`/inventory-adjustments/${temp.id}/adjust`, { version: temp.version }));
    expect(await stockOf(rod.id)).toMatchObject({ totalValue: '690.00' });
    await staff.fails(staff.post(`/inventory-adjustments/${temp.id}/void`, { version: tempDone.version, reason: 'Trial only' }), 403);
    const voided = await admin.ok<Adjustment>(admin.post(`/inventory-adjustments/${temp.id}/void`, { version: tempDone.version, reason: 'Trial only' }));
    expect(voided.status).toBe('void');
    expect(await activeStockJournal('inventory_adjustment', temp.id)).toBeNull();
    expect(await stockOf(rod.id)).toMatchObject({ totalValue: '660.00' });

    const writeDown = await admin.ok<Adjustment>(admin.post('/inventory-adjustments', { adjustmentDate: '2026-08-10', mode: 'value', reason: 'Market price fell', lines: [{ itemId: rod.id, valueAdjusted: '-60.00' }] }), 201);
    const wd = await admin.ok<Adjustment>(admin.post(`/inventory-adjustments/${writeDown.id}/adjust`, { version: writeDown.version }));
    expect(wd.totalValue).toBe('-60.00');
    expect(await stockOf(rod.id)).toMatchObject({ stockOnHand: '6', totalValue: '600.00', averageCost: '100.0000' });
  });
});

describe('transfer orders', () => {
  let t1: Transfer;
  let i3: Doc;

  it('moves stock in transit and on receipt, never letting a warehouse go negative on any date', async () => {
    const journals = await db.journalEntry.count();
    const draft = await staff.ok<Transfer>(staff.post('/transfer-orders', { transferDate: '2026-09-01', fromWarehouseId: primary.id, toWarehouseId: depot.id, reason: 'Stock the depot', lines: [{ itemId: rod.id, quantity: '4' }] }), 201);
    expect(draft.transferNumber).toMatch(/^TO-/);
    await admin.fails(admin.post('/transfer-orders', { fromWarehouseId: primary.id, toWarehouseId: primary.id, lines: [{ itemId: rod.id, quantity: '1' }] }), 422, 'transfer_same_warehouse');
    t1 = await staff.ok<Transfer>(staff.post(`/transfer-orders/${draft.id}/initiate`, { version: draft.version }));
    expect(t1.status).toBe('in_transit');
    let s = await stockOf(rod.id);
    expect(s).toMatchObject({ stockOnHand: '2', inTransit: '4', totalQuantity: '6', totalValue: '600.00' });
    expect(byWarehouse(s, primary)).toBe('2');
    expect(byWarehouse(s, depot)).toBe('0');

    // Selling from the depot before the goods arrive is refused.
    const draftSale = await admin.ok<Doc>(admin.post('/invoices', { customerId: customer, invoiceDate: '2026-09-02', warehouseId: depot.id, lines: [rodLine('1', '200')] }), 201);
    const short = await admin.fails(admin.post(`/invoices/${draftSale.id}/approve`, { version: draftSale.version }), 422, 'insufficient_stock');
    expect(short.details).toMatchObject({ warehouseId: depot.id, warehouseName: 'Pune depot', date: '2026-09-02', shortBy: '1' });

    await admin.fails(admin.post(`/transfer-orders/${t1.id}/receive`, { version: t1.version, receivedDate: '2026-08-31' }), 422, 'received_before_transfer');
    t1 = await admin.ok<Transfer>(admin.post(`/transfer-orders/${t1.id}/receive`, { version: t1.version, receivedDate: '2026-09-03' }));
    expect(t1).toMatchObject({ status: 'transferred', receivedDate: '2026-09-03' });
    s = await stockOf(rod.id);
    expect(s).toMatchObject({ stockOnHand: '6', inTransit: '0', totalValue: '600.00' });
    expect(byWarehouse(s, depot)).toBe('4');
    expect(await db.journalEntry.count()).toBe(journals); // transfers post nothing

    // Still short on 2 Sep (the goods arrived on 3 Sep); dated after the receipt it goes through at FIFO cost.
    await admin.fails(admin.post(`/invoices/${draftSale.id}/approve`, { version: draftSale.version }), 422, 'insufficient_stock');
    const moved = await admin.ok<Doc>(admin.put(`/invoices/${draftSale.id}`, { version: draftSale.version, invoiceDate: '2026-09-05' }));
    i3 = await admin.ok<Doc>(admin.post(`/invoices/${moved.id}/approve`, { version: moved.version }));
    expect(i3.warehouseId).toBe(depot.id);
    expect((await activeStockJournal('stock_invoice', i3.id))?.net(cogs)).toBe('100.00');
  });

  it('refuses to void a transfer whose goods were sold at the destination, and a transfer of more than is on hand', async () => {
    await admin.fails(admin.post(`/transfer-orders/${t1.id}/void`, { version: t1.version, reason: 'Wrong depot' }), 422, 'insufficient_stock');
    const big = await admin.ok<Transfer>(admin.post('/transfer-orders', { transferDate: '2026-09-08', fromWarehouseId: primary.id, toWarehouseId: depot.id, lines: [{ itemId: rod.id, quantity: '50' }] }), 201);
    await admin.fails(admin.post(`/transfer-orders/${big.id}/initiate`, { version: big.version }), 422, 'insufficient_stock');
    expect((await admin.delete(`/transfer-orders/${big.id}`)).status).toBe(204);

    const back = await admin.ok<Transfer>(admin.post('/transfer-orders', { transferDate: '2026-09-10', fromWarehouseId: depot.id, toWarehouseId: primary.id, lines: [{ itemId: rod.id, quantity: '1' }] }), 201);
    const done = await admin.ok<Transfer>(admin.post(`/transfer-orders/${back.id}/transfer`, { version: back.version }));
    expect(done).toMatchObject({ status: 'transferred', receivedDate: '2026-09-10' });
    const s = await stockOf(rod.id);
    expect(s).toMatchObject({ stockOnHand: '5', totalValue: '500.00', lowStock: true });
    expect(byWarehouse(s, primary)).toBe('3');
    expect(byWarehouse(s, depot)).toBe('2');
  });

  it('guards warehouse deactivation while it holds stock', async () => {
    const d = await admin.ok<Warehouse>(admin.get(`/warehouses/${depot.id}`));
    await admin.fails(admin.post(`/warehouses/${depot.id}/status`, { version: d.version, status: 'inactive' }), 422, 'warehouse_has_stock');
    await admin.fails(admin.delete(`/warehouses/${depot.id}`), 409);
  });
});

describe('reports and the ledger', () => {
  it('Inventory Asset balance equals the sum of movement values and the valuation report', async () => {
    const v = await admin.ok<Valuation>(admin.get('/inventory/reports/valuation?asOf=2026-12-31'));
    expect(v.totalValue).toBe('500.00');
    expect(v.rows.find((r) => r.itemId === rod.id)).toMatchObject({ quantity: '5', value: '500.00' });
    expect(v.ledger).toMatchObject({ balance: '500.00', difference: '0.00', matches: true });
    expect(await movementValueSum()).toBe('500.00');
    const tb = await admin.ok<{ balanced: boolean; rows: { name: string; debit: string; credit: string }[] }>(admin.get('/reports/trial-balance?asOf=2026-12-31'));
    expect(tb.balanced).toBe(true);
    expect(tb.rows.find((r) => r.name === 'Inventory Asset')).toMatchObject({ debit: '500.00' });

    // As of 30 June: opening 10 + bills 15 − sold 15 = 10 left, the bill of 1 May at 120.
    const june = await admin.ok<Valuation>(admin.get('/inventory/reports/valuation?asOf=2026-06-30'));
    expect(june).toMatchObject({ totalValue: '1200.00', ledger: { balance: '1200.00', matches: true } });
    const depotOnly = await admin.ok<Valuation>(admin.get(`/inventory/reports/valuation?asOf=2026-12-31&warehouseId=${depot.id}`));
    expect(depotOnly).toMatchObject({ totalValue: '200.00', ledger: null });
  });

  it('summarises stock by warehouse and the movements of a period', async () => {
    const summary = await staff.ok<{ rows: { itemId: string; stockOnHand: string; lowStock: boolean; byWarehouse: { warehouseId: string; quantity: string }[] }[] }>(staff.get('/inventory/reports/inventory-summary'));
    expect(summary.rows.find((r) => r.itemId === rod.id)).toMatchObject({ stockOnHand: '5', lowStock: true });
    await staff.fails(staff.get('/inventory/reports/valuation?asOf=2026-12-31'), 403);

    const august = await admin.ok<{ rows: Record<string, string | null>[] }>(admin.get('/inventory/reports/movement-summary?from=2026-08-01&to=2026-08-31'));
    expect(august.rows.find((r) => r['itemId'] === rod.id)).toMatchObject({
      openingQuantity: '3',
      openingValue: '360.00',
      inQuantity: '7',
      inValue: '770.00',
      outQuantity: '4',
      outValue: '530.00', // 470 at FIFO + the 60 write-down
      closingQuantity: '6',
      closingValue: '600.00',
    });
    await admin.fails(admin.get('/inventory/reports/movement-summary?from=2026-09-01&to=2026-08-01'), 422, 'invalid_period');

    const movements = await admin.ok<{ sourceType: string; quantity: string }[]>(admin.get(`/items/${rod.id}/stock-movements?pageSize=100`));
    expect(movements.length).toBeGreaterThanOrEqual(12);
  });
});

describe('untracked items', () => {
  it('behave exactly as before: no movements, no stock journals, no warehouse', async () => {
    const tape = await admin.ok<Item>(admin.post('/items', { itemType: 'goods', name: 'Packing tape', hsnSac: '3919', sellable: true, sellingPrice: '40', taxRateId: gst18 }), 201);
    expect(tape).toMatchObject({ trackInventory: false, inventoryAccountId: null, stockOnHand: null });
    const movements = await db.stockMovement.count();
    const stockJournalCount = await db.journalEntry.count({ where: { sourceType: { startsWith: 'stock_' } } });
    const inv = await invoice('2026-10-01', [{ itemId: tape.id, description: 'Packing tape', quantity: '100', rate: '40', taxRateId: gst18 }]);
    expect(inv.warehouseId).toBeNull();
    expect(await db.stockMovement.count()).toBe(movements);
    expect(await db.journalEntry.count({ where: { sourceType: { startsWith: 'stock_' } } })).toBe(stockJournalCount);

    const t = await admin.ok<Item>(admin.get(`/items/${tape.id}`));
    await admin.fails(admin.put(`/items/${tape.id}`, { version: t.version, trackInventory: true }), 422, 'inventory_tracking_after_transactions');
  });
});

describe('lock date', () => {
  it('refuses a change that would revalue a document in the locked period', async () => {
    const zero = await admin.ok<Doc>(admin.post('/bills', { vendorId: vendor, billNumber: 'RS-FREE', billDate: '2026-04-10', lines: [rodLine('5', '0')] }), 201);
    await admin.ok(admin.put('/settings/lock-date', { lockDate: '2026-06-30', reason: 'Q1 closed' }));
    try {
      const before = await movementValueSum();
      const e = await admin.fails(admin.post(`/bills/${zero.id}/approve`, { version: zero.version }), 422, 'stock_revaluation_locked');
      expect(e.details).toMatchObject({ sourceType: 'invoice', date: '2026-06-01', lockDate: '2026-06-30' });
      expect((await admin.ok<Doc>(admin.get(`/bills/${zero.id}`))).status).toBe('draft');
      expect(await movementValueSum()).toBe(before);
    } finally {
      await admin.ok(admin.put('/settings/lock-date', { lockDate: null, reason: 'reopen after test' }));
    }
    expect((await admin.delete(`/bills/${zero.id}`)).status).toBe(204);
  });
});

describe('organisation isolation', () => {
  it('another organisation gets 404 for every stock record', async () => {
    const adj = (await admin.ok<{ id: string; version: number }[]>(admin.get('/inventory-adjustments')))[0];
    const to = (await admin.ok<{ id: string; version: number }[]>(admin.get('/transfer-orders')))[0];
    expect(adj).toBeDefined();
    expect(to).toBeDefined();
    await beta.fails(beta.get(`/warehouses/${primary.id}`), 404);
    await beta.fails(beta.put(`/warehouses/${primary.id}`, { version: 1, name: 'Hijack' }), 404);
    await beta.fails(beta.get(`/items/${rod.id}/stock`), 404);
    await beta.fails(beta.get(`/items/${rod.id}/stock-movements`), 404);
    await beta.fails(beta.put(`/items/${rod.id}/opening-stock`, { asOfDate: '2026-04-01', lines: [] }), 404);
    await beta.fails(beta.get(`/inventory-adjustments/${adj?.id ?? ''}`), 404);
    await beta.fails(beta.post(`/inventory-adjustments/${adj?.id ?? ''}/void`, { version: adj?.version ?? 1, reason: 'Not mine' }), 404);
    await beta.fails(beta.get(`/transfer-orders/${to?.id ?? ''}`), 404);
    await beta.fails(beta.post(`/transfer-orders/${to?.id ?? ''}/void`, { version: to?.version ?? 1, reason: 'Not mine' }), 404);
    expect(await beta.ok<unknown[]>(beta.get('/inventory-adjustments'))).toEqual([]);
  });
});
