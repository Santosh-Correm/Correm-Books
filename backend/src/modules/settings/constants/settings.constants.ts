/** Documents that take their number from an organisation number series. */
export const DOCUMENT_TYPES = [
  'invoice',
  'credit_note',
  'customer_payment',
  'estimate',
  'sales_order',
  'delivery_challan',
  'purchase_order',
  'vendor_payment',
  'vendor_credit',
  'purchase_return',
  'recurring_bill',
  'expense',
  'manual_journal',
  'employee',
  'payroll_run',
  'inventory_adjustment',
  'transfer_order',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** Defaults for a new organisation; every value is editable in Settings. */
export const DEFAULT_NUMBER_SERIES: Record<DocumentType, { prefix: string; padding: number }> = {
  invoice: { prefix: 'INV-', padding: 6 },
  credit_note: { prefix: 'CN-', padding: 6 },
  customer_payment: { prefix: 'PR-', padding: 6 },
  estimate: { prefix: 'EST-', padding: 6 },
  sales_order: { prefix: 'SO-', padding: 6 },
  delivery_challan: { prefix: 'DC-', padding: 6 },
  purchase_order: { prefix: 'PO-', padding: 6 },
  vendor_payment: { prefix: 'VP-', padding: 6 },
  vendor_credit: { prefix: 'VC-', padding: 6 },
  purchase_return: { prefix: 'PRT-', padding: 6 },
  recurring_bill: { prefix: 'RB-', padding: 5 },
  expense: { prefix: 'EXP-', padding: 6 },
  manual_journal: { prefix: 'MJ-', padding: 6 },
  employee: { prefix: 'EMP-', padding: 4 },
  payroll_run: { prefix: 'PAY-', padding: 5 },
  inventory_adjustment: { prefix: 'ADJ-', padding: 6 },
  transfer_order: { prefix: 'TO-', padding: 6 },
};

export const DEFAULT_PAYMENT_TERMS: readonly { name: string; days: number }[] = [
  { name: 'Due on Receipt', days: 0 },
  { name: 'Net 15', days: 15 },
  { name: 'Net 30', days: 30 },
  { name: 'Net 45', days: 45 },
  { name: 'Net 60', days: 60 },
];

export const THEMES = ['system', 'light', 'dark'] as const;
