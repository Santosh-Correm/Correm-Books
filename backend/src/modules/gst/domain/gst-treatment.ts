import type { GstTreatment } from '../../../generated/tenant/client.js';
import { FOREIGN_STATE_CODE, panOfGstin, stateCodeOfGstin } from './gst-identifiers.js';

/** Treatments whose party must have a GSTIN, and those that must not. */
const NEEDS_GSTIN: ReadonlySet<GstTreatment> = new Set(['registered_business', 'registered_composition', 'special_economic_zone', 'deemed_export']);
const NO_GSTIN: ReadonlySet<GstTreatment> = new Set(['unregistered_business', 'consumer', 'overseas']);

export interface PartyGstFields {
  gstTreatment: GstTreatment;
  gstin: string | null;
  pan: string | null;
  /** Customer's place of supply or vendor's source of supply. */
  stateCode: string | null;
}

/** Checks the GST fields of a customer or vendor against each other. Returns problems (empty = consistent). */
export function gstTreatmentProblems(p: PartyGstFields): { field: string; message: string }[] {
  const problems: { field: string; message: string }[] = [];
  if (NEEDS_GSTIN.has(p.gstTreatment) && !p.gstin) problems.push({ field: 'gstin', message: 'A GSTIN is required for this GST treatment.' });
  if (NO_GSTIN.has(p.gstTreatment) && p.gstin) problems.push({ field: 'gstin', message: 'This GST treatment does not take a GSTIN.' });
  if (p.gstin) {
    if (p.pan && p.pan !== panOfGstin(p.gstin)) problems.push({ field: 'pan', message: 'The PAN must match the PAN inside the GSTIN.' });
    if (p.stateCode && p.gstTreatment !== 'special_economic_zone' && p.stateCode !== stateCodeOfGstin(p.gstin)) {
      problems.push({ field: 'state', message: 'The state must match the state code of the GSTIN.' });
    }
  }
  if (p.gstTreatment === 'overseas' && p.stateCode && p.stateCode !== FOREIGN_STATE_CODE) {
    problems.push({ field: 'state', message: `Overseas parties use state code ${FOREIGN_STATE_CODE} (other countries).` });
  }
  return problems;
}

/** State to use when none is given: the GSTIN's state, or "other countries" for overseas parties. */
export function defaultStateCode(p: Pick<PartyGstFields, 'gstTreatment' | 'gstin'>): string | null {
  if (p.gstTreatment === 'overseas') return FOREIGN_STATE_CODE;
  return p.gstin ? stateCodeOfGstin(p.gstin) : null;
}

/**
 * Suppliers that may charge GST on their own invoice. Composition dealers may
 * not collect tax (CGST Act s.10(4)); unregistered parties and consumers have no
 * GSTIN; overseas suppliers do not charge Indian GST (imports of services are
 * taxed under reverse charge instead).
 */
const SUPPLIER_MAY_CHARGE_GST: ReadonlySet<GstTreatment> = new Set(['registered_business', 'special_economic_zone', 'deemed_export']);

export function supplierMayChargeGst(treatment: GstTreatment): boolean {
  return SUPPLIER_MAY_CHARGE_GST.has(treatment);
}
