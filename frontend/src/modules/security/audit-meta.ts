import type { Resource } from '@/utils/permissions';

/**
 * Suggestions for the audit log filters (typed values are sent as-is; the
 * backend matches them exactly). Taken from the record types and actions the
 * backend writes today.
 */
export const ENTITY_TYPE_SUGGESTIONS = [
  'account', 'attachment', 'bank_account', 'bank_reconciliation', 'bank_statement', 'bank_statement_line', 'bank_transfer', 'bill', 'credit_note', 'customer',
  'customer_payment', 'estimate', 'expense', 'invoice', 'item', 'journal_entry', 'number_series', 'payment_term', 'purchase_order', 'sales_order', 'session',
  'settings', 'tax_rate', 'vendor', 'vendor_credit', 'vendor_payment',
];

export const ACTION_SUGGESTIONS = [
  'session.created', 'session.revoked', 'settings.updated', 'books.locked', 'books.unlocked', 'number_series.updated', 'payment_term.created', 'payment_term.updated',
  'payment_term.deleted', 'customer.created', 'customer.updated', 'customer.deleted', 'customer.imported', 'vendor.created', 'vendor.updated', 'vendor.deleted',
  'vendor.imported', 'item.created', 'item.updated', 'invoice.created', 'invoice.updated', 'invoice.approved', 'invoice.sent', 'invoice.voided', 'invoice.deleted',
  'customer_payment.recorded', 'customer_payment.voided', 'credit_note.approved', 'credit_note.applied', 'credit_note.refunded', 'bill.created', 'bill.approved',
  'bill.voided', 'vendor_payment.recorded', 'vendor_payment.voided', 'vendor_credit.approved', 'expense.submitted', 'expense.approved', 'expense.rejected',
  'expense.reimbursed', 'expense.voided', 'bank_statement.imported', 'bank_transfer.created', 'bank_reconciliation.completed', 'account.created', 'tax_rate.updated', 'journal.posted', 'journal.reversed',
  'attachment.added', 'attachment.removed',
];

/** Where an audited record can be opened, and the permission that page needs. */
const RECORD_PAGES: Record<string, { resource: Resource; path: (id: string) => string }> = {
  customer: { resource: 'customers', path: (id) => `/customers/${id}` },
  vendor: { resource: 'vendors', path: (id) => `/vendors/${id}` },
  item: { resource: 'items', path: (id) => `/inventory/items/${id}` },
  invoice: { resource: 'sales', path: (id) => `/sales/invoices/${id}` },
  estimate: { resource: 'sales', path: (id) => `/sales/estimates/${id}` },
  sales_order: { resource: 'sales', path: (id) => `/sales/orders/${id}` },
  customer_payment: { resource: 'sales', path: (id) => `/sales/payments/${id}` },
  credit_note: { resource: 'sales', path: (id) => `/sales/credit-notes/${id}` },
  bill: { resource: 'purchases', path: (id) => `/purchases/bills/${id}` },
  purchase_order: { resource: 'purchases', path: (id) => `/purchases/orders/${id}` },
  vendor_payment: { resource: 'purchases', path: (id) => `/purchases/payments/${id}` },
  vendor_credit: { resource: 'purchases', path: (id) => `/purchases/vendor-credits/${id}` },
  expense: { resource: 'expenses', path: (id) => `/expenses/${id}` },
  bank_transfer: { resource: 'banking', path: (id) => `/banking/transfers/${id}` },
  settings: { resource: 'settings', path: () => '/settings/organisation' },
  number_series: { resource: 'settings', path: () => '/settings/numbering' },
  payment_term: { resource: 'settings', path: () => '/settings/payment-terms' },
  tax_rate: { resource: 'gst', path: () => '/gst/tax-rates' },
};

/** The page of an audited record, when one exists and the role may open it. */
export function recordPath(entityType: string, entityId: string | null, can: (r: Resource, a: 'view') => boolean): string | undefined {
  const p = RECORD_PAGES[entityType];
  if (!p || !entityId || !can(p.resource, 'view')) return undefined;
  return p.path(entityId);
}

/** An audit value as plain text (rendered as text, never as HTML). */
export function auditValueText(v: unknown): string {
  if (v === undefined) return '(not set)';
  if (v === null) return '(empty)';
  if (typeof v === 'string') return v === '' ? '(empty text)' : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return '(value cannot be shown)';
  }
}
