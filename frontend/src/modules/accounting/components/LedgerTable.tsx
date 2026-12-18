import { Link } from 'react-router';
import type { PageMeta } from '@/api/client';
import { sourceLabel, sourcePath } from '@/components/common/source-links';
import { Pagination } from '@/components/data-display/data-table';
import { LedgerAmount, Money } from '@/components/data-display/money';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { formatDate } from '@/utils/dates';
import { MANUAL_JOURNAL, normalSide, type GeneralLedger } from '../api';

/** Source of a ledger line: its type and, when there is a page for it, a link to the document. */
export function SourceCell({ source, journalId }: { source: { type: string; id: string | null; number: string | null }; journalId: string }) {
  const to = source.type === MANUAL_JOURNAL ? `/accounting/journals/${journalId}` : sourcePath(source.type, source.id);
  return (
    <span>
      {sourceLabel(source.type)}
      {source.number && (to ? <> · <Link to={to} className="font-medium text-accent hover:underline">{source.number}</Link></> : ` · ${source.number}`)}
    </span>
  );
}

/**
 * One account's ledger for a period (GET /reports/general-ledger): opening
 * balance, each posting with the running balance, closing balance. All figures
 * come from the backend; balances are on the account's normal side.
 */
export function LedgerTable({ report, meta, onPageChange, onPageSizeChange }: { report: GeneralLedger; meta: PageMeta; onPageChange: (p: number) => void; onPageSizeChange: (s: number) => void }) {
  const side = normalSide(report.account.type);
  return (
    <div>
      <Table caption={`General ledger of ${report.account.name}, ${formatDate(report.from)} to ${formatDate(report.to)}`}>
        <THead>
          <TR>
            <TH>Date</TH>
            <TH>Journal</TH>
            <TH>Transaction</TH>
            <TH>Description</TH>
            <TH numeric>Debit</TH>
            <TH numeric>Credit</TH>
            <TH numeric>Balance ({side})</TH>
          </TR>
        </THead>
        <TBody>
          {meta.page === 1 && (
            <TR className="bg-surface-muted/50">
              <TD>{formatDate(report.from)}</TD>
              <TD colSpan={5} className="font-medium">Opening balance</TD>
              <TD numeric><Money value={report.openingBalance} signed /></TD>
            </TR>
          )}
          {report.lines.map((l, i) => (
            <TR key={`${l.journalEntryId}-${String(i)}`}>
              <TD className="whitespace-nowrap">{formatDate(l.date)}</TD>
              <TD>
                <Link to={`/accounting/journals/${l.journalEntryId}`} className="font-medium text-accent hover:underline">
                  #{l.entryNumber}
                </Link>
              </TD>
              <TD><SourceCell source={l.source} journalId={l.journalEntryId} /></TD>
              <TD className="max-w-72 truncate text-muted-foreground" title={l.description ?? undefined}>{l.description ?? ''}</TD>
              <TD numeric><LedgerAmount value={l.debit} /></TD>
              <TD numeric><LedgerAmount value={l.credit} /></TD>
              <TD numeric><Money value={l.balance} signed /></TD>
            </TR>
          ))}
          {report.lines.length === 0 && (
            <TR>
              <TD colSpan={7} className="py-6 text-center text-muted-foreground">No transactions in this period.</TD>
            </TR>
          )}
        </TBody>
        <TFoot>
          <TR>
            <TD colSpan={6}>Closing balance on {formatDate(report.to)}</TD>
            <TD numeric><Money value={report.closingBalance} signed /></TD>
          </TR>
        </TFoot>
      </Table>
      {meta.total > 0 && <Pagination meta={meta} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} />}
    </div>
  );
}
