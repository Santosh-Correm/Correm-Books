import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import type { components } from '@/api/schema';
import type { Party, PartyApi, PartyBody, PartyConfig, PartySummary } from '@/components/party/types';

type VendorSummary = components['schemas']['VendorSummary'];
type Vendor = components['schemas']['Vendor'];

const summary = (v: VendorSummary): PartySummary => ({
  id: v.id, displayName: v.displayName, companyName: v.companyName, email: v.email, phone: v.phone, gstTreatment: v.gstTreatment,
  gstin: v.gstin, state: v.sourceOfSupply, status: v.status, balance: v.payable, version: v.version,
});
const full = (v: Vendor): Party => ({
  ...summary(v),
  salutation: v.salutation, firstName: v.firstName, lastName: v.lastName, mobile: v.mobile, website: v.website, pan: v.pan,
  paymentTermDays: v.paymentTermDays, openingBalance: v.openingBalance, openingBalanceDate: v.openingBalanceDate, currency: v.currency, notes: v.notes,
  addresses: v.addresses as Party['addresses'], contactPersons: v.contactPersons as Party['contactPersons'], bankAccounts: v.bankAccounts, createdAt: v.createdAt, updatedAt: v.updatedAt,
});
const body = ({ state, customerType: _t, creditLimit: _c, ...b }: PartyBody) => ({ ...b, sourceOfSupply: state, bankAccounts: b.bankAccounts ?? [] });

export const vendorApi: PartyApi = {
  list: async (q, signal) => {
    const p = await unwrapPage(api.GET('/api/v1/vendors', { params: { query: q }, signal }));
    return { items: p.items.map(summary), meta: p.meta };
  },
  get: async (id, signal) => full(await unwrap(api.GET('/api/v1/vendors/{id}', { params: { path: { id } }, signal }))),
  create: async (b) => full(await unwrap(api.POST('/api/v1/vendors', { body: body(b) }))),
  update: async (id, version, b) => full(await unwrap(api.PUT('/api/v1/vendors/{id}', { params: { path: { id } }, body: { ...body(b), version } }))),
  setStatus: async (id, version, status) => full(await unwrap(api.POST('/api/v1/vendors/{id}/status', { params: { path: { id } }, body: { version, status } }))),
  remove: (id) => unwrapEmpty(api.DELETE('/api/v1/vendors/{id}', { params: { path: { id } } })),
  duplicates: (q, signal) => unwrap(api.GET('/api/v1/vendors/duplicate-check', { params: { query: q }, signal })),
  statement: (id, from, to, signal) => unwrap(api.GET('/api/v1/vendors/{id}/statement', { params: { path: { id }, query: { from, to } }, signal })),
  importRows: (rows) => unwrap(api.POST('/api/v1/vendors/import', { body: { rows: rows.map(body) } })),
  exportUrl: '/api/v1/vendors/export',
};

export const vendorConfig: PartyConfig = {
  kind: 'vendor',
  resource: 'vendors',
  singular: 'Vendor',
  plural: 'Vendors',
  basePath: '/vendors',
  stateLabel: 'Source of supply',
  balanceLabel: 'Payables',
  attachmentEntity: 'vendor',
  stateColumn: 'sourceOfSupply',
  api: vendorApi,
};
