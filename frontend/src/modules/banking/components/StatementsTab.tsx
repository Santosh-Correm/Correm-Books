import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, unwrap } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { DocumentIcon, UploadIcon } from '@/constants/icons';
import { formatDateTime } from '@/utils/dates';
import { bankKeys, type BankAccount } from '../api';

/** Statement imports of an account (latest 50), and the way in for a new one. */
export function StatementsTab({ account, onImport }: { account: BankAccount; onImport: () => void }) {
  const { can } = useSession();
  const q = useQuery({
    queryKey: bankKeys.imports(account.accountId),
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/bank-accounts/{accountId}/statements', { params: { path: { accountId: account.accountId } }, signal })),
  });
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Import a bank statement"
          description="Statements are imported from CSV files downloaded from your net banking."
          action={can('banking', 'create') && <Button icon={<UploadIcon />} onClick={onImport}>Import statement</Button>}
        />
        <CardBody>
          <InlineAlert tone="info" title="Live bank feeds are not available">
            CORREM BOOKS does not connect to your bank, so transactions are not fetched automatically. Bank connectivity would be an integration; see{' '}
            <Link to="/integrations" className="font-medium text-accent underline">Integrations &amp; APIs</Link>.
          </InlineAlert>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Past imports" description="The latest 50 statement files imported into this account." />
        <CardBody className="px-0 pb-0">
          {q.isPending && <div className="px-5 pb-5"><Skeleton className="h-20 w-full" /></div>}
          {q.error && <div className="px-5 pb-5"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></div>}
          {q.data?.length === 0 && <EmptyState icon={<DocumentIcon />} title="No statements imported yet" className="py-8" />}
          {q.data && q.data.length > 0 && (
            <Table caption={`Statement imports of ${account.name}`}>
              <THead>
                <TR>
                  <TH>Imported</TH>
                  <TH>File</TH>
                  <TH numeric>Rows in file</TH>
                  <TH numeric>Imported</TH>
                  <TH numeric>Duplicates skipped</TH>
                  <TH numeric>Other rows skipped</TH>
                  <TH>By</TH>
                </TR>
              </THead>
              <TBody>
                {q.data.map((i) => (
                  <TR key={i.id}>
                    <TD className="whitespace-nowrap">{formatDateTime(i.createdAt)}</TD>
                    <TD className="max-w-64 truncate" title={i.fileName ?? undefined}>{i.fileName ?? <span className="text-muted-foreground">No file name</span>}</TD>
                    <TD numeric>{i.totalRows}</TD>
                    <TD numeric>{i.importedRows}</TD>
                    <TD numeric>{i.duplicateRows}</TD>
                    <TD numeric>{Math.max(0, i.totalRows - i.importedRows - i.duplicateRows)}</TD>
                    <TD>{i.importedBy ?? '—'}</TD>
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
