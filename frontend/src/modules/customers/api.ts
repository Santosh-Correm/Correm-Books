import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import type { components } from '@/api/schema';
import type { Party, PartyApi, PartyBody, PartyConfig, PartySummary } from '@/components/party/types';

type CustomerSummary = components['schemas']['CustomerSummary'];
type Customer = components['schemas']['Customer'];

const summary = (c: CustomerSummary): PartySummary => ({
  id: c.id, displayName: c.displayName, companyName: c.companyName, email: c.email, phone: c.phone, gstTreatment: c.gstTreatment,
  gstin: c.gstin, state: c.placeOfSupply, status: c.status, balance: c.receivable, version: c.version,
});
const full = (c: Customer): Party => ({
  ...summary(c),
  customerType: c.customerType, salutation: c.salutation, firstName: c.firstName, lastName: c.lastName, mobile: c.mobile, website: c.website, pan: c.pan,
  paymentTermDays: c.paymentTermDays, creditLimit: c.creditLimit, openingBalance: c.openingBalance, openingBalanceDate: c.openingBalanceDate, currency: c.currency,
  notes: c.notes, addresses: c.addresses as Party['addresses'], contactPersons: c.contactPersons as Party['contactPersons'], createdAt: c.createdAt, updatedAt: c.updatedAt,
});
const body = ({ state, bankAccounts: _b, ...b }: PartyBody) => ({ ...b, customerType: b.customerType ?? 'business', placeOfSupply: state, creditLimit: b.creditLimit ?? null });

export const customerApi: PartyApi = {
  list: async (q, signal) => {
    const p = await unwrapPage(api.GET('/api/v1/customers', { params: { query: q }, signal }));
    return { items: p.items.map(summary), meta: p.meta };
  },
  get: async (id, signal) => full(await unwrap(api.GET('/api/v1/customers/{id}', { params: { path: { id } }, signal }))),
  create: async (b) => full(await unwrap(api.POST('/api/v1/customers', { body: body(b) }))),
  update: async (id, version, b) => full(await unwrap(api.PUT('/api/v1/customers/{id}', { params: { path: { id } }, body: { ...body(b), version } }))),
  setStatus: async (id, version, status) => full(await unwrap(api.POST('/api/v1/customers/{id}/status', { params: { path: { id } }, body: { version, status } }))),
  remove: (id) => unwrapEmpty(api.DELETE('/api/v1/customers/{id}', { params: { path: { id } } })),
  duplicates: (q, signal) => unwrap(api.GET('/api/v1/customers/duplicate-check', { params: { query: q }, signal })),
  statement: (id, from, to, signal) => unwrap(api.GET('/api/v1/customers/{id}/statement', { params: { path: { id }, query: { from, to } }, signal })),
  importRows: (rows) => unwrap(api.POST('/api/v1/customers/import', { body: { rows: rows.map(body) } })),
  exportUrl: '/api/v1/customers/export',
};

export const customerConfig: PartyConfig = {
  kind: 'customer',
  resource: 'customers',
  singular: 'Customer',
  plural: 'Customers',
  basePath: '/customers',
  stateLabel: 'Place of supply',
  balanceLabel: 'Receivables',
  attachmentEntity: 'customer',
  stateColumn: 'placeOfSupply',
  api: customerApi,
};
