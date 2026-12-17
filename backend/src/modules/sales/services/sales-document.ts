import { businessRule } from '../../../common/errors/app-error.js';
import type { TxContext } from '../../../common/http/context.js';
import type { CustomerFull } from '../../customers/index.js';
import { FOREIGN_STATE_CODE, supplyTypeOf } from '../../gst/index.js';
import { settingsService } from '../../settings/index.js';
import { computeDocumentLines, type DocumentLineInput } from '../../shared/document-lines.js';

/**
 * The tax side shared by every sales document (invoice, credit note): place of
 * supply, intra/inter-state, and line amounts computed on the server. One
 * implementation, so a credit note is always taxed like the invoice it corrects.
 */
export async function computeSalesDocument(
  ctx: TxContext,
  customer: CustomerFull,
  input: { placeOfSupply?: string | undefined; taxInclusive?: boolean | undefined; lines: readonly DocumentLineInput[] },
) {
  const settings = await settingsService.get(ctx.db, ctx.organisationId);
  const placeOfSupply = input.placeOfSupply ?? customer.placeOfSupply ?? settings.stateCode;
  if (!placeOfSupply) throw businessRule('place_of_supply_required', "Set the customer's place of supply (or your business state in Settings).");
  const exportOrSez = customer.gstTreatment === 'overseas' || customer.gstTreatment === 'special_economic_zone' || placeOfSupply === FOREIGN_STATE_CODE;
  const supplyType = exportOrSez ? 'inter_state' : supplyTypeOf(settings.stateCode, placeOfSupply);
  const taxInclusive = input.taxInclusive ?? settings.pricesIncludeTax;
  const computed = await computeDocumentLines(ctx, input.lines, {
    use: 'sale',
    supplyType,
    taxInclusive,
    roundTotalToRupee: settings.roundOffTotals,
    gstAllowed: settings.gstRegistered && !settings.compositionScheme,
  });
  const t = computed.totals;
  return {
    settings,
    computed,
    header: {
      placeOfSupply,
      supplyType,
      gstTreatment: customer.gstTreatment,
      customerGstin: customer.gstin,
      taxInclusive,
      subTotal: t.subTotal,
      discountTotal: t.discountTotal,
      taxableTotal: t.taxableTotal,
      cgstTotal: t.cgstTotal,
      sgstTotal: t.sgstTotal,
      igstTotal: t.igstTotal,
      taxTotal: t.taxTotal,
      roundOff: t.roundOff,
      total: t.total,
    },
    lineRows: (organisationId: number) => computed.lines.map(({ taxKind: _k, ...l }) => ({ ...l, organisationId })),
  };
}
