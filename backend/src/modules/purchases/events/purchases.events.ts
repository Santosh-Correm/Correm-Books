import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const vendorCredit = z.object({ vendorCreditId: z.uuid(), vendorCreditNumber: z.string(), vendorId: z.uuid(), total: z.string(), balance: z.string(), status: z.string() });
const bill = z.object({ billId: z.uuid(), billNumber: z.string(), vendorId: z.uuid(), total: z.string(), status: z.string() });
const purchaseOrder = z.object({ purchaseOrderId: z.uuid(), purchaseOrderNumber: z.string(), vendorId: z.uuid(), total: z.string(), status: z.string() });
const payment = z.object({ paymentId: z.uuid(), paymentNumber: z.string(), vendorId: z.uuid(), amount: z.string(), amountApplied: z.string() });
const purchaseReturn = z.object({ purchaseReturnId: z.uuid(), purchaseReturnNumber: z.string(), vendorId: z.uuid(), billId: z.uuid(), total: z.string(), status: z.string() });
const recurringBill = z.object({ recurringBillId: z.uuid(), profileNumber: z.string(), vendorId: z.uuid(), occurrenceDate: z.string(), billId: z.uuid(), billNumber: z.string(), createdByType: z.enum(['system', 'user']) });

export const PurchaseEvents = {
  billApproved: defineEvent({ eventType: 'purchases.bill.approved', eventVersion: 1, aggregateType: 'bill', description: 'A bill was approved (opened) and posted to the ledger.', payload: bill }),
  billVoided: defineEvent({ eventType: 'purchases.bill.voided', eventVersion: 1, aggregateType: 'bill', description: 'A bill was voided and its posting reversed.', payload: bill }),
  billPaymentApplied: defineEvent({ eventType: 'purchases.bill.payment_applied', eventVersion: 1, aggregateType: 'bill', description: 'A vendor payment or vendor credit was applied to (or released from) a bill.', payload: bill.extend({ amountApplied: z.string(), balanceDue: z.string(), source: z.enum(['payment', 'credit']).optional() }) }),
  paymentRecorded: defineEvent({ eventType: 'purchases.payment.recorded', eventVersion: 1, aggregateType: 'vendor_payment', description: 'A payment to a vendor was recorded and posted.', payload: payment }),
  paymentVoided: defineEvent({ eventType: 'purchases.payment.voided', eventVersion: 1, aggregateType: 'vendor_payment', description: 'A vendor payment was voided; allocations were removed and the posting reversed.', payload: payment }),
  vendorCreditApproved: defineEvent({ eventType: 'purchases.vendor_credit.approved', eventVersion: 1, aggregateType: 'vendor_credit', description: 'A vendor credit was approved and posted (reduces the payable and input tax).', payload: vendorCredit }),
  vendorCreditApplied: defineEvent({ eventType: 'purchases.vendor_credit.applied', eventVersion: 1, aggregateType: 'vendor_credit', description: 'Vendor credit balance was applied to (or released from) bills.', payload: vendorCredit }),
  vendorCreditRefunded: defineEvent({ eventType: 'purchases.vendor_credit.refunded', eventVersion: 1, aggregateType: 'vendor_credit', description: 'A refund was received from the vendor against a vendor credit and posted.', payload: vendorCredit }),
  vendorCreditVoided: defineEvent({ eventType: 'purchases.vendor_credit.voided', eventVersion: 1, aggregateType: 'vendor_credit', description: 'A vendor credit was voided and its posting reversed.', payload: vendorCredit }),
  purchaseOrderIssued: defineEvent({ eventType: 'purchases.purchase_order.issued', eventVersion: 1, aggregateType: 'purchase_order', description: 'A purchase order was issued to the vendor and can be billed.', payload: purchaseOrder }),
  purchaseOrderClosed: defineEvent({ eventType: 'purchases.purchase_order.closed', eventVersion: 1, aggregateType: 'purchase_order', description: 'A purchase order was closed: fully billed (automatic) or closed by hand.', payload: purchaseOrder.extend({ automatic: z.boolean() }) }),
  purchaseOrderReopened: defineEvent({ eventType: 'purchases.purchase_order.reopened', eventVersion: 1, aggregateType: 'purchase_order', description: 'A closed purchase order is open again (reopened by hand, or a bill against it was voided).', payload: purchaseOrder.extend({ automatic: z.boolean() }) }),
  purchaseOrderVoided: defineEvent({ eventType: 'purchases.purchase_order.voided', eventVersion: 1, aggregateType: 'purchase_order', description: 'A purchase order was cancelled (voided).', payload: purchaseOrder }),
  purchaseReturnReturned: defineEvent({ eventType: 'purchases.purchase_return.returned', eventVersion: 1, aggregateType: 'purchase_return', description: 'Goods on a purchase return were sent back to the vendor (nothing is posted).', payload: purchaseReturn }),
  purchaseReturnCredited: defineEvent({ eventType: 'purchases.purchase_return.credited', eventVersion: 1, aggregateType: 'purchase_return', description: 'A draft vendor credit was created from a purchase return.', payload: purchaseReturn.extend({ vendorCreditId: z.uuid(), vendorCreditNumber: z.string() }) }),
  purchaseReturnVoided: defineEvent({ eventType: 'purchases.purchase_return.voided', eventVersion: 1, aggregateType: 'purchase_return', description: 'A purchase return was voided; its quantities can be returned again.', payload: purchaseReturn }),
  recurringBillCreated: defineEvent({ eventType: 'purchases.recurring_bill.bill_created', eventVersion: 1, aggregateType: 'recurring_bill', description: 'A recurring bill profile created the bill of one occurrence (a draft; approved separately when the profile says so).', payload: recurringBill }),
};
