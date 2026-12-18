import { SearchableSelect, type Option } from '@/components/forms/searchable-select';
import { accountingApi, accountName, subtypeLabel, type Account, type AccountType } from '../api';

export type AccountOption = Option & { account: Account };

/**
 * Chart-of-accounts picker for this module. Unlike the shared AccountSelect it
 * hands back the whole account (the journal form needs the subtype to know
 * whether a line needs a customer or vendor) and can include inactive accounts
 * (filters on reports and journal lists).
 */
export function AccountPicker({
  id,
  value,
  selectedLabel,
  onChange,
  includeInactive = false,
  placeholder = 'Select an account',
  clearable = false,
  type,
  disabledIds,
  disabledDetail = 'already added',
  className,
  ...aria
}: {
  id?: string;
  value: string | null | undefined;
  selectedLabel?: string | undefined;
  onChange: (id: string | null, account: Account | null) => void;
  includeInactive?: boolean;
  placeholder?: string;
  clearable?: boolean;
  /** Only accounts of this type (e.g. income or expense for budgets). */
  type?: AccountType | undefined;
  /** Accounts shown but not selectable (e.g. already on the form). */
  disabledIds?: ReadonlySet<string> | undefined;
  disabledDetail?: string;
  className?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean | undefined;
  'aria-describedby'?: string | undefined;
  'aria-required'?: boolean | undefined;
}) {
  return (
    <SearchableSelect
      id={id}
      value={value}
      selectedLabel={selectedLabel}
      placeholder={placeholder}
      clearable={clearable}
      className={className}
      {...aria}
      queryKey={['accounts', 'picker', includeInactive, ...(type ? [type] : []), ...(disabledIds && disabledIds.size > 0 ? [[...disabledIds].sort().join(',')] : [])]}
      onChange={(v, o) => { onChange(v, (o as AccountOption | null)?.account ?? null); }}
      load={async (search, signal) => {
        const list = await accountingApi.listAccounts({ ...(includeInactive ? {} : { active: 'true' as const }), ...(type ? { type } : {}), ...(search ? { search } : {}) }, signal);
        return list.slice(0, 80).map((a): AccountOption => {
          const taken = disabledIds?.has(a.id) ?? false;
          return {
            value: a.id,
            label: accountName(a),
            detail: `${subtypeLabel(a.subtype)}${a.isActive ? '' : ' · inactive'}${taken ? ` · ${disabledDetail}` : ''}`,
            ...(taken ? { disabled: true } : {}),
            account: a,
          };
        });
      }}
    />
  );
}
