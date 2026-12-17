import { businessRule } from '../../../common/errors/app-error.js';
import type { TxContext } from '../../../common/http/context.js';
import { dec, toAmountString } from '../../../common/money/money.js';
import { FOREIGN_STATE_CODE, supplierMayChargeGst, supplyTypeOf } from '../../gst/index.js';
import { settingsService } from '../../settings/index.js';
import { computeDocumentLines, type DocumentLineInput } from '../../shared/document-lines.js';
import type { VendorFull } from '../../vendors/index.js';

/**
 * The tax side shared by every purchase document (bill, vendor credit): source
 * of supply, reverse charge, intra/inter-state and line amounts computed on the
 * server. A reverse-charge document's total excludes the tax.
 */
export async function computePurchaseDocument(
  ctx: TxContext,
  vendor: VendorFull,
  input: { sourceOfSupply?: string | undefined; reverseCharge?: boolean | undefined; taxInclusive?: boolean | undefined; lines: readonly DocumentLineInput[] },
) {
  const settings = await settingsService.get(ctx.db, ctx.organisationId);
  const sourceOfSupply = input.sourceOfSupply ?? vendor.sourceOfSupply;
  if (!sourceOfSupply) throw businessRule('source_of_supply_required', "Set the vendor's source of supply (the state the goods or services come from).");
  const reverseCharge = input.reverseCharge ?? false;
  const taxInclusive = input.taxInclusive ?? false;
  if (reverseCharge && !settings.gstRegistered) {
    throw businessRule('reverse_charge_requires_registration', 'Reverse charge applies to GST-registered recipients. Turn on GST registration in Settings first.');
  }
  if (reverseCharge && taxInclusive) throw businessRule('reverse_charge_tax_inclusive', 'Reverse-charge documents are entered at the price before tax.');
  const gstAllowed = reverseCharge || supplierMayChargeGst(vendor.gstTreatment);
  if (gstAllowed && !settings.stateCode) throw businessRule('organisation_state_required', "Set your business state in Settings; it decides whether CGST/SGST or IGST applies.");
  const supplyType = vendor.gstTreatment === 'overseas' || sourceOfSupply === FOREIGN_STATE_CODE ? 'inter_state' : supplyTypeOf(sourceOfSupply, settings.stateCode);
  const computed = await computeDocumentLines(ctx, input.lines, {
    use: 'purchase',
    supplyType,
    taxInclusive,
    roundTotalToRupee: settings.roundOffTotals && !reverseCharge,
    gstAllowed,
  });
  const t = computed.totals;
  const total = reverseCharge ? toAmountString(dec(t.taxableTotal).plus(dec(t.roundOff))) : t.total;
  return {
    settings,
    header: {
      sourceOfSupply,
      supplyType,
      gstTreatment: vendor.gstTreatment,
      vendorGstin: vendor.gstin,
      reverseCharge,
      taxInclusive,
      subTotal: t.subTotal,
      discountTotal: t.discountTotal,
      taxableTotal: t.taxableTotal,
      cgstTotal: t.cgstTotal,
      sgstTotal: t.sgstTotal,
      igstTotal: t.igstTotal,
      taxTotal: t.taxTotal,
      roundOff: t.roundOff,
      total,
    },
    lineRows: (organisationId: number) => computed.lines.map(({ taxKind: _k, ...l }) => ({ ...l, organisationId })),
  };
}
