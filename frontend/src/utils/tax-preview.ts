import { Decimal, dec } from './money';

/**
 * Line and document totals as a PREVIEW while a document is being edited.
 * This is a line-for-line port of the backend's calculator
 * (backend/src/modules/gst/domain/tax-calculator.ts) so the preview matches the
 * saved document; the backend still recomputes and its figures are final.
 */
export type SupplyType = 'intra_state' | 'inter_state';

export interface PreviewLineInput {
  quantity: string;
  rate: string;
  discount?: { type: 'percent' | 'amount'; value: string } | null;
  /** GST rate in percent, e.g. "18"; null when the line carries no GST. */
  taxRatePercent: string | null;
}

export interface PreviewLine {
  gross: string;
  discount: string;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  tax: string;
  total: string;
  /** Why the line cannot be computed yet (incomplete input or a rule the backend would also refuse). */
  problem?: string;
}

export interface PreviewDocument {
  lines: PreviewLine[];
  subTotal: string;
  discountTotal: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  taxTotal: string;
  roundOff: string;
  total: string;
  complete: boolean;
}

const HUNDRED = new Decimal(100);
const ZERO = new Decimal(0);
const round2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const s = (d: Decimal) => d.toFixed(2);
const isNumber = (v: string) => /^-?\d+(\.\d+)?$/.test(v.trim());

export function supplyTypeOf(supplierStateCode: string | null | undefined, placeOfSupply: string | null | undefined): SupplyType {
  return supplierStateCode && supplierStateCode === placeOfSupply ? 'intra_state' : 'inter_state';
}

function emptyLine(problem: string): PreviewLine {
  return { gross: '0.00', discount: '0.00', taxable: '0.00', cgst: '0.00', sgst: '0.00', igst: '0.00', tax: '0.00', total: '0.00', problem };
}

export function previewLine(line: PreviewLineInput, supply: SupplyType, taxInclusive: boolean): PreviewLine {
  if (!isNumber(line.quantity) || !isNumber(line.rate)) return emptyLine('Enter a quantity and a rate.');
  const quantity = dec(line.quantity);
  const rate = dec(line.rate);
  if (quantity.lte(0)) return emptyLine('Quantity must be greater than zero.');
  if (rate.isNegative()) return emptyLine('Rate must not be negative.');
  const taxPercent = line.taxRatePercent === null ? ZERO : dec(line.taxRatePercent);
  const gross = round2(quantity.times(rate));
  let discount = ZERO;
  if (line.discount && line.discount.value.trim() !== '') {
    if (!isNumber(line.discount.value)) return emptyLine('Enter the discount as a number.');
    const value = dec(line.discount.value);
    if (value.isNegative()) return emptyLine('Discount must not be negative.');
    if (line.discount.type === 'percent') {
      if (value.gt(100)) return emptyLine('Discount percentage cannot exceed 100.');
      discount = round2(gross.times(value).dividedBy(HUNDRED));
    } else {
      discount = round2(value);
    }
    if (discount.gt(gross)) return emptyLine('Discount cannot exceed the line amount.');
  }
  const afterDiscount = gross.minus(discount);
  let taxable: Decimal;
  let cgst = ZERO;
  let sgst = ZERO;
  let igst = ZERO;
  if (taxInclusive) {
    const estimate = round2(afterDiscount.times(HUNDRED).dividedBy(HUNDRED.plus(taxPercent)));
    if (supply === 'intra_state') {
      cgst = round2(estimate.times(taxPercent).dividedBy(200));
      sgst = cgst;
    } else {
      igst = round2(estimate.times(taxPercent).dividedBy(HUNDRED));
    }
    taxable = afterDiscount.minus(cgst).minus(sgst).minus(igst);
  } else {
    taxable = afterDiscount;
    if (supply === 'intra_state') {
      cgst = round2(taxable.times(taxPercent).dividedBy(200));
      sgst = cgst;
    } else {
      igst = round2(taxable.times(taxPercent).dividedBy(HUNDRED));
    }
  }
  const tax = cgst.plus(sgst).plus(igst);
  return { gross: s(gross), discount: s(discount), taxable: s(taxable), cgst: s(cgst), sgst: s(sgst), igst: s(igst), tax: s(tax), total: s(taxable.plus(tax)) };
}

export function previewDocument(lines: readonly PreviewLineInput[], options: { supplyType: SupplyType; taxInclusive?: boolean; roundTotalToRupee?: boolean }): PreviewDocument {
  const computed = lines.map((l) => previewLine(l, options.supplyType, options.taxInclusive === true));
  const add = (k: keyof Omit<PreviewLine, 'problem'>) => computed.reduce<Decimal>((acc, l) => acc.plus(l[k]), ZERO);
  const exactTotal = add('total');
  const total = options.roundTotalToRupee ? exactTotal.toDecimalPlaces(0, Decimal.ROUND_HALF_UP) : exactTotal;
  return {
    lines: computed,
    subTotal: s(add('gross')),
    discountTotal: s(add('discount')),
    taxableTotal: s(add('taxable')),
    cgstTotal: s(add('cgst')),
    sgstTotal: s(add('sgst')),
    igstTotal: s(add('igst')),
    taxTotal: s(add('tax')),
    roundOff: s(total.minus(exactTotal)),
    total: s(total),
    complete: computed.length > 0 && computed.every((l) => !l.problem),
  };
}
