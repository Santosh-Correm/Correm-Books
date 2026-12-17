import { Decimal, ZERO, dec, roundTo, toAmountString } from '../../../common/money/money.js';

/**
 * Line and document totals for GST documents (invoices, credit notes, bills,
 * vendor credits, expenses). Pure: all amounts are decimal strings, nothing
 * here touches floating point.
 *
 * Rules (documented in docs/decisions/DECISION_LOG.md):
 * - taxable value per line = quantity × rate − line discount, rounded to paise;
 * - intra-state supply (supplier state = place of supply): CGST and SGST at half
 *   the rate each, each rounded to paise, so the two are always equal;
 * - inter-state supply, exports and SEZ: IGST at the full rate;
 * - tax-inclusive prices: the entered amount is the gross; the taxable value is
 *   derived from it and absorbs the rounding, so taxable + tax = gross exactly;
 * - optional rounding of the document total to the nearest rupee, with the
 *   difference shown as a separate round-off amount.
 */

export type SupplyType = 'intra_state' | 'inter_state';

export interface TaxLineInput {
  quantity: string;
  rate: string;
  /** Line discount: a percentage of quantity × rate, or a fixed amount. */
  discount?: { type: 'percent' | 'amount'; value: string } | null;
  /** GST rate in percent, e.g. "18"; null when the line carries no GST. */
  taxRatePercent: string | null;
}

export interface TaxLineResult {
  gross: string;
  discount: string;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  tax: string;
  total: string;
}

export interface TaxDocumentResult {
  lines: TaxLineResult[];
  subTotal: string;
  discountTotal: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  taxTotal: string;
  roundOff: string;
  total: string;
}

export class TaxCalculationError extends Error {
  constructor(
    message: string,
    readonly lineIndex: number,
  ) {
    super(message);
    this.name = 'TaxCalculationError';
  }
}

const HUNDRED = new Decimal(100);

/** The supply is intra-state when the supplier is in the same state as the place of supply. */
export function supplyTypeOf(supplierStateCode: string | null, placeOfSupply: string | null): SupplyType {
  return supplierStateCode !== null && supplierStateCode === placeOfSupply ? 'intra_state' : 'inter_state';
}

function computeLine(line: TaxLineInput, index: number, supply: SupplyType, taxInclusive: boolean): Record<keyof TaxLineResult, Decimal> {
  const quantity = dec(line.quantity);
  const rate = dec(line.rate);
  if (quantity.lte(0)) throw new TaxCalculationError('Quantity must be greater than zero.', index);
  if (rate.isNegative()) throw new TaxCalculationError('Rate must not be negative.', index);
  const taxPercent = line.taxRatePercent === null ? ZERO : dec(line.taxRatePercent);
  if (taxPercent.isNegative() || taxPercent.gt(100)) throw new TaxCalculationError('Tax rate must be between 0 and 100 percent.', index);

  const gross = roundTo(quantity.times(rate));
  let discount = ZERO;
  if (line.discount) {
    const value = dec(line.discount.value);
    if (value.isNegative()) throw new TaxCalculationError('Discount must not be negative.', index);
    if (line.discount.type === 'percent') {
      if (value.gt(100)) throw new TaxCalculationError('Discount percentage cannot exceed 100.', index);
      discount = roundTo(gross.times(value).dividedBy(HUNDRED));
    } else {
      discount = roundTo(value);
    }
    if (discount.gt(gross)) throw new TaxCalculationError('Discount cannot exceed the line amount.', index);
  }
  const afterDiscount = gross.minus(discount);

  let taxable: Decimal;
  let cgst = ZERO;
  let sgst = ZERO;
  let igst = ZERO;
  if (taxInclusive) {
    const estimate = roundTo(afterDiscount.times(HUNDRED).dividedBy(HUNDRED.plus(taxPercent)));
    if (supply === 'intra_state') {
      cgst = roundTo(estimate.times(taxPercent).dividedBy(200));
      sgst = cgst;
    } else {
      igst = roundTo(estimate.times(taxPercent).dividedBy(HUNDRED));
    }
    taxable = afterDiscount.minus(cgst).minus(sgst).minus(igst);
  } else {
    taxable = afterDiscount;
    if (supply === 'intra_state') {
      cgst = roundTo(taxable.times(taxPercent).dividedBy(200));
      sgst = cgst;
    } else {
      igst = roundTo(taxable.times(taxPercent).dividedBy(HUNDRED));
    }
  }
  const tax = cgst.plus(sgst).plus(igst);
  return { gross, discount, taxable, cgst, sgst, igst, tax, total: taxable.plus(tax) };
}

export function calculateTaxDocument(
  lines: readonly TaxLineInput[],
  options: { supplyType: SupplyType; taxInclusive?: boolean; roundTotalToRupee?: boolean },
): TaxDocumentResult {
  if (lines.length === 0) throw new TaxCalculationError('A document needs at least one line.', -1);
  const computed = lines.map((l, i) => computeLine(l, i, options.supplyType, options.taxInclusive === true));
  const add = (k: keyof TaxLineResult) => computed.reduce<Decimal>((acc, l) => acc.plus(l[k]), ZERO);
  const exactTotal = add('total');
  const total = options.roundTotalToRupee ? exactTotal.toDecimalPlaces(0, Decimal.ROUND_HALF_UP) : exactTotal;
  const s = (d: Decimal) => toAmountString(d);
  return {
    lines: computed.map((l) => ({
      gross: s(l.gross),
      discount: s(l.discount),
      taxable: s(l.taxable),
      cgst: s(l.cgst),
      sgst: s(l.sgst),
      igst: s(l.igst),
      tax: s(l.tax),
      total: s(l.total),
    })),
    subTotal: s(add('gross')),
    discountTotal: s(add('discount')),
    taxableTotal: s(add('taxable')),
    cgstTotal: s(add('cgst')),
    sgstTotal: s(add('sgst')),
    igstTotal: s(add('igst')),
    taxTotal: s(add('tax')),
    roundOff: s(total.minus(exactTotal)),
    total: s(total),
  };
}
