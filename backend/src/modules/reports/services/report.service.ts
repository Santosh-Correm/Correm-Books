import { badRequest } from '../../../common/errors/app-error.js';
import type { ServiceContext } from '../../../common/http/context.js';
import type { Decimal } from '../../../common/money/money.js';
import { ZERO, dec, toAmountString } from '../../../common/money/money.js';
import { daysBetween, fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import type { AccountSubtype } from '../../../generated/tenant/client.js';
import { ledgerService, type AccountBalance } from '../../accounting/index.js';
import { settingsService } from '../../settings/index.js';
import { ageingBuckets, bucketOf, dayBefore, fiscalYearStart } from '../domain/periods.js';
import { ReportRepository, type OpenDocumentRow } from '../repositories/report.repository.js';

export interface Period {
  from: string;
  to: string;
}

export interface ReportAccountLine {
  accountId: string;
  code: string | null;
  name: string;
  amount: string;
}

export interface ReportSection {
  key: string;
  label: string;
  accounts: ReportAccountLine[];
  total: string;
}

const sum = (xs: readonly Decimal[]) => xs.reduce((s, x) => s.plus(x), ZERO);

function section(key: string, label: string, balances: readonly AccountBalance[], subtypes: readonly AccountSubtype[], sign: 1 | -1 = 1): ReportSection & { totalDec: Decimal } {
  const accounts = balances
    .filter((b) => subtypes.includes(b.subtype) && !dec(b.balance).isZero())
    .map((b) => ({ accountId: b.accountId, code: b.code, name: b.name, amount: toAmountString(dec(b.balance).times(sign)) }));
  const totalDec = sum(accounts.map((a) => dec(a.amount)));
  return { key, label, accounts, total: toAmountString(totalDec), totalDec };
}

const strip = ({ totalDec: _t, ...s }: ReportSection & { totalDec: Decimal }): ReportSection => s;

const PL = {
  operatingIncome: ['income'],
  costOfGoodsSold: ['cost_of_goods_sold'],
  operatingExpense: ['expense'],
  otherIncome: ['other_income'],
  otherExpense: ['other_expense'],
} as const satisfies Record<string, readonly AccountSubtype[]>;

const BS = {
  currentAssets: ['cash', 'bank', 'accounts_receivable', 'other_current_asset', 'stock'],
  fixedAssets: ['fixed_asset'],
  otherAssets: ['other_asset'],
  currentLiabilities: ['accounts_payable', 'other_current_liability', 'credit_card'],
  longTermLiabilities: ['long_term_liability'],
  otherLiabilities: ['other_liability'],
  equity: ['equity'],
} as const satisfies Record<string, readonly AccountSubtype[]>;

const GST_NOTE =
  'Computed from the books. This is not a GST return: GSTR-1 and GSTR-3B are prepared under GST → Returns and filed by you on the GST portal. Nothing here has been submitted to or verified by the GST Network, and e-way bills are not available.';

/**
 * Module 9 — reports. Financial statements (P&L, balance sheet, cash flow,
 * trial balance, ledgers, party balances, GST summary) are computed from
 * journal lines only. Ageing and sales/purchase registers are built from
 * documents and carry a reconciliation back to the ledger.
 */
export class ReportService {
  constructor(private readonly repo = new ReportRepository()) {}

  /** Defaults to the financial year to date; refuses inverted ranges. */
  async period(ctx: ServiceContext, q: { from?: string | undefined; to?: string | undefined }): Promise<Period> {
    const to = q.to ?? todayIst();
    const from = q.from ?? fiscalYearStart(to, (await settingsService.get(ctx.db, ctx.organisationId)).fiscalYearStartMonth);
    if (from > to) throw badRequest('"from" must not be after "to".');
    return { from, to };
  }

  trialBalance(ctx: ServiceContext, asOf: string) {
    return ledgerService.trialBalance(ctx.db, ctx.organisationId, asOf);
  }

  generalLedger(ctx: ServiceContext, q: { accountId: string; from: string; to: string; skip: number; take: number }) {
    return ledgerService.accountLedger(ctx.db, ctx.organisationId, q);
  }

  async profitAndLoss(ctx: ServiceContext, p: Period) {
    const balances = await ledgerService.accountBalances(ctx.db, ctx.organisationId, p);
    const s = this.plSections(balances);
    return {
      from: p.from,
      to: p.to,
      sections: [s.operatingIncome, s.costOfGoodsSold, s.operatingExpense, s.otherIncome, s.otherExpense].map(strip),
      grossProfit: toAmountString(s.grossProfit),
      operatingProfit: toAmountString(s.operatingProfit),
      netProfit: toAmountString(s.netProfit),
    };
  }

  async balanceSheet(ctx: ServiceContext, asOf: string) {
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const fyStart = fiscalYearStart(asOf, settings.fiscalYearStartMonth);
    const [balances, currentYear, priorYears] = await Promise.all([
      ledgerService.accountBalances(ctx.db, ctx.organisationId, { to: asOf }),
      ledgerService.accountBalances(ctx.db, ctx.organisationId, { from: fyStart, to: asOf }),
      ledgerService.accountBalances(ctx.db, ctx.organisationId, { to: dayBefore(fyStart) }),
    ]);
    const assets = [section('current_assets', 'Current Assets', balances, BS.currentAssets), section('fixed_assets', 'Fixed Assets', balances, BS.fixedAssets), section('other_assets', 'Other Assets', balances, BS.otherAssets)];
    const liabilities = [
      section('current_liabilities', 'Current Liabilities', balances, BS.currentLiabilities),
      section('long_term_liabilities', 'Long-term Liabilities', balances, BS.longTermLiabilities),
      section('other_liabilities', 'Other Liabilities', balances, BS.otherLiabilities),
    ];
    const equityAccounts = section('equity', 'Equity', balances, BS.equity);
    const currentYearEarnings = this.plSections(currentYear).netProfit;
    const priorYearsEarnings = this.plSections(priorYears).netProfit;
    const totalAssets = sum(assets.map((x) => x.totalDec));
    const totalLiabilities = sum(liabilities.map((x) => x.totalDec));
    const totalEquity = equityAccounts.totalDec.plus(currentYearEarnings).plus(priorYearsEarnings);
    return {
      asOf,
      financialYearStart: fyStart,
      assets: { sections: assets.map(strip), total: toAmountString(totalAssets) },
      liabilities: { sections: liabilities.map(strip), total: toAmountString(totalLiabilities) },
      equity: {
        accounts: equityAccounts.accounts,
        /** Profit of earlier years not yet transferred to an equity account (computed, not posted). */
        priorYearsEarnings: toAmountString(priorYearsEarnings),
        currentYearEarnings: toAmountString(currentYearEarnings),
        total: toAmountString(totalEquity),
      },
      totalLiabilitiesAndEquity: toAmountString(totalLiabilities.plus(totalEquity)),
      balanced: totalAssets.equals(totalLiabilities.plus(totalEquity)),
    };
  }

  /**
   * Cash flow statement, indirect method: net profit adjusted for movements in
   * working capital, then investing and financing movements. Cash = accounts of
   * subtype cash or bank. The result is checked against the actual change in cash.
   */
  async cashFlow(ctx: ServiceContext, p: Period) {
    const [movements, opening, closing] = await Promise.all([
      ledgerService.accountBalances(ctx.db, ctx.organisationId, p),
      ledgerService.accountBalances(ctx.db, ctx.organisationId, { to: dayBefore(p.from) }),
      ledgerService.accountBalances(ctx.db, ctx.organisationId, { to: p.to }),
    ]);
    const netProfit = this.plSections(movements).netProfit;
    // An increase in an asset uses cash (sign −1); an increase in a liability or equity provides cash (+1).
    const operating = [
      section('receivables_and_current_assets', 'Change in receivables, stock and other current assets', movements, ['accounts_receivable', 'other_current_asset', 'stock'], -1),
      section('payables_and_current_liabilities', 'Change in payables and other current liabilities', movements, ['accounts_payable', 'other_current_liability', 'credit_card'], 1),
    ];
    const investing = [section('fixed_and_other_assets', 'Purchase or sale of fixed and other assets', movements, ['fixed_asset', 'other_asset'], -1)];
    const financing = [
      section('borrowings', 'Long-term and other liabilities', movements, ['long_term_liability', 'other_liability'], 1),
      section('equity', 'Owner contributions and drawings', movements, ['equity'], 1),
    ];
    const operatingTotal = netProfit.plus(sum(operating.map((s) => s.totalDec)));
    const investingTotal = sum(investing.map((s) => s.totalDec));
    const financingTotal = sum(financing.map((s) => s.totalDec));
    const netChange = operatingTotal.plus(investingTotal).plus(financingTotal);
    const cashOf = (b: readonly AccountBalance[]) => sum(b.filter((x) => x.subtype === 'cash' || x.subtype === 'bank').map((x) => dec(x.balance)));
    const openingCash = cashOf(opening);
    const closingCash = cashOf(closing);
    return {
      from: p.from,
      to: p.to,
      operating: { netProfit: toAmountString(netProfit), adjustments: operating.map(strip), total: toAmountString(operatingTotal) },
      investing: { sections: investing.map(strip), total: toAmountString(investingTotal) },
      financing: { sections: financing.map(strip), total: toAmountString(financingTotal) },
      netChangeInCash: toAmountString(netChange),
      openingCash: toAmountString(openingCash),
      closingCash: toAmountString(closingCash),
      reconciled: closingCash.minus(openingCash).equals(netChange),
    };
  }

  receivablesAgeing(ctx: ServiceContext, q: { asOf: string; intervalDays: number; intervals: number }) {
    return this.ageing(ctx, 'customer', q);
  }

  payablesAgeing(ctx: ServiceContext, q: { asOf: string; intervalDays: number; intervals: number }) {
    return this.ageing(ctx, 'vendor', q);
  }

  /** Ledger balance per customer or vendor (positive = owed to us / owed by us). */
  async partyBalances(ctx: ServiceContext, party: 'customer' | 'vendor', asOf: string) {
    const balances = await ledgerService.partyBalances(ctx.db, ctx.organisationId, party, asOf);
    const ids = [...balances.keys()];
    const names = await this.repo.partyNames(ctx.db, ctx.organisationId, party, ids);
    const rows = ids
      .map((id) => ({ partyId: id, name: names.get(id) ?? '(deleted)', balance: balances.get(id) ?? '0.00' }))
      .filter((r) => !dec(r.balance).isZero())
      .sort((a, b) => a.name.localeCompare(b.name));
    return { asOf, rows, total: toAmountString(sum(rows.map((r) => dec(r.balance)))) };
  }

  async salesByCustomer(ctx: ServiceContext, p: Period) {
    const rows = await this.repo.salesByCustomer(ctx.db, ctx.organisationId, toDbDate(p.from), toDbDate(p.to));
    return this.register(p, rows);
  }

  async purchasesByVendor(ctx: ServiceContext, p: Period) {
    const rows = await this.repo.purchasesByVendor(ctx.db, ctx.organisationId, toDbDate(p.from), toDbDate(p.to));
    return this.register(p, rows);
  }

  /**
   * GST position from the books for a period, per component: output tax, input
   * tax credit taken, and tax payable under reverse charge.
   */
  async gstSummary(ctx: ServiceContext, p: Period) {
    const rows = await this.repo.taxLedger(ctx.db, ctx.organisationId, toDbDate(p.from), toDbDate(p.to));
    const components = ['cgst', 'sgst', 'igst', 'cess'] as const;
    const pick = (prefix: string, c: string, side: 'credit' | 'debit') =>
      sum(rows.filter((r) => r.taxComponent === c && (r.systemKey ?? '').startsWith(prefix)).map((r) => (side === 'credit' ? dec(money(r.credit)).minus(dec(money(r.debit))) : dec(money(r.debit)).minus(dec(money(r.credit))))));
    const byComponent = components.map((c) => {
      const output = pick('output_', c, 'credit');
      const reverseCharge = pick('reverse_charge_payable', c, 'credit');
      const input = pick('input_', c, 'debit');
      return { component: c, outputTax: toAmountString(output), reverseChargeTax: toAmountString(reverseCharge), inputTaxCredit: toAmountString(input), netPayable: toAmountString(output.plus(reverseCharge).minus(input)) };
    });
    const known = (k: string | null) => k !== null && (k.startsWith('output_') || k.startsWith('input_') || k === 'reverse_charge_payable');
    const otherTagged = rows.filter((r) => !known(r.systemKey)).map((r) => ({ account: r.accountName, component: r.taxComponent, debit: money(r.debit), credit: money(r.credit) }));
    return { from: p.from, to: p.to, byComponent, otherTaggedLines: otherTagged, note: GST_NOTE };
  }

  // ---- internals ----------------------------------------------------------------

  private plSections(balances: readonly AccountBalance[]) {
    const operatingIncome = section('operating_income', 'Operating Income', balances, PL.operatingIncome);
    const costOfGoodsSold = section('cost_of_goods_sold', 'Cost of Goods Sold', balances, PL.costOfGoodsSold);
    const operatingExpense = section('operating_expense', 'Operating Expenses', balances, PL.operatingExpense);
    const otherIncome = section('other_income', 'Non-operating Income', balances, PL.otherIncome);
    const otherExpense = section('other_expense', 'Non-operating Expenses', balances, PL.otherExpense);
    const grossProfit = operatingIncome.totalDec.minus(costOfGoodsSold.totalDec);
    const operatingProfit = grossProfit.minus(operatingExpense.totalDec);
    const netProfit = operatingProfit.plus(otherIncome.totalDec).minus(otherExpense.totalDec);
    return { operatingIncome, costOfGoodsSold, operatingExpense, otherIncome, otherExpense, grossProfit, operatingProfit, netProfit };
  }

  private async ageing(ctx: ServiceContext, party: 'customer' | 'vendor', q: { asOf: string; intervalDays: number; intervals: number }) {
    const asOfDate = toDbDate(q.asOf);
    const [docs, ledger] = await Promise.all([
      party === 'customer' ? this.repo.openInvoices(ctx.db, ctx.organisationId, asOfDate) : this.repo.openBills(ctx.db, ctx.organisationId, asOfDate),
      ledgerService.partyBalances(ctx.db, ctx.organisationId, party, q.asOf),
    ]);
    const buckets = ageingBuckets(q.intervalDays, q.intervals);
    const parties = new Map<string, { partyId: string; name: string; amounts: Map<string, Decimal> }>();
    const totals = new Map<string, Decimal>(buckets.map((b) => [b.key, ZERO]));
    const documents = docs.map((d: OpenDocumentRow) => {
      const daysOverdue = daysBetween(fromDbDate(d.dueDate), q.asOf);
      const bucket = bucketOf(buckets, daysOverdue);
      const balance = dec(money(d.balance));
      const entry = parties.get(d.partyId) ?? { partyId: d.partyId, name: d.partyName, amounts: new Map(buckets.map((b) => [b.key, ZERO])) };
      entry.amounts.set(bucket.key, (entry.amounts.get(bucket.key) ?? ZERO).plus(balance));
      parties.set(d.partyId, entry);
      totals.set(bucket.key, (totals.get(bucket.key) ?? ZERO).plus(balance));
      return { id: d.id, number: d.number, partyId: d.partyId, partyName: d.partyName, date: fromDbDate(d.documentDate), dueDate: fromDbDate(d.dueDate), daysOverdue: Math.max(daysOverdue, 0), bucket: bucket.key, total: money(d.total), balance: toAmountString(balance) };
    });
    const outstanding = sum([...totals.values()]);
    const ledgerTotal = sum([...ledger.values()].map((v) => dec(v)));
    const fmt = (m: Map<string, Decimal>) => Object.fromEntries(buckets.map((b) => [b.key, toAmountString((m.get(b.key) ?? ZERO))]));
    return {
      asOf: q.asOf,
      buckets: buckets.map((b) => ({ key: b.key, label: b.label })),
      parties: [...parties.values()].map((p) => ({ partyId: p.partyId, name: p.name, buckets: fmt(p.amounts), total: toAmountString(sum([...p.amounts.values()])) })),
      documents,
      totals: { buckets: fmt(totals), total: toAmountString(outstanding) },
      reconciliation: {
        ledgerBalance: toAmountString(ledgerTotal),
        documentsOutstanding: toAmountString(outstanding),
        difference: toAmountString(ledgerTotal.minus(outstanding)),
        explanation: 'Any difference is opening balances, unapplied payments (advances), unused credit note / vendor credit balances and manual journals on the control account, which are not open documents.',
      },
    };
  }

  private register(p: Period, rows: Awaited<ReturnType<ReportRepository['salesByCustomer']>>) {
    const out = rows.map((r) => ({ partyId: r.partyId, name: r.partyName, documents: Number(r.documents), taxable: money(r.taxable), tax: money(r.tax), total: money(r.total) }));
    return {
      from: p.from,
      to: p.to,
      rows: out,
      totals: { documents: out.reduce((s, r) => s + r.documents, 0), taxable: toAmountString(sum(out.map((r) => dec(r.taxable)))), tax: toAmountString(sum(out.map((r) => dec(r.tax)))), total: toAmountString(sum(out.map((r) => dec(r.total)))) },
    };
  }
}

export const reportService = new ReportService();
