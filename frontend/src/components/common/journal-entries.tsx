import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, unwrapPage } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { formatDate } from '@/utils/dates';

/** The ledger postings made by one source record (needs accounting:view). Read-only, from the backend. */
export function JournalEntries({ sourceType, sourceId }: { sourceType: string; sourceId: string }) {
  const { can } = useSession();
  const allowed = can('accounting', 'view');
  const q = useQuery({
    queryKey: ['journals', 'source', sourceType, sourceId],
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/journals', { params: { query: { sourceType, sourceId, pageSize: 50 } }, signal })),
    enabled: allowed,
  });
  if (!allowed) return <Card><CardBody className="pt-5 text-sm text-muted-foreground">Your role cannot view journal entries.</CardBody></Card>;
  if (q.isPending) return <Skeleton className="h-32 w-full" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.items.length === 0) return <Card><EmptyState title="Not posted to the ledger" description="Drafts are posted when they are approved." /></Card>;
  return (
    <div className="space-y-6">
      {q.data.items.map((j) => (
        <Card key={j.id}>
          <CardHeader
            title={<Link to={`/accounting/journals/${j.id}`} className="text-accent hover:underline">Journal entry #{j.entryNumber}</Link>}
            description={`${formatDate(j.date)}${j.description ? ` · ${j.description}` : ''}${j.reversalOfId ? ' · reversal' : ''}`}
          />
          <CardBody className="px-0 pb-0">
            <Table caption={`Journal ${j.entryNumber}`}>
              <THead>
                <TR>
                  <TH>Account</TH>
                  <TH>Details</TH>
                  <TH numeric>Debit</TH>
                  <TH numeric>Credit</TH>
                </TR>
              </THead>
              <TBody>
                {j.lines.map((l) => (
                  <TR key={l.lineNumber}>
                    <TD>{l.account.code ? `${l.account.code} · ` : ''}{l.account.name}</TD>
                    <TD className="text-muted-foreground">{[l.description, l.taxComponent?.toUpperCase()].filter(Boolean).join(' · ')}</TD>
                    <TD numeric>{l.debit !== '0.00' ? <Money value={l.debit} /> : ''}</TD>
                    <TD numeric>{l.credit !== '0.00' ? <Money value={l.credit} /> : ''}</TD>
                  </TR>
                ))}
              </TBody>
              <TFoot>
                <TR>
                  <TD colSpan={2}>Total</TD>
                  <TD numeric><Money value={j.total} /></TD>
                  <TD numeric><Money value={j.total} /></TD>
                </TR>
              </TFoot>
            </Table>
          </CardBody>
        </Card>
      ))}
    </div>
  );
}
