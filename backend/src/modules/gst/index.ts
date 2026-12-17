/**
 * Module 8 — GST and tax (public interface). Sales, Purchases and Expenses
 * calculate tax only through calculateTaxDocument and validate GST identifiers
 * through the schemas exported here.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { GstController } from './controllers/gst.controller.js';
import { registerGstRoutes } from './routes/gst.routes.js';
import { taxRateService } from './services/tax-rate.service.js';

export { calculateTaxDocument, supplyTypeOf, TaxCalculationError, type TaxDocumentResult, type TaxLineInput, type SupplyType } from './domain/tax-calculator.js';
export { gstinProblem, isValidGstin, isPlaceOfSupply, stateCodeOfGstin, panOfGstin, GST_STATES, FOREIGN_STATE_CODE } from './domain/gst-identifiers.js';
export { GstinSchema, PanSchema, PlaceOfSupplySchema } from './validators/gst.schema.js';
export { gstTreatmentProblems, defaultStateCode, supplierMayChargeGst, type PartyGstFields } from './domain/gst-treatment.js';
export { taxRateService, TaxRateService } from './services/tax-rate.service.js';

export function registerGstModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerGstRoutes(api, new GstController(taxRateService), deps.events);
}
