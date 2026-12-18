import { ZERO, dec, toAmountString, type Decimal } from '../../../common/money/money.js';
import type { GstTreatment, SupplyType, TaxKind } from '../../../generated/tenant/client.js';
import { FOREIGN_STATE_CODE, isPlaceOfSupply } from './gst-identifiers.js';
import { uqcOf } from './uqc.js';

/**
 * GSTR-1 (statement of outward supplies) prepared from approved invoices and
 * credit notes. Pure: the documents are read by the repository; nothing here
 * touches the database or the GST portal.
 *
 * Sections (GSTR-1 tables): B2B (4A, 4B, 6B, 6C), B2CL (5), B2CS (7), EXP (6A),
 * CDNR (9B registered), CDNUR (9B unregistered), NIL (8), HSN summary (12) and
 * documents issued (13).
 */

/**
 * B2CL limit: inter-state supplies to unregistered persons with an invoice
 * value above this amount are reported invoice by invoice (table 5). Reduced
 * from ₹2,50,000 to ₹1,00,000 for supplies from 1 August 2024 by Notification
 * No. 12/2024–Central Tax dated 10 July 2024 (rule 59(4)(a)(ii) of the CGST Rules).
 */
export const B2CL_INVOICE_LIMIT = '100000.00';
export const B2CL_LIMIT_EFFECTIVE_FROM = '2024-08-01';
/** The B2CL limit for invoices dated before 1 August 2024. */
export const B2CL_INVOICE_LIMIT_BEFORE_AUG_2024 = '250000.00';

export function b2clLimitOn(date: string): string {
  return date >= B2CL_LIMIT_EFFECTIVE_FROM ? B2CL_INVOICE_LIMIT : B2CL_INVOICE_LIMIT_BEFORE_AUG_2024;
}

/** GST treatments of customers that hold a GSTIN (their supplies are B2B). */
export const REGISTERED_TREATMENTS: ReadonlySet<GstTreatment> = new Set(['registered_business', 'registered_composition', 'special_economic_zone', 'deemed_export']);

export interface ReturnLine {
  description: string;
  hsnSac: string | null;
  quantity: string;
  unit: string | null;
  /** Kind of the line's tax rate; null when the line has no tax rate. */
  kind: TaxKind | null;
  ratePercent: string | null;
  isService: boolean;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
}

export interface ReturnDocument {
  type: 'invoice' | 'credit_note';
  id: string;
  number: string;
  date: string;
  customerName: string;
  gstTreatment: GstTreatment;
  customerGstin: string | null;
  placeOfSupply: string;
  supplyType: SupplyType;
  total: string;
  /** Credit notes: the invoice it corrects, when referenced. */
  original?: { number: string; date: string; total: string; supplyType: SupplyType } | null;
  lines: ReturnLine[];
}

export interface IssuedDocument {
  type: 'invoice' | 'credit_note';
  number: string;
  void: boolean;
}

export interface TaxAmounts {
  taxable: string;
  igst: string;
  cgst: string;
  sgst: string;
  cess: string;
}

export interface SectionTotals extends TaxAmounts {
  documents: number;
  value: string;
}

export type B2bInvoiceType = 'R' | 'SEWP' | 'SEWOP' | 'DE';
export const B2B_INVOICE_TYPE_LABELS: Record<B2bInvoiceType, string> = {
  R: 'Regular B2B',
  SEWP: 'SEZ supplies with payment',
  SEWOP: 'SEZ supplies without payment',
  DE: 'Deemed exports',
};

interface DocRowBase extends TaxAmounts {
  documentId: string;
  number: string;
  date: string;
  customerName: string;
  placeOfSupply: string;
  value: string;
  rate: string;
}
export interface B2bRow extends DocRowBase { gstin: string; invoiceType: B2bInvoiceType; reverseCharge: boolean }
export type B2clRow = DocRowBase;
export interface ExpRow extends DocRowBase { exportType: 'WPAY' | 'WOPAY' }
export interface CdnrRow extends DocRowBase { gstin: string; noteType: 'C'; invoiceType: B2bInvoiceType; originalInvoiceNumber: string | null; originalInvoiceDate: string | null }
export interface CdnurRow extends DocRowBase { urType: 'B2CL' | 'EXPWP' | 'EXPWOP'; noteType: 'C'; originalInvoiceNumber: string | null; originalInvoiceDate: string | null }
export interface B2csRow extends TaxAmounts { placeOfSupply: string; supplyType: SupplyType; rate: string }

export type NilSupplyType = 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C';
export const NIL_SUPPLY_LABELS: Record<NilSupplyType, string> = {
  INTRB2B: 'Inter-state supplies to registered persons',
  INTRAB2B: 'Intra-state supplies to registered persons',
  INTRB2C: 'Inter-state supplies to unregistered persons',
  INTRAB2C: 'Intra-state supplies to unregistered persons',
};
export interface NilRow { supplyType: NilSupplyType; label: string; nilRated: string; exempt: string; nonGst: string }

export interface HsnRow extends TaxAmounts { hsnSac: string; description: string; uqc: string; quantity: string; rate: string; totalValue: string }

export interface DocIssueRow { nature: 'invoices' | 'credit_notes'; natureLabel: string; series: string; from: string; to: string; total: number; cancelled: number; net: number }

export interface ReturnWarning {
  code: string;
  message: string;
  documentType?: 'invoice' | 'credit_note' | 'bill' | 'vendor_credit' | 'expense';
  documentId?: string;
  documentNumber?: string;
}

export interface Gstr1Data {
  b2b: { rows: B2bRow[]; totals: SectionTotals };
  b2cl: { rows: B2clRow[]; totals: SectionTotals };
  b2cs: { rows: B2csRow[]; totals: SectionTotals };
  exp: { rows: ExpRow[]; totals: SectionTotals };
  cdnr: { rows: CdnrRow[]; totals: SectionTotals };
  cdnur: { rows: CdnurRow[]; totals: SectionTotals };
  nil: { rows: NilRow[]; totals: { nilRated: string; exempt: string; nonGst: string } };
  hsn: { b2b: HsnRow[]; b2c: HsnRow[]; totals: TaxAmounts & { totalValue: string } };
  documentsIssued: DocIssueRow[];
  /** Net outward tax liability: invoices less credit notes (taxable supplies). */
  liability: TaxAmounts;
  warnings: ReturnWarning[];
}

// ---- classification -------------------------------------------------------------

export type LineCategory = 'taxable' | 'nil_rated' | 'exempt' | 'non_gst';

/** Where a line belongs: taxable (a GST or zero-rated rate), nil rated, exempt, or outside GST (also lines without a tax rate). */
export function lineCategory(kind: TaxKind | null): LineCategory {
  switch (kind) {
    case 'gst':
    case 'zero_rated':
      return 'taxable';
    case 'nil_rated':
      return 'nil_rated';
    case 'exempt':
      return 'exempt';
    default:
      return 'non_gst';
  }
}

/** GSTR-1 section of an invoice's taxable lines. */
export function invoiceSection(doc: Pick<ReturnDocument, 'gstTreatment' | 'supplyType' | 'total' | 'date'>): 'b2b' | 'b2cl' | 'b2cs' | 'exp' {
  if (doc.gstTreatment === 'overseas') return 'exp';
  if (REGISTERED_TREATMENTS.has(doc.gstTreatment)) return 'b2b';
  return doc.supplyType === 'inter_state' && dec(doc.total).gt(dec(b2clLimitOn(doc.date))) ? 'b2cl' : 'b2cs';
}

/**
 * GSTR-1 section of a credit note's taxable lines: CDNR for registered
 * customers; CDNUR for exports and for notes against B2CL invoices (judged on
 * the original invoice when referenced, else on the note); otherwise the note
 * reduces B2CS.
 */
export function creditNoteSection(doc: Pick<ReturnDocument, 'gstTreatment' | 'supplyType' | 'total' | 'date' | 'original'>): 'cdnr' | 'cdnur' | 'b2cs' {
  if (REGISTERED_TREATMENTS.has(doc.gstTreatment)) return 'cdnr';
  if (doc.gstTreatment === 'overseas') return 'cdnur';
  const basis = doc.original ?? doc;
  return basis.supplyType === 'inter_state' && dec(basis.total).gt(dec(b2clLimitOn(basis.date))) ? 'cdnur' : 'b2cs';
}

/** Table 8 row of a nil-rated, exempt or non-GST line. */
export function nilSupplyType(doc: Pick<ReturnDocument, 'gstTreatment' | 'supplyType'>): NilSupplyType {
  const registered = REGISTERED_TREATMENTS.has(doc.gstTreatment);
  const inter = doc.supplyType === 'inter_state';
  return registered ? (inter ? 'INTRB2B' : 'INTRAB2B') : inter ? 'INTRB2C' : 'INTRAB2C';
}

function b2bInvoiceType(doc: ReturnDocument, withIgst: boolean): B2bInvoiceType {
  if (doc.gstTreatment === 'special_economic_zone') return withIgst ? 'SEWP' : 'SEWOP';
  if (doc.gstTreatment === 'deemed_export') return 'DE';
  return 'R';
}

// ---- amounts --------------------------------------------------------------------

/** Running total of taxable value and GST components. */
export class TaxAcc {
  taxable = ZERO;
  igst = ZERO;
  cgst = ZERO;
  sgst = ZERO;
  cess = ZERO;

  add(l: { taxable: string; igst: string; cgst: string; sgst: string; cess?: string }, sign: 1 | -1 = 1): this {
    this.taxable = this.taxable.plus(dec(l.taxable).times(sign));
    this.igst = this.igst.plus(dec(l.igst).times(sign));
    this.cgst = this.cgst.plus(dec(l.cgst).times(sign));
    this.sgst = this.sgst.plus(dec(l.sgst).times(sign));
    this.cess = this.cess.plus(dec(l.cess ?? '0').times(sign));
    return this;
  }

  get tax(): Decimal {
    return this.igst.plus(this.cgst).plus(this.sgst).plus(this.cess);
  }

  out(): TaxAmounts {
    const s = toAmountString;
    return { taxable: s(this.taxable), igst: s(this.igst), cgst: s(this.cgst), sgst: s(this.sgst), cess: s(this.cess) };
  }
}

/** A tax rate as reported: "18", "0.25", "0". */
export function rateOf(line: Pick<ReturnLine, 'kind' | 'ratePercent'>): string {
  if (line.kind !== 'gst' || line.ratePercent === null) return '0';
  return dec(line.ratePercent).toString();
}

/** Taxable lines of a document grouped by rate, in ascending rate order. */
function rateGroups(doc: ReturnDocument): [string, TaxAcc][] {
  const groups = new Map<string, TaxAcc>();
  for (const l of doc.lines) {
    if (lineCategory(l.kind) !== 'taxable') continue;
    const rate = rateOf(l);
    groups.set(rate, (groups.get(rate) ?? new TaxAcc()).add(l));
  }
  return [...groups.entries()].sort((a, b) => dec(a[0]).comparedTo(dec(b[0])));
}

class SectionAcc {
  readonly acc = new TaxAcc();
  private readonly docs = new Set<string>();
  private value = ZERO;

  add(docId: string, docValue: string, amounts: TaxAcc | TaxAmounts, sign: 1 | -1 = 1): void {
    this.acc.add(amounts instanceof TaxAcc ? amounts.out() : amounts, sign);
    if (!this.docs.has(docId)) {
      this.docs.add(docId);
      this.value = this.value.plus(dec(docValue).times(sign));
    }
  }

  totals(): SectionTotals {
    return { documents: this.docs.size, value: toAmountString(this.value), ...this.acc.out() };
  }
}

const NATURE_LABELS = { invoices: 'Invoices for outward supply', credit_notes: 'Credit note' } as const;

/**
 * Document series for table 13: the number without its trailing digits is the
 * series; from/to are the lowest and highest numbers issued in the period.
 */
export function documentsIssued(issued: readonly IssuedDocument[]): DocIssueRow[] {
  const rows: DocIssueRow[] = [];
  for (const nature of ['invoices', 'credit_notes'] as const) {
    const groups = new Map<string, IssuedDocument[]>();
    for (const d of issued.filter((x) => (nature === 'invoices' ? x.type === 'invoice' : x.type === 'credit_note'))) {
      const series = d.number.replace(/\d+$/, '');
      groups.set(series, [...(groups.get(series) ?? []), d]);
    }
    for (const [series, docs] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const suffix = (n: string) => /(\d+)$/.exec(n)?.[1] ?? '';
      const sorted = [...docs].sort((a, b) => {
        const sa = suffix(a.number);
        const sb = suffix(b.number);
        return sa.length !== sb.length ? sa.length - sb.length : sa < sb ? -1 : sa > sb ? 1 : a.number.localeCompare(b.number);
      });
      const cancelled = docs.filter((d) => d.void).length;
      rows.push({
        nature,
        natureLabel: NATURE_LABELS[nature],
        series,
        from: sorted[0]?.number ?? '',
        to: sorted[sorted.length - 1]?.number ?? '',
        total: docs.length,
        cancelled,
        net: docs.length - cancelled,
      });
    }
  }
  return rows;
}

// ---- the return -----------------------------------------------------------------

/** Maximum length of a document number in GSTR-1 and on e-invoices. */
export const MAX_DOCUMENT_NUMBER_LENGTH = 16;

export function buildGstr1(input: {
  invoices: readonly ReturnDocument[];
  creditNotes: readonly ReturnDocument[];
  issued: readonly IssuedDocument[];
  drafts: { invoices: number; creditNotes: number };
}): Gstr1Data {
  const warnings: ReturnWarning[] = [];
  const warn = (code: string, message: string, doc?: ReturnDocument) =>
    warnings.push({ code, message, ...(doc ? { documentType: doc.type, documentId: doc.id, documentNumber: doc.number } : {}) });

  const b2b: B2bRow[] = [];
  const b2cl: B2clRow[] = [];
  const exp: ExpRow[] = [];
  const cdnr: CdnrRow[] = [];
  const cdnur: CdnurRow[] = [];
  const sections = { b2b: new SectionAcc(), b2cl: new SectionAcc(), b2cs: new SectionAcc(), exp: new SectionAcc(), cdnr: new SectionAcc(), cdnur: new SectionAcc() };
  const b2cs = new Map<string, { placeOfSupply: string; supplyType: SupplyType; rate: string; acc: TaxAcc }>();
  const nil = new Map<NilSupplyType, { nilRated: Decimal; exempt: Decimal; nonGst: Decimal }>();
  const hsn = { b2b: new Map<string, { row: Omit<HsnRow, keyof TaxAmounts | 'quantity' | 'totalValue'>; qty: Decimal; acc: TaxAcc }>(), b2c: new Map<string, { row: Omit<HsnRow, keyof TaxAmounts | 'quantity' | 'totalValue'>; qty: Decimal; acc: TaxAcc }>() };
  const liability = new TaxAcc();
  const unknownUnits = new Set<string>();

  const label = (d: ReturnDocument) => `${d.type === 'invoice' ? 'Invoice' : 'Credit note'} ${d.number}`;

  const checkDocument = (d: ReturnDocument) => {
    if (REGISTERED_TREATMENTS.has(d.gstTreatment) && !d.customerGstin) {
      warn('gstin_missing', `${label(d)}: the customer's GST treatment needs a GSTIN, but the document has none. Add the GSTIN to the customer and correct the document.`, d);
    }
    if (!isPlaceOfSupply(d.placeOfSupply)) {
      warn('place_of_supply_invalid', `${label(d)}: place of supply ${d.placeOfSupply} is not a valid GST state code.`, d);
    } else if (d.gstTreatment === 'overseas' && d.placeOfSupply !== FOREIGN_STATE_CODE) {
      warn('place_of_supply_invalid', `${label(d)}: an export should have place of supply ${FOREIGN_STATE_CODE} (other countries).`, d);
    } else if (d.gstTreatment !== 'overseas' && d.gstTreatment !== 'special_economic_zone' && d.placeOfSupply === FOREIGN_STATE_CODE) {
      warn('place_of_supply_invalid', `${label(d)}: place of supply ${FOREIGN_STATE_CODE} (other countries) is used for a customer that is not overseas.`, d);
    }
    if (d.number.length > MAX_DOCUMENT_NUMBER_LENGTH) {
      warn('number_too_long', `${label(d)}: the GST portal accepts document numbers of at most ${String(MAX_DOCUMENT_NUMBER_LENGTH)} characters.`, d);
    }
    const missingHsn = d.lines.filter((l) => !l.hsnSac).length;
    if (missingHsn > 0) warn('hsn_missing', `${label(d)}: ${String(missingHsn)} line${missingHsn === 1 ? ' has' : 's have'} no HSN/SAC code.`, d);
    const noRate = d.lines.filter((l) => l.kind === null).length;
    if (noRate > 0) warn('tax_rate_missing', `${label(d)}: ${String(noRate)} line${noRate === 1 ? ' has' : 's have'} no tax rate and ${noRate === 1 ? 'is' : 'are'} reported as a non-GST supply.`, d);
    if (d.gstTreatment !== 'overseas' && d.gstTreatment !== 'special_economic_zone' && d.lines.some((l) => l.kind === 'zero_rated')) {
      warn('zero_rated_domestic', `${label(d)}: a zero-rated tax is used for a customer that is neither overseas nor in an SEZ; it is reported at 0%.`, d);
    }
  };

  const addNilAndHsn = (d: ReturnDocument, sign: 1 | -1) => {
    const registered = REGISTERED_TREATMENTS.has(d.gstTreatment);
    for (const l of d.lines) {
      const cat = lineCategory(l.kind);
      if (cat !== 'taxable') {
        const key = nilSupplyType(d);
        const n = nil.get(key) ?? { nilRated: ZERO, exempt: ZERO, nonGst: ZERO };
        const amount = dec(l.taxable).times(sign);
        if (cat === 'nil_rated') n.nilRated = n.nilRated.plus(amount);
        else if (cat === 'exempt') n.exempt = n.exempt.plus(amount);
        else n.nonGst = n.nonGst.plus(amount);
        nil.set(key, n);
      }
      const { uqc, recognised } = uqcOf(l.unit, l.isService);
      if (!recognised && l.unit) unknownUnits.add(l.unit);
      const rate = rateOf(l);
      const code = l.hsnSac ?? '';
      const key = `${code}|${uqc}|${rate}`;
      const target = registered ? hsn.b2b : hsn.b2c;
      const entry = target.get(key) ?? { row: { hsnSac: code, description: l.description, uqc, rate }, qty: ZERO, acc: new TaxAcc() };
      entry.acc.add(l, sign);
      if (uqc !== 'NA') entry.qty = entry.qty.plus(dec(l.quantity).times(sign));
      target.set(key, entry);
    }
  };

  for (const d of input.invoices) {
    checkDocument(d);
    addNilAndHsn(d, 1);
    const groups = rateGroups(d);
    if (groups.length === 0) continue;
    const section = invoiceSection(d);
    const withIgst = groups.some(([, a]) => a.igst.gt(0));
    for (const [rate, acc] of groups) {
      liability.add(acc.out());
      const base = { documentId: d.id, number: d.number, date: d.date, customerName: d.customerName, placeOfSupply: d.placeOfSupply, value: d.total, rate, ...acc.out() };
      if (section === 'b2b') b2b.push({ ...base, gstin: d.customerGstin ?? '', invoiceType: b2bInvoiceType(d, withIgst), reverseCharge: false });
      else if (section === 'b2cl') b2cl.push(base);
      else if (section === 'exp') exp.push({ ...base, exportType: withIgst ? 'WPAY' : 'WOPAY' });
      else {
        const key = `${d.placeOfSupply}|${d.supplyType}|${rate}`;
        const e = b2cs.get(key) ?? { placeOfSupply: d.placeOfSupply, supplyType: d.supplyType, rate, acc: new TaxAcc() };
        e.acc.add(acc.out());
        b2cs.set(key, e);
      }
      sections[section].add(d.id, d.total, acc);
    }
  }

  for (const d of input.creditNotes) {
    checkDocument(d);
    addNilAndHsn(d, -1);
    const groups = rateGroups(d);
    if (groups.length === 0) continue;
    const section = creditNoteSection(d);
    const withIgst = groups.some(([, a]) => a.igst.gt(0));
    for (const [rate, acc] of groups) {
      liability.add(acc.out(), -1);
      const base = {
        documentId: d.id, number: d.number, date: d.date, customerName: d.customerName, placeOfSupply: d.placeOfSupply, value: d.total, rate, ...acc.out(),
        noteType: 'C' as const, originalInvoiceNumber: d.original?.number ?? null, originalInvoiceDate: d.original?.date ?? null,
      };
      if (section === 'cdnr') {
        cdnr.push({ ...base, gstin: d.customerGstin ?? '', invoiceType: b2bInvoiceType(d, withIgst) });
        sections.cdnr.add(d.id, d.total, acc);
      } else if (section === 'cdnur') {
        cdnur.push({ ...base, urType: d.gstTreatment === 'overseas' ? (withIgst ? 'EXPWP' : 'EXPWOP') : 'B2CL' });
        sections.cdnur.add(d.id, d.total, acc);
      } else {
        const key = `${d.placeOfSupply}|${d.supplyType}|${rate}`;
        const e = b2cs.get(key) ?? { placeOfSupply: d.placeOfSupply, supplyType: d.supplyType, rate, acc: new TaxAcc() };
        e.acc.add(acc.out(), -1);
        b2cs.set(key, e);
        sections.b2cs.add(d.id, d.total, acc, -1);
      }
    }
  }

  if (unknownUnits.size > 0) {
    warn('uqc_unknown', `Unit${unknownUnits.size === 1 ? '' : 's'} ${[...unknownUnits].map((u) => `"${u}"`).join(', ')} could not be matched to a GST unit quantity code (UQC); reported as OTH in the HSN summary.`);
  }
  if (input.drafts.invoices + input.drafts.creditNotes > 0) {
    warn('drafts_in_period', `${String(input.drafts.invoices)} draft invoice(s) and ${String(input.drafts.creditNotes)} draft credit note(s) are dated in this period and are not included until approved.`);
  }

  const hsnRows = (m: typeof hsn.b2b): HsnRow[] =>
    [...m.values()]
      .map((e) => ({ ...e.row, quantity: e.qty.toString(), ...e.acc.out(), totalValue: toAmountString(e.acc.taxable.plus(e.acc.tax)) }))
      .sort((a, b) => a.hsnSac.localeCompare(b.hsnSac) || dec(a.rate).comparedTo(dec(b.rate)) || a.uqc.localeCompare(b.uqc));
  const hsnTotal = new TaxAcc();
  for (const m of [hsn.b2b, hsn.b2c]) for (const e of m.values()) hsnTotal.add(e.acc.out());

  const nilRows: NilRow[] = (['INTRB2B', 'INTRAB2B', 'INTRB2C', 'INTRAB2C'] as const).map((k) => {
    const n = nil.get(k) ?? { nilRated: ZERO, exempt: ZERO, nonGst: ZERO };
    return { supplyType: k, label: NIL_SUPPLY_LABELS[k], nilRated: toAmountString(n.nilRated), exempt: toAmountString(n.exempt), nonGst: toAmountString(n.nonGst) };
  });
  const nilSum = (k: 'nilRated' | 'exempt' | 'nonGst') => toAmountString(nilRows.reduce((s, r) => s.plus(dec(r[k])), ZERO));

  const byDocThenRate = <T extends { date: string; number: string; rate: string }>(rows: T[]) =>
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number) || dec(a.rate).comparedTo(dec(b.rate)));

  return {
    b2b: { rows: byDocThenRate(b2b), totals: sections.b2b.totals() },
    b2cl: { rows: byDocThenRate(b2cl), totals: sections.b2cl.totals() },
    b2cs: {
      rows: [...b2cs.values()]
        .map((e) => ({ placeOfSupply: e.placeOfSupply, supplyType: e.supplyType, rate: e.rate, ...e.acc.out() }))
        .sort((a, b) => a.placeOfSupply.localeCompare(b.placeOfSupply) || a.supplyType.localeCompare(b.supplyType) || dec(a.rate).comparedTo(dec(b.rate))),
      totals: sections.b2cs.totals(),
    },
    exp: { rows: byDocThenRate(exp), totals: sections.exp.totals() },
    cdnr: { rows: byDocThenRate(cdnr), totals: sections.cdnr.totals() },
    cdnur: { rows: byDocThenRate(cdnur), totals: sections.cdnur.totals() },
    nil: { rows: nilRows, totals: { nilRated: nilSum('nilRated'), exempt: nilSum('exempt'), nonGst: nilSum('nonGst') } },
    hsn: { b2b: hsnRows(hsn.b2b), b2c: hsnRows(hsn.b2c), totals: { ...hsnTotal.out(), totalValue: toAmountString(hsnTotal.taxable.plus(hsnTotal.tax)) } },
    documentsIssued: documentsIssued(input.issued),
    liability: liability.out(),
    warnings,
  };
}

/** The figures kept with a filing record, to point out later changes to the books. */
export function gstr1Snapshot(d: Gstr1Data) {
  return {
    b2b: d.b2b.totals,
    b2cl: d.b2cl.totals,
    b2cs: d.b2cs.totals,
    exp: d.exp.totals,
    cdnr: d.cdnr.totals,
    cdnur: d.cdnur.totals,
    nil: d.nil.totals,
    hsn: d.hsn.totals,
    documentsIssued: d.documentsIssued.map((r) => ({ nature: r.nature, series: r.series, total: r.total, cancelled: r.cancelled })),
    liability: d.liability,
  };
}
