import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const invoice = z.object({ invoiceId: z.uuid(), invoiceNumber: z.string(), customerId: z.uuid(), total: z.string(), status: z.string() });
const creditNote = z.object({ creditNoteId: z.uuid(), creditNoteNumber: z.string(), customerId: z.uuid(), total: z.string(), balance: z.string(), status: z.string() });
const estimate = z.object({ estimateId: z.uuid(), estimateNumber: z.string(), customerId: z.uuid(), total: z.string(), status: z.string() });
const salesOrder = z.object({ salesOrderId: z.uuid(), salesOrderNumber: z.string(), customerId: z.uuid(), total: z.string(), status: z.string() });
const payment = z.object({ paymentId: z.uuid(), paymentNumber: z.string(), customerId: z.uuid(), amount: z.string(), amountApplied: z.string() });

export const SalesEvents = {
  invoiceApproved: defineEvent({ eventType: 'sales.invoice.approved', eventVersion: 1, aggregateType: 'invoice', description: 'An invoice was approved and posted to the ledger.', payload: invoice }),
  invoiceSent: defineEvent({ eventType: 'sales.invoice.sent', eventVersion: 1, aggregateType: 'invoice', description: 'An invoice was marked as sent to the customer.', payload: invoice }),
  invoiceVoided: defineEvent({ eventType: 'sales.invoice.voided', eventVersion: 1, aggregateType: 'invoice', description: 'An invoice was voided and its posting reversed.', payload: invoice }),
  invoicePaymentApplied: defineEvent({ eventType: 'sales.invoice.payment_applied', eventVersion: 1, aggregateType: 'invoice', description: 'A payment or credit note was applied to (or released from) an invoice; status may now be partially paid or paid.', payload: invoice.extend({ amountApplied: z.string(), balanceDue: z.string(), source: z.enum(['payment', 'credit']).optional() }) }),
  paymentRecorded: defineEvent({ eventType: 'sales.payment.recorded', eventVersion: 1, aggregateType: 'customer_payment', description: 'A customer payment was recorded and posted.', payload: payment }),
  paymentVoided: defineEvent({ eventType: 'sales.payment.voided', eventVersion: 1, aggregateType: 'customer_payment', description: 'A customer payment was voided; allocations were removed and the posting reversed.', payload: payment }),
  creditNoteApproved: defineEvent({ eventType: 'sales.credit_note.approved', eventVersion: 1, aggregateType: 'credit_note', description: 'A credit note was approved and posted (reduces the customer receivable and output tax).', payload: creditNote }),
  creditNoteApplied: defineEvent({ eventType: 'sales.credit_note.applied', eventVersion: 1, aggregateType: 'credit_note', description: 'Credit note balance was applied to (or released from) invoices.', payload: creditNote }),
  creditNoteRefunded: defineEvent({ eventType: 'sales.credit_note.refunded', eventVersion: 1, aggregateType: 'credit_note', description: 'Part of a credit note was refunded to the customer and posted.', payload: creditNote }),
  creditNoteVoided: defineEvent({ eventType: 'sales.credit_note.voided', eventVersion: 1, aggregateType: 'credit_note', description: 'A credit note was voided and its posting reversed.', payload: creditNote }),
  estimateAccepted: defineEvent({ eventType: 'sales.estimate.accepted', eventVersion: 1, aggregateType: 'estimate', description: 'The customer accepted an estimate.', payload: estimate }),
  estimateDeclined: defineEvent({ eventType: 'sales.estimate.declined', eventVersion: 1, aggregateType: 'estimate', description: 'The customer declined an estimate.', payload: estimate }),
  estimateConverted: defineEvent({ eventType: 'sales.estimate.converted', eventVersion: 1, aggregateType: 'estimate', description: 'An estimate was converted into a draft invoice or sales order.', payload: estimate.extend({ to: z.enum(['invoice', 'sales_order']), documentId: z.uuid() }) }),
  salesOrderConfirmed: defineEvent({ eventType: 'sales.sales_order.confirmed', eventVersion: 1, aggregateType: 'sales_order', description: 'A sales order was confirmed and can be invoiced.', payload: salesOrder }),
  salesOrderClosed: defineEvent({ eventType: 'sales.sales_order.closed', eventVersion: 1, aggregateType: 'sales_order', description: 'A sales order was closed: fully invoiced (automatic) or closed by hand.', payload: salesOrder.extend({ automatic: z.boolean() }) }),
  salesOrderReopened: defineEvent({ eventType: 'sales.sales_order.reopened', eventVersion: 1, aggregateType: 'sales_order', description: 'A closed sales order is open again (reopened by hand, or an invoice against it was voided).', payload: salesOrder.extend({ automatic: z.boolean() }) }),
  salesOrderVoided: defineEvent({ eventType: 'sales.sales_order.voided', eventVersion: 1, aggregateType: 'sales_order', description: 'A sales order was voided.', payload: salesOrder }),
};
