import type { LucideIcon } from 'lucide-react';
import {
  AccountIcon, AccountingIcon, BankingIcon, CustomersIcon, DashboardIcon, EmployeesIcon, ExpensesIcon, GstIcon, ItemsIcon,
  PurchasesIcon, ReportsIcon, SalesIcon, TourIcon,
} from '@/constants/icons';
import type { Permission } from '@/utils/permissions';

export interface TourStep {
  id: string;
  title: string;
  icon: LucideIcon;
  body: string;
  tips: string[];
  /** Page the step opens (none = stay where the user is). */
  route?: string;
  /** Sidebar link to highlight (its `to`), or "account-menu" for the account menu button. */
  highlight?: string;
  /** Shown only to users who may view this. */
  permission?: Permission;
}

/**
 * The guided tour of CORREM BOOKS (Help & Tutorial in the account menu), modelled on the
 * Correm HRMS guide. Every statement here must stay true of the app: nothing is filed with
 * the government and payroll is not claimed to be statutorily compliant.
 */
export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to CORREM BOOKS',
    icon: TourIcon,
    body: 'This short tour shows you around your books: where to raise invoices and record bills, how stock and GST work, and where to find your reports. It takes about two minutes.',
    tips: [
      'Use Next and Back, or the → and ← keys on your keyboard.',
      'Click Skip or press Esc to close the tour at any time.',
      'Replay it whenever you like from Help & Tutorial in your account menu.',
    ],
  },
  {
    id: 'dashboard',
    title: 'Your dashboard',
    icon: DashboardIcon,
    route: '/dashboard',
    highlight: '/dashboard',
    body: 'Your business at a glance: what customers owe you, what you owe vendors, cash and bank balances, and profit for the year so far.',
    tips: [
      'Overdue invoices, unpaid bills and bank lines to categorise are counted at the top.',
      'Each card links to the report behind its figure.',
      'Click Refresh to load the latest figures.',
    ],
  },
  {
    id: 'contacts',
    title: 'Customers and vendors',
    icon: CustomersIcon,
    route: '/customers',
    highlight: '/customers',
    permission: ['customers', 'view'],
    body: 'Everyone you sell to or buy from, with their GST details, balances and statements.',
    tips: [
      "Click 'New customer' and enter the GSTIN so tax is worked out for the right place of supply.",
      'Open a customer to see their invoices, payments and statement.',
      'Vendors work the same way under Vendors.',
    ],
  },
  {
    id: 'sales',
    title: 'Sales',
    icon: SalesIcon,
    route: '/sales/invoices',
    highlight: '/sales',
    permission: ['sales', 'view'],
    body: 'From quote to payment: estimates, sales orders, invoices, payments received, credit notes, recurring invoices and delivery challans.',
    tips: [
      "Click 'New invoice', add the items, and save it as a draft.",
      'Approve the invoice to post it to the books, then record the payment against it.',
      'Use credit notes for returns and recurring invoices for repeat billing.',
    ],
  },
  {
    id: 'purchases',
    title: 'Purchases',
    icon: PurchasesIcon,
    route: '/purchases/bills',
    highlight: '/purchases',
    permission: ['purchases', 'view'],
    body: "From order to payment: purchase orders, vendors' bills, payments made, vendor credits, recurring bills and purchase returns.",
    tips: [
      "Record each vendor's bill, then approve it to post it.",
      'Record payments made against one or more bills.',
      'Recurring bills create bills on schedule for rent and other repeat costs.',
    ],
  },
  {
    id: 'banking',
    title: 'Banking',
    icon: BankingIcon,
    route: '/banking',
    highlight: '/banking',
    permission: ['banking', 'view'],
    body: 'Your bank and cash accounts. Import a bank statement and match or categorise each line, so the books agree with the bank.',
    tips: [
      'Import a statement file; CORREM BOOKS does not connect to your bank directly.',
      'Match a line to a payment already recorded, or categorise it to an account.',
      'Lines that are not real movements can be excluded.',
    ],
  },
  {
    id: 'accounting',
    title: 'Accounting',
    icon: AccountingIcon,
    route: '/accounting/chart-of-accounts',
    highlight: '/accounting',
    permission: ['accounting', 'view'],
    body: 'The chart of accounts, manual journals, budgets and the transaction lock that closes a period.',
    tips: [
      'Add accounts to the chart of accounts as you need them.',
      'Use a manual journal for entries no document creates.',
      'Lock the books up to a date once a period is closed.',
    ],
  },
  {
    id: 'expenses',
    title: 'Expenses',
    icon: ExpensesIcon,
    route: '/expenses',
    highlight: '/expenses',
    permission: ['expenses', 'view'],
    body: 'Day-to-day spending paid straight away, such as travel, fuel or office supplies, with the receipt attached.',
    tips: [
      "Click 'New expense' and choose the account it was paid from.",
      'Attach the receipt on the saved expense.',
      'GST on the expense is worked out from the rate you pick.',
    ],
  },
  {
    id: 'inventory',
    title: 'Stock & warehouses',
    icon: ItemsIcon,
    route: '/inventory/stock',
    highlight: '/inventory',
    permission: ['items', 'view'],
    body: 'Items that track stock, per warehouse, valued first-in first-out. Approved bills bring stock in and approved invoices take it out.',
    tips: [
      "Turn on 'Track inventory' on an item and enter its opening stock.",
      'Use an adjustment for damage or a stock count, and a transfer order to move stock between warehouses.',
      'Stock never goes below zero in any warehouse.',
    ],
  },
  {
    id: 'gst',
    title: 'GST & tax',
    icon: GstIcon,
    route: '/gst/returns',
    highlight: '/gst',
    permission: ['gst', 'view'],
    body: 'GSTR-1 and GSTR-3B prepared from your approved documents, and e-invoice records. You file on the GST portal yourself.',
    tips: [
      'Open a period to see each return section and download it.',
      "After filing on the portal, record the ARN and date with 'Mark as filed'.",
      'CORREM BOOKS is not connected to the GST portal or the e-invoice IRP.',
    ],
  },
  {
    id: 'reports',
    title: 'Reports',
    icon: ReportsIcon,
    route: '/reports',
    highlight: '/reports',
    permission: ['reports', 'view'],
    body: 'Profit and loss, balance sheet, cash flow, ageing, GST and stock reports, always worked out from the ledger.',
    tips: [
      'Pick a report, then choose the period it covers.',
      'Download a report as CSV to work with it elsewhere.',
    ],
  },
  {
    id: 'employees',
    title: 'Employees & payroll',
    icon: EmployeesIcon,
    route: '/employees',
    highlight: '/employees',
    permission: ['employees', 'view'],
    body: 'Employee records and monthly pay runs that post salaries to the books.',
    tips: [
      'Pay amounts are entered by you; PF, ESI and professional tax use only the rates you enter in Payroll settings.',
      'Those calculations are not verified as statutorily compliant: check them before you pay.',
    ],
  },
  {
    id: 'account',
    title: 'Your account menu',
    icon: AccountIcon,
    highlight: 'account-menu',
    body: 'Settings, Help & Tutorial, light or dark mode and Log out are in your account menu at the bottom of the sidebar.',
    tips: [
      'Settings has your organisation profile, numbering, payment terms, the transaction lock and your own preferences.',
      'For anything else, ask Bubble, the Correm Suite support assistant.',
    ],
  },
];
