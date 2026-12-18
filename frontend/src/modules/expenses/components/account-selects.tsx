import { api, unwrap } from '@/api/client';
import type { components } from '@/api/schema';
import { SearchableSelect, type SearchableSelectProps } from '@/components/forms/searchable-select';

type Account = components['schemas']['Account'];
type Base = Omit<SearchableSelectProps, 'load' | 'queryKey'>;

/**
 * The backend's account rules (accounting chart-of-accounts constants and
 * account.service requireUsable), so the pickers offer only accounts it accepts.
 * Local variants of the shared AccountSelect, which cannot exclude system keys.
 */
const PAYMENT_SUBTYPES = new Set(['cash', 'bank', 'credit_card', 'other_current_asset']);
const NOT_FOR_PAYMENT_KEYS = new Set(['input_cgst', 'input_sgst', 'input_igst', 'tds_receivable', 'inventory_asset']);
const SYSTEM_ONLY_SUBTYPES = new Set(['accounts_receivable', 'accounts_payable']);
const INPUT_TAX_KEYS = new Set(['input_cgst', 'input_sgst', 'input_igst']);

const isPayment = (a: Account) => PAYMENT_SUBTYPES.has(a.subtype) && !(a.systemKey && NOT_FOR_PAYMENT_KEYS.has(a.systemKey));
const isExpenseOrAsset = (a: Account) => (a.type === 'expense' || a.type === 'asset') && !SYSTEM_ONLY_SUBTYPES.has(a.subtype) && !(a.systemKey && INPUT_TAX_KEYS.has(a.systemKey));
const option = (a: Account) => ({ value: a.id, label: a.code ? `${a.code} · ${a.name}` : a.name, detail: a.subtype.replace(/_/g, ' ') });

async function activeAccounts(search: string, signal: AbortSignal) {
  return unwrap(api.GET('/api/v1/accounts', { params: { query: { active: 'true', search: search || undefined } }, signal }));
}

/** Bank, cash, credit card or other current asset account money is paid from. */
export function PaymentAccountSelect(props: Base) {
  return (
    <SearchableSelect
      placeholder="Select a bank, cash or card account"
      {...props}
      queryKey={['accounts', 'select', 'payment']}
      load={async (search, signal) => (await activeAccounts(search, signal)).filter(isPayment).slice(0, 50).map(option)}
    />
  );
}

/** Expense category: an expense account (listed first) or an asset account. */
export function ExpenseAccountSelect(props: Base) {
  return (
    <SearchableSelect
      placeholder="Select a category"
      {...props}
      queryKey={['accounts', 'select', 'expense_or_asset']}
      load={async (search, signal) =>
        (await activeAccounts(search, signal))
          .filter(isExpenseOrAsset)
          .sort((a, b) => (a.type === b.type ? 0 : a.type === 'expense' ? -1 : 1))
          .slice(0, 50)
          .map(option)
      }
    />
  );
}
