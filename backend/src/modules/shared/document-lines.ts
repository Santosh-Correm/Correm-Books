import { businessRule } from '../../common/errors/app-error.js';
import type { Decimal } from '../../common/money/money.js';
import { ZERO, dec, toAmountString } from '../../common/money/money.js';
import type { TxContext } from '../../common/http/context.js';
import { plain, plainOrNull } from '../../common/utils/db-values.js';
import { OptionalText, Percent, Quantity, UnitRate } from '../../common/validation/fields.js';
import type { DiscountType, TaxKind } from '../../generated/tenant/client.js';
import { z } from '../../openapi/zod.js';
import { accountService } from '../accounting/index.js';
import { calculateTaxDocument, taxRateService, TaxCalculationError, type SupplyType, type TaxDocumentResult } from '../gst/index.js';
import { itemService } from '../inventory/index.js';

/**
 * Shared domain service for the lines of GST documents (invoices, bills, and
 * later credit notes, vendor credits, estimates and orders). It owns no
 * tables: it resolves item defaults, validates accounts and tax rates through
 * their modules' public services, and computes amounts with the GST module's
 * calculator — so sales and purchases use one and the same rules.
 */

export const DocumentLineBody = z
  .object({
    itemId: z.uuid().optional().nullable(),
    description: OptionalText(2000),
    hsnSac: z.string().trim().regex(/^[0-9]{4}([0-9]{2}){0,2}$/, 'HSN/SAC must be 4, 6 or 8 digits.').optional().nullable(),
    quantity: Quantity,
    unit: z.string().trim().max(20).optional().nullable(),
    rate: UnitRate.optional().openapi({ description: "Unit price; defaults to the item's price" }),
    discountType: z.enum(['percent', 'amount']).optional().nullable(),
    discountValue: z.string().regex(/^(0|[1-9]\d{0,14})(\.\d{1,4})?$/).optional().nullable(),
    taxRateId: z.uuid().optional().nullable().openapi({ description: "Defaults to the item's tax rate; null = no GST on the line" }),
    accountId: z.uuid().optional().nullable().openapi({ description: 'Income (sales) or expense/asset (purchases) account; defaults from the item' }),
  })
  .strict();
export type DocumentLineInput = z.output<typeof DocumentLineBody>;
export { Percent };

export interface ComputedLine {
  lineNumber: number;
  itemId: string | null;
  description: string;
  hsnSac: string | null;
  quantity: string;
  unit: string | null;
  rate: string;
  discountType: DiscountType | null;
  discountValue: string | null;
  taxRateId: string | null;
  taxRatePercent: string | null;
  taxKind: TaxKind | null;
  accountId: string;
  grossAmount: string;
  discountAmount: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  totalAmount: string;
}

export interface ComputedDocument {
  lines: ComputedLine[];
  totals: Omit<TaxDocumentResult, 'lines'>;
}

export async function computeDocumentLines(
  ctx: TxContext,
  inputs: readonly DocumentLineInput[],
  options: { use: 'sale' | 'purchase'; supplyType: SupplyType; taxInclusive: boolean; roundTotalToRupee: boolean; gstAllowed: boolean },
): Promise<ComputedDocument> {
  const items = await itemService.resolveForDocument(
    ctx,
    inputs.map((l) => l.itemId).filter((x): x is string => typeof x === 'string'),
    options.use,
  );

  const prepared = inputs.map((line, i) => {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    const rate = line.rate ?? (item ? plainOrNull(options.use === 'sale' ? item.sellingPrice : item.purchasePrice) : null);
    if (rate === null) throw businessRule('rate_required', `Line ${String(i + 1)}: enter a rate (the item has no default price).`, { line: i + 1 });
    const description = line.description ?? item?.name ?? null;
    if (!description) throw businessRule('description_required', `Line ${String(i + 1)}: choose an item or enter a description.`, { line: i + 1 });
    const accountId = line.accountId ?? (item ? (options.use === 'sale' ? item.salesAccountId : item.purchaseAccountId) : null);
    const taxRateId = line.taxRateId === undefined ? (item?.taxRateId ?? null) : line.taxRateId;
    if ((line.discountType == null) !== (line.discountValue == null)) {
      throw businessRule('discount_incomplete', `Line ${String(i + 1)}: give both discountType and discountValue, or neither.`, { line: i + 1 });
    }
    return { line, item, rate, description, accountId, taxRateId };
  });

  // Accounts: explicit or item default, otherwise the organisation's default sales / general expense account.
  const fallback = await accountService.bySystemKey(ctx.db, ctx.organisationId, options.use === 'sale' ? 'sales' : 'general_expense');
  for (const [i, p] of prepared.entries()) {
    p.accountId ??= fallback.id;
    await accountService.requireUsable(ctx.db, ctx.organisationId, p.accountId, options.use === 'sale' ? 'income' : 'expense_or_asset', `Line ${String(i + 1)}`);
  }

  const rates = await taxRateService.resolveForDocument(
    ctx.db,
    ctx.organisationId,
    prepared.map((p) => p.taxRateId).filter((x): x is string => x !== null),
  );
  const taxPercents = prepared.map((p) => {
    if (p.taxRateId === null) return { percent: null, kind: null };
    const t = rates.get(p.taxRateId);
    if (!t) throw new Error('tax rate vanished');
    const percent = t.kind === 'gst' ? plain(t.ratePercent) : '0';
    return { percent, kind: t.kind };
  });
  if (!options.gstAllowed && taxPercents.some((t) => t.percent !== null && dec(t.percent).gt(0))) {
    throw businessRule(
      'gst_not_applicable',
      options.use === 'sale'
        ? 'This business is not registered for regular GST, so it cannot charge GST on sales. Remove the GST rates or update the GST registration in Settings.'
        : 'This supplier cannot charge GST (unregistered, composition or overseas). Remove the GST rates, or use reverse charge where it applies.',
    );
  }

  let result: TaxDocumentResult;
  try {
    result = calculateTaxDocument(
      prepared.map((p, i) => ({
        quantity: p.line.quantity,
        rate: p.rate,
        discount: p.line.discountType && p.line.discountValue ? { type: p.line.discountType, value: p.line.discountValue } : null,
        taxRatePercent: taxPercents[i]?.percent ?? null,
      })),
      { supplyType: options.supplyType, taxInclusive: options.taxInclusive, roundTotalToRupee: options.roundTotalToRupee },
    );
  } catch (err) {
    if (err instanceof TaxCalculationError) throw businessRule('line_invalid', `Line ${String(err.lineIndex + 1)}: ${err.message}`, { line: err.lineIndex + 1 });
    throw err;
  }

  const { lines: amounts, ...totals } = result;
  return {
    totals,
    lines: prepared.map((p, i) => {
      const a = amounts[i];
      if (!a) throw new Error('line amounts missing');
      return {
        lineNumber: i + 1,
        itemId: p.item?.id ?? null,
        description: p.description,
        hsnSac: p.line.hsnSac ?? p.item?.hsnSac ?? null,
        quantity: p.line.quantity,
        unit: p.line.unit ?? p.item?.unit ?? null,
        rate: p.rate,
        discountType: p.line.discountType ?? null,
        discountValue: p.line.discountValue ?? null,
        taxRateId: p.taxRateId,
        taxRatePercent: taxPercents[i]?.percent ?? null,
        taxKind: taxPercents[i]?.kind ?? null,
        accountId: p.accountId ?? fallback.id,
        grossAmount: a.gross,
        discountAmount: a.discount,
        taxableAmount: a.taxable,
        cgstAmount: a.cgst,
        sgstAmount: a.sgst,
        igstAmount: a.igst,
        totalAmount: a.total,
      };
    }),
  };
}

/** Sums amounts per account (journal lines are posted per account, not per document line). */
export function totalsByAccount<T extends { accountId: string }>(lines: readonly T[], pick: (l: T) => string): Map<string, string> {
  const acc = new Map<string, Decimal>();
  for (const l of lines) acc.set(l.accountId, (acc.get(l.accountId) ?? ZERO).plus(dec(pick(l))));
  return new Map([...acc].map(([k, v]) => [k, toAmountString(v)]));
}
