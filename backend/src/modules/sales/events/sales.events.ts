import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const invoice = z.object({ invoiceId: z.uuid(), invoiceNumber: z.string(), customerId: z.uuid(), total: z.string(), status: z.string() });
const payment = z.object({ paymentId: z.uuid(), paymentNumber: z.string(), customerId: z.uuid(), amount: z.string(), amountApplied: z.string() });

export const SalesEvents = {
  invoiceApproved: defineEvent({ eventType: 'sales.invoice.approved', eventVersion: 1, aggregateType: 'invoice', description: 'An invoice was approved and posted to the ledger.', payload: invoice }),
  invoiceSent: defineEvent({ eventType: 'sales.invoice.sent', eventVersion: 1, aggregateType: 'invoice', description: 'An invoice was marked as sent to the customer.', payload: invoice }),
  invoiceVoided: defineEvent({ eventType: 'sales.invoice.voided', eventVersion: 1, aggregateType: 'invoice', description: 'An invoice was voided and its posting reversed.', payload: invoice }),
  invoicePaymentApplied: defineEvent({ eventType: 'sales.invoice.payment_applied', eventVersion: 1, aggregateType: 'invoice', description: 'A payment was applied to an invoice (status may now be partially paid or paid).', payload: invoice.extend({ amountApplied: z.string(), balanceDue: z.string() }) }),
  paymentRecorded: defineEvent({ eventType: 'sales.payment.recorded', eventVersion: 1, aggregateType: 'customer_payment', description: 'A customer payment was recorded and posted.', payload: payment }),
  paymentVoided: defineEvent({ eventType: 'sales.payment.voided', eventVersion: 1, aggregateType: 'customer_payment', description: 'A customer payment was voided; allocations were removed and the posting reversed.', payload: payment }),
};
