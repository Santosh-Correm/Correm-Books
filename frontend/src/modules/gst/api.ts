import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import { toApiError } from '@/api/errors';
import type { components, paths } from '@/api/schema';

export type TaxRate = components['schemas']['TaxRate'];
export type GstSummary = components['schemas']['GstSummary'];
export type GstinCheck = components['schemas']['GstinCheck'];
export type TaxRateCreateBody = NonNullable<paths['/api/v1/tax-rates']['post']['requestBody']>['content']['application/json'];
export type TaxRateUpdateBody = NonNullable<paths['/api/v1/tax-rates/{id}']['put']['requestBody']>['content']['application/json'];
export type TaxKind = TaxRateCreateBody['kind'];

export type GstReturnsOverview = components['schemas']['GstReturnsOverview'];
export type ReturnPeriodRow = GstReturnsOverview['periods'][number];
export type FilingRecord = NonNullable<components['schemas']['GstReturnFiling']>;
export type Gstr1 = components['schemas']['Gstr1'];
export type Gstr3b = components['schemas']['Gstr3b'];
export type ReturnWarning = components['schemas']['GstReturnWarning'];
export type ReturnType = 'gstr1' | 'gstr3b';
export type FilingBody = NonNullable<paths['/api/v1/gst/returns/filings']['post']['requestBody']>['content']['application/json'];
export type EInvoiceRecord = components['schemas']['EInvoiceRecord'];
export type EInvoiceStatus = components['schemas']['EInvoiceStatus'];
export type EInvoicePayload = components['schemas']['EInvoicePayload'];
export type EInvoicePendingDocument = components['schemas']['EInvoicePendingDocument'];
export type EInvoiceDocumentType = EInvoiceRecord['documentType'];
export type EInvoiceRecordBody = NonNullable<paths['/api/v1/gst/e-invoices']['post']['requestBody']>['content']['application/json'];
export type EInvoiceCancelBody = NonNullable<paths['/api/v1/gst/e-invoices/{id}/cancel']['post']['requestBody']>['content']['application/json'];
type EInvoiceListQuery = NonNullable<paths['/api/v1/gst/e-invoices']['get']['parameters']['query']>;
type EInvoicePendingQuery = NonNullable<paths['/api/v1/gst/e-invoices/pending']['get']['parameters']['query']>;

export const RETURN_LABELS: Record<ReturnType, string> = { gstr1: 'GSTR-1', gstr3b: 'GSTR-3B' };

/** IRP cancellation reason codes (as on the IRP). */
export const IRN_CANCEL_REASONS = [
  { value: '1', label: 'Duplicate' },
  { value: '2', label: 'Data entry mistake' },
  { value: '3', label: 'Order cancelled' },
  { value: '4', label: 'Others' },
] as const;

export const GSTR1_SECTIONS = ['b2b', 'b2cl', 'b2cs', 'exp', 'cdnr', 'cdnur', 'nil', 'hsn', 'docs'] as const;
export type Gstr1Section = (typeof GSTR1_SECTIONS)[number];

/** Same-origin download links (the session cookie authorises them); the backend checks gst:export. */
export const gstFiles = {
  gstr1Json: (from: string, to: string) => `/api/v1/gst/returns/gstr1/export?${new URLSearchParams({ from, to, format: 'json' }).toString()}`,
  gstr1Csv: (from: string, to: string, section: Gstr1Section) => `/api/v1/gst/returns/gstr1/export?${new URLSearchParams({ from, to, format: 'csv', section }).toString()}`,
  gstr3bCsv: (from: string, to: string) => `/api/v1/gst/returns/gstr3b/export?${new URLSearchParams({ from, to, format: 'csv' }).toString()}`,
  eInvoiceJson: (type: EInvoiceDocumentType, id: string) => `/api/v1/gst/e-invoices/documents/${type}/${encodeURIComponent(id)}/json?format=file`,
};

/** Link to the document a return warning or e-invoice record is about. */
export function documentPath(type: string | undefined, id: string | undefined): string | null {
  if (!type || !id) return null;
  const base = { invoice: '/sales/invoices', credit_note: '/sales/credit-notes', bill: '/purchases/bills', vendor_credit: '/purchases/vendor-credits', expense: '/expenses' }[type];
  return base ? `${base}/${id}` : null;
}

/** Tax kinds as the backend defines them; only GST rates carry a percentage. */
export const TAX_KINDS: readonly { value: TaxKind; label: string; hint: string }[] = [
  { value: 'gst', label: 'GST', hint: 'A GST rate with a percentage, split into CGST + SGST or charged as IGST.' },
  { value: 'exempt', label: 'Exempt', hint: 'Supplies exempt from GST (0%).' },
  { value: 'nil_rated', label: 'Nil rated', hint: 'Supplies taxed at a nil rate (0%).' },
  { value: 'zero_rated', label: 'Zero rated', hint: 'Exports and supplies to SEZs (0%).' },
  { value: 'non_gst', label: 'Non-GST', hint: 'Supplies outside GST (0%).' },
];

export function kindLabel(kind: string): string {
  return TAX_KINDS.find((k) => k.value === kind)?.label ?? kind.replace(/_/g, ' ');
}

export const COMPONENT_LABELS: Record<string, string> = { cgst: 'CGST', sgst: 'SGST', igst: 'IGST', cess: 'Cess' };
export const componentLabel = (c: string) => COMPONENT_LABELS[c] ?? c.toUpperCase();

/** The backend's rate format: 0–100 with up to 4 decimals. */
export const RATE_PATTERN = /^(100(\.0{1,4})?|[1-9]?\d(\.\d{1,4})?)$/;

export const keys = {
  // Shared with the app-wide useTaxRates() hook (['tax-rates', 'active']): invalidating ['tax-rates'] refreshes both.
  taxRates: ['tax-rates'] as const,
  taxRateList: ['tax-rates', 'all'] as const,
  gstSummary: (from: string, to: string) => ['reports', 'gst-summary', from, to] as const,
  returns: ['gst-returns'] as const,
  overview: (fy: number | undefined) => ['gst-returns', 'overview', fy ?? 'current'] as const,
  gstr1: (from: string, to: string) => ['gst-returns', 'gstr1', from, to] as const,
  gstr3b: (from: string, to: string) => ['gst-returns', 'gstr3b', from, to] as const,
  eInvoices: ['e-invoices'] as const,
  eInvoiceList: (query: EInvoiceListQuery) => ['e-invoices', 'list', query] as const,
  eInvoicePending: (query: EInvoicePendingQuery) => ['e-invoices', 'pending', query] as const,
  eInvoiceStatus: (type: EInvoiceDocumentType, id: string) => ['e-invoices', 'document', type, id] as const,
  eInvoicePayload: (type: EInvoiceDocumentType, id: string) => ['e-invoices', 'payload', type, id] as const,
};

export const gstApi = {
  listTaxRates: (signal?: AbortSignal) => unwrap(api.GET('/api/v1/tax-rates', { params: { query: { active: 'false' } }, signal })),
  createTaxRate: (body: TaxRateCreateBody) => unwrap(api.POST('/api/v1/tax-rates', { body })),
  updateTaxRate: (id: string, body: TaxRateUpdateBody) => unwrap(api.PUT('/api/v1/tax-rates/{id}', { params: { path: { id } }, body })),
  gstSummary: (from: string, to: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/reports/gst-summary', { params: { query: { from, to } }, signal })),
  gstinCheck: (gstin: string) => unwrap(api.POST('/api/v1/gst/gstin-check', { body: { gstin } })),

  returnsOverview: (fy: number | undefined, signal?: AbortSignal) => unwrap(api.GET('/api/v1/gst/returns', { params: { query: fy === undefined ? {} : { fy } }, signal })),
  gstr1: (from: string, to: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/gst/returns/gstr1', { params: { query: { from, to } }, signal })),
  gstr3b: (from: string, to: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/gst/returns/gstr3b', { params: { query: { from, to } }, signal })),
  recordFiling: (body: FilingBody) => unwrap(api.POST('/api/v1/gst/returns/filings', { body })),
  undoFiling: (id: string) => unwrapEmpty(api.DELETE('/api/v1/gst/returns/filings/{id}', { params: { path: { id } } })),

  eInvoiceList: (query: EInvoiceListQuery, signal?: AbortSignal) => unwrapPage(api.GET('/api/v1/gst/e-invoices', { params: { query }, signal })),
  /** Documents awaiting an IRN; `meta.eInvoicingEnabled` says whether e-invoicing is on. */
  eInvoicePending: async (query: EInvoicePendingQuery, signal?: AbortSignal) => {
    const { data, error, response } = await api.GET('/api/v1/gst/e-invoices/pending', { params: { query }, signal });
    if (error !== undefined || !data) throw toApiError(response, error);
    return { items: data.data, meta: data.meta };
  },
  eInvoiceStatus: (type: EInvoiceDocumentType, id: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/gst/e-invoices/documents/{documentType}/{id}', { params: { path: { documentType: type, id } }, signal })),
  eInvoicePayload: (type: EInvoiceDocumentType, id: string, signal?: AbortSignal) =>
    unwrap(api.GET('/api/v1/gst/e-invoices/documents/{documentType}/{id}/json', { params: { path: { documentType: type, id }, query: { format: 'json' } }, signal })),
  recordIrn: (body: EInvoiceRecordBody) => unwrap(api.POST('/api/v1/gst/e-invoices', { body })),
  recordIrnCancellation: (id: string, body: EInvoiceCancelBody) => unwrap(api.POST('/api/v1/gst/e-invoices/{id}/cancel', { params: { path: { id } }, body })),
};

export function gstSummaryCsvUrl(from: string, to: string): string {
  return `/api/v1/reports/gst-summary?${new URLSearchParams({ from, to, format: 'csv' }).toString()}`;
}
