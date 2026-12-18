import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import type { components, paths } from '@/api/schema';
import { toLineBody } from '@/components/common/document-lines';
import { CreditPanel, type CreditOps } from '@/components/trade/CreditPanel';
import { commonBody, type DocFormValues } from '@/components/trade/doc-form-model';
import { OrderProgressPanel } from '@/components/trade/OrderProgressPanel';
import type { DocConfig, DocFull, DocListQuery } from '@/components/trade/types';
import { formatDateTime, todayIso } from '@/utils/dates';
import { dec } from '@/utils/money';

type S = components['schemas'];
/** The list endpoint's query type: statuses come from the config's own list, which mirrors the API enum. */
type Q<P extends keyof paths> = paths[P] extends { get: { parameters: { query?: infer T } } } ? NonNullable<T> : never;
type Totals = Pick<S['Invoice'], 'subTotal' | 'discountTotal' | 'taxableTotal' | 'cgstTotal' | 'sgstTotal' | 'igstTotal' | 'roundOff' | 'total'>;

const totalsOf = (x: Totals) => ({ subTotal: x.subTotal, discountTotal: x.discountTotal, taxableTotal: x.taxableTotal, cgstTotal: x.cgstTotal, sgstTotal: x.sgstTotal, igstTotal: x.igstTotal, roundOff: x.roundOff, total: x.total });
const neg = (v: string) => `-${v}`;
type OriginKind = S['Invoice']['origins'][number]['kind'];
const ORIGIN_KIND: Record<OriginKind, string> = { recurring_invoice: 'From recurring invoice', delivery_challan: 'From delivery challan', project: 'From project' };
const ORIGIN_PATH: Record<OriginKind, string> = { recurring_invoice: '/sales/recurring-invoices', delivery_challan: '/sales/delivery-challans', project: '/projects' };
const ORIGIN_RESOURCE: Record<OriginKind, 'sales' | 'projects'> = { recurring_invoice: 'sales', delivery_challan: 'sales', project: 'projects' };
const salesLines = (v: DocFormValues) => v.lines.map((l) => ({ ...toLineBody(l), salesOrderLineId: l.orderLineId ?? null }));
const listQuery = (q: DocListQuery) => ({
  page: q.page,
  pageSize: q.pageSize,
  ...(q.search ? { search: q.search } : {}),
  ...(q.status ? { status: q.status } : {}),
  ...(q.partyId ? { customerId: q.partyId } : {}),
  ...(q.from ? { from: q.from } : {}),
  ...(q.to ? { to: q.to } : {}),
});
const path = (id: string) => ({ params: { path: { id } } });
const SALES_FIELD_MAP = { customerId: 'partyId', placeOfSupply: 'state', taxInclusive: 'taxInclusive', notes: 'notes', terms: 'terms', lines: 'lines' };

// ---- Invoices -----------------------------------------------------------------------

const invoiceFull = (i: S['Invoice']): DocFull => ({
  id: i.id,
  number: i.invoiceNumber,
  partyId: i.customer.id,
  partyName: i.customer.displayName,
  partyGstin: i.customerGstin,
  gstTreatment: i.gstTreatment,
  date: i.invoiceDate,
  secondDate: i.dueDate,
  paymentTermDays: i.paymentTermDays,
  reference: i.orderNumber,
  status: i.status,
  overdue: i.overdue,
  state: i.placeOfSupply,
  supplyType: i.supplyType,
  taxInclusive: i.taxInclusive,
  totals: totalsOf(i),
  balance: i.balanceDue,
  settlement: [
    ...(dec(i.amountPaid).gt(0) ? [{ label: 'Payments received', value: neg(i.amountPaid) }] : []),
    ...(dec(i.creditsApplied).gt(0) ? [{ label: 'Credits applied', value: neg(i.creditsApplied) }] : []),
    ...(i.status !== 'draft' && i.status !== 'void' ? [{ label: 'Balance due', value: i.balanceDue, strong: true }] : []),
  ],
  flags: { settled: dec(i.amountPaid).gt(0) || dec(i.creditsApplied).gt(0) },
  notes: i.notes,
  terms: i.terms,
  lines: i.lines,
  linked: [
    ...(i.estimateId ? [{ id: i.estimateId, number: 'Open', kind: 'From estimate', path: `/sales/estimates/${i.estimateId}` }] : []),
    ...(i.salesOrderId ? [{ id: i.salesOrderId, number: 'Open', kind: 'From sales order', path: `/sales/orders/${i.salesOrderId}` }] : []),
    ...i.origins.map((o) => ({ id: o.id, number: o.number, kind: ORIGIN_KIND[o.kind], path: `${ORIGIN_PATH[o.kind]}/${o.id}`, resource: ORIGIN_RESOURCE[o.kind] })),
  ],
  facts: [
    { label: 'Approved', value: i.approvedAt },
    { label: 'Sent', value: i.sentAt },
    { label: 'Voided', value: i.voidedAt },
    { label: 'Void reason', value: i.voidReason },
  ],
  addresses: { billing: i.billingAddress, shipping: i.shippingAddress },
  version: i.version,
});

const invoiceBody = (v: DocFormValues) => {
  const b = commonBody(v);
  return {
    customerId: v.partyId,
    invoiceNumber: b.number,
    invoiceDate: b.date,
    dueDate: b.secondDate ?? undefined,
    paymentTermDays: b.paymentTermDays,
    orderNumber: b.reference,
    placeOfSupply: b.state,
    taxInclusive: b.taxInclusive,
    notes: b.notes,
    terms: b.terms,
    lines: salesLines(v),
  };
};

export const invoiceConfig: DocConfig = {
  kind: 'invoice',
  side: 'sale',
  resource: 'sales',
  singular: 'Invoice',
  plural: 'Invoices',
  basePath: '/sales/invoices',
  printTitle: 'TAX INVOICE',
  journalSource: 'invoice',
  attachmentEntity: 'invoice',
  auditEntity: 'invoice',
  description: 'Bills of supply and tax invoices you raise to customers.',
  emptyText: 'Create an invoice, approve it to post it to the ledger, then record payments against it.',
  statuses: [
    { value: 'draft', label: 'Draft' },
    { value: 'approved', label: 'Approved' },
    { value: 'sent', label: 'Sent' },
    { value: 'partially_paid', label: 'Partially paid' },
    { value: 'paid', label: 'Paid' },
    { value: 'void', label: 'Void' },
  ],
  secondDateLabel: 'Due date',
  balanceLabel: 'Balance due',
  sortable: { date: 'invoiceDate', number: 'invoiceNumber', total: 'total', secondDate: 'dueDate' },
  overdueFilter: true,
  fields: { number: 'optional', numberLabel: 'Invoice number', dateLabel: 'Invoice date', secondDate: { label: 'Due date' }, paymentTerms: true, reference: { label: 'Order number' }, terms: true },
  fieldMap: { ...SALES_FIELD_MAP, invoiceNumber: 'number', invoiceDate: 'date', dueDate: 'secondDate', paymentTermDays: 'paymentTermDays', orderNumber: 'reference' },
  editable: (d) => d.status === 'draft',
  saveAnd: { action: 'approve', label: 'Save and approve' },
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(api.GET('/api/v1/invoices', { params: { query: { ...listQuery(q), ...(q.sort ? { sort: q.sort } : {}), ...(q.overdue ? { overdue: 'true' } : {}) } as Q<'/api/v1/invoices'> }, signal }));
      return { meta: p.meta, items: p.items.map((i) => ({ id: i.id, number: i.invoiceNumber, partyId: i.customer.id, partyName: i.customer.displayName, date: i.invoiceDate, secondDate: i.dueDate, status: i.status, overdue: i.overdue, total: i.total, balance: i.balanceDue })) };
    },
    get: async (id, signal) => invoiceFull(await unwrap(api.GET('/api/v1/invoices/{id}', { ...path(id), signal }))),
    create: async (v) => invoiceFull(await unwrap(api.POST('/api/v1/invoices', { body: invoiceBody(v) }))),
    update: async (id, version, v) => invoiceFull(await unwrap(api.PUT('/api/v1/invoices/{id}', { ...path(id), body: { ...invoiceBody(v), version } }))),
    remove: (id) => unwrapEmpty(api.DELETE('/api/v1/invoices/{id}', path(id))),
  },
  actions: [
    { key: 'approve', label: 'Approve', primary: true, permission: 'approve', when: (d) => d.status === 'draft', run: async (d) => { await unwrap(api.POST('/api/v1/invoices/{id}/approve', { ...path(d.id), body: { version: d.version } })); return { message: 'Invoice approved and posted to the ledger' }; } },
    { key: 'record-payment', label: 'Record payment', primary: true, permission: 'create', when: (d) => ['approved', 'sent', 'partially_paid'].includes(d.status) && dec(d.balance).gt(0), run: (d) => Promise.resolve({ navigateTo: `/sales/payments/new?customerId=${d.partyId}&invoiceId=${d.id}`, message: '' }) },
    { key: 'mark-sent', label: 'Mark as sent', permission: 'edit', when: (d) => d.status === 'approved', run: async (d) => { await unwrap(api.POST('/api/v1/invoices/{id}/mark-sent', path(d.id))); return { message: 'Invoice marked as sent' }; } },
    { key: 'credit-note', label: 'Create credit note', permission: 'create', when: (d) => !['draft', 'void'].includes(d.status), run: (d) => Promise.resolve({ navigateTo: `/sales/credit-notes/new?customerId=${d.partyId}&invoiceId=${d.id}`, message: '' }) },
    {
      key: 'void', label: 'Void', tone: 'danger', permission: 'approve', when: (d) => ['approved', 'sent'].includes(d.status) && !d.flags?.settled,
      confirm: { title: 'Void this invoice?', description: 'The ledger posting is reversed and the invoice stays on record as void. This cannot be undone.', confirmLabel: 'Void invoice', reason: true },
      run: async (d, i) => { await unwrap(api.POST('/api/v1/invoices/{id}/void', { ...path(d.id), body: { reason: i.reason ?? '' } })); return { message: 'Invoice voided' }; },
    },
    {
      key: 'delete', label: 'Delete', tone: 'danger', permission: 'delete', when: (d) => d.status === 'draft',
      confirm: { title: 'Delete this draft invoice?', description: 'The draft is removed. Its number is not reused.', confirmLabel: 'Delete' },
      run: async (d) => { await unwrapEmpty(api.DELETE('/api/v1/invoices/{id}', path(d.id))); return { navigateTo: '/sales/invoices', message: 'Draft invoice deleted' }; },
    },
  ],
};

// ---- Estimates ----------------------------------------------------------------------

const estimateFull = (e: S['Estimate']): DocFull => ({
  id: e.id,
  number: e.estimateNumber,
  partyId: e.customer.id,
  partyName: e.customer.displayName,
  partyGstin: e.customerGstin,
  gstTreatment: e.gstTreatment,
  date: e.estimateDate,
  secondDate: e.expiryDate,
  reference: e.reference,
  status: e.status,
  state: e.placeOfSupply,
  supplyType: e.supplyType,
  taxInclusive: e.taxInclusive,
  totals: totalsOf(e),
  settlement: [],
  notes: e.notes,
  terms: e.terms,
  lines: e.lines,
  linked: [
    ...e.invoices.map((x) => ({ id: x.id, number: x.invoiceNumber, status: x.status, kind: 'Invoice', path: `/sales/invoices/${x.id}` })),
    ...e.salesOrders.map((x) => ({ id: x.id, number: x.salesOrderNumber, status: x.status, kind: 'Sales order', path: `/sales/orders/${x.id}` })),
  ],
  facts: [
    { label: 'Sent', value: e.sentAt },
    { label: 'Accepted', value: e.acceptedAt },
    { label: 'Declined', value: e.declinedAt },
    { label: 'Converted', value: e.convertedAt },
  ],
  version: e.version,
});

const estimateBody = (v: DocFormValues) => {
  const b = commonBody(v);
  return { customerId: v.partyId, estimateNumber: b.number, estimateDate: b.date, expiryDate: b.secondDate, reference: b.reference, placeOfSupply: b.state, taxInclusive: b.taxInclusive, notes: b.notes, terms: b.terms, lines: v.lines.map(toLineBody) };
};

const estimateTransition = (action: 'mark-sent' | 'accept' | 'decline', label: string, message: string, when: (d: DocFull) => boolean, primary = false) => ({
  key: action,
  label,
  primary,
  permission: 'edit' as const,
  when,
  run: async (d: DocFull) => {
    if (action === 'mark-sent') await unwrap(api.POST('/api/v1/estimates/{id}/mark-sent', { ...path(d.id), body: { version: d.version } }));
    else if (action === 'accept') await unwrap(api.POST('/api/v1/estimates/{id}/accept', { ...path(d.id), body: { version: d.version } }));
    else await unwrap(api.POST('/api/v1/estimates/{id}/decline', { ...path(d.id), body: { version: d.version } }));
    return { message };
  },
});

const convertEstimate = (to: 'invoice' | 'sales_order') => ({
  key: `convert-${to}`,
  label: to === 'invoice' ? 'Convert to invoice' : 'Convert to sales order',
  primary: to === 'invoice',
  permission: 'create' as const,
  when: (d: DocFull) => ['draft', 'sent', 'accepted'].includes(d.status),
  confirm: {
    title: to === 'invoice' ? 'Convert to an invoice?' : 'Convert to a sales order?',
    description: `A draft ${to === 'invoice' ? 'invoice' : 'sales order'} is created with this estimate’s customer, lines and prices; tax is recalculated on the new document.`,
    confirmLabel: 'Convert',
    date: to === 'invoice' ? 'Invoice date' : 'Order date',
  },
  run: async (d: DocFull, i: { date?: string }) => {
    const r = await unwrap(api.POST('/api/v1/estimates/{id}/convert', { ...path(d.id), body: { to, date: i.date ?? todayIso() } }));
    return { navigateTo: r.documentType === 'invoice' ? `/sales/invoices/${r.documentId}` : `/sales/orders/${r.documentId}`, message: `Draft ${r.documentType === 'invoice' ? 'invoice' : 'sales order'} ${r.documentNumber} created` };
  },
});

export const estimateConfig: DocConfig = {
  kind: 'estimate',
  side: 'sale',
  resource: 'sales',
  singular: 'Estimate',
  plural: 'Estimates',
  basePath: '/sales/estimates',
  printTitle: 'ESTIMATE',
  attachmentEntity: 'estimate',
  auditEntity: 'estimate',
  description: 'Quotes you send before the sale. Accepted estimates convert into invoices or sales orders.',
  emptyText: 'Send a quote, record whether the customer accepts it, then convert it.',
  statuses: [
    { value: 'draft', label: 'Draft' },
    { value: 'sent', label: 'Sent' },
    { value: 'accepted', label: 'Accepted' },
    { value: 'declined', label: 'Declined' },
    { value: 'converted', label: 'Converted' },
  ],
  secondDateLabel: 'Expiry date',
  listReference: true,
  fields: { number: 'optional', numberLabel: 'Estimate number', dateLabel: 'Estimate date', secondDate: { label: 'Expiry date' }, reference: { label: 'Reference' }, terms: true },
  fieldMap: { ...SALES_FIELD_MAP, estimateNumber: 'number', estimateDate: 'date', expiryDate: 'secondDate', reference: 'reference' },
  editable: (d) => d.status === 'draft' || d.status === 'sent',
  saveAnd: { action: 'mark-sent', label: 'Save and mark as sent' },
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(api.GET('/api/v1/estimates', { params: { query: listQuery(q) as Q<'/api/v1/estimates'> }, signal }));
      return { meta: p.meta, items: p.items.map((e) => ({ id: e.id, number: e.estimateNumber, partyId: e.customer.id, partyName: e.customer.displayName, date: e.estimateDate, secondDate: e.expiryDate, reference: e.reference, status: e.status, total: e.total })) };
    },
    get: async (id, signal) => estimateFull(await unwrap(api.GET('/api/v1/estimates/{id}', { ...path(id), signal }))),
    create: async (v) => estimateFull(await unwrap(api.POST('/api/v1/estimates', { body: estimateBody(v) }))),
    update: async (id, version, v) => estimateFull(await unwrap(api.PUT('/api/v1/estimates/{id}', { ...path(id), body: { ...estimateBody(v), version } }))),
    remove: (id) => unwrapEmpty(api.DELETE('/api/v1/estimates/{id}', path(id))),
  },
  actions: [
    estimateTransition('mark-sent', 'Mark as sent', 'Estimate marked as sent', (d) => d.status === 'draft', true),
    estimateTransition('accept', 'Mark as accepted', 'Estimate accepted', (d) => d.status === 'sent', true),
    estimateTransition('decline', 'Mark as declined', 'Estimate declined', (d) => d.status === 'sent'),
    convertEstimate('invoice'),
    convertEstimate('sales_order'),
    {
      key: 'delete', label: 'Delete', tone: 'danger', permission: 'delete', when: (d) => d.status !== 'converted',
      confirm: { title: 'Delete this estimate?', description: 'The estimate is removed. This cannot be undone.', confirmLabel: 'Delete' },
      run: async (d) => { await unwrapEmpty(api.DELETE('/api/v1/estimates/{id}', path(d.id))); return { navigateTo: '/sales/estimates', message: 'Estimate deleted' }; },
    },
  ],
};

// ---- Sales orders -------------------------------------------------------------------

const INVOICED: Record<string, string> = { not_invoiced: 'Not invoiced', partially_invoiced: 'Partly invoiced', invoiced: 'Invoiced' };

const salesOrderFull = (o: S['SalesOrder']): DocFull => ({
  id: o.id,
  number: o.salesOrderNumber,
  partyId: o.customer.id,
  partyName: o.customer.displayName,
  partyGstin: o.customerGstin,
  gstTreatment: o.gstTreatment,
  date: o.orderDate,
  secondDate: o.expectedShipmentDate,
  reference: o.reference,
  status: o.status,
  state: o.placeOfSupply,
  supplyType: o.supplyType,
  taxInclusive: o.taxInclusive,
  totals: totalsOf(o),
  settlement: [],
  flags: { hasInvoices: o.invoices.length > 0, remaining: o.lines.some((l) => dec(l.quantityRemaining).gt(0)) },
  notes: o.notes,
  terms: o.terms,
  lines: o.lines,
  linked: [
    ...(o.estimate ? [{ id: o.estimate.id, number: o.estimate.estimateNumber, kind: 'Estimate', path: `/sales/estimates/${o.estimate.id}` }] : []),
    ...o.invoices.map((x) => ({ id: x.id, number: x.invoiceNumber, status: x.status, kind: 'Invoice', path: `/sales/invoices/${x.id}` })),
  ],
  facts: [
    { label: 'Invoicing', value: INVOICED[o.invoicedStatus] ?? o.invoicedStatus },
    { label: 'Confirmed', value: o.confirmedAt },
    // Formatted here: the page formats bare ISO timestamps only, and the suffix would make this one unreadable ("—").
    { label: 'Closed', value: o.closedAt ? `${formatDateTime(o.closedAt)}${o.autoClosed ? ' (fully invoiced)' : ''}` : null },
    { label: 'Voided', value: o.voidedAt },
    { label: 'Void reason', value: o.voidReason },
  ],
  version: o.version,
});

const salesOrderBody = (v: DocFormValues) => {
  const b = commonBody(v);
  return { customerId: v.partyId, salesOrderNumber: b.number, orderDate: b.date, expectedShipmentDate: b.secondDate, reference: b.reference, placeOfSupply: b.state, taxInclusive: b.taxInclusive, notes: b.notes, terms: b.terms, lines: v.lines.map(toLineBody) };
};

const orderTransition = (action: 'confirm' | 'close' | 'reopen', label: string, message: string, when: (d: DocFull) => boolean, primary = false) => ({
  key: action,
  label,
  primary,
  permission: 'approve' as const,
  when,
  run: async (d: DocFull) => {
    if (action === 'confirm') await unwrap(api.POST('/api/v1/sales-orders/{id}/confirm', { ...path(d.id), body: { version: d.version } }));
    else if (action === 'close') await unwrap(api.POST('/api/v1/sales-orders/{id}/close', { ...path(d.id), body: { version: d.version } }));
    else await unwrap(api.POST('/api/v1/sales-orders/{id}/reopen', { ...path(d.id), body: { version: d.version } }));
    return { message };
  },
});

export const salesOrderConfig: DocConfig = {
  kind: 'sales_order',
  side: 'sale',
  resource: 'sales',
  singular: 'Sales order',
  plural: 'Sales orders',
  basePath: '/sales/orders',
  printTitle: 'SALES ORDER',
  attachmentEntity: 'sales_order',
  auditEntity: 'sales_order',
  description: 'Confirmed orders from customers, invoiced in one go or in parts.',
  emptyText: 'Record a customer’s order, confirm it, then invoice what you deliver.',
  statuses: [
    { value: 'draft', label: 'Draft' },
    { value: 'confirmed', label: 'Confirmed' },
    { value: 'closed', label: 'Closed' },
    { value: 'void', label: 'Void' },
  ],
  secondDateLabel: 'Expected shipment',
  listReference: true,
  fields: { number: 'optional', numberLabel: 'Sales order number', dateLabel: 'Order date', secondDate: { label: 'Expected shipment date' }, reference: { label: 'Reference' }, terms: true },
  fieldMap: { ...SALES_FIELD_MAP, salesOrderNumber: 'number', orderDate: 'date', expectedShipmentDate: 'secondDate', reference: 'reference' },
  editable: (d) => d.status === 'draft' || (d.status === 'confirmed' && !d.flags?.hasInvoices),
  saveAnd: { action: 'confirm', label: 'Save and confirm' },
  Panel: ({ doc }) => <OrderProgressPanel doc={doc} docLabel="invoice" />,
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(api.GET('/api/v1/sales-orders', { params: { query: listQuery(q) as Q<'/api/v1/sales-orders'> }, signal }));
      return { meta: p.meta, items: p.items.map((o) => ({ id: o.id, number: o.salesOrderNumber, partyId: o.customer.id, partyName: o.customer.displayName, date: o.orderDate, secondDate: o.expectedShipmentDate, reference: o.reference, status: o.status, total: o.total })) };
    },
    get: async (id, signal) => salesOrderFull(await unwrap(api.GET('/api/v1/sales-orders/{id}', { ...path(id), signal }))),
    create: async (v) => salesOrderFull(await unwrap(api.POST('/api/v1/sales-orders', { body: salesOrderBody(v) }))),
    update: async (id, version, v) => salesOrderFull(await unwrap(api.PUT('/api/v1/sales-orders/{id}', { ...path(id), body: { ...salesOrderBody(v), version } }))),
    remove: (id) => unwrapEmpty(api.DELETE('/api/v1/sales-orders/{id}', path(id))),
  },
  actions: [
    orderTransition('confirm', 'Confirm', 'Sales order confirmed', (d) => d.status === 'draft', true),
    {
      key: 'invoice', label: 'Create invoice', primary: true, permission: 'create', when: (d) => d.status === 'confirmed' && !!d.flags?.remaining,
      confirm: { title: 'Create an invoice for this order?', description: 'A draft invoice is created for the quantities not yet invoiced. You can edit it before approving.', confirmLabel: 'Create invoice', date: 'Invoice date' },
      run: async (d, i) => {
        const inv = await unwrap(api.POST('/api/v1/sales-orders/{id}/invoice', { ...path(d.id), body: { invoiceDate: i.date ?? todayIso() } }));
        return { navigateTo: `/sales/invoices/${inv.id}`, message: `Draft invoice ${inv.invoiceNumber} created` };
      },
    },
    orderTransition('close', 'Close order', 'Sales order closed', (d) => d.status === 'confirmed'),
    orderTransition('reopen', 'Reopen', 'Sales order reopened', (d) => d.status === 'closed' && !!d.flags?.remaining),
    {
      key: 'void', label: 'Void', tone: 'danger', permission: 'approve', when: (d) => d.status === 'confirmed' && !d.flags?.hasInvoices,
      confirm: { title: 'Void this sales order?', description: 'The order stays on record as void and can no longer be invoiced.', confirmLabel: 'Void order', reason: true },
      run: async (d, i) => { await unwrap(api.POST('/api/v1/sales-orders/{id}/void', { ...path(d.id), body: { version: d.version, reason: i.reason ?? '' } })); return { message: 'Sales order voided' }; },
    },
    {
      key: 'delete', label: 'Delete', tone: 'danger', permission: 'delete', when: (d) => d.status === 'draft',
      confirm: { title: 'Delete this draft order?', description: 'The draft is removed. This cannot be undone.', confirmLabel: 'Delete' },
      run: async (d) => { await unwrapEmpty(api.DELETE('/api/v1/sales-orders/{id}', path(d.id))); return { navigateTo: '/sales/orders', message: 'Draft sales order deleted' }; },
    },
  ],
};

// ---- Credit notes -------------------------------------------------------------------

const creditNoteFull = (c: S['CreditNote']): DocFull => ({
  id: c.id,
  number: c.creditNoteNumber,
  partyId: c.customer.id,
  partyName: c.customer.displayName,
  partyGstin: c.customerGstin,
  gstTreatment: c.gstTreatment,
  date: c.creditNoteDate,
  secondDate: null,
  reference: null,
  reason: c.reason,
  linkedDocId: c.invoice?.id ?? null,
  status: c.status,
  state: c.placeOfSupply,
  supplyType: c.supplyType,
  taxInclusive: c.taxInclusive,
  totals: totalsOf(c),
  balance: c.balance,
  settlement: [
    ...(dec(c.amountApplied).gt(0) ? [{ label: 'Applied to invoices', value: neg(c.amountApplied) }] : []),
    ...(dec(c.amountRefunded).gt(0) ? [{ label: 'Refunded', value: neg(c.amountRefunded) }] : []),
    ...(c.status !== 'draft' && c.status !== 'void' ? [{ label: 'Credit remaining', value: c.balance, strong: true }] : []),
  ],
  flags: { used: dec(c.amountApplied).gt(0) || dec(c.amountRefunded).gt(0) },
  notes: c.notes,
  lines: c.lines,
  linked: c.invoice ? [{ id: c.invoice.id, number: c.invoice.invoiceNumber, kind: 'Against invoice', path: `/sales/invoices/${c.invoice.id}` }] : [],
  facts: [
    { label: 'Approved', value: c.approvedAt },
    { label: 'Voided', value: c.voidedAt },
    { label: 'Void reason', value: c.voidReason },
  ],
  version: c.version,
});

const creditNoteBody = (v: DocFormValues) => {
  const b = commonBody(v);
  return { customerId: v.partyId, creditNoteNumber: b.number, creditNoteDate: b.date, invoiceId: b.linkedDocId, reason: b.reason, placeOfSupply: b.state, taxInclusive: b.taxInclusive, notes: b.notes, lines: v.lines.map(toLineBody) };
};

const openInvoices = async (customerId: string, signal: AbortSignal) => {
  const p = await unwrapPage(api.GET('/api/v1/invoices', { params: { query: { customerId, pageSize: 200, sort: 'dueDate' } }, signal }));
  return p.items.filter((i) => ['approved', 'sent', 'partially_paid'].includes(i.status) && dec(i.balanceDue).gt(0)).map((i) => ({ id: i.id, number: i.invoiceNumber, date: i.invoiceDate, dueDate: i.dueDate, balance: i.balanceDue }));
};
export { openInvoices };

const creditNoteOps: CreditOps = {
  kind: 'credit_note',
  resource: 'sales',
  docLabel: 'Invoice',
  docPath: (id) => `/sales/invoices/${id}`,
  refundAccountLabel: 'Paid from',
  refundAccountSubtypes: ['bank', 'cash'],
  load: async (id, signal) => {
    const c = await unwrap(api.GET('/api/v1/credit-notes/{id}', { ...path(id), signal }));
    return {
      status: c.status,
      balance: c.balance,
      partyId: c.customer.id,
      applications: c.applications.map((a) => ({ id: a.id, docId: a.invoiceId, docNumber: a.invoiceNumber, date: a.appliedDate, amount: a.amount })),
      refunds: c.refunds.map((r) => ({ id: r.id, date: r.refundDate, amount: r.amount, mode: r.mode, reference: r.reference, status: r.status, voidReason: r.voidReason })),
    };
  },
  openDocs: openInvoices,
  apply: (id, date, rows) => unwrap(api.POST('/api/v1/credit-notes/{id}/applications', { ...path(id), body: { appliedDate: date, applications: rows.map((r) => ({ invoiceId: r.docId, amount: r.amount })) } })),
  removeApplication: (id, subId) => unwrapEmpty(api.DELETE('/api/v1/credit-notes/{id}/applications/{subId}', { params: { path: { id, subId } } })),
  refund: (id, b, key) => unwrap(api.POST('/api/v1/credit-notes/{id}/refunds', { ...path(id), body: { refundDate: b.date, amount: b.amount, mode: b.mode, paidFromAccountId: b.accountId, reference: b.reference }, headers: { 'Idempotency-Key': key } })),
  voidRefund: (id, subId, reason) => unwrap(api.POST('/api/v1/credit-notes/{id}/refunds/{subId}/void', { params: { path: { id, subId } }, body: { reason } })),
};

export const creditNoteConfig: DocConfig = {
  kind: 'credit_note',
  side: 'sale',
  resource: 'sales',
  singular: 'Credit note',
  plural: 'Credit notes',
  basePath: '/sales/credit-notes',
  printTitle: 'CREDIT NOTE',
  journalSource: 'credit_note',
  attachmentEntity: 'credit_note',
  auditEntity: 'credit_note',
  description: 'Credit for returns or price corrections, applied to invoices or refunded.',
  emptyText: 'Issue a credit note for a return or correction, then apply it to an invoice or refund it.',
  statuses: [
    { value: 'draft', label: 'Draft' },
    { value: 'open', label: 'Open' },
    { value: 'closed', label: 'Closed' },
    { value: 'void', label: 'Void' },
  ],
  balanceLabel: 'Balance',
  fields: { number: 'optional', numberLabel: 'Credit note number', dateLabel: 'Credit note date', reason: true, linkedDoc: 'invoice' },
  fieldMap: { ...SALES_FIELD_MAP, creditNoteNumber: 'number', creditNoteDate: 'date', invoiceId: 'linkedDocId', reason: 'reason' },
  editable: (d) => d.status === 'draft',
  saveAnd: { action: 'approve', label: 'Save and approve' },
  Panel: ({ doc }) => <CreditPanel ops={creditNoteOps} doc={doc} />,
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(api.GET('/api/v1/credit-notes', { params: { query: listQuery(q) as Q<'/api/v1/credit-notes'> }, signal }));
      return { meta: p.meta, items: p.items.map((c) => ({ id: c.id, number: c.creditNoteNumber, partyId: c.customer.id, partyName: c.customer.displayName, date: c.creditNoteDate, status: c.status, total: c.total, balance: c.balance })) };
    },
    get: async (id, signal) => creditNoteFull(await unwrap(api.GET('/api/v1/credit-notes/{id}', { ...path(id), signal }))),
    create: async (v) => creditNoteFull(await unwrap(api.POST('/api/v1/credit-notes', { body: creditNoteBody(v) }))),
    update: async (id, version, v) => creditNoteFull(await unwrap(api.PUT('/api/v1/credit-notes/{id}', { ...path(id), body: { ...creditNoteBody(v), version } }))),
    remove: (id) => unwrapEmpty(api.DELETE('/api/v1/credit-notes/{id}', path(id))),
  },
  actions: [
    { key: 'approve', label: 'Approve', primary: true, permission: 'approve', when: (d) => d.status === 'draft', run: async (d) => { await unwrap(api.POST('/api/v1/credit-notes/{id}/approve', { ...path(d.id), body: { version: d.version } })); return { message: 'Credit note approved and posted to the ledger' }; } },
    {
      key: 'void', label: 'Void', tone: 'danger', permission: 'approve', when: (d) => d.status === 'open' && !d.flags?.used,
      confirm: { title: 'Void this credit note?', description: 'The ledger posting is reversed. Only credit notes without applications or refunds can be voided.', confirmLabel: 'Void credit note', reason: true },
      run: async (d, i) => { await unwrap(api.POST('/api/v1/credit-notes/{id}/void', { ...path(d.id), body: { reason: i.reason ?? '' } })); return { message: 'Credit note voided' }; },
    },
    {
      key: 'delete', label: 'Delete', tone: 'danger', permission: 'delete', when: (d) => d.status === 'draft',
      confirm: { title: 'Delete this draft credit note?', description: 'The draft is removed. This cannot be undone.', confirmLabel: 'Delete' },
      run: async (d) => { await unwrapEmpty(api.DELETE('/api/v1/credit-notes/{id}', path(d.id))); return { navigateTo: '/sales/credit-notes', message: 'Draft credit note deleted' }; },
    },
  ],
};
