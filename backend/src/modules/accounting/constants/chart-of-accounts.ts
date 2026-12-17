import type { AccountSubtype, AccountType } from '../../../generated/tenant/client.js';

/** Account type implied by each subtype (the subtype is chosen; the type follows). */
export const TYPE_OF_SUBTYPE: Record<AccountSubtype, AccountType> = {
  cash: 'asset',
  bank: 'asset',
  accounts_receivable: 'asset',
  other_current_asset: 'asset',
  stock: 'asset',
  fixed_asset: 'asset',
  other_asset: 'asset',
  accounts_payable: 'liability',
  other_current_liability: 'liability',
  credit_card: 'liability',
  long_term_liability: 'liability',
  other_liability: 'liability',
  equity: 'equity',
  income: 'income',
  other_income: 'income',
  cost_of_goods_sold: 'expense',
  expense: 'expense',
  other_expense: 'expense',
};

/** Debit-normal types: assets and expenses grow with debits. */
export const DEBIT_NORMAL: ReadonlySet<AccountType> = new Set(['asset', 'expense']);

/** Subtypes only the system maintains (sub-ledgers depend on there being exactly one). */
export const SYSTEM_ONLY_SUBTYPES: ReadonlySet<AccountSubtype> = new Set(['accounts_receivable', 'accounts_payable']);

/** Accounts money can be received into or paid from. */
export const PAYMENT_ACCOUNT_SUBTYPES: ReadonlySet<AccountSubtype> = new Set(['cash', 'bank', 'credit_card', 'other_current_asset']);

/**
 * System accounts that hold tax or stock balances: they have a payment-capable
 * subtype but money is never received into or paid out of them directly.
 */
export const NOT_FOR_PAYMENT_KEYS: ReadonlySet<string> = new Set(['input_cgst', 'input_sgst', 'input_igst', 'tds_receivable', 'inventory_asset']);

/** Input GST accounts: debited only by the GST computation, never chosen as a purchase or expense line's account. */
export const INPUT_TAX_KEYS: ReadonlySet<string> = new Set(['input_cgst', 'input_sgst', 'input_igst']);

export const SYSTEM_ACCOUNT_KEYS = [
  'petty_cash',
  'undeposited_funds',
  'accounts_receivable',
  'inventory_asset',
  'input_cgst',
  'input_sgst',
  'input_igst',
  'tds_receivable',
  'accounts_payable',
  'output_cgst',
  'output_sgst',
  'output_igst',
  'reverse_charge_payable',
  'tds_payable',
  'employee_reimbursements',
  'owners_equity',
  'retained_earnings',
  'opening_balance_offset',
  'sales',
  'other_income',
  'cost_of_goods_sold',
  'general_expense',
  'bank_charges',
  'round_off',
  'bad_debts',
] as const;
export type SystemAccountKey = (typeof SYSTEM_ACCOUNT_KEYS)[number];

export interface DefaultAccount {
  code: string;
  name: string;
  subtype: AccountSubtype;
  systemKey?: SystemAccountKey;
  description?: string;
}

/**
 * Starting chart of accounts for an Indian business (generic accounting
 * headings). Every organisation can rename, add and deactivate accounts;
 * accounts with a system key are what the system posts to automatically.
 */
export const DEFAULT_CHART: readonly DefaultAccount[] = [
  { code: '1000', name: 'Petty Cash', subtype: 'cash', systemKey: 'petty_cash' },
  { code: '1010', name: 'Undeposited Funds', subtype: 'cash', systemKey: 'undeposited_funds', description: 'Receipts not yet deposited in a bank account.' },
  { code: '1100', name: 'Accounts Receivable', subtype: 'accounts_receivable', systemKey: 'accounts_receivable' },
  { code: '1200', name: 'Inventory Asset', subtype: 'stock', systemKey: 'inventory_asset' },
  { code: '1300', name: 'Input CGST', subtype: 'other_current_asset', systemKey: 'input_cgst' },
  { code: '1301', name: 'Input SGST', subtype: 'other_current_asset', systemKey: 'input_sgst' },
  { code: '1302', name: 'Input IGST', subtype: 'other_current_asset', systemKey: 'input_igst' },
  { code: '1310', name: 'TDS Receivable', subtype: 'other_current_asset', systemKey: 'tds_receivable' },
  { code: '1400', name: 'Prepaid Expenses', subtype: 'other_current_asset' },
  { code: '1410', name: 'Advance Tax', subtype: 'other_current_asset' },
  { code: '1500', name: 'Furniture and Equipment', subtype: 'fixed_asset' },
  { code: '1510', name: 'Computers', subtype: 'fixed_asset' },
  { code: '2000', name: 'Accounts Payable', subtype: 'accounts_payable', systemKey: 'accounts_payable' },
  { code: '2100', name: 'Output CGST', subtype: 'other_current_liability', systemKey: 'output_cgst' },
  { code: '2101', name: 'Output SGST', subtype: 'other_current_liability', systemKey: 'output_sgst' },
  { code: '2102', name: 'Output IGST', subtype: 'other_current_liability', systemKey: 'output_igst' },
  { code: '2110', name: 'GST Payable under Reverse Charge', subtype: 'other_current_liability', systemKey: 'reverse_charge_payable' },
  { code: '2120', name: 'TDS Payable', subtype: 'other_current_liability', systemKey: 'tds_payable' },
  { code: '2200', name: 'Employee Reimbursements', subtype: 'other_current_liability', systemKey: 'employee_reimbursements' },
  { code: '2500', name: 'Long-term Loans', subtype: 'long_term_liability' },
  { code: '3000', name: "Owner's Equity", subtype: 'equity', systemKey: 'owners_equity' },
  { code: '3100', name: 'Retained Earnings', subtype: 'equity', systemKey: 'retained_earnings' },
  { code: '3200', name: 'Opening Balance Offset', subtype: 'equity', systemKey: 'opening_balance_offset', description: 'Balancing entry for opening balances brought forward.' },
  { code: '3300', name: 'Drawings', subtype: 'equity' },
  { code: '4000', name: 'Sales', subtype: 'income', systemKey: 'sales' },
  { code: '4100', name: 'Service Income', subtype: 'income' },
  { code: '4900', name: 'Other Income', subtype: 'other_income', systemKey: 'other_income' },
  { code: '4910', name: 'Interest Income', subtype: 'other_income' },
  { code: '5000', name: 'Cost of Goods Sold', subtype: 'cost_of_goods_sold', systemKey: 'cost_of_goods_sold' },
  { code: '6000', name: 'General Expenses', subtype: 'expense', systemKey: 'general_expense' },
  { code: '6010', name: 'Advertising and Marketing', subtype: 'expense' },
  { code: '6020', name: 'Bank Fees and Charges', subtype: 'expense', systemKey: 'bank_charges' },
  { code: '6030', name: 'Rent Expense', subtype: 'expense' },
  { code: '6040', name: 'Salaries and Employee Wages', subtype: 'expense' },
  { code: '6050', name: 'Office Supplies', subtype: 'expense' },
  { code: '6060', name: 'Travel Expense', subtype: 'expense' },
  { code: '6070', name: 'Telephone and Internet', subtype: 'expense' },
  { code: '6080', name: 'Repairs and Maintenance', subtype: 'expense' },
  { code: '6090', name: 'Professional Fees', subtype: 'expense' },
  { code: '6100', name: 'Printing and Stationery', subtype: 'expense' },
  { code: '6110', name: 'Utilities', subtype: 'expense' },
  { code: '6120', name: 'Depreciation', subtype: 'expense' },
  { code: '6900', name: 'Rounding Off', subtype: 'other_expense', systemKey: 'round_off' },
  { code: '6910', name: 'Bad Debts', subtype: 'other_expense', systemKey: 'bad_debts' },
];
