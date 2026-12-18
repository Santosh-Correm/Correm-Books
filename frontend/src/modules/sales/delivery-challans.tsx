import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import type { components, paths } from '@/api/schema';
import { InlineAlert } from '@/components/feedback/states';
import { commonBody, type DocFormValues } from '@/components/trade/doc-form-model';
import type { DocConfig, DocFull, DocListQuery } from '@/components/trade/types';
import { todayIso } from '@/utils/dates';

type Challan = components['schemas']['DeliveryChallan'];
type ChallanType = Challan['challanType'];
type ListQuery = NonNullable<paths['/api/v1/delivery-challans']['get']['parameters']['query']>;

/** Zoho's challan types (what the goods move for), in the backend's values. */
export const CHALLAN_TYPES: { value: ChallanType; label: string }[] = [
  { value: 'job_work', label: 'Job work' },
  { value: 'supply_on_approval', label: 'Supply on approval' },
  { value: 'supply_of_liquid_gas', label: 'Supply of liquid gas' },
  { value: 'others', label: 'Others' },
];
export const challanTypeLabel = (t: string | null | undefined) => CHALLAN_TYPES.find((x) => x.value === t)?.label ?? t ?? '—';
const isChallanType = (v: string | undefined): v is ChallanType => CHALLAN_TYPES.some((t) => t.value === v);

const path = (id: string) => ({ params: { path: { id } } });
const OPEN_OR_DELIVERED = ['open', 'delivered'];

const challanFull = (c: Challan): DocFull => ({
  id: c.id,
  number: c.challanNumber,
  partyId: c.customer.id,
  partyName: c.customer.displayName,
  partyGstin: c.customerGstin,
  gstTreatment: c.gstTreatment,
  date: c.challanDate,
  secondDate: null,
  reference: c.reference,
  status: c.status,
  displayStatus: c.displayStatus,
  docType: c.challanType,
  state: c.placeOfSupply,
  supplyType: c.supplyType,
  taxInclusive: c.taxInclusive,
  totals: { subTotal: c.subTotal, discountTotal: c.discountTotal, taxableTotal: c.taxableTotal, cgstTotal: c.cgstTotal, sgstTotal: c.sgstTotal, igstTotal: c.igstTotal, roundOff: c.roundOff, total: c.total },
  settlement: [],
  flags: { invoiced: c.invoiced, editable: c.editable },
  notes: c.notes,
  terms: c.terms,
  lines: c.lines,
  linked: c.invoice ? [{ id: c.invoice.id, number: c.invoice.invoiceNumber, status: c.invoice.status, kind: 'Invoice', path: `/sales/invoices/${c.invoice.id}` }] : [],
  facts: [
    { label: 'Challan type', value: challanTypeLabel(c.challanType) },
    { label: 'Invoicing', value: c.status === 'draft' || c.status === 'void' ? null : c.invoiced ? 'Invoiced' : 'Not invoiced' },
    { label: 'Marked open', value: c.issuedAt },
    { label: 'Delivered', value: c.deliveredAt },
    { label: 'Returned', value: c.returnedAt },
    { label: 'Voided', value: c.voidedAt },
    { label: 'Void reason', value: c.voidReason },
  ],
  version: c.version,
});

const challanBody = (v: DocFormValues) => {
  const b = commonBody(v);
  if (!isChallanType(v.docType)) throw new Error('Choose the challan type.');
  return { customerId: v.partyId, challanNumber: b.number, challanDate: b.date, challanType: v.docType, reference: b.reference, placeOfSupply: b.state, taxInclusive: b.taxInclusive, notes: b.notes, terms: b.terms, lines: b.lines };
};

const listQuery = (q: DocListQuery): ListQuery => ({
  page: q.page,
  pageSize: q.pageSize,
  ...(q.search ? { search: q.search } : {}),
  ...(q.status ? { status: q.status as ListQuery['status'] } : {}),
  ...(q.docType && isChallanType(q.docType) ? { challanType: q.docType } : {}),
  ...(q.partyId ? { customerId: q.partyId } : {}),
  ...(q.from ? { from: q.from } : {}),
  ...(q.to ? { to: q.to } : {}),
});

const transition = (verb: 'issue' | 'deliver' | 'return' | 'reopen', d: DocFull) => {
  const req = { ...path(d.id), body: { version: d.version } };
  if (verb === 'issue') return unwrap(api.POST('/api/v1/delivery-challans/{id}/issue', req));
  if (verb === 'deliver') return unwrap(api.POST('/api/v1/delivery-challans/{id}/deliver', req));
  if (verb === 'return') return unwrap(api.POST('/api/v1/delivery-challans/{id}/return', req));
  return unwrap(api.POST('/api/v1/delivery-challans/{id}/reopen', req));
};

/** Open or delivered and no live invoice: can be invoiced, returned, voided. */
const releasable = (d: DocFull) => OPEN_OR_DELIVERED.includes(d.status) && !d.flags?.invoiced;

export const deliveryChallanConfig: DocConfig = {
  kind: 'delivery_challan',
  side: 'sale',
  resource: 'sales',
  singular: 'Delivery challan',
  plural: 'Delivery challans',
  basePath: '/sales/delivery-challans',
  printTitle: 'DELIVERY CHALLAN',
  partyHeading: 'Deliver to',
  auditEntity: 'delivery_challan',
  attachmentEntity: 'delivery_challan',
  description: 'Goods sent to customers without a sale: job work, supply on approval, liquid gas and others. Challans post nothing to the books.',
  emptyText: 'Create a challan for goods that leave without a sale, mark it open when they ship, and convert it into an invoice if the customer keeps them.',
  statuses: [
    { value: 'draft', label: 'Draft' },
    { value: 'open', label: 'Open' },
    { value: 'delivered', label: 'Delivered' },
    { value: 'invoiced', label: 'Invoiced' },
    { value: 'returned', label: 'Returned' },
    { value: 'void', label: 'Void' },
  ],
  listReference: true,
  cloneable: true,
  fields: { number: 'optional', numberLabel: 'Challan number', dateLabel: 'Challan date', reference: { label: 'Reference' }, terms: true, docType: { label: 'Challan type', options: CHALLAN_TYPES } },
  fieldMap: { customerId: 'partyId', placeOfSupply: 'state', taxInclusive: 'taxInclusive', notes: 'notes', terms: 'terms', lines: 'lines', challanNumber: 'number', challanDate: 'date', challanType: 'docType', reference: 'reference' },
  editable: (d) => !!d.flags?.editable,
  saveAnd: { action: 'issue', label: 'Save and mark as open' },
  notice: (d) => (
    <InlineAlert tone="info" title="No accounting entries">
      Delivery challans do not post anything to the books or change receivables.
      {d.flags?.invoiced ? ' The sale is recorded by its invoice.' : ' Convert the challan into an invoice when the customer keeps the goods.'}
    </InlineAlert>
  ),
  api: {
    list: async (q, signal) => {
      const p = await unwrapPage(api.GET('/api/v1/delivery-challans', { params: { query: listQuery(q) }, signal }));
      return {
        meta: p.meta,
        items: p.items.map((c) => ({ id: c.id, number: c.challanNumber, partyId: c.customer.id, partyName: c.customer.displayName, date: c.challanDate, reference: c.reference, status: c.status, displayStatus: c.displayStatus, docType: c.challanType, total: c.total })),
      };
    },
    get: async (id, signal) => challanFull(await unwrap(api.GET('/api/v1/delivery-challans/{id}', { ...path(id), signal }))),
    create: async (v) => challanFull(await unwrap(api.POST('/api/v1/delivery-challans', { body: challanBody(v) }))),
    update: async (id, version, v) => challanFull(await unwrap(api.PUT('/api/v1/delivery-challans/{id}', { ...path(id), body: { ...challanBody(v), version } }))),
    remove: (id) => unwrapEmpty(api.DELETE('/api/v1/delivery-challans/{id}', path(id))),
  },
  actions: [
    { key: 'issue', label: 'Mark as open', primary: true, permission: 'edit', when: (d) => d.status === 'draft', run: async (d) => { await transition('issue', d); return { message: 'Challan marked as open' }; } },
    { key: 'deliver', label: 'Mark as delivered', primary: true, permission: 'edit', when: (d) => d.status === 'open', run: async (d) => { await transition('deliver', d); return { message: 'Challan marked as delivered' }; } },
    {
      key: 'invoice', label: 'Convert to invoice', primary: true, permission: 'create', when: releasable,
      confirm: { title: 'Convert to an invoice?', description: 'A draft invoice is created with this challan’s customer, lines and prices; tax is recalculated on the invoice. Approve the invoice to post the sale.', confirmLabel: 'Convert', date: 'Invoice date' },
      run: async (d, i) => {
        const inv = await unwrap(api.POST('/api/v1/delivery-challans/{id}/invoice', { ...path(d.id), body: { invoiceDate: i.date ?? todayIso() } }));
        return { navigateTo: `/sales/invoices/${inv.id}`, message: `Draft invoice ${inv.invoiceNumber} created` };
      },
    },
    {
      key: 'return', label: 'Mark as returned', permission: 'edit', when: releasable,
      confirm: { title: 'Mark the goods as returned?', description: 'Use this when the goods came back (job work done, goods on approval not kept). A returned challan can no longer be invoiced unless you convert it back to open.', confirmLabel: 'Mark as returned' },
      run: async (d) => { await transition('return', d); return { message: 'Challan marked as returned' }; },
    },
    { key: 'reopen', label: 'Convert to open', permission: 'edit', when: (d) => (d.status === 'delivered' || d.status === 'returned') && !d.flags?.invoiced, run: async (d) => { await transition('reopen', d); return { message: 'Challan converted to open' }; } },
    { key: 'clone', label: 'Clone', permission: 'create', when: () => true, run: (d) => Promise.resolve({ navigateTo: `/sales/delivery-challans/new?cloneFrom=${d.id}`, message: '' }) },
    {
      key: 'void', label: 'Void', tone: 'danger', permission: 'approve', when: releasable,
      confirm: { title: 'Void this challan?', description: 'The challan stays on record as void and can no longer be invoiced. Nothing was posted, so nothing is reversed.', confirmLabel: 'Void challan', reason: true },
      run: async (d, i) => { await unwrap(api.POST('/api/v1/delivery-challans/{id}/void', { ...path(d.id), body: { version: d.version, reason: i.reason ?? '' } })); return { message: 'Challan voided' }; },
    },
    {
      key: 'delete', label: 'Delete', tone: 'danger', permission: 'delete', when: (d) => d.status === 'draft',
      confirm: { title: 'Delete this draft challan?', description: 'The draft is removed. Its number is not reused.', confirmLabel: 'Delete' },
      run: async (d) => { await unwrapEmpty(api.DELETE('/api/v1/delivery-challans/{id}', path(d.id))); return { navigateTo: '/sales/delivery-challans', message: 'Draft challan deleted' }; },
    },
  ],
};
