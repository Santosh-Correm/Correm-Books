import { useQuery } from '@tanstack/react-query';
import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import type { components, paths } from '@/api/schema';
import { useSession } from '@/app/providers/session';

export type Item = components['schemas']['Item'];
export type ItemListQuery = NonNullable<paths['/api/v1/items']['get']['parameters']['query']>;
export type ItemCreateBody = NonNullable<paths['/api/v1/items']['post']['requestBody']>['content']['application/json'];
export type ItemUpdateBody = NonNullable<paths['/api/v1/items/{id}']['put']['requestBody']>['content']['application/json'];
export type ItemType = ItemCreateBody['itemType'];

export const ITEM_TYPES = [
  { value: 'goods', label: 'Goods' },
  { value: 'service', label: 'Service' },
] as const;

export const itemTypeLabel = (t: string) => (t === 'service' ? 'Service' : t === 'goods' ? 'Goods' : t);
/** Goods carry an HSN code; services a SAC code (which starts with 99). */
export const codeLabel = (t: string) => (t === 'service' ? 'SAC' : 'HSN');

export const itemKeys = {
  all: ['items'] as const,
  list: (q: ItemListQuery) => ['items', 'list', q] as const,
  one: (id: string) => ['items', id] as const,
};

export const itemApi = {
  list: (query: ItemListQuery, signal: AbortSignal) => unwrapPage(api.GET('/api/v1/items', { params: { query }, signal })),
  get: (id: string, signal: AbortSignal) => unwrap(api.GET('/api/v1/items/{id}', { params: { path: { id } }, signal })),
  create: (body: ItemCreateBody) => unwrap(api.POST('/api/v1/items', { body })),
  update: (id: string, body: ItemUpdateBody) => unwrap(api.PUT('/api/v1/items/{id}', { params: { path: { id } }, body })),
  setStatus: (id: string, version: number, status: 'active' | 'inactive') => unwrap(api.POST('/api/v1/items/{id}/status', { params: { path: { id } }, body: { version, status } })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/items/{id}', { params: { path: { id } } })),
};

/**
 * Every tax rate (active and inactive), to name the rate an item carries even
 * after the rate was switched off. Listing rates needs gst:view.
 */
export function useAllTaxRates() {
  const { can } = useSession();
  return useQuery({
    queryKey: ['tax-rates', 'lookup'],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/tax-rates', { signal })),
    enabled: can('gst', 'view'),
    staleTime: 10 * 60_000,
  });
}

/** Every account of the chart (for naming an item's sales and purchase accounts). Needs accounting:view. */
export function useAccountsById() {
  const { can } = useSession();
  return useQuery({
    queryKey: ['accounts', 'lookup'],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/accounts', { signal })),
    enabled: can('accounting', 'view'),
    staleTime: 5 * 60_000,
    select: (list) => new Map(list.map((a) => [a.id, a])),
  });
}

export function accountName(a: { code: string | null; name: string } | undefined): string | undefined {
  if (!a) return undefined;
  return a.code ? `${a.code} · ${a.name}` : a.name;
}
