/**
 * Master data (M01 customers, M02 vendors, M07 items, M05 chart of accounts,
 * M08 GST tools, M16 settings): every route, validation, duplicate handling,
 * import/export, optimistic concurrency and permissions.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;

interface Versioned {
  id: string;
  version: number;
}

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  await admin.registerForGst('27');
});

afterAll(async () => {
  await rt.close();
});

describe('customers (M01)', () => {
  it('validates GST details against the treatment', async () => {
    await admin.fails(admin.post('/customers', { displayName: 'No GSTIN', gstTreatment: 'registered_business' }), 422, 'gst_details_inconsistent');
    await admin.fails(admin.post('/customers', { displayName: 'Bad GSTIN', gstTreatment: 'registered_business', gstin: '27ABCPE1234F1ZZ' }), 400);
    await admin.fails(admin.post('/customers', { displayName: 'Consumer with GSTIN', gstTreatment: 'consumer', gstin: testGstin('27', 'ABCPE1234F') }), 422);
  });

  it('lists, searches, finds duplicates, deactivates and deletes', async () => {
    const gstin = testGstin('27', 'AAACD1234E');
    const c = await admin.ok<Versioned & { pan: string; placeOfSupply: string; customerType: string }>(
      admin.post('/customers', { displayName: 'Deccan Foods', gstTreatment: 'registered_business', gstin, email: 'accounts@deccan.example' }),
      201,
    );
    expect(c).toMatchObject({ pan: 'AAACD1234E', placeOfSupply: '27', customerType: 'business' });
    const page = await admin.client.get('/api/v1/customers?search=deccan&pageSize=10');
    expect(page.status).toBe(200);
    expect((page.body as { data: { id: string }[]; meta: { total: number } }).meta.total).toBe(1);
    const dups = await admin.ok<{ id: string }[]>(admin.get(`/customers/duplicate-check?gstin=${gstin}`));
    expect(dups.map((d) => d.id)).toEqual([c.id]);
    const inactive = await admin.ok<Versioned & { status: string }>(admin.post(`/customers/${c.id}/status`, { version: c.version, status: 'inactive' }));
    expect(inactive.status).toBe('inactive');
    await admin.fails(admin.post(`/customers/${c.id}/status`, { version: c.version, status: 'active' }), 409, 'CONCURRENT_UPDATE');
    await admin.fails(admin.post('/invoices', { customerId: c.id, lines: [{ description: 'x', quantity: '1', rate: '1' }] }), 422);
    expect((await admin.delete(`/customers/${c.id}`)).status).toBe(204);
  });

  it('imports all-or-nothing and exports CSV safely', async () => {
    await admin.fails(
      admin.post('/customers/import', { rows: [{ displayName: 'Import One', gstTreatment: 'consumer', placeOfSupply: '27' }, { displayName: 'Import Two', gstTreatment: 'registered_business' }] }),
      400,
      'VALIDATION_FAILED',
    );
    // The error names the failing row; the valid first row was not imported either.
    const rejected = await admin.post('/customers/import', { rows: [{ displayName: 'Import One', gstTreatment: 'consumer', placeOfSupply: '27' }, { displayName: 'Import Two', gstTreatment: 'registered_business' }] });
    expect((rejected.body as { error: { details: { path: string }[] } }).error.details.map((d) => d.path)).toEqual(['rows.1']);
    expect((await admin.ok<unknown[]>(admin.get('/customers/duplicate-check?displayName=Import One'))).length).toBe(0);
    const res = await admin.ok<{ created: number }>(
      admin.post('/customers/import', { rows: [{ displayName: 'Import One', gstTreatment: 'consumer', placeOfSupply: '27' }, { displayName: '=cmd|calc', gstTreatment: 'consumer', placeOfSupply: '29' }] }),
      201,
    );
    expect(res.created).toBe(2);
    const csv = await admin.get('/customers/export');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("'=cmd|calc");
    const viewer = await Books.signIn(rt, 'viewer', '9001');
    expect((await viewer.get('/customers/export')).status).toBe(403);
  });
});

describe('vendors (M02)', () => {
  it('creates, updates (keeping an encrypted bank number), lists, exports, deactivates and deletes', async () => {
    const v = await admin.ok<Versioned & { bankAccounts: { id: string; accountNumberMasked: string }[] }>(
      admin.post('/vendors', {
        displayName: 'Nashik Packaging',
        gstTreatment: 'registered_business',
        gstin: testGstin('27', 'AABCN1234K'),
        bankAccounts: [{ accountHolderName: 'Nashik Packaging', bankName: 'Test Bank', ifsc: 'TEST0005678', accountNumber: '9988776655', isPrimary: true }],
      }),
      201,
    );
    const bank = v.bankAccounts[0];
    expect(bank?.accountNumberMasked).toBe('XXXXXX6655');
    const updated = await admin.ok<Versioned & { displayName: string; bankAccounts: { accountNumberMasked: string }[] }>(
      admin.put(`/vendors/${v.id}`, {
        version: v.version,
        displayName: 'Nashik Packaging Pvt Ltd',
        bankAccounts: [{ accountHolderName: 'Nashik Packaging Pvt Ltd', bankName: 'Test Bank', ifsc: 'TEST0005678', keepAccountNumberOf: bank?.id, isPrimary: true }],
      }),
    );
    expect(updated.displayName).toBe('Nashik Packaging Pvt Ltd');
    expect(updated.bankAccounts[0]?.accountNumberMasked).toBe('XXXXXX6655');
    expect((await admin.ok<{ id: string }[]>(admin.get('/vendors?search=nashik'))).map((x) => x.id)).toEqual([v.id]);
    expect((await admin.ok<unknown[]>(admin.get('/vendors/duplicate-check?displayName=Nashik Packaging Pvt Ltd'))).length).toBe(1);
    const csv = await admin.get('/vendors/export');
    expect(csv.text).not.toContain('9988776655');
    const statement = await admin.ok<{ closingBalance: string }>(admin.get(`/vendors/${v.id}/statement?from=2026-04-01&to=2026-12-31`));
    expect(statement.closingBalance).toBe('0.00');
    const off = await admin.ok<Versioned>(admin.post(`/vendors/${v.id}/status`, { version: updated.version, status: 'inactive' }));
    expect(off.version).toBe(updated.version + 1);
    expect((await admin.delete(`/vendors/${v.id}`)).status).toBe(204);
  });

  it('imports vendors with an opening payable posted to the ledger', async () => {
    const r = await admin.ok<{ created: number }>(
      admin.post('/vendors/import', { rows: [{ displayName: 'Opening Payable Supplier', gstTreatment: 'unregistered_business', sourceOfSupply: '27', openingBalance: '2500.00', openingBalanceDate: '2026-03-31' }] }),
      201,
    );
    expect(r.created).toBe(1);
    const balances = await admin.ok<{ rows: { name: string; balance: string }[] }>(admin.get('/reports/vendor-balances?asOf=2026-12-31'));
    expect(balances.rows).toContainEqual(expect.objectContaining({ name: 'Opening Payable Supplier', balance: '2500.00' }));
  });
});

describe('items (M07)', () => {
  it('creates goods and services with defaults, validates HSN/SAC, tracks stock for goods only', async () => {
    const gst18 = await admin.taxRateId('GST 18%');
    const service = await admin.ok<Versioned & { salesAccountId: string | null; purchasable: boolean }>(
      admin.post('/items', { itemType: 'service', name: 'Annual maintenance', hsnSac: '998713', sellable: true, sellingPrice: '12000', taxRateId: gst18 }),
      201,
    );
    expect(service.salesAccountId).not.toBeNull();
    await admin.fails(admin.post('/items', { itemType: 'service', name: 'Bad SAC', hsnSac: '8471' }), 422);
    await admin.fails(admin.post('/items', { itemType: 'service', name: 'Tracked service', trackInventory: true }), 422, 'inventory_tracking_goods_only');
    const tracked = await admin.ok<{ trackInventory: boolean; inventoryAccountId: string | null; stockOnHand: string | null }>(admin.post('/items', { itemType: 'goods', name: 'Tracked', trackInventory: true }), 201);
    expect(tracked).toMatchObject({ trackInventory: true, stockOnHand: '0' });
    expect(tracked.inventoryAccountId).toBe(await admin.accountId('inventory_asset'));
    await admin.fails(admin.post('/items', { itemType: 'goods', name: 'Annual maintenance' }), 409);

    const got = await admin.ok<Versioned & { name: string }>(admin.get(`/items/${service.id}`));
    const renamed = await admin.ok<Versioned & { name: string }>(admin.put(`/items/${service.id}`, { version: got.version, name: 'AMC – annual maintenance' }));
    expect(renamed.name).toBe('AMC – annual maintenance');
    expect((await admin.ok<{ id: string }[]>(admin.get('/items?search=amc'))).map((i) => i.id)).toContain(service.id);
    const off = await admin.ok<{ status: string }>(admin.post(`/items/${service.id}/status`, { version: renamed.version, status: 'inactive' }));
    expect(off.status).toBe('inactive');
  });

  it('an item used on a document cannot be deleted; an unused one can', async () => {
    const customer = await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Item User', gstTreatment: 'consumer', placeOfSupply: '27' }), 201);
    const used = await admin.ok<{ id: string }>(admin.post('/items', { itemType: 'service', name: 'Used service', sellable: true, sellingPrice: '100' }), 201);
    await admin.ok(admin.post('/invoices', { customerId: customer.id, lines: [{ itemId: used.id, quantity: '2' }] }), 201);
    await admin.fails(admin.delete(`/items/${used.id}`), 409);
    const unused = await admin.ok<{ id: string }>(admin.post('/items', { itemType: 'goods', name: 'Unused goods' }), 201);
    expect((await admin.delete(`/items/${unused.id}`)).status).toBe(204);
  });
});

describe('chart of accounts (M05)', () => {
  it('adds, renames and deletes an unused account; protects system accounts', async () => {
    const a = await admin.ok<Versioned & { type: string }>(admin.post('/accounts', { name: 'Travel', code: '6150', subtype: 'expense' }), 201);
    expect(a.type).toBe('expense');
    await admin.fails(admin.post('/accounts', { name: 'Travel', subtype: 'expense' }), 409);
    await admin.fails(admin.post('/accounts', { name: 'Second AR', subtype: 'accounts_receivable' }), 422);
    const got = await admin.ok<Versioned & { name: string }>(admin.get(`/accounts/${a.id}`));
    const renamed = await admin.ok<{ name: string }>(admin.put(`/accounts/${a.id}`, { version: got.version, name: 'Travel and conveyance' }));
    expect(renamed.name).toBe('Travel and conveyance');
    expect((await admin.delete(`/accounts/${a.id}`)).status).toBe(204);
    const ar = await admin.accountId('accounts_receivable');
    expect((await admin.delete(`/accounts/${ar}`)).status).toBeGreaterThanOrEqual(400);
  });
});

describe('GST tools and tax rates (M08)', () => {
  it('lists states and checks GSTIN structure without claiming GSTN verification', async () => {
    const states = await admin.ok<{ code: string; placeOfSupply: boolean }[]>(admin.get('/gst/states'));
    expect(states.find((s) => s.code === '27')?.placeOfSupply).toBe(true);
    const ok = await admin.ok<{ valid: boolean; verifiedWithGstn: boolean }>(admin.post('/gst/gstin-check', { gstin: testGstin('29', 'AAAFB1234C') }));
    expect(ok).toMatchObject({ valid: true, verifiedWithGstn: false });
    const bad = await admin.ok<{ valid: boolean }>(admin.post('/gst/gstin-check', { gstin: '29AAAFB1234C1ZZ' }));
    expect(bad.valid).toBe(false);
  });

  it('adds a rate; a rate used on a document keeps its percentage', async () => {
    const rate = await admin.ok<Versioned & { ratePercent: string }>(admin.post('/tax-rates', { name: 'GST 6% (special)', kind: 'gst', ratePercent: '6' }), 201);
    await admin.fails(admin.post('/tax-rates', { name: 'Exempt 5', kind: 'exempt', ratePercent: '5' }), 422);
    const customer = await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Rate User', gstTreatment: 'consumer', placeOfSupply: '27' }), 201);
    await admin.ok(admin.post('/invoices', { customerId: customer.id, lines: [{ description: 'x', quantity: '1', rate: '100', taxRateId: rate.id }] }), 201);
    await admin.fails(admin.put(`/tax-rates/${rate.id}`, { ratePercent: '7' }), 409, 'CONFLICT');
    const rates = await admin.ok<{ id: string; ratePercent: string }[]>(admin.get('/tax-rates'));
    expect(rates.find((r) => r.id === rate.id)?.ratePercent).toMatch(/^6(\.0+)?$/);
    const renamed = await admin.ok<{ name: string }>(admin.put(`/tax-rates/${rate.id}`, { name: 'GST 6% (notified)' }));
    expect(renamed.name).toBe('GST 6% (notified)');
  });
});

describe('settings (M16)', () => {
  it('payment terms CRUD; the default term cannot be deleted', async () => {
    const t = await admin.ok<{ id: string; days: number }>(admin.post('/settings/payment-terms', { name: 'Net 21', days: 21 }), 201);
    await admin.fails(admin.post('/settings/payment-terms', { name: 'net 21', days: 22 }), 409);
    expect((await admin.ok<{ days: number }>(admin.put(`/settings/payment-terms/${t.id}`, { name: 'Net 21', days: 20 }))).days).toBe(20);
    expect((await admin.ok<{ id: string }[]>(admin.get('/settings/payment-terms'))).map((x) => x.id)).toContain(t.id);
    expect((await admin.delete(`/settings/payment-terms/${t.id}`)).status).toBe(204);
    const settings = await admin.ok<{ defaultPaymentTermId: string | null }>(admin.get('/settings/organisation'));
    expect(settings.defaultPaymentTermId).not.toBeNull();
    await admin.fails(admin.delete(`/settings/payment-terms/${settings.defaultPaymentTermId ?? ''}`), 409);
  });

  it('stores each user’s theme preference separately', async () => {
    expect((await admin.ok<{ theme: string }>(admin.get('/settings/preferences/me'))).theme).toBe('system');
    await admin.ok(admin.put('/settings/preferences/me', { theme: 'dark', preferences: { dashboardPeriod: 'this_quarter' } }));
    const staff = await Books.signIn(rt, 'staff', '9001');
    expect((await staff.ok<{ theme: string }>(staff.get('/settings/preferences/me'))).theme).toBe('system');
    expect(await admin.ok(admin.get('/settings/preferences/me'))).toEqual({ theme: 'dark', preferences: { dashboardPeriod: 'this_quarter' } });
  });

  it('only administrators change organisation settings', async () => {
    const staff = await Books.signIn(rt, 'staff', '9001');
    const s = await staff.ok<{ version: number }>(staff.get('/settings/organisation'));
    await staff.fails(staff.put('/settings/organisation', { version: s.version, legalName: 'Hijack' }), 403);
  });
});
