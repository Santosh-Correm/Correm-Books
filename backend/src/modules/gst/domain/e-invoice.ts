import { ZERO, dec } from '../../../common/money/money.js';
import type { GstTreatment, OrgSettings } from '../../../generated/tenant/client.js';
import { FOREIGN_STATE_CODE, stateCodeOfGstin } from './gst-identifiers.js';
import { amt, num } from './gst-json.js';
import { eInvoiceDate } from './return-periods.js';
import { uqcOf } from './uqc.js';

/**
 * e-Invoice JSON in the shape of the INV-01 schema, version 1.1, for the user
 * to upload on the Invoice Registration Portal (IRP) themselves. CORREM BOOKS
 * does not connect to the IRP: it never obtains or invents an IRN; the user
 * records the IRN they received afterwards.
 */

export const EINVOICE_SCHEMA_VERSION = '1.1';

/** Customers whose documents are reported on the IRP (B2B, SEZ, exports, deemed exports). */
export const EINVOICE_TREATMENTS: ReadonlySet<GstTreatment> = new Set(['registered_business', 'registered_composition', 'special_economic_zone', 'deemed_export', 'overseas']);

/** IRP document numbers: up to 16 letters, digits, "/" and "-", not starting with 0, "/" or "-". */
export const IRP_DOCUMENT_NUMBER_RE = /^[A-Za-z1-9][A-Za-z0-9/-]{0,15}$/;

export interface EInvoiceAddress {
  line1: string | null;
  line2: string | null;
  city: string | null;
  stateCode: string | null;
  postalCode: string | null;
}

export interface EInvoiceSource {
  type: 'invoice' | 'credit_note';
  number: string;
  date: string;
  taxInclusive: boolean;
  seller: { gstin: string | null; legalName: string; tradeName: string | null; stateCode: string | null; address: EInvoiceAddress; phone: string | null; email: string | null };
  buyer: { gstin: string | null; legalName: string; tradeName: string | null; treatment: GstTreatment; placeOfSupply: string; address: EInvoiceAddress | null; phone: string | null; email: string | null };
  lines: {
    description: string;
    hsnSac: string | null;
    isService: boolean;
    quantity: string;
    unit: string | null;
    rate: string;
    ratePercent: string | null;
    gross: string;
    discount: string;
    taxable: string;
    cgst: string;
    sgst: string;
    igst: string;
    total: string;
  }[];
  totals: { taxable: string; cgst: string; sgst: string; igst: string; roundOff: string; total: string };
  original: { number: string; date: string } | null;
}

export interface EInvoiceProblem {
  field: string;
  message: string;
}

/** Supply type code of the IRP for a customer's GST treatment. */
export function eInvoiceSupplyType(treatment: GstTreatment, withIgst: boolean): 'B2B' | 'SEZWP' | 'SEZWOP' | 'EXPWP' | 'EXPWOP' | 'DEXP' {
  if (treatment === 'special_economic_zone') return withIgst ? 'SEZWP' : 'SEZWOP';
  if (treatment === 'overseas') return withIgst ? 'EXPWP' : 'EXPWOP';
  if (treatment === 'deemed_export') return 'DEXP';
  return 'B2B';
}

const PIN_RE = /^[1-9][0-9]{5}$/;
const phoneOf = (p: string | null) => {
  const digits = (p ?? '').replace(/\D/g, '');
  return digits.length >= 6 && digits.length <= 12 ? digits : undefined;
};
const emailOf = (e: string | null) => (e && e.length >= 6 && e.length <= 100 ? e : undefined);
const text = (v: string | null | undefined, max: number) => (v ? v.slice(0, max) : undefined);

/** Builds the INV-01 JSON and lists what would stop the IRP from accepting it. */
export function buildEInvoice(src: EInvoiceSource): { payload: Record<string, unknown>; problems: EInvoiceProblem[] } {
  const problems: EInvoiceProblem[] = [];
  const problem = (field: string, message: string) => problems.push({ field, message });
  const exportSupply = src.buyer.treatment === 'overseas';
  const withIgst = dec(src.totals.igst).gt(0);

  // Seller
  const s = src.seller;
  if (!s.gstin) problem('seller.gstin', 'Your GSTIN is not set in Settings → Organisation.');
  if (!s.stateCode) problem('seller.stateCode', 'Your business state is not set in Settings → Organisation.');
  if (!s.address.line1) problem('seller.address', 'Your address (line 1) is not set in Settings → Organisation.');
  if (!s.address.city) problem('seller.city', 'Your city is not set in Settings → Organisation.');
  if (!s.address.postalCode || !PIN_RE.test(s.address.postalCode)) problem('seller.pin', 'Your 6-digit PIN code is not set in Settings → Organisation.');
  if (s.legalName.trim().length < 3) problem('seller.legalName', 'The legal name must have at least 3 characters.');

  // Buyer
  const b = src.buyer;
  const a = b.address;
  if (!exportSupply) {
    if (!b.gstin) problem('buyer.gstin', "The customer's GSTIN is missing on the document.");
    if (!a?.line1) problem('buyer.address', "The customer's billing address (line 1) is missing.");
    if (!a?.city) problem('buyer.city', "The customer's billing address has no city.");
    if (!a?.postalCode || !PIN_RE.test(a.postalCode)) problem('buyer.pin', "The customer's billing address has no valid 6-digit PIN code.");
  }
  if (b.gstin && s.gstin && b.gstin === s.gstin) problem('buyer.gstin', 'The customer has the same GSTIN as your business.');
  if (b.legalName.trim().length < 3) problem('buyer.legalName', "The customer's legal name must have at least 3 characters.");

  // Document
  if (!IRP_DOCUMENT_NUMBER_RE.test(src.number)) {
    problem('document.number', 'The IRP accepts document numbers of up to 16 letters, digits, "/" and "-", not starting with 0, "/" or "-".');
  }

  // Items
  const items = src.lines.map((l, i) => {
    const n = i + 1;
    if (!l.hsnSac) problem(`lines.${String(n)}.hsnSac`, `Line ${String(n)} has no HSN/SAC code.`);
    if (!l.description.trim()) problem(`lines.${String(n)}.description`, `Line ${String(n)} has no description.`);
    const qty = dec(l.quantity);
    if (!qty.toDecimalPlaces(3).equals(qty)) problem(`lines.${String(n)}.quantity`, `Line ${String(n)}: the IRP accepts quantities with up to 3 decimals.`);
    const unit = uqcOf(l.unit, l.isService).uqc;
    // Tax-inclusive prices: report the price before tax so that AssAmt = TotAmt − Discount.
    const gross = src.taxInclusive ? l.taxable : l.gross;
    const discount = src.taxInclusive ? '0' : l.discount;
    const unitPrice = src.taxInclusive ? dec(l.taxable).dividedBy(qty).toDecimalPlaces(3) : dec(l.rate).toDecimalPlaces(3);
    return {
      SlNo: String(n),
      PrdDesc: l.description.slice(0, 300),
      IsServc: l.isService ? 'Y' : 'N',
      HsnCd: l.hsnSac ?? '',
      Qty: num(qty.toDecimalPlaces(3).toString()),
      FreeQty: num('0'),
      ...(l.isService ? {} : { Unit: unit === 'NA' ? 'OTH' : unit }),
      UnitPrice: num(unitPrice.toString()),
      TotAmt: amt(gross),
      Discount: amt(discount),
      PreTaxVal: amt(l.taxable),
      AssAmt: amt(l.taxable),
      GstRt: num(l.ratePercent === null ? '0' : dec(l.ratePercent).toString()),
      IgstAmt: amt(l.igst),
      CgstAmt: amt(l.cgst),
      SgstAmt: amt(l.sgst),
      CesRt: num('0'),
      CesAmt: amt('0'),
      CesNonAdvlAmt: amt('0'),
      StateCesRt: num('0'),
      StateCesAmt: amt('0'),
      StateCesNonAdvlAmt: amt('0'),
      OthChrg: amt('0'),
      TotItemVal: amt(l.total),
    };
  });
  if (items.length === 0) problem('lines', 'The document has no lines.');

  const buyerState = exportSupply ? FOREIGN_STATE_CODE : (a?.stateCode ?? (b.gstin ? stateCodeOfGstin(b.gstin) : b.placeOfSupply));
  const assVal = src.lines.reduce((acc, l) => acc.plus(dec(l.taxable)), ZERO);
  if (!assVal.equals(dec(src.totals.taxable))) problem('totals', 'Line taxable values do not add up to the document total; reopen the document.');

  const payload: Record<string, unknown> = {
    Version: EINVOICE_SCHEMA_VERSION,
    TranDtls: { TaxSch: 'GST', SupTyp: eInvoiceSupplyType(b.treatment, withIgst), RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: src.type === 'invoice' ? 'INV' : 'CRN', No: src.number, Dt: eInvoiceDate(src.date) },
    SellerDtls: {
      Gstin: s.gstin ?? '',
      LglNm: s.legalName.slice(0, 100),
      TrdNm: text(s.tradeName, 100),
      Addr1: s.address.line1?.slice(0, 100) ?? '',
      Addr2: text(s.address.line2, 100),
      Loc: s.address.city?.slice(0, 50) ?? '',
      Pin: s.address.postalCode && PIN_RE.test(s.address.postalCode) ? num(s.address.postalCode) : num('0'),
      Stcd: s.stateCode ?? '',
      Ph: phoneOf(s.phone),
      Em: emailOf(s.email),
    },
    BuyerDtls: {
      Gstin: exportSupply ? 'URP' : (b.gstin ?? ''),
      LglNm: b.legalName.slice(0, 100),
      TrdNm: text(b.tradeName, 100),
      Pos: exportSupply ? FOREIGN_STATE_CODE : b.placeOfSupply,
      Addr1: a?.line1?.slice(0, 100) ?? '',
      Addr2: text(a?.line2, 100),
      Loc: a?.city?.slice(0, 100) ?? '',
      Pin: exportSupply ? num('999999') : a?.postalCode && PIN_RE.test(a.postalCode) ? num(a.postalCode) : num('0'),
      Stcd: buyerState,
      Ph: phoneOf(b.phone),
      Em: emailOf(b.email),
    },
    ItemList: items,
    ValDtls: {
      AssVal: amt(src.totals.taxable),
      CgstVal: amt(src.totals.cgst),
      SgstVal: amt(src.totals.sgst),
      IgstVal: amt(src.totals.igst),
      CesVal: amt('0'),
      StCesVal: amt('0'),
      Discount: amt('0'),
      OthChrg: amt('0'),
      RndOffAmt: amt(src.totals.roundOff),
      TotInvVal: amt(src.totals.total),
    },
    ...(src.original ? { RefDtls: { PrecDocDtls: [{ InvNo: src.original.number, InvDt: eInvoiceDate(src.original.date) }] } } : {}),
  };
  return { payload, problems };
}

/** Why a document cannot have an e-invoice record (empty: it can). */
export function eInvoiceReasons(settings: Pick<OrgSettings, 'eInvoicingEnabled' | 'gstRegistered'>, doc: { status: string; approved: boolean; gstTreatment: GstTreatment }): string[] {
  const reasons: string[] = [];
  if (!settings.eInvoicingEnabled) reasons.push('e-Invoicing is turned off in Settings → Organisation.');
  if (!settings.gstRegistered) reasons.push('The organisation is not registered under GST.');
  if (doc.status === 'draft') reasons.push('Approve the document first.');
  else if (doc.status === 'void') reasons.push('The document is void.');
  else if (!doc.approved) reasons.push('Only approved documents are reported on the IRP.');
  if (!EINVOICE_TREATMENTS.has(doc.gstTreatment)) reasons.push('e-Invoices are for supplies to registered businesses, SEZ units and exports. This customer is unregistered (B2C).');
  return reasons;
}
