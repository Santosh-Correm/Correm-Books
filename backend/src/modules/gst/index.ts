/**
 * Module 8 — GST and tax (public interface). Sales, Purchases and Expenses
 * calculate tax only through calculateTaxDocument and validate GST identifiers
 * through the schemas exported here. GST returns (GSTR-1, GSTR-3B) are
 * prepared from approved documents; filing and IRN records are entered by the
 * user after acting on the government portals (no portal connection).
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { EInvoiceController } from './controllers/e-invoice.controller.js';
import { GstController } from './controllers/gst.controller.js';
import { GstReturnController } from './controllers/gst-return.controller.js';
import { registerGstReturnRoutes } from './routes/gst-return.routes.js';
import { registerGstRoutes } from './routes/gst.routes.js';
import { eInvoiceService } from './services/e-invoice.service.js';
import { gstReturnService } from './services/gst-return.service.js';
import { taxRateService } from './services/tax-rate.service.js';

export { calculateTaxDocument, supplyTypeOf, TaxCalculationError, type TaxDocumentResult, type TaxLineInput, type SupplyType } from './domain/tax-calculator.js';
export { gstinProblem, isValidGstin, isPlaceOfSupply, stateCodeOfGstin, panOfGstin, GST_STATES, FOREIGN_STATE_CODE } from './domain/gst-identifiers.js';
export { GstinSchema, PanSchema, PlaceOfSupplySchema } from './validators/gst.schema.js';
export { gstTreatmentProblems, defaultStateCode, supplierMayChargeGst, type PartyGstFields } from './domain/gst-treatment.js';
export { taxRateService, TaxRateService } from './services/tax-rate.service.js';
/** Sales calls this before approving or voiding an invoice or credit note (filed GSTR-1 period, active IRN). */
export { assertGstAllowsDocumentChange } from './services/document-guard.js';

export function registerGstModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerGstRoutes(api, new GstController(taxRateService), deps.events);
  registerGstReturnRoutes(api, new GstReturnController(gstReturnService), new EInvoiceController(eInvoiceService), deps.events);
}
