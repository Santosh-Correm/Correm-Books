import { z } from '../../../openapi/zod.js';

const Amount = z.string().openapi({ example: '1800.00' });
const Taxes = { taxable: Amount, igst: Amount, cgst: Amount, sgst: Amount, cess: Amount };
const Totals = z.object({ documents: z.number().int(), value: Amount, ...Taxes });

export const ReturnPeriodDto = z
  .object({
    from: z.string(),
    to: z.string(),
    kind: z.enum(['month', 'quarter']),
    label: z.string(),
    fp: z.string().openapi({ description: 'MMYYYY of the last month of the period, as the GST offline tool writes it' }),
  })
  .openapi('GstReturnPeriod');

export const FilingDto = z
  .object({
    id: z.string(),
    returnType: z.enum(['gstr1', 'gstr3b']),
    periodStart: z.string(),
    periodEnd: z.string(),
    arn: z.string().nullable(),
    filedOn: z.string(),
    notes: z.string().nullable(),
    recordedBy: z.string(),
    recordedAt: z.string(),
    enteredManually: z.literal(true).openapi({ description: 'Always true: the filing was entered by a user, not reported by the GST portal.' }),
    verifiedWithGstPortal: z.literal(false).openapi({ description: 'Always false: CORREM BOOKS is not connected to the GST portal.' }),
  })
  .openapi('GstReturnFiling');

const FilingWithChanges = FilingDto.extend({
  changedSinceFiled: z.boolean().openapi({ description: 'The books now give different figures than when the filing was recorded.' }),
  changedSections: z.array(z.string()),
});

const Warning = z
  .object({
    code: z.string(),
    message: z.string(),
    documentType: z.enum(['invoice', 'credit_note', 'bill', 'vendor_credit', 'expense']).optional(),
    documentId: z.string().optional(),
    documentNumber: z.string().optional(),
  })
  .openapi('GstReturnWarning');

export const GstReturnsOverviewDto = z
  .object({
    financialYear: z.object({ startYear: z.number().int(), label: z.string(), from: z.string(), to: z.string() }),
    frequency: z.enum(['monthly', 'quarterly']),
    registration: z.object({ gstRegistered: z.boolean(), compositionScheme: z.boolean(), gstin: z.string().nullable() }),
    periods: z.array(ReturnPeriodDto.extend({ status: z.enum(['upcoming', 'current', 'ended']), gstr1: z.union([FilingDto, z.null()]), gstr3b: z.union([FilingDto, z.null()]) })),
    note: z.string(),
  })
  .openapi('GstReturnsOverview');

const Common = {
  returnType: z.enum(['gstr1', 'gstr3b']),
  period: ReturnPeriodDto,
  gstin: z.string().nullable(),
  legalName: z.string(),
  warnings: z.array(Warning),
  filing: z.union([FilingWithChanges, z.null()]),
  preparedAt: z.string(),
  note: z.string(),
};

const DocRow = { documentId: z.string(), number: z.string(), date: z.string(), customerName: z.string(), placeOfSupply: z.string(), value: Amount, rate: z.string(), ...Taxes };
const InvoiceType = z.enum(['R', 'SEWP', 'SEWOP', 'DE']);
const HsnRow = z.object({ hsnSac: z.string(), description: z.string(), uqc: z.string(), quantity: z.string(), rate: z.string(), totalValue: Amount, ...Taxes });

export const Gstr1Dto = z
  .object({
    ...Common,
    b2clLimit: Amount.openapi({ description: 'B2CL invoice value limit for this period (₹1,00,000 from 1 August 2024, Notification 12/2024–Central Tax).' }),
    b2clLimitCurrent: Amount,
    b2b: z.object({ rows: z.array(z.object({ ...DocRow, gstin: z.string(), invoiceType: InvoiceType, reverseCharge: z.boolean() })), totals: Totals }),
    b2cl: z.object({ rows: z.array(z.object(DocRow)), totals: Totals }),
    b2cs: z.object({ rows: z.array(z.object({ placeOfSupply: z.string(), supplyType: z.enum(['intra_state', 'inter_state']), rate: z.string(), ...Taxes })), totals: Totals }),
    exp: z.object({ rows: z.array(z.object({ ...DocRow, exportType: z.enum(['WPAY', 'WOPAY']) })), totals: Totals }),
    cdnr: z.object({
      rows: z.array(z.object({ ...DocRow, gstin: z.string(), noteType: z.literal('C'), invoiceType: InvoiceType, originalInvoiceNumber: z.string().nullable(), originalInvoiceDate: z.string().nullable() })),
      totals: Totals,
    }),
    cdnur: z.object({
      rows: z.array(z.object({ ...DocRow, urType: z.enum(['B2CL', 'EXPWP', 'EXPWOP']), noteType: z.literal('C'), originalInvoiceNumber: z.string().nullable(), originalInvoiceDate: z.string().nullable() })),
      totals: Totals,
    }),
    nil: z.object({
      rows: z.array(z.object({ supplyType: z.enum(['INTRB2B', 'INTRAB2B', 'INTRB2C', 'INTRAB2C']), label: z.string(), nilRated: Amount, exempt: Amount, nonGst: Amount })),
      totals: z.object({ nilRated: Amount, exempt: Amount, nonGst: Amount }),
    }),
    hsn: z.object({ b2b: z.array(HsnRow), b2c: z.array(HsnRow), totals: z.object({ ...Taxes, totalValue: Amount }) }),
    documentsIssued: z.array(z.object({ nature: z.enum(['invoices', 'credit_notes']), natureLabel: z.string(), series: z.string(), from: z.string(), to: z.string(), total: z.number().int(), cancelled: z.number().int(), net: z.number().int() })),
    liability: z.object(Taxes),
  })
  .openapi('Gstr1');

const Heads = { igst: Amount, cgst: Amount, sgst: Amount, cess: Amount };
const ItcRow = z.object({ key: z.string(), label: z.string(), ...Heads, modelled: z.boolean().openapi({ description: 'False: CORREM BOOKS does not record this kind of credit; always nil.' }) });
const InterStateRow = z.object({ placeOfSupply: z.string(), taxable: Amount, igst: Amount });

export const Gstr3bDto = z
  .object({
    ...Common,
    outward: z.array(z.object({ key: z.string(), label: z.string(), ...Taxes })),
    interState: z.object({ unregistered: z.array(InterStateRow), composition: z.array(InterStateRow), uinHolders: z.array(InterStateRow) }),
    itc: z.object({ available: z.array(ItcRow), reversed: z.array(ItcRow), net: z.object(Heads), ineligible: z.array(ItcRow) }),
    exemptInward: z.array(z.object({ key: z.string(), label: z.string(), interState: Amount, intraState: Amount })),
    taxPayable: z.array(z.object({ head: z.enum(['igst', 'cgst', 'sgst', 'cess']), payableOtherThanReverseCharge: Amount, inputTaxCredit: Amount, netAfterCredit: Amount, payableReverseCharge: Amount })),
    reconciliation: z.array(z.object({ key: z.string(), label: z.string(), fromReturn: Amount, fromLedger: Amount, difference: Amount, matches: z.boolean() })),
    reconciled: z.boolean(),
    itcClaimable: z.boolean(),
  })
  .openapi('Gstr3b');
