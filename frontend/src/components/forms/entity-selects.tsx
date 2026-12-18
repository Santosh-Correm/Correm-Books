import { useQuery } from '@tanstack/react-query';
import { api, unwrap, unwrapPage } from '@/api/client';
import type { components } from '@/api/schema';
import { NativeSelect } from '@/components/ui/input';
import { formatPercent } from '@/utils/money';
import { SearchableSelect, type Option, type SearchableSelectProps } from './searchable-select';

type Base = Omit<SearchableSelectProps, 'load' | 'queryKey'>;
export type Account = components['schemas']['Account'];
export type TaxRate = components['schemas']['TaxRate'];
export type GstState = components['schemas']['GstState'];

/** Active customers, searched on the server. */
export function CustomerSelect(props: Base) {
  return (
    <SearchableSelect
      placeholder="Select a customer"
      {...props}
      queryKey={['customers', 'select']}
      load={async (search, signal) => {
        const p = await unwrapPage(api.GET('/api/v1/customers', { params: { query: { search: search || undefined, status: 'active', pageSize: 20 } }, signal }));
        return p.items.map((c) => ({ value: c.id, label: c.displayName, detail: c.gstin ?? c.companyName ?? undefined }));
      }}
    />
  );
}

export function VendorSelect(props: Base) {
  return (
    <SearchableSelect
      placeholder="Select a vendor"
      {...props}
      queryKey={['vendors', 'select']}
      load={async (search, signal) => {
        const p = await unwrapPage(api.GET('/api/v1/vendors', { params: { query: { search: search || undefined, status: 'active', pageSize: 20 } }, signal }));
        return p.items.map((v) => ({ value: v.id, label: v.displayName, detail: v.gstin ?? v.companyName ?? undefined }));
      }}
    />
  );
}

export type ItemOption = Option & { item: components['schemas']['Item'] };

/** Items that can be sold (`use: 'sale'`) or bought (`use: 'purchase'`). */
export function ItemSelect({ use, onItem, ...props }: Base & { use: 'sale' | 'purchase'; onItem?: (item: components['schemas']['Item'] | null) => void }) {
  return (
    <SearchableSelect
      placeholder="Select an item"
      clearable
      {...props}
      onChange={(v, o) => {
        props.onChange(v, o);
        onItem?.((o as ItemOption | null)?.item ?? null);
      }}
      queryKey={['items', 'select', use]}
      load={async (search, signal) => {
        const p = await unwrapPage(
          api.GET('/api/v1/items', { params: { query: { search: search || undefined, status: 'active', pageSize: 20, ...(use === 'sale' ? { sellable: 'true' as const } : { purchasable: 'true' as const }) } }, signal }),
        );
        return p.items.map((i): ItemOption => ({ value: i.id, label: i.name, detail: i.sku ?? i.hsnSac ?? undefined, item: i }));
      }}
    />
  );
}

/** Chart-of-accounts picker, optionally limited to account types or subtypes. */
export function AccountSelect({ types, subtypes, ...props }: Base & { types?: string[]; subtypes?: string[] }) {
  return (
    <SearchableSelect
      placeholder="Select an account"
      {...props}
      queryKey={['accounts', 'select', types?.join(','), subtypes?.join(',')]}
      load={async (search, signal) => {
        const list = await unwrap(api.GET('/api/v1/accounts', { params: { query: { active: 'true', search: search || undefined } }, signal }));
        return list
          .filter((a) => (!types || types.includes(a.type)) && (!subtypes || subtypes.includes(a.subtype)))
          .slice(0, 50)
          .map((a) => ({ value: a.id, label: a.code ? `${a.code} · ${a.name}` : a.name, detail: a.subtype.replace(/_/g, ' ') }));
      }}
    />
  );
}

export function useTaxRates() {
  return useQuery({ queryKey: ['tax-rates', 'active'], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/tax-rates', { params: { query: { active: 'true' } }, signal })), staleTime: 10 * 60_000 });
}

export function useGstStates() {
  return useQuery({ queryKey: ['gst-states'], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/gst/states', { signal })), staleTime: Infinity });
}

export function useOrganisationSettings() {
  return useQuery({ queryKey: ['settings', 'organisation'], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/settings/organisation', { signal })), staleTime: 5 * 60_000 });
}

/** GST rate select ("No GST" = null). */
export function TaxRateSelect({ value, onChange, id, disabled, ...aria }: { value: string | null | undefined; onChange: (id: string | null, rate: TaxRate | null) => void; id?: string; disabled?: boolean; 'aria-label'?: string; 'aria-invalid'?: boolean | undefined; 'aria-describedby'?: string | undefined; className?: string }) {
  const rates = useTaxRates();
  return (
    <NativeSelect
      id={id}
      disabled={disabled}
      {...aria}
      value={value ?? ''}
      onChange={(e) => {
        const r = rates.data?.find((x) => x.id === e.target.value) ?? null;
        onChange(r ? r.id : null, r);
      }}
    >
      <option value="">No GST</option>
      {/* A rate set from an item that this role cannot list: never shown as "No GST". */}
      {value && !rates.data?.some((r) => r.id === value) && <option value={value}>Rate from item</option>}
      {rates.data?.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name} ({formatPercent(r.ratePercent)})
        </option>
      ))}
    </NativeSelect>
  );
}

/** Place of supply / state select (GST state codes). */
export function StateSelect({ value, onChange, id, placeholder = 'Select a state', ...aria }: { value: string | null | undefined; onChange: (code: string | null) => void; id?: string; placeholder?: string; 'aria-invalid'?: boolean | undefined; 'aria-describedby'?: string | undefined; 'aria-required'?: boolean | undefined }) {
  const states = useGstStates();
  return (
    <NativeSelect id={id} {...aria} value={value ?? ''} onChange={(e) => { onChange(e.target.value || null); }}>
      <option value="">{placeholder}</option>
      {states.data?.map((s) => (
        <option key={s.code} value={s.code}>
          {s.code} · {s.name}
        </option>
      ))}
    </NativeSelect>
  );
}

export function usePaymentTerms() {
  return useQuery({ queryKey: ['settings', 'payment-terms'], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/settings/payment-terms', { signal })), staleTime: 5 * 60_000 });
}

/**
 * Offline structural GSTIN check by the backend (format, state, PAN, check
 * character). It never contacts the GST Network, so it never says "verified".
 */
export function useGstinCheck(gstin: string) {
  const value = gstin.trim().toUpperCase();
  return useQuery({
    queryKey: ['gstin-check', value],
    queryFn: ({ signal }) => unwrap(api.POST('/api/v1/gst/gstin-check', { body: { gstin: value }, signal })),
    enabled: value.length === 15,
    staleTime: Infinity,
  });
}
