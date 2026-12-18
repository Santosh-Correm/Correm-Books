import { api, unwrap, unwrapPage } from '@/api/client';
import type { components } from '@/api/schema';
import type { PaymentConfig, PaymentFull } from '@/components/trade/payments';
import { openInvoices } from './docs';

type P = components['schemas']['CustomerPayment'];
const full = (p: P): PaymentFull => ({
  id: p.id,
  number: p.paymentNumber,
  partyId: p.customer.id,
  partyName: p.customer.displayName,
  date: p.paymentDate,
  amount: p.amount,
  applied: p.amountApplied,
  unused: p.unusedAmount,
  mode: p.mode,
  accountId: p.depositAccountId,
  reference: p.reference,
  notes: p.notes,
  status: p.status,
  voidedAt: p.voidedAt,
  voidReason: p.voidReason,
  allocations: p.allocations.map((a) => ({ docId: a.invoiceId, docNumber: a.invoiceNumber, amount: a.amount })),
  version: p.version,
});
const path = (id: string) => ({ params: { path: { id } } });

export const customerPaymentConfig: PaymentConfig = {
  kind: 'customer_payment',
  side: 'sale',
  resource: 'sales',
  singular: 'Payment received',
  plural: 'Payments received',
  basePath: '/sales/payments',
  partyLabel: 'Customer',
  partyParam: 'customerId',
  docLabel: 'Invoice',
  docParam: 'invoiceId',
  docPath: (id) => `/sales/invoices/${id}`,
  accountLabel: 'Deposit to',
  accountRequired: false,
  accountHint: 'Leave empty to hold it in Undeposited funds until you bank it.',
  attachmentEntity: 'customer_payment',
  description: 'Money received from customers, applied to their invoices or kept as an advance.',
  emptyText: 'Record a payment when a customer pays; apply it to their open invoices.',
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(
        api.GET('/api/v1/customer-payments', {
          params: { query: { page: q.page, pageSize: q.pageSize, ...(q.partyId ? { customerId: q.partyId } : {}), ...(q.status ? { status: q.status as 'recorded' } : {}), ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}) } },
          signal,
        }),
      );
      return { meta: p.meta, items: p.items.map((x) => ({ id: x.id, number: x.paymentNumber, partyId: x.customer.id, partyName: x.customer.displayName, date: x.paymentDate, amount: x.amount, unused: x.unusedAmount, mode: x.mode, reference: x.reference, status: x.status })) };
    },
    get: async (id, signal) => full(await unwrap(api.GET('/api/v1/customer-payments/{id}', { ...path(id), signal }))),
    create: async (b, key) =>
      full(
        await unwrap(
          api.POST('/api/v1/customer-payments', {
            body: { customerId: b.partyId, paymentDate: b.date, amount: b.amount, mode: b.mode, depositAccountId: b.accountId ?? undefined, reference: b.reference, notes: b.notes, allocations: b.allocations.map((a) => ({ invoiceId: a.docId, amount: a.amount })) },
            headers: { 'Idempotency-Key': key },
          }),
        ),
      ),
    allocate: async (id, rows) => full(await unwrap(api.POST('/api/v1/customer-payments/{id}/allocations', { ...path(id), body: { allocations: rows.map((a) => ({ invoiceId: a.docId, amount: a.amount })) } }))),
    void: async (id, reason) => full(await unwrap(api.POST('/api/v1/customer-payments/{id}/void', { ...path(id), body: { reason } }))),
    openDocs: openInvoices,
  },
};
