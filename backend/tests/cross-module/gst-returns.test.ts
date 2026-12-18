/**
 * GST returns and e-invoicing records (Module 8) across modules: GSTR-1 and
 * GSTR-3B prepared from approved invoices, credit notes, bills, vendor credits
 * and expenses; reconciliation with the GST ledger; filing records and the
 * filed-period guard on sales documents; e-invoice JSON and IRN records with
 * the void guard. Nothing is sent to the GST portal or the IRP: every filing
 * and IRN here is entered by the user. Uses test organisations 9001/9002 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let staff: Books;
let viewer: Books;
let beta: Books;

let gst18: string;
let exempt: string;
let zeroRated: string;
let pettyCash: string;
let travel: string;

let regCust: string;
let interCust: string;
let localConsumer: string;
let kaConsumer: string;
let exportCust: string;
let regVendor: string;
let unregVendor: string;

const ORG_GSTIN = testGstin('27', 'AAPFU0939F');
const REG_GSTIN = testGstin('27', 'AAACT1234Q');
const NOV = { from: '2026-11-01', to: '2026-11-30' };
const novQuery = `from=${NOV.from}&to=${NOV.to}`;

interface Doc { id: string; version: number; status: string; total: string; invoiceNumber?: string; creditNoteNumber?: string }
interface Totals { documents: number; value: string; taxable: string; igst: string; cgst: string; sgst: string; cess: string }
interface Warning { code: string; message: string; documentId?: string }
interface FilingView { id: string; returnType: string; periodStart: string; periodEnd: string; arn: string | null; filedOn: string; recordedBy: string; enteredManually: boolean; verifiedWithGstPortal: boolean }
interface ReturnFiling extends FilingView { changedSinceFiled: boolean; changedSections: string[] }
interface Gstr1 {
  returnType: string;
  period: { from: string; to: string; fp: string; label: string };
  gstin: string;
  b2clLimit: string;
  b2b: { rows: { number: string; gstin: string; rate: string; taxable: string; igst: string; cgst: string; invoiceType: string }[]; totals: Totals };
  b2cl: { rows: { number: string; placeOfSupply: string; taxable: string; igst: string }[]; totals: Totals };
  b2cs: { rows: { placeOfSupply: string; supplyType: string; rate: string; taxable: string; igst: string; cgst: string; sgst: string }[]; totals: Totals };
  exp: { rows: { number: string; exportType: string; taxable: string }[]; totals: Totals };
  cdnr: { rows: { number: string; originalInvoiceNumber: string | null; taxable: string; cgst: string }[]; totals: Totals };
  cdnur: { rows: unknown[]; totals: Totals };
  nil: { rows: { supplyType: string; nilRated: string; exempt: string; nonGst: string }[]; totals: { nilRated: string; exempt: string; nonGst: string } };
  hsn: { b2b: { hsnSac: string; rate: string; uqc: string; quantity: string; taxable: string }[]; b2c: { hsnSac: string; rate: string; uqc: string; quantity: string; taxable: string }[] };
  documentsIssued: { nature: string; series: string; total: number; cancelled: number; net: number }[];
  liability: { taxable: string; igst: string; cgst: string; sgst: string };
  warnings: Warning[];
  filing: ReturnFiling | null;
  note: string;
}
interface Gstr3b {
  outward: { key: string; taxable: string; igst: string; cgst: string; sgst: string }[];
  interState: { unregistered: { placeOfSupply: string; taxable: string; igst: string }[]; composition: unknown[] };
  itc: { available: { key: string; igst: string; cgst: string; sgst: string }[]; net: { igst: string; cgst: string; sgst: string } };
  exemptInward: { key: string; interState: string; intraState: string }[];
  taxPayable: { head: string; payableOtherThanReverseCharge: string; inputTaxCredit: string; netAfterCredit: string; payableReverseCharge: string }[];
  reconciliation: { key: string; fromReturn: string; fromLedger: string; difference: string; matches: boolean }[];
  reconciled: boolean;
  warnings: Warning[];
  filing: ReturnFiling | null;
}
interface EInvoiceRecord { id: string; documentId: string; documentNumber: string; irn: string; ackNumber: string; status: string; version: number; recordedBy: string; cancelReasonLabel: string | null; enteredManually: boolean; verifiedWithIrp: boolean }
interface EInvoiceStatus { enabled: boolean; applicable: boolean; reasons: string[]; canRecord: boolean; active: EInvoiceRecord | null; records: EInvoiceRecord[] }

const service = (rate: string, extra: Record<string, unknown> = {}) => ({ description: 'Consulting services', hsnSac: '998311', quantity: '1', rate, taxRateId: gst18, ...extra });
const goods = (quantity: string, rate: string, extra: Record<string, unknown> = {}) => ({ description: 'Laptop stand', hsnSac: '8473', quantity, unit: 'pcs', rate, taxRateId: gst18, ...extra });

async function approved<T extends { id: string; version: number }>(path: string, body: Record<string, unknown>): Promise<T> {
  const d = await admin.ok<T>(admin.post(path, body), 201);
  return admin.ok<T>(admin.post(`${path}/${d.id}/approve`, { version: d.version }));
}

async function settings(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const s = await admin.ok<{ version: number }>(admin.get('/settings/organisation'));
  return admin.ok(admin.put('/settings/organisation', { version: s.version, ...patch }));
}

const row = <T extends { key: string }>(rows: T[], key: string) => rows.find((r) => r.key === key);

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  staff = await Books.signIn(rt, 'staff', '9001');
  viewer = await Books.signIn(rt, 'viewer', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  await admin.registerForGst('27');
  await settings({ legalName: 'Correm Test Traders', addressLine1: '12 Hill Road', city: 'Mumbai', postalCode: '400050' });
  gst18 = await admin.taxRateId('GST 18%');
  exempt = await admin.taxRateId('Exempt');
  zeroRated = await admin.taxRateId('Zero Rated (Export / SEZ)');
  pettyCash = await admin.accountId('petty_cash');
  travel = await admin.accountId('Travel Expense');
  const billing = (city: string, stateCode: string, postalCode: string) => [{ kind: 'billing', line1: `1 Station Road, ${city}`, city, stateCode, postalCode, isDefault: true }];
  const id = async (path: string, body: Record<string, unknown>) => (await admin.ok<{ id: string }>(admin.post(path, body), 201)).id;
  regCust = await id('/customers', { displayName: 'Thane Traders', gstTreatment: 'registered_business', gstin: REG_GSTIN, addresses: billing('Thane', '27', '400601') });
  interCust = await id('/customers', { displayName: 'Bengaluru Retail', gstTreatment: 'registered_business', gstin: testGstin('29', 'AABCK1234L'), addresses: billing('Bengaluru', '29', '560001') });
  localConsumer = await id('/customers', { displayName: 'Walk-in Mumbai', gstTreatment: 'consumer', placeOfSupply: '27' });
  kaConsumer = await id('/customers', { displayName: 'Mysuru Consumer', gstTreatment: 'consumer', placeOfSupply: '29' });
  exportCust = await id('/customers', { displayName: 'Dubai Imports LLC', gstTreatment: 'overseas' });
  regVendor = await id('/vendors', { displayName: 'Pune Supplies', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCS1234E') });
  unregVendor = await id('/vendors', { displayName: 'Local Transport', gstTreatment: 'unregistered_business', sourceOfSupply: '27' });
});

afterAll(async () => {
  await rt.close();
});

describe('settings', () => {
  it('exposes e-invoicing and the filing frequency, off and monthly by default', async () => {
    const s = await admin.ok<{ eInvoicingEnabled: boolean; gstFilingFrequency: string }>(admin.get('/settings/organisation'));
    expect(s).toMatchObject({ eInvoicingEnabled: false, gstFilingFrequency: 'monthly' });
    await admin.fails(admin.put('/settings/organisation', { version: 1, gstFilingFrequency: 'yearly' }), 400, 'VALIDATION_FAILED');
  });

  it('allows e-invoicing only for a regular GST registration', async () => {
    const before = await admin.ok<{ version: number }>(admin.get('/settings/organisation'));
    await admin.fails(admin.put('/settings/organisation', { version: before.version, eInvoicingEnabled: true, compositionScheme: true }), 422, 'e_invoicing_requires_registration');
  });
});

describe('GSTR-1 and GSTR-3B from the books (November 2026)', () => {
  let inv1: Doc;
  let b2cl: Doc;
  let voided: Doc;
  let draft: Doc;
  let draftNote: Doc;
  let vcNov: Doc;

  beforeAll(async () => {
    // Outward supplies
    inv1 = await approved<Doc>('/invoices', { customerId: regCust, invoiceDate: '2026-11-03', lines: [service('10000')] }); // B2B intra 900+900
    await approved<Doc>('/invoices', { customerId: interCust, invoiceDate: '2026-11-04', lines: [goods('2', '5000')] }); // B2B inter IGST 1800
    b2cl = await approved<Doc>('/invoices', { customerId: kaConsumer, invoiceDate: '2026-11-05', lines: [goods('10', '15000')] }); // B2CL 150000 + 27000
    await approved<Doc>('/invoices', { customerId: kaConsumer, invoiceDate: '2026-11-06', lines: [goods('1', '1000')] }); // B2CS inter 29
    await approved<Doc>('/invoices', { customerId: localConsumer, invoiceDate: '2026-11-07', lines: [goods('2', '1000')] }); // B2CS intra 27
    await approved<Doc>('/invoices', { customerId: exportCust, invoiceDate: '2026-11-08', lines: [goods('1', '20000', { taxRateId: zeroRated })] }); // EXP WOPAY
    await approved<Doc>('/invoices', { customerId: localConsumer, invoiceDate: '2026-11-09', lines: [{ description: 'Fresh milk', hsnSac: '0401', quantity: '5', unit: 'ltr', rate: '60', taxRateId: exempt }] }); // NIL exempt
    voided = await approved<Doc>('/invoices', { customerId: regCust, invoiceDate: '2026-11-10', lines: [service('777')] });
    await admin.ok(admin.post(`/invoices/${voided.id}/void`, { reason: 'Raised twice' }));
    draft = await admin.ok<Doc>(admin.post('/invoices', { customerId: regCust, invoiceDate: '2026-11-11', lines: [service('5000')] }), 201);
    await approved<Doc>('/credit-notes', { customerId: regCust, invoiceId: inv1.id, creditNoteDate: '2026-11-12', reason: 'Fee correction', lines: [service('2000')] }); // CDNR
    await approved<Doc>('/credit-notes', { customerId: localConsumer, creditNoteDate: '2026-11-13', reason: 'Damaged', lines: [goods('1', '500')] }); // B2CS reduction
    draftNote = await admin.ok<Doc>(admin.post('/credit-notes', { customerId: regCust, creditNoteDate: '2026-11-14', reason: 'Later', lines: [service('100')] }), 201);

    // Inward supplies
    await approved<Doc>('/bills', { vendorId: regVendor, billNumber: 'PS/11/1', billDate: '2026-11-05', lines: [goods('4', '1000')] }); // ITC 360+360
    await approved<Doc>('/bills', { vendorId: unregVendor, billNumber: 'LT-1', billDate: '2026-11-06', reverseCharge: true, lines: [service('10000', { description: 'Goods transport', hsnSac: '9965' })] }); // RCM 900+900
    vcNov = await approved<Doc>('/vendor-credits', { vendorId: regVendor, vendorCreditDate: '2026-11-07', lines: [goods('1', '1000')] }); // ITC −90−90
    let e = await admin.ok<Doc>(admin.post('/expenses', { expenseDate: '2026-11-08', paidBy: 'company', paidThroughAccountId: pettyCash, vendorId: regVendor, lines: [{ accountId: travel, amount: '1000', taxRateId: gst18 }] }), 201);
    e = await admin.ok<Doc>(admin.post(`/expenses/${e.id}/submit`, { version: e.version }));
    await admin.ok(admin.post(`/expenses/${e.id}/approve`, { version: e.version })); // ITC 90+90
  });

  it('records nothing as filed and no IRN unless the user does', async () => {
    const overview = await admin.ok<{ frequency: string; periods: { from: string; gstr1: unknown; gstr3b: unknown; status: string }[] }>(admin.get('/gst/returns?fy=2026'));
    expect(overview.frequency).toBe('monthly');
    expect(overview.periods).toHaveLength(12);
    expect(overview.periods.every((p) => p.gstr1 === null && p.gstr3b === null)).toBe(true);
    expect(overview.periods.find((p) => p.from === '2026-11-01')?.status).toBe('ended');
    expect(await admin.ok<unknown[]>(admin.get('/gst/e-invoices?status=active'))).toEqual([]);
  });

  it('prepares GSTR-1: B2B, B2CL, B2CS, EXP, CDNR, NIL, HSN and documents issued', async () => {
    const r = await admin.ok<Gstr1>(admin.get(`/gst/returns/gstr1?${novQuery}`));
    expect(r).toMatchObject({ returnType: 'gstr1', gstin: ORG_GSTIN, b2clLimit: '100000.00', filing: null, period: { fp: '112026', label: 'November 2026' } });
    expect(r.note).toMatch(/not connected|not filed|nothing/i);

    expect(r.b2b.rows.map((x) => [x.gstin, x.rate, x.taxable, x.igst, x.cgst, x.invoiceType])).toEqual([
      [REG_GSTIN, '18', '10000.00', '0.00', '900.00', 'R'],
      [testGstin('29', 'AABCK1234L'), '18', '10000.00', '1800.00', '0.00', 'R'],
    ]);
    expect(r.b2b.totals).toMatchObject({ documents: 2, value: '23600.00', taxable: '20000.00' });
    expect(r.b2cl.rows).toEqual([expect.objectContaining({ number: b2cl.invoiceNumber, placeOfSupply: '29', taxable: '150000.00', igst: '27000.00' })]);
    expect(r.b2cs.rows).toEqual([
      expect.objectContaining({ placeOfSupply: '27', supplyType: 'intra_state', rate: '18', taxable: '1500.00', cgst: '135.00', sgst: '135.00' }), // 2000 − 500
      expect.objectContaining({ placeOfSupply: '29', supplyType: 'inter_state', rate: '18', taxable: '1000.00', igst: '180.00' }),
    ]);
    expect(r.exp.rows).toEqual([expect.objectContaining({ exportType: 'WOPAY', taxable: '20000.00' })]);
    expect(r.cdnr.rows).toEqual([expect.objectContaining({ originalInvoiceNumber: inv1.invoiceNumber, taxable: '2000.00', cgst: '180.00' })]);
    expect(r.cdnur.rows).toEqual([]);
    expect(r.nil.rows.find((x) => x.supplyType === 'INTRAB2C')).toMatchObject({ exempt: '300.00', nilRated: '0.00' });

    // Void and draft documents are not in the figures.
    expect(r.b2b.rows.some((x) => x.taxable === '777.00')).toBe(false);
    expect(r.liability).toEqual({ taxable: '190500.00', igst: '28980.00', cgst: '855.00', sgst: '855.00', cess: '0.00' });
    expect(r.warnings.map((w) => w.code)).toContain('drafts_in_period');

    expect(r.hsn.b2b.find((h) => h.hsnSac === '8473')).toMatchObject({ uqc: 'PCS', quantity: '2', taxable: '10000.00' });
    expect(r.hsn.b2b.find((h) => h.hsnSac === '998311')).toMatchObject({ uqc: 'NA', quantity: '0', taxable: '8000.00' }); // 10000 − 2000
    expect(r.hsn.b2c.find((h) => h.hsnSac === '0401')).toMatchObject({ uqc: 'LTR', quantity: '5', rate: '0', taxable: '300.00' });
    const invoicesIssued = r.documentsIssued.find((d) => d.nature === 'invoices');
    expect(invoicesIssued).toMatchObject({ total: 8, cancelled: 1, net: 7 });
    expect(r.documentsIssued.find((d) => d.nature === 'credit_notes')).toMatchObject({ total: 2, cancelled: 0 });
  });

  it('prepares GSTR-3B with input tax credit and reconciles it with the GST ledger', async () => {
    const r = await admin.ok<Gstr3b>(admin.get(`/gst/returns/gstr3b?${novQuery}`));
    expect(row(r.outward, '3.1a')).toMatchObject({ taxable: '170500.00', igst: '28980.00', cgst: '855.00', sgst: '855.00' });
    expect(row(r.outward, '3.1b')).toMatchObject({ taxable: '20000.00', igst: '0.00' });
    expect(row(r.outward, '3.1c')).toMatchObject({ taxable: '300.00' });
    expect(row(r.outward, '3.1d')).toMatchObject({ taxable: '10000.00', cgst: '900.00', sgst: '900.00' });
    expect(r.interState.unregistered).toEqual([{ placeOfSupply: '29', taxable: '151000.00', igst: '27180.00' }]);
    expect(row(r.itc.available, '4A3')).toMatchObject({ cgst: '900.00', sgst: '900.00' });
    expect(row(r.itc.available, '4A5')).toMatchObject({ cgst: '360.00', sgst: '360.00', igst: '0.00' }); // 360 − 90 + 90
    expect(r.itc.net).toMatchObject({ igst: '0.00', cgst: '1260.00', sgst: '1260.00' });
    expect(r.taxPayable.find((t) => t.head === 'cgst')).toMatchObject({ payableOtherThanReverseCharge: '855.00', inputTaxCredit: '1260.00', payableReverseCharge: '900.00' });
    expect(r.reconciliation.filter((x) => !x.matches)).toEqual([]);
    expect(r.reconciled).toBe(true);
    expect(r.warnings).toEqual([]);
  });

  it('downloads the GSTR-1 offline-tool JSON (a draft) and CSV sections', async () => {
    const res = await admin.get(`/gst/returns/gstr1/export?${novQuery}&format=json`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain(`GSTR1_DRAFT_${ORG_GSTIN}_112026.json`);
    const json = JSON.parse(res.text) as { gstin: string; fp: string; b2b: { ctin: string; inv: { val: number; itms: { itm_det: { txval: number; camt?: number } }[] }[] }[]; b2cl: { pos: string }[]; doc_issue: { doc_det: unknown[] } };
    expect(json).toMatchObject({ gstin: ORG_GSTIN, fp: '112026' });
    expect(json.b2b.find((b) => b.ctin === REG_GSTIN)?.inv[0]).toMatchObject({ val: 11800, itms: [{ itm_det: { txval: 10000, camt: 900 } }] });
    expect(json.b2cl[0]?.pos).toBe('29');
    expect(res.text).toContain('"txval": 10000.00');

    const csv = await admin.get(`/gst/returns/gstr1/export?${novQuery}&format=csv&section=b2cs`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split('\r\n')[0]).toBe('Type,Place of supply,Supply type,Rate,Taxable value,IGST,CGST,SGST,Cess');
    expect(csv.text).toContain('27-Maharashtra');
    const empty = await admin.get(`/gst/returns/gstr1/export?${novQuery}&format=csv&section=cdnur`);
    expect(empty.text.trim().split('\r\n')).toHaveLength(1); // header only
    await admin.fails(admin.get(`/gst/returns/gstr1/export?${novQuery}&format=csv`), 400);
    const b3 = await admin.get(`/gst/returns/gstr3b/export?${novQuery}`);
    expect(b3.status).toBe(200);
    expect(b3.text).toContain('Net ITC available');
  });

  it('refuses periods that are not a month or a GST quarter', async () => {
    await admin.fails(admin.get('/gst/returns/gstr1?from=2026-11-02&to=2026-11-30'), 422, 'return_period_invalid');
    await admin.fails(admin.get('/gst/returns/gstr3b?from=2026-11-01&to=2027-01-31'), 422, 'return_period_invalid');
    await admin.ok(admin.get('/gst/returns/gstr1?from=2026-10-01&to=2026-12-31'));
  });

  it('keeps GST returns away from staff; viewers can read but not record or download', async () => {
    await staff.fails(staff.get('/gst/returns'), 403, 'FORBIDDEN');
    await staff.fails(staff.get(`/gst/returns/gstr1?${novQuery}`), 403, 'FORBIDDEN');
    await staff.fails(staff.get('/gst/e-invoices/pending'), 403, 'FORBIDDEN');
    await staff.fails(staff.post('/gst/returns/filings', { returnType: 'gstr1', ...NOV, filedOn: '2026-12-10' }), 403, 'FORBIDDEN');
    await viewer.ok(viewer.get(`/gst/returns/gstr3b?${novQuery}`));
    await viewer.fails(viewer.get(`/gst/returns/gstr1/export?${novQuery}&format=json`), 403, 'FORBIDDEN');
    await viewer.fails(viewer.post('/gst/returns/filings', { returnType: 'gstr1', ...NOV, filedOn: '2026-12-10' }), 403, 'FORBIDDEN');
  });

  describe('filing records', () => {
    let gstr1Filing: FilingView;

    it('validates the filing date and ARN', async () => {
      await admin.fails(admin.post('/gst/returns/filings', { returnType: 'gstr1', ...NOV, filedOn: '2099-01-10' }), 422, 'filed_on_future');
      await admin.fails(admin.post('/gst/returns/filings', { returnType: 'gstr1', ...NOV, filedOn: '2026-11-20' }), 422, 'filed_on_before_period_end');
      await admin.fails(admin.post('/gst/returns/filings', { returnType: 'gstr1', ...NOV, filedOn: '2026-12-10', arn: 'AA27-112600' }), 422, 'arn_invalid');
      await admin.fails(admin.post('/gst/returns/filings', { returnType: 'gstr1', from: '2026-11-01', to: '2026-11-29', filedOn: '2026-12-10' }), 422, 'return_period_invalid');
    });

    it('records a GSTR-1 filing as entered by the user, never as verified', async () => {
      gstr1Filing = await admin.ok<FilingView>(admin.post('/gst/returns/filings', { returnType: 'gstr1', ...NOV, filedOn: '2026-12-10', arn: 'aa2711260012345', notes: 'Filed by CA' }), 201);
      expect(gstr1Filing).toMatchObject({ returnType: 'gstr1', periodStart: NOV.from, periodEnd: NOV.to, arn: 'AA2711260012345', filedOn: '2026-12-10', enteredManually: true, verifiedWithGstPortal: false });
      expect(gstr1Filing.recordedBy).toBeTruthy();
      await admin.fails(admin.post('/gst/returns/filings', { returnType: 'gstr1', ...NOV, filedOn: '2026-12-11' }), 409);
      // A quarter overlapping a recorded month is refused (frequency changed during the year).
      const aug = await admin.ok<FilingView>(admin.post('/gst/returns/filings', { returnType: 'gstr1', from: '2026-08-01', to: '2026-08-31', filedOn: '2026-09-11' }), 201);
      await admin.fails(admin.post('/gst/returns/filings', { returnType: 'gstr1', from: '2026-07-01', to: '2026-09-30', filedOn: '2026-10-11' }), 409);
      expect((await admin.delete(`/gst/returns/filings/${aug.id}`)).status).toBe(204);
      const r = await admin.ok<Gstr1>(admin.get(`/gst/returns/gstr1?${novQuery}`));
      expect(r.filing).toMatchObject({ id: gstr1Filing.id, changedSinceFiled: false, changedSections: [] });
      const overview = await admin.ok<{ periods: { from: string; gstr1: FilingView | null; gstr3b: FilingView | null }[] }>(admin.get('/gst/returns?fy=2026'));
      expect(overview.periods.find((p) => p.from === NOV.from)).toMatchObject({ gstr1: { arn: 'AA2711260012345' }, gstr3b: null });
    });

    it('refuses approving or voiding invoices and credit notes dated in the filed period', async () => {
      await admin.fails(admin.post(`/invoices/${draft.id}/approve`, { version: draft.version }), 422, 'gst_period_filed');
      const fresh = await admin.ok<Doc>(admin.get(`/invoices/${b2cl.id}`));
      await admin.fails(admin.post(`/invoices/${fresh.id}/void`, { reason: 'Wrong customer' }), 422, 'gst_period_filed');
      await admin.fails(admin.post(`/credit-notes/${draftNote.id}/approve`, { version: draftNote.version }), 422, 'gst_period_filed');
      // Other periods and purchase documents are not affected.
      const dec = await admin.ok<Doc>(admin.post('/invoices', { customerId: localConsumer, invoiceDate: '2026-12-01', lines: [goods('1', '100')] }), 201);
      await admin.ok(admin.post(`/invoices/${dec.id}/approve`, { version: dec.version }));
    });

    it('another organisation cannot see or undo the record', async () => {
      await beta.fails(beta.delete(`/gst/returns/filings/${gstr1Filing.id}`), 404);
      const theirs = await beta.ok<{ periods: { gstr1: unknown }[] }>(beta.get('/gst/returns?fy=2026'));
      expect(theirs.periods.every((p) => p.gstr1 === null)).toBe(true);
    });

    it('undo removes the record and the documents can change again', async () => {
      await viewer.fails(viewer.delete(`/gst/returns/filings/${gstr1Filing.id}`), 403, 'FORBIDDEN');
      const res = await admin.delete(`/gst/returns/filings/${gstr1Filing.id}`);
      expect(res.status).toBe(204);
      await admin.fails(admin.delete(`/gst/returns/filings/${gstr1Filing.id}`), 404);
      expect((await admin.ok<Gstr1>(admin.get(`/gst/returns/gstr1?${novQuery}`))).filing).toBeNull();
      draft = await admin.ok<Doc>(admin.post(`/invoices/${draft.id}/approve`, { version: draft.version }));
      expect(draft.status).toBe('approved');
      const audit = await admin.ok<{ action: string }[]>(admin.get('/audit-logs?entityType=gst_return_filing'));
      expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['gst_return.filing_recorded', 'gst_return.filing_undone']));
    });

    it('shows when the books changed after a GSTR-3B filing was recorded', async () => {
      const filing = await admin.ok<FilingView>(admin.post('/gst/returns/filings', { returnType: 'gstr3b', ...NOV, filedOn: '2026-12-15' }), 201);
      expect((await admin.ok<Gstr3b>(admin.get(`/gst/returns/gstr3b?${novQuery}`))).filing).toMatchObject({ changedSinceFiled: false });
      await approved<Doc>('/bills', { vendorId: regVendor, billNumber: 'PS/11/LATE', billDate: '2026-11-20', lines: [goods('1', '1000')] });
      const after = await admin.ok<Gstr3b>(admin.get(`/gst/returns/gstr3b?${novQuery}`));
      expect(after.filing).toMatchObject({ id: filing.id, changedSinceFiled: true });
      expect(after.filing?.changedSections).toContain('4 Input tax credit');
      expect(vcNov.id).toBeTruthy();
    });
  });
});

describe('e-invoicing records', () => {
  let inv: Doc;
  let other: Doc;
  let consumerInv: Doc;
  let record: EInvoiceRecord;
  const IRN = 'AB12CD34'.repeat(8);

  beforeAll(async () => {
    inv = await approved<Doc>('/invoices', { customerId: regCust, invoiceDate: '2026-12-02', lines: [service('10000')] });
    other = await approved<Doc>('/invoices', { customerId: interCust, invoiceDate: '2026-12-03', lines: [goods('1', '2500')] });
    consumerInv = await approved<Doc>('/invoices', { customerId: localConsumer, invoiceDate: '2026-12-03', lines: [goods('1', '100')] });
  });

  it('is off until turned on in Settings', async () => {
    const s = await admin.ok<EInvoiceStatus>(admin.get(`/gst/e-invoices/documents/invoice/${inv.id}`));
    expect(s).toMatchObject({ enabled: false, applicable: false, canRecord: false, active: null });
    await admin.fails(admin.get(`/gst/e-invoices/documents/invoice/${inv.id}/json`), 422, 'e_invoice_not_applicable');
    await settings({ eInvoicingEnabled: true });
  });

  it('prepares the INV-01 JSON from the approved invoice for the user to upload', async () => {
    const p = await admin.ok<{ json: string; problems: unknown[]; ready: boolean; schemaVersion: string }>(admin.get(`/gst/e-invoices/documents/invoice/${inv.id}/json`));
    expect(p).toMatchObject({ problems: [], ready: true, schemaVersion: '1.1' });
    const json = JSON.parse(p.json) as Record<string, Record<string, unknown>> & { ItemList: Record<string, unknown>[] };
    expect(json['Version']).toBe('1.1');
    expect(json['TranDtls']).toMatchObject({ SupTyp: 'B2B' });
    expect(json['DocDtls']).toEqual({ Typ: 'INV', No: inv.invoiceNumber, Dt: '02/12/2026' });
    expect(json['SellerDtls']).toMatchObject({ Gstin: ORG_GSTIN, LglNm: 'Correm Test Traders', Pin: 400050, Stcd: '27' });
    expect(json['BuyerDtls']).toMatchObject({ Gstin: REG_GSTIN, Pos: '27', Pin: 400601, Stcd: '27' });
    expect(json.ItemList[0]).toMatchObject({ HsnCd: '998311', IsServc: 'Y', AssAmt: 10000, CgstAmt: 900, SgstAmt: 900, TotItemVal: 11800 });
    expect(json['ValDtls']).toMatchObject({ AssVal: 10000, TotInvVal: 11800 });

    const file = await admin.get(`/gst/e-invoices/documents/invoice/${inv.id}/json?format=file`);
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toContain('_for_IRP_upload.json');
    expect((JSON.parse(file.text) as unknown[]).length).toBe(1);
    await viewer.fails(viewer.get(`/gst/e-invoices/documents/invoice/${inv.id}/json?format=file`), 403, 'FORBIDDEN');

    const b2c = await admin.ok<EInvoiceStatus>(admin.get(`/gst/e-invoices/documents/invoice/${consumerInv.id}`));
    expect(b2c.applicable).toBe(false);
    expect(b2c.reasons.join(' ')).toContain('unregistered');
    const pending = await admin.ok<{ documentId: string }[]>(admin.get('/gst/e-invoices/pending?from=2026-12-01&to=2026-12-31'));
    expect(pending.map((d) => d.documentId)).toEqual(expect.arrayContaining([inv.id, other.id]));
    expect(pending.map((d) => d.documentId)).not.toContain(consumerInv.id);
  });

  it('validates what the user enters from the IRP', async () => {
    const base = { documentType: 'invoice', documentId: inv.id, irn: IRN, ackNumber: '112610012345678', ackDate: '2026-12-02T11:30' };
    await admin.fails(admin.post('/gst/e-invoices', { ...base, irn: 'not-an-irn' }), 422, 'irn_invalid');
    await admin.fails(admin.post('/gst/e-invoices', { ...base, irn: IRN.slice(0, 63) }), 422, 'irn_invalid');
    await admin.fails(admin.post('/gst/e-invoices', { ...base, ackNumber: 'ACK-1' }), 422, 'ack_number_invalid');
    await admin.fails(admin.post('/gst/e-invoices', { ...base, ackDate: '2026-12-01' }), 422, 'ack_date_invalid');
    await admin.fails(admin.post('/gst/e-invoices', { ...base, ackDate: '2099-01-01' }), 422, 'ack_date_invalid');
    await admin.fails(admin.post('/gst/e-invoices', { ...base, signedQrCode: '<img src=x>' }), 422, 'signed_qr_invalid');
    await admin.fails(admin.post('/gst/e-invoices', { ...base, documentId: consumerInv.id }), 422, 'e_invoice_not_applicable');
    await staff.fails(staff.post('/gst/e-invoices', base), 403, 'FORBIDDEN');
    await viewer.fails(viewer.post('/gst/e-invoices', base), 403, 'FORBIDDEN');
  });

  it('records the IRN as entered, one active record per document', async () => {
    record = await admin.ok<EInvoiceRecord>(admin.post('/gst/e-invoices', { documentType: 'invoice', documentId: inv.id, irn: IRN.match(/.{1,16}/g)?.join(' ') ?? IRN, ackNumber: '1126 1001 2345 678', ackDate: '2026-12-02T11:30' }), 201);
    expect(record).toMatchObject({ documentId: inv.id, irn: IRN.toLowerCase(), ackNumber: '112610012345678', status: 'active', enteredManually: true, verifiedWithIrp: false });
    expect(record.recordedBy).toBeTruthy();
    await admin.fails(admin.post('/gst/e-invoices', { documentType: 'invoice', documentId: inv.id, irn: 'f'.repeat(64), ackNumber: '1', ackDate: '2026-12-02' }), 422, 'e_invoice_already_recorded');
    await admin.fails(admin.post('/gst/e-invoices', { documentType: 'invoice', documentId: other.id, irn: IRN, ackNumber: '2', ackDate: '2026-12-03' }), 409);
    const s = await admin.ok<EInvoiceStatus>(admin.get(`/gst/e-invoices/documents/invoice/${inv.id}`));
    expect(s).toMatchObject({ applicable: true, canRecord: false, active: { id: record.id } });
  });

  it('refuses voiding the invoice while its IRN is active', async () => {
    await admin.fails(admin.post(`/invoices/${inv.id}/void`, { reason: 'Order cancelled' }), 422, 'e_invoice_active');
  });

  it('another organisation cannot see or change the record', async () => {
    await beta.fails(beta.get(`/gst/e-invoices/${record.id}`), 404);
    await beta.fails(beta.get(`/gst/e-invoices/documents/invoice/${inv.id}`), 404);
    await beta.fails(beta.post(`/gst/e-invoices/${record.id}/cancel`, { version: record.version, reason: '2', remarks: 'x' }), 404);
    await beta.fails(beta.post('/gst/e-invoices', { documentType: 'invoice', documentId: inv.id, irn: 'e'.repeat(64), ackNumber: '3', ackDate: '2026-12-02' }), 404);
  });

  it('records the IRN cancellation, after which the invoice can be voided', async () => {
    await admin.fails(admin.post(`/gst/e-invoices/${record.id}/cancel`, { version: record.version, reason: '9', remarks: 'x' }), 400, 'VALIDATION_FAILED');
    const cancelled = await admin.ok<EInvoiceRecord>(admin.post(`/gst/e-invoices/${record.id}/cancel`, { version: record.version, reason: '2', remarks: 'Wrong rate on the IRP' }));
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelReasonLabel: 'Data entry mistake' });
    await admin.fails(admin.post(`/gst/e-invoices/${record.id}/cancel`, { version: cancelled.version, reason: '2', remarks: 'again' }), 422, 'e_invoice_not_active');
    expect((await admin.ok<EInvoiceRecord[]>(admin.get('/gst/e-invoices?status=cancelled'))).map((r) => r.id)).toEqual([record.id]);
    expect(await admin.ok<unknown[]>(admin.get('/gst/e-invoices?status=active'))).toEqual([]);
    const voided = await admin.ok<Doc>(admin.post(`/invoices/${inv.id}/void`, { reason: 'Order cancelled' }));
    expect(voided.status).toBe('void');
  });

  it('prepares credit notes as CRN with the original invoice', async () => {
    const note = await approved<Doc>('/credit-notes', { customerId: interCust, invoiceId: other.id, creditNoteDate: '2026-12-04', reason: 'Discount', lines: [goods('1', '500')] });
    const p = await admin.ok<{ json: string; ready: boolean }>(admin.get(`/gst/e-invoices/documents/credit_note/${note.id}/json`));
    const json = JSON.parse(p.json) as Record<string, Record<string, unknown>>;
    expect(json['DocDtls']).toMatchObject({ Typ: 'CRN', No: note.creditNoteNumber });
    expect(json['RefDtls']).toEqual({ PrecDocDtls: [{ InvNo: other.invoiceNumber, InvDt: '03/12/2026' }] });
    expect(json['ValDtls']).toMatchObject({ AssVal: 500, IgstVal: 90 });
  });
});
