import type { Resource } from '@/utils/permissions';

/** How a report is filtered: a period (from/to), a single date, ageing options, or one account's ledger. */
export type ReportKind = 'period' | 'asOf' | 'ageing' | 'ledger';

export type ReportSlug =
  | 'profit-and-loss'
  | 'balance-sheet'
  | 'cash-flow'
  | 'trial-balance'
  | 'general-ledger'
  | 'receivables-ageing'
  | 'payables-ageing'
  | 'customer-balances'
  | 'vendor-balances'
  | 'sales-by-customer'
  | 'purchases-by-vendor'
  | 'gst-summary';

export type CategoryKey = 'business' | 'accountant' | 'receivables' | 'payables' | 'taxes';

export interface ReportDef {
  slug: ReportSlug;
  title: string;
  description: string;
  category: CategoryKey;
  kind: ReportKind;
  /** Permission resource of the backend endpoint (GST summary is guarded by `gst`, the rest by `reports`). */
  resource: Extract<Resource, 'reports' | 'gst'>;
  /** Extra words for the report centre search. */
  keywords: string;
}

export const CATEGORIES: { key: CategoryKey; label: string; description: string }[] = [
  { key: 'business', label: 'Business overview', description: 'How the business performed and where it stands.' },
  { key: 'accountant', label: 'Accountant', description: 'Account balances and every posting behind them.' },
  { key: 'receivables', label: 'Receivables', description: 'What customers owe you.' },
  { key: 'payables', label: 'Payables', description: 'What you owe vendors.' },
  { key: 'taxes', label: 'Taxes', description: 'GST from the books (not a GST return).' },
];

/** The twelve reports the backend computes (GET /api/v1/reports/*). */
export const REPORTS: ReportDef[] = [
  { slug: 'profit-and-loss', title: 'Profit and loss', description: 'Income and expenses for a period, with gross, operating and net profit.', category: 'business', kind: 'period', resource: 'reports', keywords: 'income statement p&l pnl revenue expenses' },
  { slug: 'balance-sheet', title: 'Balance sheet', description: 'Assets, liabilities and equity as of a date.', category: 'business', kind: 'asOf', resource: 'reports', keywords: 'assets liabilities equity position' },
  { slug: 'cash-flow', title: 'Cash flow statement', description: 'Cash from operating, investing and financing activities (indirect method).', category: 'business', kind: 'period', resource: 'reports', keywords: 'cash bank movement' },
  { slug: 'trial-balance', title: 'Trial balance', description: 'Debit and credit balance of every account as of a date.', category: 'accountant', kind: 'asOf', resource: 'reports', keywords: 'tb debit credit accounts' },
  { slug: 'general-ledger', title: 'General ledger', description: 'Every posting to one account, with opening, running and closing balance.', category: 'accountant', kind: 'ledger', resource: 'reports', keywords: 'gl account transactions journal postings' },
  { slug: 'receivables-ageing', title: 'Receivables ageing', description: 'Unpaid invoices by how many days they are overdue.', category: 'receivables', kind: 'ageing', resource: 'reports', keywords: 'ar aging overdue invoices debtors' },
  { slug: 'customer-balances', title: 'Customer balances', description: 'What each customer owes, from the receivables ledger.', category: 'receivables', kind: 'asOf', resource: 'reports', keywords: 'debtors receivable outstanding' },
  { slug: 'sales-by-customer', title: 'Sales by customer', description: 'Approved invoices per customer: taxable value, tax and total.', category: 'receivables', kind: 'period', resource: 'reports', keywords: 'revenue invoices customers turnover' },
  { slug: 'payables-ageing', title: 'Payables ageing', description: 'Unpaid bills by how many days they are overdue.', category: 'payables', kind: 'ageing', resource: 'reports', keywords: 'ap aging overdue bills creditors' },
  { slug: 'vendor-balances', title: 'Vendor balances', description: 'What you owe each vendor, from the payables ledger.', category: 'payables', kind: 'asOf', resource: 'reports', keywords: 'creditors payable outstanding' },
  { slug: 'purchases-by-vendor', title: 'Purchases by vendor', description: 'Approved bills per vendor: taxable value, tax and total.', category: 'payables', kind: 'period', resource: 'reports', keywords: 'bills vendors spend' },
  { slug: 'gst-summary', title: 'GST summary', description: 'Output tax, reverse charge and input tax credit per component, from the books.', category: 'taxes', kind: 'period', resource: 'gst', keywords: 'gst cgst sgst igst cess itc tax' },
];

export function findReport(slug: string | undefined): ReportDef | undefined {
  return REPORTS.find((r) => r.slug === slug);
}

export function reportBySlug(slug: ReportSlug): ReportDef {
  const r = findReport(slug);
  if (!r) throw new Error(`Unknown report ${slug}`);
  return r;
}
