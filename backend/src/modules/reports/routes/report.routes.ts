import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { z } from '../../../openapi/zod.js';
import { PERMISSION, requirePermission, type PermissionTagged } from '../../../platform/permissions/access.middleware.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { ReportController } from '../controllers/report.controller.js';
import { AgeingQuery, AsOfQuery, GeneralLedgerQuery, PeriodQuery } from '../validators/report.schema.js';

const tags = ['Reports'];

const Section = z.object({ key: z.string(), label: z.string(), accounts: z.array(z.object({ accountId: z.string(), code: z.string().nullable(), name: z.string(), amount: z.string() })), total: z.string() });
const ProfitAndLossDto = z.object({ from: z.string(), to: z.string(), sections: z.array(Section), grossProfit: z.string(), operatingProfit: z.string(), netProfit: z.string() }).openapi('ProfitAndLoss');
const BalanceSheetDto = z
  .object({
    asOf: z.string(), financialYearStart: z.string(),
    assets: z.object({ sections: z.array(Section), total: z.string() }),
    liabilities: z.object({ sections: z.array(Section), total: z.string() }),
    equity: z.object({ accounts: Section.shape.accounts, priorYearsEarnings: z.string(), currentYearEarnings: z.string(), total: z.string() }),
    totalLiabilitiesAndEquity: z.string(), balanced: z.boolean(),
  })
  .openapi('BalanceSheet');
const CashFlowDto = z
  .object({
    from: z.string(), to: z.string(),
    operating: z.object({ netProfit: z.string(), adjustments: z.array(Section), total: z.string() }),
    investing: z.object({ sections: z.array(Section), total: z.string() }),
    financing: z.object({ sections: z.array(Section), total: z.string() }),
    netChangeInCash: z.string(), openingCash: z.string(), closingCash: z.string(), reconciled: z.boolean(),
  })
  .openapi('CashFlow');
const TrialBalanceDto = z
  .object({ asOf: z.string(), rows: z.array(z.object({ accountId: z.string(), code: z.string().nullable(), name: z.string(), type: z.string(), subtype: z.string(), debit: z.string(), credit: z.string() })), totalDebit: z.string(), totalCredit: z.string(), balanced: z.boolean() })
  .openapi('TrialBalance');
const GeneralLedgerDto = z
  .object({
    account: z.object({ id: z.string(), code: z.string().nullable(), name: z.string(), type: z.string(), subtype: z.string() }),
    from: z.string(), to: z.string(), openingBalance: z.string(), closingBalance: z.string(), total: z.number(),
    lines: z.array(z.object({ journalEntryId: z.string(), entryNumber: z.string(), date: z.string(), source: z.object({ module: z.string(), type: z.string(), id: z.string().nullable(), number: z.string().nullable() }), description: z.string().nullable(), debit: z.string(), credit: z.string(), balance: z.string(), customerId: z.string().nullable(), vendorId: z.string().nullable() })),
  })
  .openapi('GeneralLedger');
const AgeingDto = z
  .object({
    asOf: z.string(), buckets: z.array(z.object({ key: z.string(), label: z.string() })),
    parties: z.array(z.object({ partyId: z.string(), name: z.string(), buckets: z.record(z.string(), z.string()), total: z.string() })),
    documents: z.array(z.object({ id: z.string(), number: z.string(), partyId: z.string(), partyName: z.string(), date: z.string(), dueDate: z.string(), daysOverdue: z.number(), bucket: z.string(), total: z.string(), balance: z.string() })),
    totals: z.object({ buckets: z.record(z.string(), z.string()), total: z.string() }),
    reconciliation: z.object({ ledgerBalance: z.string(), documentsOutstanding: z.string(), difference: z.string(), explanation: z.string() }),
  })
  .openapi('AgeingReport');
const PartyBalancesDto = z.object({ asOf: z.string(), rows: z.array(z.object({ partyId: z.string(), name: z.string(), balance: z.string() })), total: z.string() }).openapi('PartyBalances');
const RegisterDto = z
  .object({ from: z.string(), to: z.string(), rows: z.array(z.object({ partyId: z.string(), name: z.string(), documents: z.number(), taxable: z.string(), tax: z.string(), total: z.string() })), totals: z.object({ documents: z.number(), taxable: z.string(), tax: z.string(), total: z.string() }) })
  .openapi('PartyRegister');
const GstSummaryDto = z
  .object({
    from: z.string(), to: z.string(),
    byComponent: z.array(z.object({ component: z.string(), outputTax: z.string(), reverseChargeTax: z.string(), inputTaxCredit: z.string(), netPayable: z.string() })),
    otherTaggedLines: z.array(z.object({ account: z.string(), component: z.string(), debit: z.string(), credit: z.string() })),
    note: z.string(),
  })
  .openapi('GstSummary');

/** View permission for JSON, export permission for ?format=csv. */
function viewOrExport(events: SecurityEventService, resource: 'reports' | 'gst'): RequestHandler[] {
  const view = requirePermission(events, resource, 'view');
  const exportCsv = requirePermission(events, resource, 'export');
  const handler: PermissionTagged = (req: Request, res: Response, next: NextFunction) => (req.query['format'] === 'csv' ? exportCsv : view)(req, res, next);
  handler[PERMISSION] = `${resource}:view (format=csv: ${resource}:export)`;
  return [handler];
}

/** Module 9 routes (mounted under /api/v1). */
export function registerReportRoutes(api: ApiRouter, c: ReportController, events: SecurityEventService): void {
  const mw = viewOrExport(events, 'reports');
  const csv = 'Add ?format=csv to download as CSV.';
  const spec = <Q extends z.ZodType>(path: string, summary: string, query: Q, schema: z.ZodType, description: string) =>
    ({ method: 'get' as const, path, summary, description: `${description} ${csv}`, tags, auth: 'session' as const, query, middleware: mw, success: { status: 200 as const, description: summary, schema }, errors: [400, 401, 403] });

  api.endpoint({ ...spec('/reports/profit-and-loss', 'Profit and loss', PeriodQuery, ProfitAndLossDto, 'Income and expenses for a period, from the ledger.'), handler: (req, { query }, res) => c.profitAndLoss(req, res, query) });
  api.endpoint({ ...spec('/reports/balance-sheet', 'Balance sheet', AsOfQuery, BalanceSheetDto, 'Assets, liabilities and equity as of a date; earnings not yet closed to equity are shown as computed lines.'), handler: (req, { query }, res) => c.balanceSheet(req, res, query) });
  api.endpoint({ ...spec('/reports/cash-flow', 'Cash flow statement (indirect method)', PeriodQuery, CashFlowDto, 'Checked against the actual change in cash and bank accounts ("reconciled").'), handler: (req, { query }, res) => c.cashFlow(req, res, query) });
  api.endpoint({ ...spec('/reports/trial-balance', 'Trial balance', AsOfQuery, TrialBalanceDto, 'Net balance of every account as of a date.'), handler: (req, { query }, res) => c.trialBalance(req, res, query) });
  api.endpoint({
    ...spec('/reports/general-ledger', 'General ledger of one account', GeneralLedgerQuery, GeneralLedgerDto, 'Opening balance, every line with running balance, closing balance. Paginated as JSON; CSV contains up to 50,000 lines.'),
    success: { status: 200, description: 'General ledger', schema: GeneralLedgerDto, meta: PageMetaSchema },
    errors: [400, 401, 403, 404],
    handler: (req, { query }, res) => c.generalLedger(req, res, query),
  });
  api.endpoint({ ...spec('/reports/receivables-ageing', 'Receivables ageing (AR)', AgeingQuery, AgeingDto, 'Outstanding invoices by days overdue, with a reconciliation to the receivables ledger.'), handler: (req, { query }, res) => c.receivablesAgeing(req, res, query) });
  api.endpoint({ ...spec('/reports/payables-ageing', 'Payables ageing (AP)', AgeingQuery, AgeingDto, 'Outstanding bills by days overdue, with a reconciliation to the payables ledger.'), handler: (req, { query }, res) => c.payablesAgeing(req, res, query) });
  api.endpoint({ ...spec('/reports/customer-balances', 'Customer balances', AsOfQuery, PartyBalancesDto, 'Receivable per customer from the ledger (negative = advance or credit).'), handler: (req, { query }, res) => c.customerBalances(req, res, query) });
  api.endpoint({ ...spec('/reports/vendor-balances', 'Vendor balances', AsOfQuery, PartyBalancesDto, 'Payable per vendor from the ledger (negative = advance paid).'), handler: (req, { query }, res) => c.vendorBalances(req, res, query) });
  api.endpoint({ ...spec('/reports/sales-by-customer', 'Sales by customer', PeriodQuery, RegisterDto, 'Approved invoices per customer.'), handler: (req, { query }, res) => c.salesByCustomer(req, res, query) });
  api.endpoint({ ...spec('/reports/purchases-by-vendor', 'Purchases by vendor', PeriodQuery, RegisterDto, 'Approved bills per vendor.'), handler: (req, { query }, res) => c.purchasesByVendor(req, res, query) });
  api.endpoint({
    ...spec('/reports/gst-summary', 'GST summary from the books', PeriodQuery, GstSummaryDto, 'Output tax, reverse-charge tax and input tax credit per component. Not a GST return.'),
    middleware: viewOrExport(events, 'gst'),
    handler: (req, { query }, res) => c.gstSummary(req, res, query),
  });
}
