import { api, unwrap } from '@/api/client';
import { SearchableSelect, type SearchableSelectProps } from '@/components/forms/searchable-select';

/** Same rules as the backend's "expense_or_asset" accounts (account.service requireUsable). */
const SYSTEM_ONLY_SUBTYPES = new Set(['accounts_receivable', 'accounts_payable']);
const INPUT_TAX_KEYS = new Set(['input_cgst', 'input_sgst', 'input_igst']);

/**
 * Purchase account of an item: an active expense or asset account, without the
 * receivable/payable and input-GST accounts the backend refuses. A local
 * variant of the shared AccountSelect, which cannot exclude system accounts.
 */
export function PurchaseAccountSelect(props: Omit<SearchableSelectProps, 'load' | 'queryKey'>) {
  return (
    <SearchableSelect
      placeholder="Select an account"
      {...props}
      queryKey={['accounts', 'select', 'expense_or_asset']}
      load={async (search, signal) => {
        const list = await unwrap(api.GET('/api/v1/accounts', { params: { query: { active: 'true', search: search || undefined } }, signal }));
        return list
          .filter((a) => (a.type === 'expense' || a.type === 'asset') && !SYSTEM_ONLY_SUBTYPES.has(a.subtype) && !(a.systemKey && INPUT_TAX_KEYS.has(a.systemKey)))
          .sort((a, b) => (a.type === b.type ? 0 : a.type === 'expense' ? -1 : 1))
          .slice(0, 50)
          .map((a) => ({ value: a.id, label: a.code ? `${a.code} · ${a.name}` : a.name, detail: a.subtype.replace(/_/g, ' ') }));
      }}
    />
  );
}
