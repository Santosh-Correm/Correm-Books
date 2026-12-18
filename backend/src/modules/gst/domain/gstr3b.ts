import { ZERO, dec, toAmountString, type Decimal } from '../../../common/money/money.js';
import type { GstTreatment, SupplyType, TaxKind } from '../../../generated/tenant/client.js';
import { lineCategory, TaxAcc, type ReturnDocument, type ReturnWarning, type TaxAmounts } from './gstr1.js';

/**
 * GSTR-3B (summary return) prepared from approved documents of the period:
 * outward supplies (3.1, 3.2) from invoices and credit notes, input tax credit
 * (4) from bills, vendor credits and expenses, and exempt / nil-rated /
 * non-GST inward supplies (5). The tax payable summary is informational: the
 * GST portal applies the order of set-off and takes the payment.
 */

export interface PurchaseLine {
  kind: TaxKind | null;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
}

export interface PurchaseDocument {
  type: 'bill' | 'vendor_credit' | 'expense';
  id: string;
  number: string;
  date: string;
  /** The vendor's GST treatment (null: an expense without a vendor). */
  vendorTreatment: GstTreatment | null;
  reverseCharge: boolean;
  supplyType: SupplyType;
  lines: PurchaseLine[];
}

/** Net movement of a GST ledger account in the period, per component. */
export interface TaxLedgerMovement {
  systemKey: string;
  component: string | null;
  debit: string;
  credit: string;
}

export interface Gstr3bRow extends TaxAmounts { key: string; label: string }
export interface ItcRow { key: string; label: string; igst: string; cgst: string; sgst: string; cess: string; modelled: boolean }
export interface InterStateRow { placeOfSupply: string; taxable: string; igst: string }
export interface ExemptInwardRow { key: string; label: string; interState: string; intraState: string }
export interface TaxPayableRow { head: 'igst' | 'cgst' | 'sgst' | 'cess'; payableOtherThanReverseCharge: string; inputTaxCredit: string; netAfterCredit: string; payableReverseCharge: string }
export interface ReconciliationRow { key: string; label: string; fromReturn: string; fromLedger: string; difference: string; matches: boolean }

export interface Gstr3bData {
  outward: Gstr3bRow[];
  interState: { unregistered: InterStateRow[]; composition: InterStateRow[]; uinHolders: InterStateRow[] };
  itc: { available: ItcRow[]; reversed: ItcRow[]; net: Omit<ItcRow, 'key' | 'label' | 'modelled'>; ineligible: ItcRow[] };
  exemptInward: ExemptInwardRow[];
  taxPayable: TaxPayableRow[];
  reconciliation: ReconciliationRow[];
  reconciled: boolean;
  itcClaimable: boolean;
  warnings: ReturnWarning[];
}

const OUTWARD_LABELS = {
  '3.1a': '(a) Outward taxable supplies (other than zero rated, nil rated and exempted)',
  '3.1b': '(b) Outward taxable supplies (zero rated)',
  '3.1c': '(c) Other outward supplies (nil rated, exempted)',
  '3.1d': '(d) Inward supplies (liable to reverse charge)',
  '3.1e': '(e) Non-GST outward supplies',
} as const;

const ZERO_RATED_TREATMENTS: ReadonlySet<GstTreatment> = new Set(['overseas', 'special_economic_zone']);

type Heads = { igst: Decimal; cgst: Decimal; sgst: Decimal; cess: Decimal };
const zeroHeads = (): Heads => ({ igst: ZERO, cgst: ZERO, sgst: ZERO, cess: ZERO });
const addHeads = (h: Heads, l: { igst: string; cgst: string; sgst: string }, sign: 1 | -1): void => {
  h.igst = h.igst.plus(dec(l.igst).times(sign));
  h.cgst = h.cgst.plus(dec(l.cgst).times(sign));
  h.sgst = h.sgst.plus(dec(l.sgst).times(sign));
};
const outHeads = (h: Heads) => ({ igst: toAmountString(h.igst), cgst: toAmountString(h.cgst), sgst: toAmountString(h.sgst), cess: toAmountString(h.cess) });

export function buildGstr3b(input: {
  invoices: readonly ReturnDocument[];
  creditNotes: readonly ReturnDocument[];
  purchases: readonly PurchaseDocument[];
  ledger: readonly TaxLedgerMovement[];
  /** The organisation claims input tax credit (registered, regular scheme). */
  itcClaimable: boolean;
}): Gstr3bData {
  const warnings: ReturnWarning[] = [];
  const out = { '3.1a': new TaxAcc(), '3.1b': new TaxAcc(), '3.1c': new TaxAcc(), '3.1d': new TaxAcc(), '3.1e': new TaxAcc() };
  const outputTax = new TaxAcc();
  const unregistered = new Map<string, TaxAcc>();
  const composition = new Map<string, TaxAcc>();

  const sales = [...input.invoices.map((d) => ({ d, sign: 1 as const })), ...input.creditNotes.map((d) => ({ d, sign: -1 as const }))];
  for (const { d, sign } of sales) {
    for (const l of d.lines) {
      const cat = lineCategory(l.kind);
      outputTax.add(l, sign);
      if (cat === 'taxable') {
        const zeroRated = ZERO_RATED_TREATMENTS.has(d.gstTreatment);
        out[zeroRated ? '3.1b' : '3.1a'].add(l, sign);
        if (!zeroRated && d.supplyType === 'inter_state') {
          const target = d.gstTreatment === 'unregistered_business' || d.gstTreatment === 'consumer' ? unregistered : d.gstTreatment === 'registered_composition' ? composition : null;
          if (target) target.set(d.placeOfSupply, (target.get(d.placeOfSupply) ?? new TaxAcc()).add(l, sign));
        }
      } else if (cat === 'non_gst') {
        out['3.1e'].add(l, sign);
      } else {
        out['3.1c'].add(l, sign);
      }
    }
  }

  // Inward: reverse charge (3.1 d), ITC (4), exempt / nil / non-GST inward (5).
  const itc = { importGoods: zeroHeads(), importServices: zeroHeads(), reverseCharge: zeroHeads(), isd: zeroHeads(), other: zeroHeads() };
  const rcmTax = zeroHeads();
  const exemptInward = { composition: { inter: ZERO, intra: ZERO }, nonGst: { inter: ZERO, intra: ZERO } };
  for (const p of input.purchases) {
    const sign = p.type === 'vendor_credit' ? -1 : 1;
    const inter = p.supplyType === 'inter_state';
    for (const l of p.lines) {
      if (p.reverseCharge) {
        out['3.1d'].add(l, sign);
        addHeads(rcmTax, l, sign);
      }
      const bucket = p.reverseCharge ? (p.vendorTreatment === 'overseas' ? itc.importServices : itc.reverseCharge) : itc.other;
      addHeads(bucket, l, sign);
      const amount = dec(l.taxable).times(sign);
      const cat = lineCategory(l.kind);
      if (p.vendorTreatment === 'registered_composition' || cat === 'nil_rated' || cat === 'exempt') {
        if (inter) exemptInward.composition.inter = exemptInward.composition.inter.plus(amount);
        else exemptInward.composition.intra = exemptInward.composition.intra.plus(amount);
      } else if (l.kind === 'non_gst') {
        if (inter) exemptInward.nonGst.inter = exemptInward.nonGst.inter.plus(amount);
        else exemptInward.nonGst.intra = exemptInward.nonGst.intra.plus(amount);
      }
    }
  }
  if (!input.itcClaimable) {
    for (const h of Object.values(itc)) Object.assign(h, zeroHeads());
    warnings.push({ code: 'itc_not_claimable', message: 'Input tax credit is shown as nil: the organisation is not registered under the regular GST scheme in Settings, so tax on purchases is booked as part of the cost.' });
  }

  const itcRow = (key: string, label: string, h: Heads, modelled = true): ItcRow => ({ key, label, ...outHeads(h), modelled });
  const available = [
    itcRow('4A1', '(1) Import of goods', itc.importGoods, false),
    itcRow('4A2', '(2) Import of services', itc.importServices),
    itcRow('4A3', '(3) Inward supplies liable to reverse charge (other than 1 & 2 above)', itc.reverseCharge),
    itcRow('4A4', '(4) Inward supplies from ISD', itc.isd, false),
    itcRow('4A5', '(5) All other ITC', itc.other),
  ];
  const netHeads = zeroHeads();
  for (const h of Object.values(itc)) addHeads(netHeads, outHeads(h), 1);
  const reversed = [itcRow('4B1', '(1) As per rules 38, 42 & 43 of CGST Rules and section 17(5)', zeroHeads(), false), itcRow('4B2', '(2) Others', zeroHeads(), false)];
  const ineligible = [itcRow('4D1', '(1) ITC reclaimed which was reversed under Table 4(B)(2) in earlier tax period', zeroHeads(), false), itcRow('4D2', '(2) Ineligible ITC under section 16(4) & ITC restricted due to PoS rules', zeroHeads(), false)];

  // Tax payable (informational): output tax on 3.1 (a) and (b) less ITC, and reverse-charge tax paid in cash.
  const outHeadsTax = zeroHeads();
  addHeads(outHeadsTax, out['3.1a'].out(), 1);
  addHeads(outHeadsTax, out['3.1b'].out(), 1);
  const taxPayable: TaxPayableRow[] = (['igst', 'cgst', 'sgst', 'cess'] as const).map((head) => ({
    head,
    payableOtherThanReverseCharge: toAmountString(outHeadsTax[head]),
    inputTaxCredit: toAmountString(netHeads[head]),
    netAfterCredit: toAmountString(outHeadsTax[head].minus(netHeads[head])),
    payableReverseCharge: toAmountString(rcmTax[head]),
  }));

  // Reconciliation with the GST ledger accounts.
  const ledgerNet = (systemKey: string, component: string | null, side: 'credit' | 'debit') =>
    input.ledger
      .filter((m) => m.systemKey === systemKey && (component === null || m.component === component))
      .reduce((s, m) => s.plus(side === 'credit' ? dec(m.credit).minus(dec(m.debit)) : dec(m.debit).minus(dec(m.credit))), ZERO);
  const reconciliation: ReconciliationRow[] = [];
  const rec = (key: string, label: string, fromReturn: Decimal, fromLedger: Decimal) => {
    const difference = fromLedger.minus(fromReturn);
    reconciliation.push({ key, label, fromReturn: toAmountString(fromReturn), fromLedger: toAmountString(fromLedger), difference: toAmountString(difference), matches: difference.isZero() });
  };
  for (const c of ['igst', 'cgst', 'sgst'] as const) {
    const upper = c.toUpperCase();
    rec(`output_${c}`, `Output ${upper} (invoices less credit notes)`, outputTax[c], ledgerNet(`output_${c}`, null, 'credit'));
  }
  for (const c of ['igst', 'cgst', 'sgst'] as const) {
    const upper = c.toUpperCase();
    rec(`input_${c}`, `Input ${upper} (input tax credit available)`, netHeads[c], ledgerNet(`input_${c}`, null, 'debit'));
  }
  for (const c of ['igst', 'cgst', 'sgst'] as const) {
    const upper = c.toUpperCase();
    rec(`reverse_charge_${c}`, `${upper} payable under reverse charge`, rcmTax[c], ledgerNet('reverse_charge_payable', c, 'credit'));
  }
  const reconciled = reconciliation.every((r) => r.matches);
  if (!reconciled) {
    warnings.push({
      code: 'ledger_difference',
      message: 'The return figures differ from the GST ledger accounts for this period. Look for manual journals on the GST accounts, documents posted before a change to the GST registration settings, or documents with tax on the wrong account.',
    });
  }

  const outRows: Gstr3bRow[] = (Object.keys(OUTWARD_LABELS) as (keyof typeof OUTWARD_LABELS)[]).map((key) => ({ key, label: OUTWARD_LABELS[key], ...out[key].out() }));
  const interRows = (m: Map<string, TaxAcc>): InterStateRow[] =>
    [...m.entries()]
      .map(([placeOfSupply, a]) => ({ placeOfSupply, taxable: toAmountString(a.taxable), igst: toAmountString(a.igst) }))
      .filter((r) => !dec(r.taxable).isZero() || !dec(r.igst).isZero())
      .sort((a, b) => a.placeOfSupply.localeCompare(b.placeOfSupply));

  return {
    outward: outRows,
    interState: { unregistered: interRows(unregistered), composition: interRows(composition), uinHolders: [] },
    itc: { available, reversed, net: outHeads(netHeads), ineligible },
    exemptInward: [
      { key: '5a', label: 'From a supplier under composition scheme, exempt and nil-rated supply', interState: toAmountString(exemptInward.composition.inter), intraState: toAmountString(exemptInward.composition.intra) },
      { key: '5b', label: 'Non-GST supply', interState: toAmountString(exemptInward.nonGst.inter), intraState: toAmountString(exemptInward.nonGst.intra) },
    ],
    taxPayable,
    reconciliation,
    reconciled,
    itcClaimable: input.itcClaimable,
    warnings,
  };
}

/** The figures kept with a GSTR-3B filing record. */
export function gstr3bSnapshot(d: Gstr3bData) {
  return {
    outward: d.outward.map(({ label: _l, ...r }) => r),
    interState: d.interState,
    itc: { available: d.itc.available.map(({ label: _l, modelled: _m, ...r }) => r), net: d.itc.net },
    exemptInward: d.exemptInward.map(({ label: _l, ...r }) => r),
  };
}
