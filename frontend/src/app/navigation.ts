import type { LucideIcon } from 'lucide-react';
import {
  AccountingIcon, AutomationIcon, BankingIcon, CustomersIcon, DashboardIcon, EmployeesIcon, ExpensesIcon, GstIcon, HelpIcon,
  IntegrationsIcon, ItemsIcon, ProjectsIcon, PurchasesIcon, ReportsIcon, SalesIcon, SecurityIcon, SettingsIcon, VendorsIcon,
} from '@/constants/icons';
import type { Permission } from '@/utils/permissions';

export interface NavLeaf {
  label: string;
  to: string;
  permission?: Permission;
  /** Shown with a "Not available yet" marker (no backend API). */
  unavailable?: boolean;
}

export interface NavItem extends NavLeaf {
  icon: LucideIcon;
  children?: NavLeaf[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** Sidebar structure: the 16 modules in the agreed groups (HRMS-style group headings). */
export const NAVIGATION: NavGroup[] = [
  { label: 'Overview', items: [{ label: 'Dashboard', to: '/dashboard', icon: DashboardIcon }] },
  {
    label: 'Contacts',
    items: [
      { label: 'Customers', to: '/customers', icon: CustomersIcon, permission: ['customers', 'view'] },
      { label: 'Vendors', to: '/vendors', icon: VendorsIcon, permission: ['vendors', 'view'] },
    ],
  },
  {
    label: 'Sales & Purchases',
    items: [
      {
        label: 'Sales', to: '/sales', icon: SalesIcon, permission: ['sales', 'view'],
        children: [
          { label: 'Estimates', to: '/sales/estimates' },
          { label: 'Sales Orders', to: '/sales/orders' },
          { label: 'Invoices', to: '/sales/invoices' },
          { label: 'Payments Received', to: '/sales/payments' },
          { label: 'Credit Notes', to: '/sales/credit-notes' },
          { label: 'Recurring Invoices', to: '/sales/recurring-invoices' },
          { label: 'Delivery Challans', to: '/sales/delivery-challans' },
        ],
      },
      {
        label: 'Purchases', to: '/purchases', icon: PurchasesIcon, permission: ['purchases', 'view'],
        children: [
          { label: 'Purchase Orders', to: '/purchases/orders' },
          { label: 'Bills', to: '/purchases/bills' },
          { label: 'Payments Made', to: '/purchases/payments' },
          { label: 'Vendor Credits', to: '/purchases/vendor-credits' },
          { label: 'Recurring Bills', to: '/purchases/recurring-bills' },
          { label: 'Purchase Returns', to: '/purchases/returns' },
        ],
      },
    ],
  },
  {
    label: 'Finance',
    items: [
      {
        label: 'Accounting', to: '/accounting', icon: AccountingIcon, permission: ['accounting', 'view'],
        children: [
          { label: 'Chart of Accounts', to: '/accounting/chart-of-accounts' },
          { label: 'Journals', to: '/accounting/journals' },
          { label: 'General Ledger', to: '/accounting/general-ledger', permission: ['reports', 'view'] },
          { label: 'Trial Balance', to: '/accounting/trial-balance', permission: ['reports', 'view'] },
          { label: 'Budgets', to: '/accounting/budgets' },
        ],
      },
      {
        label: 'Banking', to: '/banking', icon: BankingIcon, permission: ['banking', 'view'],
        children: [
          { label: 'Accounts', to: '/banking' },
          { label: 'Transfers', to: '/banking/transfers' },
        ],
      },
      { label: 'Expenses', to: '/expenses', icon: ExpensesIcon, permission: ['expenses', 'view'] },
    ],
  },
  {
    label: 'Products & Compliance',
    items: [
      {
        label: 'Inventory', to: '/inventory', icon: ItemsIcon, permission: ['items', 'view'],
        children: [
          { label: 'Items', to: '/inventory/items' },
          { label: 'Stock & Warehouses', to: '/inventory/stock', unavailable: true },
        ],
      },
      {
        label: 'GST & Tax', to: '/gst', icon: GstIcon, permission: ['gst', 'view'],
        children: [
          { label: 'GST Summary', to: '/gst' },
          { label: 'Tax Rates', to: '/gst/tax-rates' },
          { label: 'GST Returns', to: '/gst/returns' },
          { label: 'e-Invoices', to: '/gst/e-invoices' },
        ],
      },
    ],
  },
  { label: 'Insights', items: [{ label: 'Reports', to: '/reports', icon: ReportsIcon, permission: ['reports', 'view'] }] },
  {
    label: 'Operations',
    items: [
      {
        label: 'Employees & Payroll', to: '/employees', icon: EmployeesIcon, permission: ['employees', 'view'],
        children: [
          { label: 'Employees', to: '/employees' },
          { label: 'Payroll', to: '/employees/payroll', permission: ['payroll', 'view'] },
          { label: 'Statutory summary', to: '/employees/payroll/statutory-summary', permission: ['payroll', 'view'] },
          { label: 'Payroll settings', to: '/employees/payroll/settings', permission: ['payroll', 'view'] },
        ],
      },
      {
        label: 'Projects', to: '/projects', icon: ProjectsIcon, permission: ['projects', 'view'],
        children: [
          { label: 'Projects', to: '/projects' },
          { label: 'Timesheets', to: '/projects/timesheets' },
        ],
      },
      { label: 'Automation & Approvals', to: '/automation', icon: AutomationIcon, permission: ['approvals', 'view'] },
    ],
  },
  {
    label: 'Administration',
    items: [
      { label: 'Security & Users', to: '/security', icon: SecurityIcon },
      { label: 'Integrations & APIs', to: '/integrations', icon: IntegrationsIcon, permission: ['integrations', 'view'] },
    ],
  },
];

/**
 * Pages opened from the account menu (bottom of the sidebar), as in Correm HRMS: not in the
 * sidebar, but still found by search.
 */
export const ACCOUNT_DESTINATIONS: NavGroup = {
  label: 'Account',
  items: [
    { label: 'Settings', to: '/settings', icon: SettingsIcon, permission: ['settings', 'view'] },
    { label: 'My preferences', to: '/settings/preferences', icon: SettingsIcon },
    { label: 'Help & Tutorial', to: '/help', icon: HelpIcon },
  ],
};

/** Every navigation destination, flattened (command palette, tests). */
export function allDestinations(groups: NavGroup[] = [...NAVIGATION, ACCOUNT_DESTINATIONS]): (NavLeaf & { group: string; parent?: string })[] {
  return groups.flatMap((g) =>
    g.items.flatMap((i) => [
      { label: i.label, to: i.to, group: g.label, ...(i.permission ? { permission: i.permission } : {}), ...(i.unavailable ? { unavailable: true } : {}) },
      ...(i.children ?? []).map((c) => ({ ...c, group: g.label, parent: i.label, ...(c.permission ?? i.permission ? { permission: c.permission ?? i.permission } : {}) })),
    ]),
  );
}
