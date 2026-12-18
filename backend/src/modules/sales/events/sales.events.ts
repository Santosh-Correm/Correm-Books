import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const invoice = z.object({ invoiceId: z.uuid(), invoiceNumber: z.string(), customerId: z.uuid(), total: z.string(), status: z.string() });
const creditNote = z.object({ creditNoteId: z.uuid(), creditNoteNumber: z.string(), customerId: z.uuid(), total: z.string(), balance: z.string(), status: z.string() });
const estimate = z.object({ estimateId: z.uuid(), estimateNumber: z.string(), customerId: z.uuid(), total: z.string(), status: z.string() });
const salesOrder = z.object({ salesOrderId: z.uuid(), salesOrderNumber: z.string(), customerId: z.uuid(), total: z.string(), status: z.string() });
const payment = z.object({ paymentId: z.uuid(), paymentNumber: z.string(), customerId: z.uuid(), amount: z.string(), amountApplied: z.string() });
const deliveryChallan = z.object({ deliveryChallanId: z.uuid(), challanNumber: z.string(), customerId: z.uuid(), challanType: z.string(), total: z.string(), status: z.string() });
const recurringInvoice = z.object({ recurringInvoiceId: z.uuid(), profileName: z.string(), customerId: z.uuid(), status: z.string(), nextRunDate: z.string().nullable() });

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
  deliveryChallanIssued: defineEvent({ eventType: 'sales.delivery_challan.issued', eventVersion: 1, aggregateType: 'delivery_challan', description: 'A delivery challan was marked as open (goods dispatched to the customer; nothing is posted).', payload: deliveryChallan }),
  deliveryChallanDelivered: defineEvent({ eventType: 'sales.delivery_challan.delivered', eventVersion: 1, aggregateType: 'delivery_challan', description: 'The goods of a delivery challan were delivered.', payload: deliveryChallan }),
  deliveryChallanReturned: defineEvent({ eventType: 'sales.delivery_challan.returned', eventVersion: 1, aggregateType: 'delivery_challan', description: 'The goods of a delivery challan came back from the customer.', payload: deliveryChallan }),
  deliveryChallanReopened: defineEvent({ eventType: 'sales.delivery_challan.reopened', eventVersion: 1, aggregateType: 'delivery_challan', description: 'A delivered or returned challan was converted back to open.', payload: deliveryChallan }),
  deliveryChallanVoided: defineEvent({ eventType: 'sales.delivery_challan.voided', eventVersion: 1, aggregateType: 'delivery_challan', description: 'A delivery challan was voided.', payload: deliveryChallan }),
  deliveryChallanInvoiced: defineEvent({ eventType: 'sales.delivery_challan.invoiced', eventVersion: 1, aggregateType: 'delivery_challan', description: 'A delivery challan was converted into a draft invoice.', payload: deliveryChallan.extend({ invoiceId: z.uuid(), invoiceNumber: z.string() }) }),
  recurringInvoiceCreated: defineEvent({
    eventType: 'sales.recurring_invoice.invoice_created', eventVersion: 1, aggregateType: 'recurring_invoice',
    description: 'A recurring invoice profile made the invoice of one occurrence (as a draft; approval, when the profile asks for it, follows separately).',
    payload: recurringInvoice.extend({ occurrenceDate: z.string(), invoiceId: z.uuid(), invoiceNumber: z.string(), createdBy: z.enum(['system', 'user']) }),
  }),
  recurringInvoiceStopped: defineEvent({ eventType: 'sales.recurring_invoice.stopped', eventVersion: 1, aggregateType: 'recurring_invoice', description: 'A recurring invoice profile was stopped: no invoices are made until it is resumed.', payload: recurringInvoice }),
  recurringInvoiceResumed: defineEvent({ eventType: 'sales.recurring_invoice.resumed', eventVersion: 1, aggregateType: 'recurring_invoice', description: 'A stopped recurring invoice profile was resumed.', payload: recurringInvoice }),
  recurringInvoiceExpired: defineEvent({ eventType: 'sales.recurring_invoice.expired', eventVersion: 1, aggregateType: 'recurring_invoice', description: 'A recurring invoice profile has no occurrences left (its end date has passed).', payload: recurringInvoice }),
};
