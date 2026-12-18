import { api, unwrap, unwrapPage } from '@/api/client';
import type { components } from '@/api/schema';
import type { PaymentConfig, PaymentFull } from '@/components/trade/payments';
import { openBills } from './docs';

type P = components['schemas']['VendorPayment'];
const full = (p: P): PaymentFull => ({
  id: p.id,
  number: p.paymentNumber,
  partyId: p.vendor.id,
  partyName: p.vendor.displayName,
  date: p.paymentDate,
  amount: p.amount,
  applied: p.amountApplied,
  unused: p.unusedAmount,
  mode: p.mode,
  accountId: p.paidThroughAccountId,
  reference: p.reference,
  notes: p.notes,
  status: p.status,
  voidedAt: p.voidedAt,
  voidReason: p.voidReason,
  allocations: p.allocations.map((a) => ({ docId: a.billId, docNumber: a.billNumber, amount: a.amount })),
  version: p.version,
});
const path = (id: string) => ({ params: { path: { id } } });

export const vendorPaymentConfig: PaymentConfig = {
  kind: 'vendor_payment',
  side: 'purchase',
  resource: 'purchases',
  singular: 'Payment made',
  plural: 'Payments made',
  basePath: '/purchases/payments',
  partyLabel: 'Vendor',
  partyParam: 'vendorId',
  docLabel: 'Bill',
  docParam: 'billId',
  docPath: (id) => `/purchases/bills/${id}`,
  accountLabel: 'Paid through',
  accountRequired: true,
  accountHint: 'The bank, cash or card account the money left from.',
  attachmentEntity: 'vendor_payment',
  description: 'Money paid to vendors, applied to their bills or kept as an advance.',
  emptyText: 'Record a payment when you pay a vendor; apply it to their open bills.',
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(
        api.GET('/api/v1/vendor-payments', {
          params: { query: { page: q.page, pageSize: q.pageSize, ...(q.partyId ? { vendorId: q.partyId } : {}), ...(q.status ? { status: q.status as 'recorded' } : {}), ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}) } },
          signal,
        }),
      );
      return { meta: p.meta, items: p.items.map((x) => ({ id: x.id, number: x.paymentNumber, partyId: x.vendor.id, partyName: x.vendor.displayName, date: x.paymentDate, amount: x.amount, unused: x.unusedAmount, mode: x.mode, reference: x.reference, status: x.status })) };
    },
    get: async (id, signal) => full(await unwrap(api.GET('/api/v1/vendor-payments/{id}', { ...path(id), signal }))),
    create: async (b, key) =>
      full(
        await unwrap(
          api.POST('/api/v1/vendor-payments', {
            body: { vendorId: b.partyId, paymentDate: b.date, amount: b.amount, mode: b.mode, paidThroughAccountId: b.accountId ?? '', reference: b.reference, notes: b.notes, allocations: b.allocations.map((a) => ({ billId: a.docId, amount: a.amount })) },
            headers: { 'Idempotency-Key': key },
          }),
        ),
      ),
    allocate: async (id, rows) => full(await unwrap(api.POST('/api/v1/vendor-payments/{id}/allocations', { ...path(id), body: { allocations: rows.map((a) => ({ billId: a.docId, amount: a.amount })) } }))),
    void: async (id, reason) => full(await unwrap(api.POST('/api/v1/vendor-payments/{id}/void', { ...path(id), body: { reason } }))),
    openDocs: openBills,
  },
};
