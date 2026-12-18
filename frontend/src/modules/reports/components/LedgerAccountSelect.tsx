import { api, unwrap } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { AccountSelect } from '@/components/forms/entity-selects';
import { SearchableSelect } from '@/components/forms/searchable-select';
import { todayIso } from '@/utils/dates';

/**
 * Account picker for the general ledger. With accounting:view it searches the
 * chart of accounts; a role that only has reports:view picks from the accounts
 * in today's trial balance (the accounts that have postings).
 */
export function LedgerAccountSelect({ id, value, selectedLabel, onChange }: { id: string; value: string | null; selectedLabel: string | undefined; onChange: (v: string | null) => void }) {
  const { can } = useSession();
  if (can('accounting', 'view')) {
    return <AccountSelect id={id} value={value} selectedLabel={selectedLabel} onChange={(v) => { onChange(v); }} aria-required />;
  }
  return (
    <SearchableSelect
      id={id}
      value={value}
      selectedLabel={selectedLabel}
      onChange={(v) => { onChange(v); }}
      placeholder="Select an account"
      aria-required
      queryKey={['reports', 'ledger-accounts']}
      load={async (search, signal) => {
        const tb = await unwrap(api.GET('/api/v1/reports/trial-balance', { params: { query: { asOf: todayIso() } }, signal }));
        const s = search.toLowerCase();
        return tb.rows
          .filter((r) => !s || r.name.toLowerCase().includes(s) || (r.code ?? '').toLowerCase().includes(s))
          .slice(0, 50)
          .map((r) => ({ value: r.accountId, label: r.code ? `${r.code} · ${r.name}` : r.name, detail: r.subtype.replace(/_/g, ' ') }));
      }}
    />
  );
}
