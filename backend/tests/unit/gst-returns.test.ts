import { describe, expect, it } from 'vitest';
import {
  daysInMonth, eInvoiceDate, gstFinancialYearOf, gstr1Date, monthEndOf, parseReturnPeriod, periodContaining, periodsOfFinancialYear,
} from '../../src/modules/gst/domain/return-periods.js';
import {
  B2CL_INVOICE_LIMIT, b2clLimitOn, buildGstr1, creditNoteSection, documentsIssued, invoiceSection, lineCategory, nilSupplyType,
  type ReturnDocument, type ReturnLine,
} from '../../src/modules/gst/domain/gstr1.js';
import { buildGstr3b, type PurchaseDocument, type PurchaseLine, type TaxLedgerMovement } from '../../src/modules/gst/domain/gstr3b.js';
import { amt, gstr1OfflineJson, JsonNumber, num, stringifyExact } from '../../src/modules/gst/domain/gst-json.js';
import { uqcOf } from '../../src/modules/gst/domain/uqc.js';
import { ACK_NUMBER_RE, normaliseArn, normaliseIrn, parseAckDate, SIGNED_QR_RE } from '../../src/modules/gst/domain/gst-references.js';
import { buildEInvoice, eInvoiceReasons, eInvoiceSupplyType, type EInvoiceSource } from '../../src/modules/gst/domain/e-invoice.js';

const line = (over: Partial<ReturnLine> = {}): ReturnLine => ({
  description: 'Laptop stand', hsnSac: '8473', quantity: '1', unit: 'pcs', kind: 'gst', ratePercent: '18', isService: false,
  taxable: '100.00', cgst: '9.00', sgst: '9.00', igst: '0.00', ...over,
});

const doc = (over: Partial<ReturnDocument> = {}): ReturnDocument => ({
  type: 'invoice', id: 'inv-1', number: 'INV-0001', date: '2026-11-05', customerName: 'Acme Traders', gstTreatment: 'registered_business',
  customerGstin: '29ABCDE1234F1Z5', placeOfSupply: '29', supplyType: 'intra_state', total: '118.00', lines: [line()], ...over,
});

const noDrafts = { invoices: 0, creditNotes: 0 };

// ---- periods ----------------------------------------------------------------------

describe('GST return periods', () => {
  it('accepts a calendar month', () => {
    expect(parseReturnPeriod('2026-11-01', '2026-11-30')).toEqual({ from: '2026-11-01', to: '2026-11-30', kind: 'month', label: 'November 2026', fp: '112026' });
    expect(parseReturnPeriod('2028-02-01', '2028-02-29')?.kind).toBe('month');
  });

  it('accepts a GST quarter and names it by its last month', () => {
    expect(parseReturnPeriod('2026-10-01', '2026-12-31')).toEqual({ from: '2026-10-01', to: '2026-12-31', kind: 'quarter', label: 'Oct–Dec 2026', fp: '122026' });
    expect(parseReturnPeriod('2027-01-01', '2027-03-31')?.fp).toBe('032027');
  });

  it('refuses anything that is not a whole month or a GST quarter', () => {
    expect(parseReturnPeriod('2026-11-02', '2026-11-30')).toBeNull();
    expect(parseReturnPeriod('2026-11-01', '2026-11-29')).toBeNull();
    expect(parseReturnPeriod('2026-11-01', '2027-01-31')).toBeNull(); // three months, but not a GST quarter
    expect(parseReturnPeriod('2026-04-01', '2027-03-31')).toBeNull();
    expect(parseReturnPeriod('2027-02-01', '2027-02-29')).toBeNull();
    expect(parseReturnPeriod('2016-04-01', '2016-04-30')).toBeNull(); // before GST
    expect(parseReturnPeriod('2026-13-01', '2026-13-31')).toBeNull();
  });

  it('lists the periods of an April–March financial year', () => {
    const months = periodsOfFinancialYear(2026, 'monthly');
    expect(months).toHaveLength(12);
    expect(months[0]).toMatchObject({ from: '2026-04-01', to: '2026-04-30', label: 'April 2026' });
    expect(months[11]).toMatchObject({ from: '2027-03-01', to: '2027-03-31', fp: '032027' });
    const quarters = periodsOfFinancialYear(2026, 'quarterly');
    expect(quarters.map((q) => q.label)).toEqual(['Apr–Jun 2026', 'Jul–Sep 2026', 'Oct–Dec 2026', 'Jan–Mar 2027']);
    expect(quarters[3]).toMatchObject({ from: '2027-01-01', to: '2027-03-31' });
  });

  it('finds the financial year and the period of a date', () => {
    expect(gstFinancialYearOf('2026-02-10')).toBe(2025);
    expect(gstFinancialYearOf('2026-04-01')).toBe(2026);
    expect(gstFinancialYearOf('2026-03-31')).toBe(2025);
    expect(periodContaining('2026-11-18', 'monthly')).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodContaining('2026-11-18', 'quarterly')).toMatchObject({ from: '2026-10-01', to: '2026-12-31' });
    expect(periodContaining('2027-02-03', 'quarterly')).toMatchObject({ from: '2027-01-01', to: '2027-03-31' });
    expect(periodContaining('2026-06-30', 'quarterly')).toMatchObject({ from: '2026-04-01', to: '2026-06-30' });
  });

  it('formats dates for the government tools', () => {
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(monthEndOf('2028-02-10')).toBe('2028-02-29');
    expect(gstr1Date('2026-11-05')).toBe('05-11-2026');
    expect(eInvoiceDate('2026-11-05')).toBe('05/11/2026');
  });
});

// ---- classification ---------------------------------------------------------------

describe('GSTR-1 classification', () => {
  const b2c = (total: string, date = '2026-11-05', supplyType: ReturnDocument['supplyType'] = 'inter_state') =>
    ({ gstTreatment: 'consumer' as const, supplyType, total, date });

  it('uses the ₹1,00,000 B2CL limit from 1 August 2024: strictly above the limit is B2CL', () => {
    expect(B2CL_INVOICE_LIMIT).toBe('100000.00');
    expect(invoiceSection(b2c('100000.00'))).toBe('b2cs');
    expect(invoiceSection(b2c('100000.01'))).toBe('b2cl');
    expect(invoiceSection({ ...b2c('150000.00'), gstTreatment: 'unregistered_business' })).toBe('b2cl');
    expect(invoiceSection(b2c('500000.00', '2026-11-05', 'intra_state'))).toBe('b2cs'); // intra-state is never B2CL
  });

  it('uses the earlier ₹2,50,000 limit for invoices dated before 1 August 2024', () => {
    expect(b2clLimitOn('2024-07-31')).toBe('250000.00');
    expect(b2clLimitOn('2024-08-01')).toBe('100000.00');
    expect(invoiceSection(b2c('200000.00', '2024-07-31'))).toBe('b2cs');
    expect(invoiceSection(b2c('250000.01', '2024-07-31'))).toBe('b2cl');
    expect(invoiceSection(b2c('200000.00', '2024-08-01'))).toBe('b2cl');
  });

  it('puts registered, SEZ and deemed-export customers in B2B and exports in EXP', () => {
    for (const t of ['registered_business', 'registered_composition', 'special_economic_zone', 'deemed_export'] as const) {
      expect(invoiceSection({ gstTreatment: t, supplyType: 'inter_state', total: '500000.00', date: '2026-11-05' })).toBe('b2b');
    }
    expect(invoiceSection({ gstTreatment: 'overseas', supplyType: 'inter_state', total: '10.00', date: '2026-11-05' })).toBe('exp');
  });

  it('classifies credit notes: CDNR, CDNUR (exports and B2CL originals) or a B2CS reduction', () => {
    expect(creditNoteSection({ ...b2c('10.00'), gstTreatment: 'registered_business', original: null })).toBe('cdnr');
    expect(creditNoteSection({ ...b2c('10.00'), gstTreatment: 'overseas', original: null })).toBe('cdnur');
    const b2clOriginal = { number: 'INV-9', date: '2026-10-01', total: '150000.00', supplyType: 'inter_state' as const };
    expect(creditNoteSection({ ...b2c('100.00'), original: b2clOriginal })).toBe('cdnur'); // judged on the original invoice
    expect(creditNoteSection({ ...b2c('100.00'), original: { ...b2clOriginal, supplyType: 'intra_state' } })).toBe('b2cs');
    expect(creditNoteSection({ ...b2c('100.00'), original: null })).toBe('b2cs');
    expect(creditNoteSection({ ...b2c('120000.00'), original: null })).toBe('cdnur'); // no reference: judged on the note
  });

  it('sorts nil-rated, exempt and non-GST lines into table 8 rows', () => {
    expect(lineCategory('gst')).toBe('taxable');
    expect(lineCategory('zero_rated')).toBe('taxable');
    expect(lineCategory('nil_rated')).toBe('nil_rated');
    expect(lineCategory('exempt')).toBe('exempt');
    expect(lineCategory('non_gst')).toBe('non_gst');
    expect(lineCategory(null)).toBe('non_gst');
    expect(nilSupplyType({ gstTreatment: 'registered_business', supplyType: 'inter_state' })).toBe('INTRB2B');
    expect(nilSupplyType({ gstTreatment: 'registered_business', supplyType: 'intra_state' })).toBe('INTRAB2B');
    expect(nilSupplyType({ gstTreatment: 'consumer', supplyType: 'inter_state' })).toBe('INTRB2C');
    expect(nilSupplyType({ gstTreatment: 'unregistered_business', supplyType: 'intra_state' })).toBe('INTRAB2C');
  });

  it('groups issued documents into series for table 13', () => {
    const rows = documentsIssued([
      { type: 'invoice', number: 'INV-10', void: false },
      { type: 'invoice', number: 'INV-9', void: true },
      { type: 'invoice', number: 'INV-11', void: false },
      { type: 'invoice', number: 'EXP/1', void: false },
      { type: 'credit_note', number: 'CN-0001', void: false },
    ]);
    expect(rows).toEqual([
      { nature: 'invoices', natureLabel: 'Invoices for outward supply', series: 'EXP/', from: 'EXP/1', to: 'EXP/1', total: 1, cancelled: 0, net: 1 },
      { nature: 'invoices', natureLabel: 'Invoices for outward supply', series: 'INV-', from: 'INV-9', to: 'INV-11', total: 3, cancelled: 1, net: 2 },
      { nature: 'credit_notes', natureLabel: 'Credit note', series: 'CN-', from: 'CN-0001', to: 'CN-0001', total: 1, cancelled: 0, net: 1 },
    ]);
  });
});

// ---- GSTR-1 -----------------------------------------------------------------------

describe('buildGstr1', () => {
  const invoices: ReturnDocument[] = [
    // B2B, two rates
    doc({
      id: 'b2b', number: 'INV-0001', total: '1155.00',
      lines: [line({ taxable: '500.00', cgst: '45.00', sgst: '45.00' }), line({ ratePercent: '5', taxable: '500.00', cgst: '12.50', sgst: '12.50', quantity: '2' })],
    }),
    // B2CL: consumer, inter-state, above the limit
    doc({
      id: 'b2cl', number: 'INV-0002', gstTreatment: 'consumer', customerGstin: null, placeOfSupply: '27', supplyType: 'inter_state', total: '118000.00',
      lines: [line({ taxable: '100000.00', cgst: '0.00', sgst: '0.00', igst: '18000.00', quantity: '10' })],
    }),
    // B2CS: consumer, intra-state
    doc({
      id: 'b2cs', number: 'INV-0003', gstTreatment: 'consumer', customerGstin: null, total: '1180.00',
      lines: [line({ taxable: '1000.00', cgst: '90.00', sgst: '90.00', unit: 'Nos' })],
    }),
    // Export without payment of tax
    doc({
      id: 'exp', number: 'INV-0004', gstTreatment: 'overseas', customerGstin: null, placeOfSupply: '96', supplyType: 'inter_state', total: '2000.00',
      lines: [line({ kind: 'zero_rated', ratePercent: '0', taxable: '2000.00', cgst: '0.00', sgst: '0.00' })],
    }),
    // SEZ with payment of IGST
    doc({
      id: 'sez', number: 'INV-0005', gstTreatment: 'special_economic_zone', customerGstin: '27ABCDE1234F1Z5', placeOfSupply: '27', supplyType: 'inter_state', total: '118.00',
      lines: [line({ cgst: '0.00', sgst: '0.00', igst: '18.00' })],
    }),
    // Unregistered intra-state: exempt and nil-rated lines, and a service
    doc({
      id: 'nil', number: 'INV-0006', gstTreatment: 'consumer', customerGstin: null, total: '700.00',
      lines: [
        line({ kind: 'exempt', ratePercent: null, taxable: '300.00', cgst: '0.00', sgst: '0.00', hsnSac: '0401' }),
        line({ kind: 'nil_rated', ratePercent: null, taxable: '400.00', cgst: '0.00', sgst: '0.00', hsnSac: '9983', isService: true, unit: null }),
      ],
    }),
  ];
  const creditNotes: ReturnDocument[] = [
    doc({
      type: 'credit_note', id: 'cn-r', number: 'CN-0001', total: '118.00', original: { number: 'INV-0001', date: '2026-11-05', total: '1155.00', supplyType: 'intra_state' },
      lines: [line()],
    }),
    doc({
      type: 'credit_note', id: 'cn-b2cs', number: 'CN-0002', gstTreatment: 'consumer', customerGstin: null, total: '236.00', original: null,
      lines: [line({ taxable: '200.00', cgst: '18.00', sgst: '18.00', unit: 'Nos' })],
    }),
  ];
  const data = buildGstr1({
    invoices, creditNotes, drafts: noDrafts,
    issued: [...invoices.map((d) => ({ type: 'invoice' as const, number: d.number, void: false })), { type: 'invoice', number: 'INV-0007', void: true }, ...creditNotes.map((d) => ({ type: 'credit_note' as const, number: d.number, void: false }))],
  });

  it('reports B2B invoices rate-wise with the invoice type', () => {
    expect(data.b2b.rows.map((r) => [r.number, r.rate, r.taxable, r.cgst, r.invoiceType])).toEqual([
      ['INV-0001', '5', '500.00', '12.50', 'R'],
      ['INV-0001', '18', '500.00', '45.00', 'R'],
      ['INV-0005', '18', '100.00', '0.00', 'SEWP'],
    ]);
    expect(data.b2b.totals).toMatchObject({ documents: 2, value: '1273.00', taxable: '1100.00', igst: '18.00', cgst: '57.50', sgst: '57.50', cess: '0.00' });
  });

  it('reports B2CL invoice by invoice and B2CS net of B2C credit notes', () => {
    expect(data.b2cl.rows).toHaveLength(1);
    expect(data.b2cl.rows[0]).toMatchObject({ number: 'INV-0002', placeOfSupply: '27', taxable: '100000.00', igst: '18000.00' });
    expect(data.b2cs.rows).toEqual([{ placeOfSupply: '29', supplyType: 'intra_state', rate: '18', taxable: '800.00', igst: '0.00', cgst: '72.00', sgst: '72.00', cess: '0.00' }]);
  });

  it('reports exports and registered credit notes', () => {
    expect(data.exp.rows).toEqual([expect.objectContaining({ number: 'INV-0004', exportType: 'WOPAY', rate: '0', taxable: '2000.00' })]);
    expect(data.cdnr.rows).toEqual([expect.objectContaining({ number: 'CN-0001', noteType: 'C', gstin: '29ABCDE1234F1Z5', originalInvoiceNumber: 'INV-0001', taxable: '100.00' })]);
    expect(data.cdnur.rows).toEqual([]);
  });

  it('reports nil-rated and exempt supplies in table 8', () => {
    expect(data.nil.rows.find((r) => r.supplyType === 'INTRAB2C')).toMatchObject({ nilRated: '400.00', exempt: '300.00', nonGst: '0.00' });
    expect(data.nil.totals).toEqual({ nilRated: '400.00', exempt: '300.00', nonGst: '0.00' });
  });

  it('aggregates the HSN summary by code, unit and rate, split B2B / B2C, net of credit notes', () => {
    const b2b8473 = data.hsn.b2b.filter((r) => r.hsnSac === '8473');
    expect(b2b8473.map((r) => [r.rate, r.uqc, r.quantity, r.taxable])).toEqual([
      ['5', 'PCS', '2', '500.00'],
      ['18', 'PCS', '1', '500.00'], // 1 (INV-0001) + 1 (SEZ) − 1 (credit note)
    ]);
    const b2c8473 = data.hsn.b2c.filter((r) => r.hsnSac === '8473');
    // Exports are reported with B2C; zero-rated lines at 0%.
    expect(b2c8473.map((r) => [r.rate, r.uqc, r.quantity, r.taxable, r.igst, r.cgst])).toEqual([
      ['0', 'PCS', '1', '2000.00', '0.00', '0.00'],
      ['18', 'NOS', '0', '800.00', '0.00', '72.00'], // 1 invoiced − 1 credited
      ['18', 'PCS', '10', '100000.00', '18000.00', '0.00'],
    ]);
    const service = data.hsn.b2c.find((r) => r.hsnSac === '9983');
    expect(service).toMatchObject({ uqc: 'NA', quantity: '0', taxable: '400.00' });
  });

  it('computes the net liability and lists documents issued', () => {
    expect(data.liability).toEqual({ taxable: '103800.00', igst: '18018.00', cgst: '120.50', sgst: '120.50', cess: '0.00' });
    expect(data.documentsIssued).toEqual([
      expect.objectContaining({ nature: 'invoices', series: 'INV-', from: 'INV-0001', to: 'INV-0007', total: 7, cancelled: 1, net: 6 }),
      expect.objectContaining({ nature: 'credit_notes', series: 'CN-', from: 'CN-0001', to: 'CN-0002', total: 2, cancelled: 0, net: 2 }),
    ]);
    expect(data.warnings).toEqual([]);
  });

  it('warns about data the portal would reject or that needs review', () => {
    const d = buildGstr1({
      invoices: [
        doc({ id: 'a', number: 'INV-2026-0000000001', customerGstin: null }),
        doc({ id: 'b', number: 'INV-B', lines: [line({ hsnSac: null, unit: 'blob' }), line({ kind: null, ratePercent: null, cgst: '0.00', sgst: '0.00' })] }),
        doc({ id: 'c', number: 'INV-C', gstTreatment: 'consumer', customerGstin: null, placeOfSupply: '96', lines: [line({ kind: 'zero_rated', ratePercent: '0', cgst: '0.00', sgst: '0.00' })] }),
      ],
      creditNotes: [],
      issued: [],
      drafts: { invoices: 2, creditNotes: 1 },
    });
    const codes = d.warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['gstin_missing', 'number_too_long', 'hsn_missing', 'tax_rate_missing', 'uqc_unknown', 'place_of_supply_invalid', 'zero_rated_domestic', 'drafts_in_period']));
    expect(d.warnings.find((w) => w.code === 'gstin_missing')).toMatchObject({ documentType: 'invoice', documentId: 'a', documentNumber: 'INV-2026-0000000001' });
    expect(d.warnings.find((w) => w.code === 'uqc_unknown')?.message).toContain('"blob"');
    // A line without a tax rate is a non-GST supply in table 8.
    expect(d.nil.totals.nonGst).toBe('100.00');
  });
});

// ---- JSON files ---------------------------------------------------------------------

describe('exact JSON for the government tools', () => {
  it('writes decimal strings as exact JSON numbers', () => {
    expect(stringifyExact({ a: amt('5'), b: num('18.00'), c: num('0.25'), d: 'x', e: undefined, f: [] }, 0)).toBe('{"a":5.00,"b":18,"c":0.25,"d":"x","f":[]}');
    expect(amt('1234567890.125').literal).toBe('1234567890.13');
    expect(() => stringifyExact({ a: 1 })).toThrow(/plain numbers/);
    expect(() => new JsonNumber('01')).toThrow();
    expect(() => new JsonNumber('1e5')).toThrow();
  });

  it('builds the GSTR-1 offline-tool JSON', () => {
    const d = buildGstr1({
      invoices: [
        doc({ id: 'x', number: 'INV-1', total: '1155.00', lines: [line({ taxable: '500.00', cgst: '45.00', sgst: '45.00' }), line({ ratePercent: '5', taxable: '500.00', cgst: '12.50', sgst: '12.50' })] }),
        doc({ id: 'y', number: 'INV-2', gstTreatment: 'consumer', customerGstin: null, total: '118.00' }),
        doc({ id: 'z', number: 'INV-3', gstTreatment: 'overseas', customerGstin: null, placeOfSupply: '96', supplyType: 'inter_state', total: '1018.00', lines: [line({ taxable: '1000.00', cgst: '0.00', sgst: '0.00', igst: '18.00', ratePercent: '1.8' })] }),
      ],
      creditNotes: [],
      issued: [{ type: 'invoice', number: 'INV-1', void: false }, { type: 'invoice', number: 'INV-2', void: false }, { type: 'invoice', number: 'INV-3', void: false }],
      drafts: noDrafts,
    });
    const text = stringifyExact(gstr1OfflineJson(d, '29AAAAA0000A1Z5', '112026'));
    expect(text).toContain('"txval": 500.00');
    expect(text).toContain('"rt": 1.8');
    const json = JSON.parse(text) as Record<string, unknown> & {
      b2b: { ctin: string; inv: { inum: string; idt: string; val: number; pos: string; rchrg: string; inv_typ: string; itms: { num: number; itm_det: Record<string, number> }[] }[] }[];
      b2cs: Record<string, unknown>[];
      exp: { exp_typ: string; inv: { inum: string; itms: Record<string, number>[] }[] }[];
      doc_issue: { doc_det: { doc_num: number; docs: { from: string; to: string; totnum: number; net_issue: number }[] }[] };
    };
    expect(Object.keys(json)).toEqual(['gstin', 'fp', 'b2b', 'b2cl', 'b2cs', 'cdnr', 'cdnur', 'exp', 'nil', 'hsn', 'doc_issue']);
    expect(json.fp).toBe('112026');
    expect(json.b2b).toHaveLength(1);
    expect(json.b2b[0]?.ctin).toBe('29ABCDE1234F1Z5');
    expect(json.b2b[0]?.inv[0]).toMatchObject({ inum: 'INV-1', idt: '05-11-2026', val: 1155, pos: '29', rchrg: 'N', inv_typ: 'R' });
    expect(json.b2b[0]?.inv[0]?.itms.map((i) => [i.num, i.itm_det])).toEqual([
      [1, { txval: 500, rt: 5, iamt: 0, camt: 12.5, samt: 12.5, csamt: 0 }],
      [2, { txval: 500, rt: 18, iamt: 0, camt: 45, samt: 45, csamt: 0 }],
    ]);
    expect(json.b2cs).toEqual([{ sply_ty: 'INTRA', pos: '29', typ: 'OE', txval: 100, rt: 18, camt: 9, samt: 9, csamt: 0 }]);
    expect(json.exp[0]).toMatchObject({ exp_typ: 'WPAY', inv: [{ inum: 'INV-3', itms: [{ txval: 1000, rt: 1.8, iamt: 18, csamt: 0 }] }] });
    expect(json.doc_issue.doc_det).toEqual([{ doc_num: 1, doc_typ: 'Invoices for outward supply', docs: [{ num: 1, from: 'INV-1', to: 'INV-3', totnum: 3, cancel: 0, net_issue: 3 }] }]);
  });
});

// ---- references -------------------------------------------------------------------

describe('UQC and portal references', () => {
  it('maps units to GST unit quantity codes', () => {
    expect(uqcOf('kg', false)).toEqual({ uqc: 'KGS', recognised: true });
    expect(uqcOf('Nos', false)).toEqual({ uqc: 'NOS', recognised: true });
    expect(uqcOf('PCS', false)).toEqual({ uqc: 'PCS', recognised: true });
    expect(uqcOf('Sq Ft', false)).toEqual({ uqc: 'SQF', recognised: true });
    expect(uqcOf('hours', true)).toEqual({ uqc: 'NA', recognised: true });
    expect(uqcOf('blob', false)).toEqual({ uqc: 'OTH', recognised: false });
    expect(uqcOf(null, false)).toEqual({ uqc: 'OTH', recognised: false });
  });

  it('checks IRNs, acknowledgement numbers and ARNs for shape only', () => {
    const irn = 'AB12'.repeat(16);
    expect(normaliseIrn(` ${irn.slice(0, 32)} ${irn.slice(32)} `)).toBe(irn.toLowerCase());
    expect(normaliseIrn(irn.slice(0, 63))).toBeNull();
    expect(normaliseIrn(`${irn.slice(0, 63)}g`)).toBeNull();
    expect(ACK_NUMBER_RE.test('112010036563310')).toBe(true);
    expect(ACK_NUMBER_RE.test('11201A')).toBe(false);
    expect(normaliseArn('aa2911260012345')).toBe('AA2911260012345');
    expect(normaliseArn('AA291126001234')).toBeNull();
    expect(normaliseArn('AA29112600123-5')).toBeNull();
    expect(SIGNED_QR_RE.test('eyJhbGciOiJSUzI1NiJ9.eyJkYXRhIjoie30ifQ.c2lnbmF0dXJl')).toBe(true);
    expect(SIGNED_QR_RE.test('<script>')).toBe(false);
  });

  it('reads acknowledgement dates in India time unless a zone is given', () => {
    expect(parseAckDate('2026-11-05')?.toISOString()).toBe('2026-11-04T18:30:00.000Z');
    expect(parseAckDate('2026-11-05 14:30')?.toISOString()).toBe('2026-11-05T09:00:00.000Z');
    expect(parseAckDate('2026-11-05T14:30:00Z')?.toISOString()).toBe('2026-11-05T14:30:00.000Z');
    expect(parseAckDate('2026-02-30')).toBeNull();
    expect(parseAckDate('yesterday')).toBeNull();
  });
});

// ---- e-invoice --------------------------------------------------------------------

describe('e-invoice JSON (INV-01, schema 1.1)', () => {
  const source = (over: Partial<EInvoiceSource> = {}): EInvoiceSource => ({
    type: 'invoice', number: 'INV/0001', date: '2026-11-05', taxInclusive: false,
    seller: { gstin: '29AAAAA0000A1Z5', legalName: 'Seller Pvt Ltd', tradeName: null, stateCode: '29', address: { line1: '1 MG Road', line2: null, city: 'Bengaluru', stateCode: '29', postalCode: '560001' }, phone: '+91 80 1234 5678', email: 'accounts@example.com' },
    buyer: { gstin: '27ABCDE1234F1Z5', legalName: 'Buyer Ltd', tradeName: null, treatment: 'registered_business', placeOfSupply: '27', address: { line1: '2 Marine Drive', line2: null, city: 'Mumbai', stateCode: '27', postalCode: '400001' }, phone: null, email: null },
    lines: [{ description: 'Laptop stand', hsnSac: '8473', isService: false, quantity: '2', unit: 'pcs', rate: '600.00', ratePercent: '18', gross: '1200.00', discount: '200.00', taxable: '1000.00', cgst: '0.00', sgst: '0.00', igst: '180.00', total: '1180.00' }],
    totals: { taxable: '1000.00', cgst: '0.00', sgst: '0.00', igst: '180.00', roundOff: '0.00', total: '1180.00' },
    original: null,
    ...over,
  });

  it('builds the document with exact numbers and no problems when complete', () => {
    const { payload, problems } = buildEInvoice(source());
    expect(problems).toEqual([]);
    const json = JSON.parse(stringifyExact(payload)) as Record<string, Record<string, unknown>> & { ItemList: Record<string, unknown>[] };
    expect(json['Version']).toBe('1.1');
    expect(json['TranDtls']).toEqual({ TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' });
    expect(json['DocDtls']).toEqual({ Typ: 'INV', No: 'INV/0001', Dt: '05/11/2026' });
    expect(json['SellerDtls']).toMatchObject({ Gstin: '29AAAAA0000A1Z5', Pin: 560001, Stcd: '29', Ph: '918012345678' });
    expect(json['BuyerDtls']).toMatchObject({ Gstin: '27ABCDE1234F1Z5', Pos: '27', Pin: 400001, Stcd: '27' });
    expect(json.ItemList[0]).toMatchObject({ SlNo: '1', HsnCd: '8473', IsServc: 'N', Qty: 2, Unit: 'PCS', UnitPrice: 600, TotAmt: 1200, Discount: 200, AssAmt: 1000, GstRt: 18, IgstAmt: 180, TotItemVal: 1180 });
    expect(json['ValDtls']).toMatchObject({ AssVal: 1000, IgstVal: 180, TotInvVal: 1180 });
    expect(json['RefDtls']).toBeUndefined();
  });

  it('lists what the IRP would reject', () => {
    const { problems } = buildEInvoice(source({
      number: '0INV',
      buyer: { ...source().buyer, gstin: null, address: { line1: null, line2: null, city: null, stateCode: null, postalCode: '12' } },
      lines: [{ ...source().lines[0]!, hsnSac: null, quantity: '1.2345' }],
    }));
    expect(problems.map((p) => p.field)).toEqual(['buyer.gstin', 'buyer.address', 'buyer.city', 'buyer.pin', 'document.number', 'lines.1.hsnSac', 'lines.1.quantity']);
  });

  it('writes exports with URP, state 96 and PIN 999999 and does not need a buyer address', () => {
    const { payload, problems } = buildEInvoice(source({
      buyer: { ...source().buyer, gstin: null, treatment: 'overseas', placeOfSupply: '96', address: null },
      lines: [{ ...source().lines[0]!, ratePercent: '0', igst: '0.00', total: '1000.00' }],
      totals: { ...source().totals, igst: '0.00', total: '1000.00' },
    }));
    expect(problems).toEqual([]);
    const json = JSON.parse(stringifyExact(payload)) as Record<string, Record<string, unknown>>;
    expect(json['TranDtls']?.['SupTyp']).toBe('EXPWOP');
    expect(json['BuyerDtls']).toMatchObject({ Gstin: 'URP', Pos: '96', Pin: 999999, Stcd: '96' });
  });

  it('writes credit notes as CRN with the original invoice, and reports tax-inclusive prices before tax', () => {
    const { payload } = buildEInvoice(source({ type: 'credit_note', number: 'CN-1', taxInclusive: true, original: { number: 'INV/0001', date: '2026-11-01' } }));
    const json = JSON.parse(stringifyExact(payload)) as Record<string, Record<string, unknown>> & { ItemList: Record<string, unknown>[] };
    expect(json['DocDtls']).toMatchObject({ Typ: 'CRN', No: 'CN-1' });
    expect(json['RefDtls']).toEqual({ PrecDocDtls: [{ InvNo: 'INV/0001', InvDt: '01/11/2026' }] });
    expect(json.ItemList[0]).toMatchObject({ TotAmt: 1000, Discount: 0, UnitPrice: 500, AssAmt: 1000 });
  });

  it('picks the IRP supply type from the treatment', () => {
    expect(eInvoiceSupplyType('special_economic_zone', true)).toBe('SEZWP');
    expect(eInvoiceSupplyType('special_economic_zone', false)).toBe('SEZWOP');
    expect(eInvoiceSupplyType('overseas', true)).toBe('EXPWP');
    expect(eInvoiceSupplyType('deemed_export', true)).toBe('DEXP');
    expect(eInvoiceSupplyType('registered_composition', true)).toBe('B2B');
  });

  it('explains why a document cannot have an e-invoice record', () => {
    const on = { eInvoicingEnabled: true, gstRegistered: true };
    expect(eInvoiceReasons(on, { status: 'sent', approved: true, gstTreatment: 'registered_business' })).toEqual([]);
    expect(eInvoiceReasons(on, { status: 'sent', approved: true, gstTreatment: 'consumer' })).toHaveLength(1);
    expect(eInvoiceReasons(on, { status: 'draft', approved: false, gstTreatment: 'overseas' })).toEqual(['Approve the document first.']);
    expect(eInvoiceReasons(on, { status: 'void', approved: true, gstTreatment: 'overseas' })).toEqual(['The document is void.']);
    expect(eInvoiceReasons({ eInvoicingEnabled: false, gstRegistered: true }, { status: 'sent', approved: true, gstTreatment: 'overseas' })[0]).toContain('turned off');
  });
});

// ---- GSTR-3B ----------------------------------------------------------------------

describe('buildGstr3b', () => {
  const pLine = (over: Partial<PurchaseLine> = {}): PurchaseLine => ({ kind: 'gst', taxable: '100.00', cgst: '9.00', sgst: '9.00', igst: '0.00', ...over });
  const purchase = (over: Partial<PurchaseDocument> = {}): PurchaseDocument => ({
    type: 'bill', id: 'b', number: 'B-1', date: '2026-11-05', vendorTreatment: 'registered_business', reverseCharge: false, supplyType: 'intra_state', lines: [pLine()], ...over,
  });
  const invoices: ReturnDocument[] = [
    doc({ lines: [line({ taxable: '1000.00', cgst: '90.00', sgst: '90.00' })] }),
    doc({ id: 'c', gstTreatment: 'consumer', customerGstin: null, placeOfSupply: '27', supplyType: 'inter_state', lines: [line({ taxable: '500.00', cgst: '0.00', sgst: '0.00', igst: '90.00' })] }),
    doc({ id: 'e', gstTreatment: 'overseas', customerGstin: null, placeOfSupply: '96', supplyType: 'inter_state', lines: [line({ kind: 'zero_rated', ratePercent: '0', taxable: '2000.00', cgst: '0.00', sgst: '0.00' })] }),
    doc({ id: 'x', lines: [line({ kind: 'exempt', ratePercent: null, taxable: '300.00', cgst: '0.00', sgst: '0.00' }), line({ kind: 'non_gst', ratePercent: null, taxable: '50.00', cgst: '0.00', sgst: '0.00' })] }),
    doc({ id: 'k', gstTreatment: 'registered_composition', placeOfSupply: '33', supplyType: 'inter_state', lines: [line({ ratePercent: '12', taxable: '100.00', cgst: '0.00', sgst: '0.00', igst: '12.00' })] }),
  ];
  const creditNotes: ReturnDocument[] = [
    doc({ type: 'credit_note', id: 'cn', gstTreatment: 'consumer', customerGstin: null, placeOfSupply: '27', supplyType: 'inter_state', lines: [line({ taxable: '100.00', cgst: '0.00', sgst: '0.00', igst: '18.00' })] }),
  ];
  const purchases: PurchaseDocument[] = [
    purchase({ lines: [pLine({ taxable: '400.00', cgst: '36.00', sgst: '36.00' })] }),
    purchase({ id: 'rcm', vendorTreatment: 'unregistered_business', reverseCharge: true, lines: [pLine({ taxable: '1000.00', cgst: '25.00', sgst: '25.00' })] }),
    purchase({ id: 'imp', vendorTreatment: 'overseas', reverseCharge: true, supplyType: 'inter_state', lines: [pLine({ taxable: '2000.00', cgst: '0.00', sgst: '0.00', igst: '360.00' })] }),
    purchase({ type: 'vendor_credit', id: 'vc', lines: [pLine()] }),
    purchase({ type: 'expense', id: 'exp', vendorTreatment: null, supplyType: 'inter_state', lines: [pLine({ taxable: '200.00', cgst: '0.00', sgst: '0.00', igst: '36.00' })] }),
    purchase({ id: 'comp', vendorTreatment: 'registered_composition', lines: [pLine({ kind: null, taxable: '500.00', cgst: '0.00', sgst: '0.00' })] }),
    purchase({ id: 'ngst', supplyType: 'inter_state', lines: [pLine({ kind: 'non_gst', taxable: '70.00', cgst: '0.00', sgst: '0.00' })] }),
  ];
  const ledger: TaxLedgerMovement[] = [
    { systemKey: 'output_igst', component: 'igst', debit: '18.00', credit: '102.00' },
    { systemKey: 'output_cgst', component: 'cgst', debit: '0.00', credit: '90.00' },
    { systemKey: 'output_sgst', component: 'sgst', debit: '0.00', credit: '90.00' },
    { systemKey: 'input_igst', component: 'igst', debit: '396.00', credit: '0.00' },
    { systemKey: 'input_cgst', component: 'cgst', debit: '61.00', credit: '9.00' },
    { systemKey: 'input_sgst', component: 'sgst', debit: '61.00', credit: '9.00' },
    { systemKey: 'reverse_charge_payable', component: 'igst', debit: '0.00', credit: '360.00' },
    { systemKey: 'reverse_charge_payable', component: 'cgst', debit: '0.00', credit: '25.00' },
    { systemKey: 'reverse_charge_payable', component: 'sgst', debit: '0.00', credit: '25.00' },
  ];
  const data = buildGstr3b({ invoices, creditNotes, purchases, ledger, itcClaimable: true });
  const row = <T extends { key: string }>(rows: T[], key: string) => rows.find((r) => r.key === key);

  it('summarises outward supplies in table 3.1', () => {
    expect(row(data.outward, '3.1a')).toMatchObject({ taxable: '1500.00', igst: '84.00', cgst: '90.00', sgst: '90.00' });
    expect(row(data.outward, '3.1b')).toMatchObject({ taxable: '2000.00', igst: '0.00' });
    expect(row(data.outward, '3.1c')).toMatchObject({ taxable: '300.00' });
    expect(row(data.outward, '3.1d')).toMatchObject({ taxable: '3000.00', igst: '360.00', cgst: '25.00', sgst: '25.00' });
    expect(row(data.outward, '3.1e')).toMatchObject({ taxable: '50.00' });
  });

  it('lists inter-state supplies to unregistered and composition persons by place of supply (3.2)', () => {
    expect(data.interState.unregistered).toEqual([{ placeOfSupply: '27', taxable: '400.00', igst: '72.00' }]);
    expect(data.interState.composition).toEqual([{ placeOfSupply: '33', taxable: '100.00', igst: '12.00' }]);
  });

  it('computes input tax credit (4) and exempt / non-GST inward supplies (5)', () => {
    expect(row(data.itc.available, '4A2')).toMatchObject({ igst: '360.00', modelled: true });
    expect(row(data.itc.available, '4A3')).toMatchObject({ cgst: '25.00', sgst: '25.00' });
    expect(row(data.itc.available, '4A5')).toMatchObject({ igst: '36.00', cgst: '27.00', sgst: '27.00' });
    expect(row(data.itc.available, '4A1')?.modelled).toBe(false);
    expect(data.itc.net).toEqual({ igst: '396.00', cgst: '52.00', sgst: '52.00', cess: '0.00' });
    expect(row(data.exemptInward, '5a')).toMatchObject({ interState: '0.00', intraState: '500.00' });
    expect(row(data.exemptInward, '5b')).toMatchObject({ interState: '70.00', intraState: '0.00' });
  });

  it('shows tax payable for information and reconciles with the GST ledger', () => {
    expect(data.taxPayable.find((t) => t.head === 'cgst')).toEqual({ head: 'cgst', payableOtherThanReverseCharge: '90.00', inputTaxCredit: '52.00', netAfterCredit: '38.00', payableReverseCharge: '25.00' });
    expect(data.reconciled).toBe(true);
    expect(data.reconciliation.every((r) => r.matches)).toBe(true);
    expect(data.warnings).toEqual([]);

    const off = buildGstr3b({ invoices, creditNotes, purchases, ledger: ledger.map((m) => (m.systemKey === 'output_cgst' ? { ...m, credit: '95.00' } : m)), itcClaimable: true });
    expect(off.reconciled).toBe(false);
    expect(row(off.reconciliation, 'output_cgst')).toMatchObject({ fromReturn: '90.00', fromLedger: '95.00', difference: '5.00', matches: false });
    expect(off.warnings.map((w) => w.code)).toEqual(['ledger_difference']);
  });

  it('shows no input tax credit when the organisation cannot claim it', () => {
    const d = buildGstr3b({ invoices, creditNotes, purchases, ledger: [], itcClaimable: false });
    expect(d.itc.net).toEqual({ igst: '0.00', cgst: '0.00', sgst: '0.00', cess: '0.00' });
    expect(d.warnings.map((w) => w.code)).toContain('itc_not_claimable');
  });
});
