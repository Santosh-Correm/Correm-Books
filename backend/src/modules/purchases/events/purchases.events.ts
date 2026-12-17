import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const bill = z.object({ billId: z.uuid(), billNumber: z.string(), vendorId: z.uuid(), total: z.string(), status: z.string() });
const payment = z.object({ paymentId: z.uuid(), paymentNumber: z.string(), vendorId: z.uuid(), amount: z.string(), amountApplied: z.string() });

export const PurchaseEvents = {
  billApproved: defineEvent({ eventType: 'purchases.bill.approved', eventVersion: 1, aggregateType: 'bill', description: 'A bill was approved (opened) and posted to the ledger.', payload: bill }),
  billVoided: defineEvent({ eventType: 'purchases.bill.voided', eventVersion: 1, aggregateType: 'bill', description: 'A bill was voided and its posting reversed.', payload: bill }),
  billPaymentApplied: defineEvent({ eventType: 'purchases.bill.payment_applied', eventVersion: 1, aggregateType: 'bill', description: 'A vendor payment was applied to (or released from) a bill.', payload: bill.extend({ amountApplied: z.string(), balanceDue: z.string() }) }),
  paymentRecorded: defineEvent({ eventType: 'purchases.payment.recorded', eventVersion: 1, aggregateType: 'vendor_payment', description: 'A payment to a vendor was recorded and posted.', payload: payment }),
  paymentVoided: defineEvent({ eventType: 'purchases.payment.voided', eventVersion: 1, aggregateType: 'vendor_payment', description: 'A vendor payment was voided; allocations were removed and the posting reversed.', payload: payment }),
};
