import { api, unwrap } from '@/api/client';
import type { components, paths } from '@/api/schema';

export type TaxRate = components['schemas']['TaxRate'];
export type GstSummary = components['schemas']['GstSummary'];
export type GstinCheck = components['schemas']['GstinCheck'];
export type TaxRateCreateBody = NonNullable<paths['/api/v1/tax-rates']['post']['requestBody']>['content']['application/json'];
export type TaxRateUpdateBody = NonNullable<paths['/api/v1/tax-rates/{id}']['put']['requestBody']>['content']['application/json'];
export type TaxKind = TaxRateCreateBody['kind'];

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
};

export const gstApi = {
  listTaxRates: (signal?: AbortSignal) => unwrap(api.GET('/api/v1/tax-rates', { params: { query: { active: 'false' } }, signal })),
  createTaxRate: (body: TaxRateCreateBody) => unwrap(api.POST('/api/v1/tax-rates', { body })),
  updateTaxRate: (id: string, body: TaxRateUpdateBody) => unwrap(api.PUT('/api/v1/tax-rates/{id}', { params: { path: { id } }, body })),
  gstSummary: (from: string, to: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/reports/gst-summary', { params: { query: { from, to } }, signal })),
  gstinCheck: (gstin: string) => unwrap(api.POST('/api/v1/gst/gstin-check', { body: { gstin } })),
};

export function gstSummaryCsvUrl(from: string, to: string): string {
  return `/api/v1/reports/gst-summary?${new URLSearchParams({ from, to, format: 'csv' }).toString()}`;
}
