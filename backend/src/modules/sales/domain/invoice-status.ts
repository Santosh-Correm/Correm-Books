import type { InvoiceStatus } from '../../../generated/tenant/client.js';

/** Status of an approved invoice from its payment position (draft and void are set explicitly). */
export function paymentStatus(inv: { amountPaidZero: boolean; balanceDueZero: boolean; sent: boolean }): InvoiceStatus {
  if (inv.balanceDueZero) return 'paid';
  if (!inv.amountPaidZero) return 'partially_paid';
  return inv.sent ? 'sent' : 'approved';
}

/** Statuses in which an invoice is posted and can receive payments. */
export const OPEN_STATUSES: readonly InvoiceStatus[] = ['approved', 'sent', 'partially_paid'];
