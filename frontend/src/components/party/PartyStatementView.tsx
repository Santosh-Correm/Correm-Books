import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Money } from '@/components/data-display/money';
import { sourceLabel, sourcePath } from '@/components/common/source-links';
import { ErrorState } from '@/components/feedback/states';
import { useOrganisationSettings } from '@/components/forms/entity-selects';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { PrintIcon } from '@/constants/icons';
import { financialYear, formatDate, todayIso } from '@/utils/dates';
import type { PartyConfig, Party } from './types';

/** Statement of account from the receivable / payable ledger, for any period. */
export function PartyStatementView({ config, party }: { config: PartyConfig; party: Party }) {
  const org = useOrganisationSettings();
  const fy = financialYear(new Date(), org.data?.fiscalYearStartMonth ?? 4);
  const [from, setFrom] = useState(fy.from);
  const [to, setTo] = useState(todayIso());
  const valid = !!from && !!to && from <= to;
  const q = useQuery({ queryKey: [config.resource, party.id, 'statement', from, to], queryFn: ({ signal }) => config.api.statement(party.id, from, to, signal), enabled: valid });
  const isCustomer = config.kind === 'customer';
  return (
    <Card>
      <CardHeader
        title="Statement of account"
        description={`${party.displayName} · ${formatDate(from)} to ${formatDate(to)}`}
        action={<Button variant="outline" size="sm" icon={<PrintIcon />} className="print-hidden" onClick={() => { window.print(); }}>Print</Button>}
      />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-end gap-3 print-hidden">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="st-from">From</Label>
            <Input id="st-from" type="date" value={from} max={to} onChange={(e) => { setFrom(e.target.value); }} className="w-40" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="st-to">To</Label>
            <Input id="st-to" type="date" value={to} min={from} onChange={(e) => { setTo(e.target.value); }} className="w-40" />
          </div>
          {!valid && <p className="text-sm text-danger">The start date must be on or before the end date.</p>}
        </div>
        {q.isPending && valid && <Skeleton className="h-40 w-full" />}
        {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
        {q.data && (
          <div className="-mx-5">
            <Table caption={`Statement of ${party.displayName}`}>
              <THead>
                <TR>
                  <TH>Date</TH>
                  <TH>Transaction</TH>
                  <TH>Details</TH>
                  <TH numeric>{isCustomer ? 'Amount' : 'Payments'}</TH>
                  <TH numeric>{isCustomer ? 'Payments' : 'Amount'}</TH>
                  <TH numeric>Balance</TH>
                </TR>
              </THead>
              <TBody>
                <TR>
                  <TD>{formatDate(q.data.from)}</TD>
                  <TD colSpan={4} className="font-medium">Opening balance</TD>
                  <TD numeric><Money value={q.data.openingBalance} /></TD>
                </TR>
                {q.data.transactions.map((t) => {
                  const to = sourcePath(t.type, t.documentId);
                  return (
                    <TR key={`${t.journalEntryId}-${t.date}-${t.debit}-${t.credit}`}>
                      <TD>{formatDate(t.date)}</TD>
                      <TD>
                        {sourceLabel(t.type)}
                        {t.documentNumber && (to ? <> · <Link to={to} className="font-medium text-accent hover:underline">{t.documentNumber}</Link></> : ` · ${t.documentNumber}`)}
                      </TD>
                      <TD className="max-w-72 truncate text-muted-foreground">{t.description ?? ''}</TD>
                      <TD numeric>{t.debit !== '0.00' ? <Money value={t.debit} /> : ''}</TD>
                      <TD numeric>{t.credit !== '0.00' ? <Money value={t.credit} /> : ''}</TD>
                      <TD numeric><Money value={t.balance} /></TD>
                    </TR>
                  );
                })}
                {q.data.transactions.length === 0 && (
                  <TR>
                    <TD colSpan={6} className="py-6 text-center text-muted-foreground">No transactions in this period.</TD>
                  </TR>
                )}
              </TBody>
              <TFoot>
                <TR>
                  <TD colSpan={5}>{isCustomer ? 'Balance due' : 'Balance payable'} on {formatDate(q.data.to)}</TD>
                  <TD numeric><Money value={q.data.closingBalance} /></TD>
                </TR>
              </TFoot>
            </Table>
            {q.data.total > q.data.transactions.length && (
              <p className="px-5 pt-3 text-sm text-muted-foreground">
                Showing the first {String(q.data.transactions.length)} of {String(q.data.total)} transactions. Choose a shorter period to see the rest.
              </p>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
