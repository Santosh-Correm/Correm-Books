import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, unwrapPage } from '@/api/client';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState } from '@/components/feedback/states';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { formatDate } from '@/utils/dates';

/** A bill's purchase returns and the vendor credits raised against it (bill detail, "Returns and credits"). */
export function BillReturnsPanel({ billId }: { billId: string }) {
  const returns = useQuery({
    queryKey: ['purchase_return', 'bill', billId],
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/purchase-returns', { params: { query: { billId, pageSize: 100 } }, signal })),
  });
  const credits = useQuery({
    queryKey: ['vendor_credit', 'bill', billId],
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/vendor-credits', { params: { query: { billId, pageSize: 100 } }, signal })),
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Purchase returns" description="Goods sent back to the vendor against this bill. A return posts nothing; the vendor credit made from it does, once approved." />
        <CardBody className="px-0 pb-0">
          {returns.isPending ? (
            <div className="px-5 pb-5"><Skeleton className="h-16 w-full" /></div>
          ) : returns.error ? (
            <ErrorState error={returns.error} onRetry={() => void returns.refetch()} className="m-5" />
          ) : returns.data.items.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted-foreground">No goods have been returned against this bill.</p>
          ) : (
            <Table caption="Purchase returns">
              <THead>
                <TR>
                  <TH>Return</TH>
                  <TH>Date</TH>
                  <TH>Status</TH>
                  <TH>Vendor credit</TH>
                  <TH numeric>Amount</TH>
                </TR>
              </THead>
              <TBody>
                {returns.data.items.map((r) => (
                  <TR key={r.id}>
                    <TD><Link to={`/purchases/returns/${r.id}`} className="font-medium text-accent hover:underline">{r.purchaseReturnNumber}</Link></TD>
                    <TD>{formatDate(r.returnDate)}</TD>
                    <TD><StatusBadge status={r.status} /></TD>
                    <TD>{r.vendorCredit ? <Link to={`/purchases/vendor-credits/${r.vendorCredit.id}`} className="text-accent hover:underline">{r.vendorCredit.vendorCreditNumber}</Link> : <span className="text-muted-foreground">—</span>}</TD>
                    <TD numeric><Money value={r.total} /></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Vendor credits" description="Credit notes from the vendor recorded against this bill (from a return or entered directly)." />
        <CardBody className="px-0 pb-0">
          {credits.isPending ? (
            <div className="px-5 pb-5"><Skeleton className="h-16 w-full" /></div>
          ) : credits.error ? (
            <ErrorState error={credits.error} onRetry={() => void credits.refetch()} className="m-5" />
          ) : credits.data.items.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted-foreground">No vendor credits are recorded against this bill.</p>
          ) : (
            <Table caption="Vendor credits">
              <THead>
                <TR>
                  <TH>Vendor credit</TH>
                  <TH>Date</TH>
                  <TH>Status</TH>
                  <TH numeric>Amount</TH>
                  <TH numeric>Balance</TH>
                </TR>
              </THead>
              <TBody>
                {credits.data.items.map((c) => (
                  <TR key={c.id}>
                    <TD><Link to={`/purchases/vendor-credits/${c.id}`} className="font-medium text-accent hover:underline">{c.vendorCreditNumber}</Link></TD>
                    <TD>{formatDate(c.vendorCreditDate)}</TD>
                    <TD><StatusBadge status={c.status} /></TD>
                    <TD numeric><Money value={c.total} /></TD>
                    <TD numeric><Money value={c.balance} /></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
