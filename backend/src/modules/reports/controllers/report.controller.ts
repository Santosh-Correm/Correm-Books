import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { offsetOf, pageMeta } from '../../../common/pagination/pagination.js';
import { toCsv } from '../../../common/utils/csv.js';
import { todayIst } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import type { ReportSection, ReportService } from '../services/report.service.js';
import type { AgeingQuery, AsOfQuery, GeneralLedgerQuery, PeriodQuery } from '../validators/report.schema.js';

type Row = Record<string, string | number | null>;

/** Largest general ledger download in one file. */
const GL_EXPORT_LIMIT = 50_000;

function send(res: Response, format: 'json' | 'csv', name: string, data: unknown, rows: () => Row[]): EndpointResult {
  if (format === 'csv') {
    res.status(200).type('text/csv; charset=utf-8').attachment(`${name}.csv`).send(toCsv(rows()));
    return undefined;
  }
  return { data };
}

const sectionRows = (group: string, sections: readonly ReportSection[]): Row[] =>
  sections.flatMap((s) => [
    ...s.accounts.map((a) => ({ group, section: s.label, code: a.code, account: a.name, amount: a.amount })),
    { group, section: s.label, code: null, account: `Total ${s.label}`, amount: s.total },
  ]);

/** HTTP layer of Module 9: each report as JSON, or as CSV with ?format=csv. */
export class ReportController {
  constructor(private readonly reports: ReportService) {}

  async profitAndLoss(req: Request, res: Response, q: z.output<typeof PeriodQuery>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const r = await this.reports.profitAndLoss(ctx, await this.reports.period(ctx, q));
    return send(res, q.format, `profit-and-loss_${r.from}_${r.to}`, r, () => [
      ...sectionRows('Profit and Loss', r.sections),
      { group: 'Profit and Loss', section: 'Summary', code: null, account: 'Gross Profit', amount: r.grossProfit },
      { group: 'Profit and Loss', section: 'Summary', code: null, account: 'Operating Profit', amount: r.operatingProfit },
      { group: 'Profit and Loss', section: 'Summary', code: null, account: 'Net Profit', amount: r.netProfit },
    ]);
  }

  async balanceSheet(req: Request, res: Response, q: z.output<typeof AsOfQuery>): Promise<EndpointResult> {
    const r = await this.reports.balanceSheet(contextOf(req), q.asOf ?? todayIst());
    return send(res, q.format, `balance-sheet_${r.asOf}`, r, () => [
      ...sectionRows('Assets', r.assets.sections),
      { group: 'Assets', section: 'Total', code: null, account: 'Total Assets', amount: r.assets.total },
      ...sectionRows('Liabilities', r.liabilities.sections),
      { group: 'Liabilities', section: 'Total', code: null, account: 'Total Liabilities', amount: r.liabilities.total },
      ...r.equity.accounts.map((a) => ({ group: 'Equity', section: 'Equity', code: a.code, account: a.name, amount: a.amount })),
      { group: 'Equity', section: 'Equity', code: null, account: 'Earnings of prior years (computed)', amount: r.equity.priorYearsEarnings },
      { group: 'Equity', section: 'Equity', code: null, account: 'Current year earnings', amount: r.equity.currentYearEarnings },
      { group: 'Equity', section: 'Total', code: null, account: 'Total Equity', amount: r.equity.total },
      { group: 'Total', section: 'Total', code: null, account: 'Total Liabilities and Equity', amount: r.totalLiabilitiesAndEquity },
    ]);
  }

  async cashFlow(req: Request, res: Response, q: z.output<typeof PeriodQuery>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const r = await this.reports.cashFlow(ctx, await this.reports.period(ctx, q));
    return send(res, q.format, `cash-flow_${r.from}_${r.to}`, r, () => [
      { group: 'Operating', section: 'Net profit', code: null, account: 'Net profit', amount: r.operating.netProfit },
      ...sectionRows('Operating', r.operating.adjustments),
      { group: 'Operating', section: 'Total', code: null, account: 'Net cash from operating activities', amount: r.operating.total },
      ...sectionRows('Investing', r.investing.sections),
      { group: 'Investing', section: 'Total', code: null, account: 'Net cash from investing activities', amount: r.investing.total },
      ...sectionRows('Financing', r.financing.sections),
      { group: 'Financing', section: 'Total', code: null, account: 'Net cash from financing activities', amount: r.financing.total },
      { group: 'Cash', section: 'Summary', code: null, account: 'Opening cash', amount: r.openingCash },
      { group: 'Cash', section: 'Summary', code: null, account: 'Net change in cash', amount: r.netChangeInCash },
      { group: 'Cash', section: 'Summary', code: null, account: 'Closing cash', amount: r.closingCash },
    ]);
  }

  async trialBalance(req: Request, res: Response, q: z.output<typeof AsOfQuery>): Promise<EndpointResult> {
    const r = await this.reports.trialBalance(contextOf(req), q.asOf ?? todayIst());
    return send(res, q.format, `trial-balance_${r.asOf}`, r, () => [
      ...r.rows.map((x) => ({ code: x.code, account: x.name, type: x.type, debit: x.debit, credit: x.credit })),
      { code: null, account: 'Total', type: null, debit: r.totalDebit, credit: r.totalCredit },
    ]);
  }

  async generalLedger(req: Request, res: Response, q: z.output<typeof GeneralLedgerQuery>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const p = await this.reports.period(ctx, q);
    const csv = q.format === 'csv';
    const r = await this.reports.generalLedger(ctx, { accountId: q.accountId, ...p, skip: csv ? 0 : offsetOf(q), take: csv ? GL_EXPORT_LIMIT : q.pageSize });
    if (!csv) return { data: r, meta: pageMeta(q, r.total) };
    return send(res, 'csv', `general-ledger_${r.account.code ?? r.account.id}_${p.from}_${p.to}`, r, () => [
      { date: p.from, entry: null, source: null, number: null, description: 'Opening balance', debit: null, credit: null, balance: r.openingBalance },
      ...r.lines.map((l) => ({ date: l.date, entry: l.entryNumber, source: l.source.type, number: l.source.number, description: l.description, debit: l.debit, credit: l.credit, balance: l.balance })),
      { date: p.to, entry: null, source: null, number: null, description: 'Closing balance', debit: null, credit: null, balance: r.closingBalance },
    ]);
  }

  async receivablesAgeing(req: Request, res: Response, q: z.output<typeof AgeingQuery>): Promise<EndpointResult> {
    const r = await this.reports.receivablesAgeing(contextOf(req), { asOf: q.asOf ?? todayIst(), intervalDays: q.intervalDays, intervals: q.intervals });
    return send(res, q.format, `receivables-ageing_${r.asOf}`, r, () => r.parties.map((p) => ({ customer: p.name, ...p.buckets, total: p.total })));
  }

  async payablesAgeing(req: Request, res: Response, q: z.output<typeof AgeingQuery>): Promise<EndpointResult> {
    const r = await this.reports.payablesAgeing(contextOf(req), { asOf: q.asOf ?? todayIst(), intervalDays: q.intervalDays, intervals: q.intervals });
    return send(res, q.format, `payables-ageing_${r.asOf}`, r, () => r.parties.map((p) => ({ vendor: p.name, ...p.buckets, total: p.total })));
  }

  async customerBalances(req: Request, res: Response, q: z.output<typeof AsOfQuery>): Promise<EndpointResult> {
    const r = await this.reports.partyBalances(contextOf(req), 'customer', q.asOf ?? todayIst());
    return send(res, q.format, `customer-balances_${r.asOf}`, r, () => r.rows.map((x) => ({ customer: x.name, balance: x.balance })));
  }

  async vendorBalances(req: Request, res: Response, q: z.output<typeof AsOfQuery>): Promise<EndpointResult> {
    const r = await this.reports.partyBalances(contextOf(req), 'vendor', q.asOf ?? todayIst());
    return send(res, q.format, `vendor-balances_${r.asOf}`, r, () => r.rows.map((x) => ({ vendor: x.name, balance: x.balance })));
  }

  async salesByCustomer(req: Request, res: Response, q: z.output<typeof PeriodQuery>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const r = await this.reports.salesByCustomer(ctx, await this.reports.period(ctx, q));
    return send(res, q.format, `sales-by-customer_${r.from}_${r.to}`, r, () => r.rows.map((x) => ({ customer: x.name, invoices: x.documents, taxable: x.taxable, tax: x.tax, total: x.total })));
  }

  async purchasesByVendor(req: Request, res: Response, q: z.output<typeof PeriodQuery>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const r = await this.reports.purchasesByVendor(ctx, await this.reports.period(ctx, q));
    return send(res, q.format, `purchases-by-vendor_${r.from}_${r.to}`, r, () => r.rows.map((x) => ({ vendor: x.name, bills: x.documents, taxable: x.taxable, tax: x.tax, total: x.total })));
  }

  async gstSummary(req: Request, res: Response, q: z.output<typeof PeriodQuery>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const r = await this.reports.gstSummary(ctx, await this.reports.period(ctx, q));
    return send(res, q.format, `gst-summary_${r.from}_${r.to}`, r, () => r.byComponent.map((c) => ({ ...c })));
  }
}
