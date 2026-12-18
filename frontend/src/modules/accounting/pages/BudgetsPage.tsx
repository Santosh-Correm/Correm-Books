import { useSession } from '@/app/providers/session';
import { NotAvailablePage } from '@/components/feedback/not-available-page';

/** Budgets have no backend API (gap G-08); nothing is simulated. */
export default function BudgetsPage() {
  const { can } = useSession();
  return (
    <NotAvailablePage
      title="Budgets"
      feature="Budgets"
      breadcrumbs={[{ label: 'Accounting' }, { label: 'Budgets' }]}
      reason={
        <>
          The backend has no budgets yet: there is no way to store budget figures per account and period, so budget-versus-actual reports cannot be
          produced. Actual figures are available in the trial balance and the general ledger.
        </>
      }
      alternatives={can('reports', 'view') ? [{ label: 'Open the trial balance', to: '/accounting/trial-balance' }] : [{ label: 'Open the chart of accounts', to: '/accounting/chart-of-accounts' }]}
    />
  );
}
