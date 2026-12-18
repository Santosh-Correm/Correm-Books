import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { BalanceIcon, RefreshIcon } from '@/constants/icons';
import { formatDateTime } from '@/utils/dates';
import { accountingApi, keys } from '../api';

/**
 * Ledger check (GET /accounting/integrity): the backend confirms that every
 * journal entry balances and that total debits equal total credits. It reads
 * the whole ledger, so it runs only when the user asks for it.
 */
export function LedgerCheckCard({ className }: { className?: string }) {
  const { can } = useSession();
  const allowed = can('accounting', 'view');
  const q = useQuery({ queryKey: keys.integrity, queryFn: ({ signal }) => accountingApi.integrity(signal), enabled: false, staleTime: 0 });
  if (!allowed) return null;
  const r = q.data;
  return (
    <Card className={className}>
      <CardHeader
        title="Ledger check"
        description="The server confirms that every journal entry balances and total debits equal total credits."
        action={
          <Button variant="secondary" size="sm" icon={r ? <RefreshIcon /> : <BalanceIcon />} loading={q.isFetching} onClick={() => void q.refetch()}>
            {r ? 'Check again' : 'Run check'}
          </Button>
        }
      />
      <CardBody aria-live="polite">
        {q.isFetching && !r && <Skeleton className="h-10 w-full" />}
        {q.error && !q.isFetching && <ErrorState error={q.error} onRetry={() => void q.refetch()} className="py-6" />}
        {!r && !q.isFetching && !q.error && <p className="text-sm text-muted-foreground">Not run yet in this session.</p>}
        {r && (
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
            <StatusBadge status={r.balanced ? 'active' : 'overdue'} label={r.balanced ? 'Ledger balances' : 'Ledger does not balance'} />
            <span className="text-foreground-secondary">
              <span className="font-medium text-foreground tabular">{r.entries}</span> entries checked
            </span>
            <span className="text-foreground-secondary">
              <span className={r.unbalancedEntries > 0 ? 'font-medium text-danger tabular' : 'font-medium text-foreground tabular'}>{r.unbalancedEntries}</span> unbalanced
            </span>
            <span className="text-foreground-secondary">Total debits <Money value={r.totalDebit} className="font-medium text-foreground" /></span>
            <span className="text-foreground-secondary">Total credits <Money value={r.totalCredit} className="font-medium text-foreground" /></span>
            {q.dataUpdatedAt > 0 && <span className="text-xs text-muted-foreground">Checked {formatDateTime(new Date(q.dataUpdatedAt).toISOString())}</span>}
          </div>
        )}
        {r && !r.balanced && (
          <p role="alert" className="mt-3 text-sm text-danger">
            The ledger reports unbalanced entries. Do not rely on reports until an administrator has investigated.
          </p>
        )}
      </CardBody>
    </Card>
  );
}
