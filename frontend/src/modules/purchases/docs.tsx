import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import type { components, paths } from '@/api/schema';
import { toLineBody } from '@/components/common/document-lines';
import { CreditPanel, type CreditOps } from '@/components/trade/CreditPanel';
import { commonBody, type DocFormValues } from '@/components/trade/doc-form-model';
import { OrderProgressPanel } from '@/components/trade/OrderProgressPanel';
import { InlineAlert } from '@/components/feedback/states';
import type { DocConfig, DocFull, DocListQuery } from '@/components/trade/types';
import { formatDateTime, todayIso } from '@/utils/dates';
import { dec } from '@/utils/money';
import { BillReturnsPanel } from './returns/BillReturnsPanel';
import { RETURN_STATUSES, RETURNABLE_BILL_STATUSES, storedStatus } from './returns/return-model';

type S = components['schemas'];
type Q<P extends keyof paths> = paths[P] extends { get: { parameters: { query?: infer T } } } ? NonNullable<T> : never;
type Totals = Pick<S['Bill'], 'subTotal' | 'discountTotal' | 'taxableTotal' | 'cgstTotal' | 'sgstTotal' | 'igstTotal' | 'roundOff' | 'total'>;

const totalsOf = (x: Totals) => ({ subTotal: x.subTotal, discountTotal: x.discountTotal, taxableTotal: x.taxableTotal, cgstTotal: x.cgstTotal, sgstTotal: x.sgstTotal, igstTotal: x.igstTotal, roundOff: x.roundOff, total: x.total });
const neg = (v: string) => `-${v}`;
const listQuery = (q: DocListQuery) => ({
  page: q.page,
  pageSize: q.pageSize,
  ...(q.search ? { search: q.search } : {}),
  ...(q.status ? { status: q.status } : {}),
  ...(q.partyId ? { vendorId: q.partyId } : {}),
  ...(q.from ? { from: q.from } : {}),
  ...(q.to ? { to: q.to } : {}),
});
const path = (id: string) => ({ params: { path: { id } } });
const PURCHASE_FIELD_MAP = { vendorId: 'partyId', sourceOfSupply: 'state', reverseCharge: 'reverseCharge', taxInclusive: 'taxInclusive', notes: 'notes', lines: 'lines' };

// ---- Bills --------------------------------------------------------------------------

const billFull = (b: S['Bill']): DocFull => ({
  id: b.id,
  number: b.billNumber,
  partyId: b.vendor.id,
  partyName: b.vendor.displayName,
  partyGstin: b.vendorGstin,
  gstTreatment: b.gstTreatment,
  date: b.billDate,
  secondDate: b.dueDate,
  paymentTermDays: b.paymentTermDays,
  reference: b.orderNumber,
  status: b.status,
  overdue: b.overdue,
  state: b.sourceOfSupply,
  supplyType: b.supplyType,
  taxInclusive: b.taxInclusive,
  reverseCharge: b.reverseCharge,
  totals: totalsOf(b),
  balance: b.balanceDue,
  settlement: [
    ...(dec(b.amountPaid).gt(0) ? [{ label: 'Payments made', value: neg(b.amountPaid) }] : []),
    ...(dec(b.creditsApplied).gt(0) ? [{ label: 'Credits applied', value: neg(b.creditsApplied) }] : []),
    ...(b.status !== 'draft' && b.status !== 'void' ? [{ label: 'Balance due', value: b.balanceDue, strong: true }] : []),
  ],
  flags: { settled: dec(b.amountPaid).gt(0) || dec(b.creditsApplied).gt(0) },
  notes: b.notes,
  lines: b.lines,
  linked: [
    ...(b.purchaseOrderId ? [{ id: b.purchaseOrderId, number: 'Open', kind: 'From purchase order', path: `/purchases/orders/${b.purchaseOrderId}` }] : []),
    ...b.origins.map((o) => ({ id: o.id, number: o.number, kind: 'From recurring bill', path: `/purchases/recurring-bills/${o.id}` })),
  ],
  facts: [
    { label: 'Approved', value: b.approvedAt },
    { label: 'Voided', value: b.voidedAt },
    { label: 'Void reason', value: b.voidReason },
  ],
  version: b.version,
});

const billBody = (v: DocFormValues) => {
  const b = commonBody(v);
  return {
    vendorId: v.partyId,
    billNumber: b.number ?? '',
    billDate: b.date,
    dueDate: b.secondDate ?? undefined,
    paymentTermDays: b.paymentTermDays,
    orderNumber: b.reference,
    sourceOfSupply: b.state,
    reverseCharge: b.reverseCharge,
    taxInclusive: b.taxInclusive,
    notes: b.notes,
    lines: v.lines.map((l) => ({ ...toLineBody(l), purchaseOrderLineId: l.orderLineId ?? null })),
  };
};

export const billConfig: DocConfig = {
  kind: 'bill',
  side: 'purchase',
  resource: 'purchases',
  singular: 'Bill',
  plural: 'Bills',
  basePath: '/purchases/bills',
  printTitle: 'BILL',
  journalSource: 'bill',
  attachmentEntity: 'bill',
  auditEntity: 'bill',
  description: 'Vendor bills you owe. Approve a bill to post it to the ledger, then pay it.',
  emptyText: 'Enter a vendor’s bill with its number and lines, approve it, then record the payment.',
  statuses: [
    { value: 'draft', label: 'Draft' },
    { value: 'open', label: 'Open' },
    { value: 'partially_paid', label: 'Partially paid' },
    { value: 'paid', label: 'Paid' },
    { value: 'void', label: 'Void' },
  ],
  secondDateLabel: 'Due date',
  balanceLabel: 'Balance due',
  sortable: { date: 'billDate', number: 'billNumber', total: 'total', secondDate: 'dueDate' },
  overdueFilter: true,
  fields: { number: 'required', numberLabel: 'Bill number', dateLabel: 'Bill date', secondDate: { label: 'Due date' }, paymentTerms: true, reference: { label: 'Order number' }, reverseCharge: true },
  fieldMap: { ...PURCHASE_FIELD_MAP, billNumber: 'number', billDate: 'date', dueDate: 'secondDate', paymentTermDays: 'paymentTermDays', orderNumber: 'reference' },
  editable: (d) => d.status === 'draft',
  saveAnd: { action: 'approve', label: 'Save and approve' },
  panelLabel: 'Returns and credits',
  Panel: ({ doc }) => <BillReturnsPanel billId={doc.id} />,
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(api.GET('/api/v1/bills', { params: { query: { ...listQuery(q), ...(q.sort ? { sort: q.sort } : {}), ...(q.overdue ? { overdue: 'true' } : {}) } as Q<'/api/v1/bills'> }, signal }));
      return { meta: p.meta, items: p.items.map((b) => ({ id: b.id, number: b.billNumber, partyId: b.vendor.id, partyName: b.vendor.displayName, date: b.billDate, secondDate: b.dueDate, status: b.status, overdue: b.overdue, total: b.total, balance: b.balanceDue })) };
    },
    get: async (id, signal) => billFull(await unwrap(api.GET('/api/v1/bills/{id}', { ...path(id), signal }))),
    create: async (v) => billFull(await unwrap(api.POST('/api/v1/bills', { body: billBody(v) }))),
    update: async (id, version, v) => billFull(await unwrap(api.PUT('/api/v1/bills/{id}', { ...path(id), body: { ...billBody(v), version } }))),
    remove: (id) => unwrapEmpty(api.DELETE('/api/v1/bills/{id}', path(id))),
  },
  actions: [
    { key: 'approve', label: 'Approve', primary: true, permission: 'approve', when: (d) => d.status === 'draft', run: async (d) => { await unwrap(api.POST('/api/v1/bills/{id}/approve', { ...path(d.id), body: { version: d.version } })); return { message: 'Bill approved and posted to the ledger' }; } },
    { key: 'record-payment', label: 'Record payment', primary: true, permission: 'create', when: (d) => ['open', 'partially_paid'].includes(d.status) && dec(d.balance).gt(0), run: (d) => Promise.resolve({ navigateTo: `/purchases/payments/new?vendorId=${d.partyId}&billId=${d.id}`, message: '' }) },
    { key: 'return-goods', label: 'Return goods', primary: true, outline: true, permission: 'create', when: (d) => RETURNABLE_BILL_STATUSES.includes(d.status), run: (d) => Promise.resolve({ navigateTo: `/purchases/returns/new?billId=${d.id}`, message: '' }) },
    { key: 'vendor-credit', label: 'Create vendor credit', permission: 'create', when: (d) => !['draft', 'void'].includes(d.status), run: (d) => Promise.resolve({ navigateTo: `/purchases/vendor-credits/new?vendorId=${d.partyId}&billId=${d.id}`, message: '' }) },
    {
      key: 'void', label: 'Void', tone: 'danger', permission: 'approve', when: (d) => d.status === 'open' && !d.flags?.settled,
      confirm: { title: 'Void this bill?', description: 'The ledger posting is reversed and the bill stays on record as void. This cannot be undone.', confirmLabel: 'Void bill', reason: true },
      run: async (d, i) => { await unwrap(api.POST('/api/v1/bills/{id}/void', { ...path(d.id), body: { reason: i.reason ?? '' } })); return { message: 'Bill voided' }; },
    },
    {
      key: 'delete', label: 'Delete', tone: 'danger', permission: 'delete', when: (d) => d.status === 'draft',
      confirm: { title: 'Delete this draft bill?', description: 'The draft is removed. This cannot be undone.', confirmLabel: 'Delete' },
      run: async (d) => { await unwrapEmpty(api.DELETE('/api/v1/bills/{id}', path(d.id))); return { navigateTo: '/purchases/bills', message: 'Draft bill deleted' }; },
    },
  ],
};

// ---- Purchase orders ----------------------------------------------------------------

const BILLED: Record<string, string> = { not_billed: 'Not billed', partially_billed: 'Partly billed', billed: 'Billed' };

const purchaseOrderFull = (o: S['PurchaseOrder']): DocFull => ({
  id: o.id,
  number: o.purchaseOrderNumber,
  partyId: o.vendor.id,
  partyName: o.vendor.displayName,
  partyGstin: o.vendorGstin,
  gstTreatment: o.gstTreatment,
  date: o.orderDate,
  secondDate: o.expectedDeliveryDate,
  reference: o.reference,
  status: o.status,
  state: o.sourceOfSupply,
  supplyType: o.supplyType,
  taxInclusive: o.taxInclusive,
  reverseCharge: o.reverseCharge,
  totals: totalsOf(o),
  settlement: [],
  flags: { hasBills: o.bills.length > 0, remaining: o.lines.some((l) => dec(l.quantityRemaining).gt(0)) },
  notes: o.notes,
  lines: o.lines,
  linked: o.bills.map((x) => ({ id: x.id, number: x.billNumber, status: x.status, kind: 'Bill', path: `/purchases/bills/${x.id}` })),
  facts: [
    { label: 'Billing', value: BILLED[o.billedStatus] ?? o.billedStatus },
    { label: 'Issued', value: o.issuedAt },
    // Formatted here: the page formats bare ISO timestamps only, and the suffix would make this one unreadable ("—").
    { label: 'Closed', value: o.closedAt ? `${formatDateTime(o.closedAt)}${o.autoClosed ? ' (fully billed)' : ''}` : null },
    { label: 'Voided', value: o.voidedAt },
    { label: 'Void reason', value: o.voidReason },
  ],
  version: o.version,
});

const purchaseOrderBody = (v: DocFormValues) => {
  const b = commonBody(v);
  return { vendorId: v.partyId, purchaseOrderNumber: b.number, orderDate: b.date, expectedDeliveryDate: b.secondDate, reference: b.reference, sourceOfSupply: b.state, reverseCharge: b.reverseCharge, taxInclusive: b.taxInclusive, notes: b.notes, lines: v.lines.map(toLineBody) };
};

const poTransition = (action: 'issue' | 'close' | 'reopen', label: string, message: string, when: (d: DocFull) => boolean, primary = false) => ({
  key: action,
  label,
  primary,
  permission: 'approve' as const,
  when,
  run: async (d: DocFull) => {
    if (action === 'issue') await unwrap(api.POST('/api/v1/purchase-orders/{id}/issue', { ...path(d.id), body: { version: d.version } }));
    else if (action === 'close') await unwrap(api.POST('/api/v1/purchase-orders/{id}/close', { ...path(d.id), body: { version: d.version } }));
    else await unwrap(api.POST('/api/v1/purchase-orders/{id}/reopen', { ...path(d.id), body: { version: d.version } }));
    return { message };
  },
});

export const purchaseOrderConfig: DocConfig = {
  kind: 'purchase_order',
  side: 'purchase',
  resource: 'purchases',
  singular: 'Purchase order',
  plural: 'Purchase orders',
  basePath: '/purchases/orders',
  printTitle: 'PURCHASE ORDER',
  attachmentEntity: 'purchase_order',
  auditEntity: 'purchase_order',
  description: 'Orders you place with vendors, billed in one go or in parts.',
  emptyText: 'Raise a purchase order, issue it to the vendor, then bill it when the goods or services arrive.',
  statuses: [
    { value: 'draft', label: 'Draft' },
    { value: 'issued', label: 'Issued' },
    { value: 'closed', label: 'Closed' },
    { value: 'void', label: 'Void' },
  ],
  secondDateLabel: 'Expected delivery',
  listReference: true,
  fields: { number: 'optional', numberLabel: 'Purchase order number', dateLabel: 'Order date', secondDate: { label: 'Expected delivery date' }, reference: { label: 'Reference' }, reverseCharge: true },
  fieldMap: { ...PURCHASE_FIELD_MAP, purchaseOrderNumber: 'number', orderDate: 'date', expectedDeliveryDate: 'secondDate', reference: 'reference' },
  editable: (d) => d.status === 'draft' || (d.status === 'issued' && !d.flags?.hasBills),
  saveAnd: { action: 'issue', label: 'Save and issue' },
  Panel: ({ doc }) => <OrderProgressPanel doc={doc} docLabel="bill" />,
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(api.GET('/api/v1/purchase-orders', { params: { query: listQuery(q) as Q<'/api/v1/purchase-orders'> }, signal }));
      return { meta: p.meta, items: p.items.map((o) => ({ id: o.id, number: o.purchaseOrderNumber, partyId: o.vendor.id, partyName: o.vendor.displayName, date: o.orderDate, secondDate: o.expectedDeliveryDate, reference: o.reference, status: o.status, total: o.total })) };
    },
    get: async (id, signal) => purchaseOrderFull(await unwrap(api.GET('/api/v1/purchase-orders/{id}', { ...path(id), signal }))),
    create: async (v) => purchaseOrderFull(await unwrap(api.POST('/api/v1/purchase-orders', { body: purchaseOrderBody(v) }))),
    update: async (id, version, v) => purchaseOrderFull(await unwrap(api.PUT('/api/v1/purchase-orders/{id}', { ...path(id), body: { ...purchaseOrderBody(v), version } }))),
    remove: (id) => unwrapEmpty(api.DELETE('/api/v1/purchase-orders/{id}', path(id))),
  },
  actions: [
    poTransition('issue', 'Issue', 'Purchase order issued', (d) => d.status === 'draft', true),
    {
      key: 'bill', label: 'Create bill', primary: true, permission: 'create', when: (d) => d.status === 'issued' && !!d.flags?.remaining,
      confirm: { title: 'Create a bill for this order?', description: 'A draft bill is created for the quantities not yet billed. Enter the vendor’s bill number; you can edit the bill before approving it.', confirmLabel: 'Create bill', number: 'Vendor’s bill number', date: 'Bill date' },
      run: async (d, i) => {
        const bill = await unwrap(api.POST('/api/v1/purchase-orders/{id}/bill', { ...path(d.id), body: { billNumber: i.number ?? '', billDate: i.date ?? todayIso() } }));
        return { navigateTo: `/purchases/bills/${bill.id}`, message: `Draft bill ${bill.billNumber} created` };
      },
    },
    poTransition('close', 'Close order', 'Purchase order closed', (d) => d.status === 'issued'),
    poTransition('reopen', 'Reopen', 'Purchase order reopened', (d) => d.status === 'closed' && !!d.flags?.remaining),
    {
      key: 'void', label: 'Void', tone: 'danger', permission: 'approve', when: (d) => d.status === 'issued' && !d.flags?.hasBills,
      confirm: { title: 'Void this purchase order?', description: 'The order stays on record as void and can no longer be billed.', confirmLabel: 'Void order', reason: true },
      run: async (d, i) => { await unwrap(api.POST('/api/v1/purchase-orders/{id}/void', { ...path(d.id), body: { version: d.version, reason: i.reason ?? '' } })); return { message: 'Purchase order voided' }; },
    },
    {
      key: 'delete', label: 'Delete', tone: 'danger', permission: 'delete', when: (d) => d.status === 'draft',
      confirm: { title: 'Delete this draft order?', description: 'The draft is removed. This cannot be undone.', confirmLabel: 'Delete' },
      run: async (d) => { await unwrapEmpty(api.DELETE('/api/v1/purchase-orders/{id}', path(d.id))); return { navigateTo: '/purchases/orders', message: 'Draft purchase order deleted' }; },
    },
  ],
};

// ---- Vendor credits -----------------------------------------------------------------

const vendorCreditFull = (c: S['VendorCredit']): DocFull => ({
  id: c.id,
  number: c.vendorCreditNumber,
  partyId: c.vendor.id,
  partyName: c.vendor.displayName,
  partyGstin: c.vendorGstin,
  gstTreatment: c.gstTreatment,
  date: c.vendorCreditDate,
  secondDate: null,
  reference: c.vendorReference,
  reason: c.reason,
  linkedDocId: c.bill?.id ?? null,
  status: c.status,
  state: c.sourceOfSupply,
  supplyType: c.supplyType,
  taxInclusive: c.taxInclusive,
  reverseCharge: c.reverseCharge,
  totals: totalsOf(c),
  balance: c.balance,
  settlement: [
    ...(dec(c.amountApplied).gt(0) ? [{ label: 'Applied to bills', value: neg(c.amountApplied) }] : []),
    ...(dec(c.amountRefunded).gt(0) ? [{ label: 'Refunded', value: neg(c.amountRefunded) }] : []),
    ...(c.status !== 'draft' && c.status !== 'void' ? [{ label: 'Credit remaining', value: c.balance, strong: true }] : []),
  ],
  flags: { used: dec(c.amountApplied).gt(0) || dec(c.amountRefunded).gt(0) },
  notes: c.notes,
  lines: c.lines,
  linked: c.bill ? [{ id: c.bill.id, number: c.bill.billNumber, kind: 'Against bill', path: `/purchases/bills/${c.bill.id}` }] : [],
  facts: [
    { label: 'Approved', value: c.approvedAt },
    { label: 'Voided', value: c.voidedAt },
    { label: 'Void reason', value: c.voidReason },
  ],
  version: c.version,
});

const vendorCreditBody = (v: DocFormValues) => {
  const b = commonBody(v);
  return { vendorId: v.partyId, vendorCreditNumber: b.number, vendorReference: b.reference, vendorCreditDate: b.date, billId: b.linkedDocId, reason: b.reason, sourceOfSupply: b.state, reverseCharge: b.reverseCharge, taxInclusive: b.taxInclusive, notes: b.notes, lines: v.lines.map(toLineBody) };
};

export const openBills = async (vendorId: string, signal: AbortSignal) => {
  const p = await unwrapPage(api.GET('/api/v1/bills', { params: { query: { vendorId, pageSize: 200, sort: 'dueDate' } }, signal }));
  return p.items.filter((b) => ['open', 'partially_paid'].includes(b.status) && dec(b.balanceDue).gt(0)).map((b) => ({ id: b.id, number: b.billNumber, date: b.billDate, dueDate: b.dueDate, balance: b.balanceDue }));
};

const vendorCreditOps: CreditOps = {
  kind: 'vendor_credit',
  resource: 'purchases',
  docLabel: 'Bill',
  docPath: (id) => `/purchases/bills/${id}`,
  refundAccountLabel: 'Received in',
  refundAccountSubtypes: ['bank', 'cash'],
  load: async (id, signal) => {
    const c = await unwrap(api.GET('/api/v1/vendor-credits/{id}', { ...path(id), signal }));
    return {
      status: c.status,
      balance: c.balance,
      partyId: c.vendor.id,
      applications: c.applications.map((a) => ({ id: a.id, docId: a.billId, docNumber: a.billNumber, date: a.appliedDate, amount: a.amount })),
      refunds: c.refunds.map((r) => ({ id: r.id, date: r.refundDate, amount: r.amount, mode: r.mode, reference: r.reference, status: r.status, voidReason: r.voidReason })),
    };
  },
  openDocs: openBills,
  apply: (id, date, rows) => unwrap(api.POST('/api/v1/vendor-credits/{id}/applications', { ...path(id), body: { appliedDate: date, applications: rows.map((r) => ({ billId: r.docId, amount: r.amount })) } })),
  removeApplication: (id, subId) => unwrapEmpty(api.DELETE('/api/v1/vendor-credits/{id}/applications/{subId}', { params: { path: { id, subId } } })),
  refund: (id, b, key) => unwrap(api.POST('/api/v1/vendor-credits/{id}/refunds', { ...path(id), body: { refundDate: b.date, amount: b.amount, mode: b.mode, depositAccountId: b.accountId, reference: b.reference }, headers: { 'Idempotency-Key': key } })),
  voidRefund: (id, subId, reason) => unwrap(api.POST('/api/v1/vendor-credits/{id}/refunds/{subId}/void', { params: { path: { id, subId } }, body: { reason } })),
};

export const vendorCreditConfig: DocConfig = {
  kind: 'vendor_credit',
  side: 'purchase',
  resource: 'purchases',
  singular: 'Vendor credit',
  plural: 'Vendor credits',
  basePath: '/purchases/vendor-credits',
  printTitle: 'VENDOR CREDIT',
  journalSource: 'vendor_credit',
  attachmentEntity: 'vendor_credit',
  auditEntity: 'vendor_credit',
  description: 'Credit from vendors for returns or corrections, applied to bills or refunded to you.',
  emptyText: 'Record a vendor’s credit note, then apply it to their bills or record the refund.',
  statuses: [
    { value: 'draft', label: 'Draft' },
    { value: 'open', label: 'Open' },
    { value: 'closed', label: 'Closed' },
    { value: 'void', label: 'Void' },
  ],
  balanceLabel: 'Balance',
  fields: { number: 'optional', numberLabel: 'Vendor credit number', dateLabel: 'Credit date', reference: { label: 'Vendor’s credit note number' }, reason: true, linkedDoc: 'bill', reverseCharge: true },
  fieldMap: { ...PURCHASE_FIELD_MAP, vendorCreditNumber: 'number', vendorCreditDate: 'date', vendorReference: 'reference', billId: 'linkedDocId', reason: 'reason' },
  editable: (d) => d.status === 'draft',
  saveAnd: { action: 'approve', label: 'Save and approve' },
  Panel: ({ doc }) => <CreditPanel ops={vendorCreditOps} doc={doc} />,
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(api.GET('/api/v1/vendor-credits', { params: { query: listQuery(q) as Q<'/api/v1/vendor-credits'> }, signal }));
      return { meta: p.meta, items: p.items.map((c) => ({ id: c.id, number: c.vendorCreditNumber, partyId: c.vendor.id, partyName: c.vendor.displayName, date: c.vendorCreditDate, status: c.status, total: c.total, balance: c.balance })) };
    },
    get: async (id, signal) => vendorCreditFull(await unwrap(api.GET('/api/v1/vendor-credits/{id}', { ...path(id), signal }))),
    create: async (v) => vendorCreditFull(await unwrap(api.POST('/api/v1/vendor-credits', { body: vendorCreditBody(v) }))),
    update: async (id, version, v) => vendorCreditFull(await unwrap(api.PUT('/api/v1/vendor-credits/{id}', { ...path(id), body: { ...vendorCreditBody(v), version } }))),
    remove: (id) => unwrapEmpty(api.DELETE('/api/v1/vendor-credits/{id}', path(id))),
  },
  actions: [
    { key: 'approve', label: 'Approve', primary: true, permission: 'approve', when: (d) => d.status === 'draft', run: async (d) => { await unwrap(api.POST('/api/v1/vendor-credits/{id}/approve', { ...path(d.id), body: { version: d.version } })); return { message: 'Vendor credit approved and posted to the ledger' }; } },
    {
      key: 'void', label: 'Void', tone: 'danger', permission: 'approve', when: (d) => d.status === 'open' && !d.flags?.used,
      confirm: { title: 'Void this vendor credit?', description: 'The ledger posting is reversed. Only credits without applications or refunds can be voided.', confirmLabel: 'Void vendor credit', reason: true },
      run: async (d, i) => { await unwrap(api.POST('/api/v1/vendor-credits/{id}/void', { ...path(d.id), body: { reason: i.reason ?? '' } })); return { message: 'Vendor credit voided' }; },
    },
    {
      key: 'delete', label: 'Delete', tone: 'danger', permission: 'delete', when: (d) => d.status === 'draft',
      confirm: { title: 'Delete this draft vendor credit?', description: 'The draft is removed. This cannot be undone.', confirmLabel: 'Delete' },
      run: async (d) => { await unwrapEmpty(api.DELETE('/api/v1/vendor-credits/{id}', path(d.id))); return { navigateTo: '/purchases/vendor-credits', message: 'Draft vendor credit deleted' }; },
    },
  ],
};

// ---- Purchase returns ---------------------------------------------------------------

const purchaseReturnFull = (r: S['PurchaseReturn']): DocFull => ({
  id: r.id,
  number: r.purchaseReturnNumber,
  partyId: r.vendor.id,
  partyName: r.vendor.displayName,
  partyGstin: r.vendorGstin,
  gstTreatment: r.gstTreatment,
  date: r.returnDate,
  secondDate: null,
  reference: r.bill.billNumber,
  reason: r.reason,
  linkedDocId: r.bill.id,
  status: storedStatus(r),
  displayStatus: r.status,
  state: r.sourceOfSupply,
  supplyType: r.supplyType,
  taxInclusive: r.taxInclusive,
  reverseCharge: r.reverseCharge,
  totals: totalsOf(r),
  settlement: [],
  flags: { credited: r.credited },
  notes: r.notes,
  lines: r.lines,
  linked: [
    { id: r.bill.id, number: r.bill.billNumber, status: r.bill.status, kind: 'Against bill', path: `/purchases/bills/${r.bill.id}` },
    ...(r.vendorCredit ? [{ id: r.vendorCredit.id, number: r.vendorCredit.vendorCreditNumber, status: r.vendorCredit.status, kind: 'Vendor credit', path: `/purchases/vendor-credits/${r.vendorCredit.id}` }] : []),
  ],
  facts: [
    { label: 'Returned', value: r.returnedAt },
    { label: 'Voided', value: r.voidedAt },
    { label: 'Void reason', value: r.voidReason },
  ],
  version: r.version,
});

/** Purchase returns have their own form (quantities per bill line); the generic document form never opens them. */
const ownForm = () => Promise.reject(new Error('Purchase returns are entered on the purchase return form.'));

function purchaseReturnNotice(d: DocFull) {
  const linked = d.linked.find((l) => l.kind === 'Vendor credit');
  if (d.status === 'draft') return <InlineAlert tone="info" title="Draft return">Mark it as returned once the goods have gone back to the vendor. A purchase return posts nothing to the ledger: the vendor credit you create from it does, once that credit is approved.</InlineAlert>;
  if (d.status === 'void') return <InlineAlert tone="info" title="Void return">These goods were not returned after all; their quantities can be returned again.</InlineAlert>;
  if (d.flags?.credited && linked) return <InlineAlert tone="success" title="Credited">Vendor credit {linked.number} was created from this return. The ledger and the vendor’s balance change when that vendor credit is approved.</InlineAlert>;
  return <InlineAlert tone="info" title="Goods returned · nothing posted yet">Create a vendor credit to claim the amount from the vendor. It is created as a draft; approving it posts the debit note and reduces what you owe.</InlineAlert>;
}

export const purchaseReturnConfig: DocConfig = {
  kind: 'purchase_return',
  side: 'purchase',
  resource: 'purchases',
  singular: 'Purchase return',
  plural: 'Purchase returns',
  basePath: '/purchases/returns',
  printTitle: 'PURCHASE RETURN',
  partyHeading: 'Returned to',
  auditEntity: 'purchase_return',
  attachmentEntity: 'purchase_return',
  description: 'Goods you send back to vendors against their bills. A return posts nothing; the vendor credit created from it does, once approved.',
  emptyText: 'Open an approved bill and choose “Return goods”, or start a return here and pick the bill.',
  statuses: RETURN_STATUSES,
  listReference: true,
  fields: { number: 'optional', numberLabel: 'Return number', dateLabel: 'Return date', reference: { label: 'Bill number' }, reverseCharge: true },
  fieldMap: {},
  editable: (d) => d.status === 'draft',
  notice: purchaseReturnNotice,
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(api.GET('/api/v1/purchase-returns', { params: { query: listQuery(q) as Q<'/api/v1/purchase-returns'> }, signal }));
      return { meta: p.meta, items: p.items.map((r) => ({ id: r.id, number: r.purchaseReturnNumber, partyId: r.vendor.id, partyName: r.vendor.displayName, date: r.returnDate, reference: r.bill.billNumber, status: r.status, total: r.total })) };
    },
    get: async (id, signal) => purchaseReturnFull(await unwrap(api.GET('/api/v1/purchase-returns/{id}', { ...path(id), signal }))),
    create: ownForm,
    update: ownForm,
    remove: (id) => unwrapEmpty(api.DELETE('/api/v1/purchase-returns/{id}', path(id))),
  },
  actions: [
    {
      key: 'mark-returned', label: 'Mark as returned', primary: true, permission: 'approve', when: (d) => d.status === 'draft',
      confirm: { title: 'Mark the goods as returned?', description: 'Do this once the goods have left for the vendor. The quantities are checked against the bill again and the return can no longer be edited. Nothing is posted to the ledger.', confirmLabel: 'Mark as returned' },
      run: async (d) => { await unwrap(api.POST('/api/v1/purchase-returns/{id}/mark-returned', { ...path(d.id), body: { version: d.version } })); return { message: 'Purchase return marked as returned' }; },
    },
    {
      key: 'vendor-credit', label: 'Create vendor credit', primary: true, permission: 'create', when: (d) => d.status === 'returned' && !d.flags?.credited,
      confirm: { title: 'Create a vendor credit for this return?', description: 'A draft vendor credit is created against the bill with the returned lines at the billed prices and tax. Review it and approve it to post the debit note.', confirmLabel: 'Create vendor credit' },
      run: async (d) => {
        const vc = await unwrap(api.POST('/api/v1/purchase-returns/{id}/vendor-credit', path(d.id)));
        return { navigateTo: `/purchases/vendor-credits/${vc.id}`, message: `Draft vendor credit ${vc.vendorCreditNumber} created` };
      },
    },
    {
      key: 'void', label: 'Void', tone: 'danger', permission: 'approve', when: (d) => d.status === 'returned' && !d.flags?.credited,
      confirm: { title: 'Void this purchase return?', description: 'Use this when the goods did not go back after all. Their quantities become returnable again. Nothing was posted, so nothing is reversed.', confirmLabel: 'Void return', reason: true },
      run: async (d, i) => { await unwrap(api.POST('/api/v1/purchase-returns/{id}/void', { ...path(d.id), body: { version: d.version, reason: i.reason ?? '' } })); return { message: 'Purchase return voided' }; },
    },
    {
      key: 'delete', label: 'Delete', tone: 'danger', permission: 'delete', when: (d) => d.status === 'draft',
      confirm: { title: 'Delete this draft return?', description: 'The draft is removed and its quantities can be returned again. This cannot be undone.', confirmLabel: 'Delete' },
      run: async (d) => { await unwrapEmpty(api.DELETE('/api/v1/purchase-returns/{id}', path(d.id))); return { navigateTo: '/purchases/returns', message: 'Draft purchase return deleted' }; },
    },
  ],
};
