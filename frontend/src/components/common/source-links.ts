/** Ledger source types (journal postings) → readable label and the page of the source record. */
const SOURCES: Record<string, { label: string; path?: (id: string) => string }> = {
  invoice: { label: 'Invoice', path: (id) => `/sales/invoices/${id}` },
  customer_payment: { label: 'Payment received', path: (id) => `/sales/payments/${id}` },
  credit_note: { label: 'Credit note', path: (id) => `/sales/credit-notes/${id}` },
  credit_note_refund: { label: 'Credit note refund' },
  customer_opening_balance: { label: 'Opening balance', path: (id) => `/customers/${id}` },
  bill: { label: 'Bill', path: (id) => `/purchases/bills/${id}` },
  vendor_payment: { label: 'Payment made', path: (id) => `/purchases/payments/${id}` },
  vendor_credit: { label: 'Vendor credit', path: (id) => `/purchases/vendor-credits/${id}` },
  vendor_credit_refund: { label: 'Vendor credit refund' },
  vendor_opening_balance: { label: 'Opening balance', path: (id) => `/vendors/${id}` },
  expense: { label: 'Expense', path: (id) => `/expenses/${id}` },
  expense_reimbursement: { label: 'Reimbursement' },
  manual_journal: { label: 'Manual journal', path: (id) => `/accounting/journals/${id}` },
  bank_transfer: { label: 'Bank transfer', path: (id) => `/banking/transfers/${id}` },
  bank_statement_line: { label: 'Bank transaction' },
  payroll_run: { label: 'Payroll run', path: (id) => `/employees/payroll/${id}` },
  payroll_payment: { label: 'Payroll payment', path: (id) => `/employees/payroll/${id}` },
};

export function sourceLabel(type: string): string {
  return SOURCES[type]?.label ?? type.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function sourcePath(type: string, id: string | null | undefined): string | undefined {
  return id ? SOURCES[type]?.path?.(id) : undefined;
}
