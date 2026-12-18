import { api, unwrap } from '@/api/client';
import { SearchableSelect } from '@/components/forms/searchable-select';
import { NativeSelect } from '@/components/ui/input';
import { GST_KEYS, KIND_PLURAL, NOT_FOR_PAYMENT_KEYS, TRANSFER_SUBTYPES, useBankAccounts, useChartAccounts, type AccountKind } from '../api';

interface AriaProps {
  id?: string;
  'aria-invalid'?: boolean | undefined;
  'aria-describedby'?: string | undefined;
  'aria-required'?: boolean | undefined;
}

const SUBTYPE_GROUP: Record<string, string> = { bank: 'Bank accounts', credit_card: 'Credit cards', cash: 'Cash accounts', other_current_asset: 'Other current assets' };

/**
 * Accounts that can be either side of a transfer: bank, card, cash and other
 * current asset accounts (the backend's rule), grouped by kind. Falls back to
 * the banking account list when the chart of accounts cannot be read.
 */
export function TransferAccountSelect({ value, onChange, exclude, placeholder = 'Select an account', ...aria }: AriaProps & { value: string; onChange: (id: string) => void; exclude?: string | undefined; placeholder?: string }) {
  const chart = useChartAccounts();
  const banks = useBankAccounts();
  const groups: { label: string; options: { id: string; label: string }[] }[] = chart.data
    ? TRANSFER_SUBTYPES.map((st) => ({
        label: SUBTYPE_GROUP[st] ?? st,
        options: chart.data
          .filter((a) => a.subtype === st && a.isActive && a.id !== exclude && !(a.systemKey !== null && NOT_FOR_PAYMENT_KEYS.has(a.systemKey)))
          .map((a) => ({ id: a.id, label: a.code ? `${a.name} (${a.code})` : a.name })),
      }))
    : (['bank', 'credit_card', 'cash'] as AccountKind[]).map((k) => ({
        label: KIND_PLURAL[k],
        options: (banks.data ?? []).filter((a) => a.kind === k && a.isActive && a.accountId !== exclude).map((a) => ({ id: a.accountId, label: a.code ? `${a.name} (${a.code})` : a.name })),
      }));
  const loading = chart.isPending && banks.isPending;
  return (
    <NativeSelect {...aria} value={value} onChange={(e) => { onChange(e.target.value); }}>
      <option value="">{loading ? 'Loading accounts…' : placeholder}</option>
      {groups
        .filter((g) => g.options.length > 0)
        .map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </optgroup>
        ))}
    </NativeSelect>
  );
}

/**
 * The account a statement line is posted against when categorised "to an
 * account". Receivables / payables (use a payment instead), GST accounts and the
 * bank account itself are left out, as the backend refuses them.
 */
export function CounterAccountSelect({ value, onChange, exclude, ...aria }: AriaProps & { value: string; onChange: (id: string) => void; exclude: string }) {
  return (
    <SearchableSelect
      {...aria}
      value={value || null}
      onChange={(v) => { onChange(v ?? ''); }}
      placeholder="Select an account"
      queryKey={['accounts', 'banking-counter', exclude]}
      load={async (search, signal) => {
        const list = await unwrap(api.GET('/api/v1/accounts', { params: { query: { active: 'true', search: search || undefined } }, signal }));
        return list
          .filter((a) => a.id !== exclude && a.subtype !== 'accounts_receivable' && a.subtype !== 'accounts_payable' && !(a.systemKey !== null && GST_KEYS.has(a.systemKey)))
          .slice(0, 50)
          .map((a) => ({ value: a.id, label: a.code ? `${a.code} · ${a.name}` : a.name, detail: a.subtype.replace(/_/g, ' ') }));
      }}
    />
  );
}
