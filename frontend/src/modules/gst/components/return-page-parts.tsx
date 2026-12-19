import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { formatDate, todayIso } from '@/utils/dates';
import { RETURN_LABELS, type FilingRecord, type ReturnType } from '../api';
import { FilingBadge, FilingDetails, MarkFiledDialog, UndoFilingButton } from './returns-shared';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The return period in the address (?from=&to=); the backend checks that it is a month or GST quarter. */
export function usePeriodParams(): { from: string; to: string } | null {
  const [params] = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  return ISO.test(from) && ISO.test(to) && from <= to ? { from, to } : null;
}

export function MissingPeriod({ title }: { title: string }) {
  return (
    <InlineAlert tone="warning" title={`Choose a period for ${title}`}>
      Open the return from{' '}
      <Link to="/gst/returns" className="font-medium text-accent underline underline-offset-2 hover:decoration-2">GST returns</Link>, which lists the months (or quarters) of
      each financial year.
    </InlineAlert>
  );
}

/** Start year of the GST financial year of a date, for the link back to the periods list. */
export const fyOf = (date: string) => (Number(date.slice(5, 7)) >= 4 ? Number(date.slice(0, 4)) : Number(date.slice(0, 4)) - 1);

export interface Column<T> {
  header: string;
  numeric?: boolean;
  cell: (row: T) => ReactNode;
}

/** A section of a return as a table with a caption, optional totals row and an empty message. */
export function SectionTable<T>({ caption, columns, rows, rowKey, footer, empty }: { caption: string; columns: Column<T>[]; rows: readonly T[]; rowKey: (row: T, i: number) => string; footer?: ReactNode[]; empty: string }) {
  if (rows.length === 0) return <p className="px-5 py-6 text-sm text-muted-foreground">{empty}</p>;
  return (
    <Table caption={caption}>
      <THead>
        <TR>
          {columns.map((c) => <TH key={c.header} numeric={c.numeric}>{c.header}</TH>)}
        </TR>
      </THead>
      <TBody>
        {rows.map((r, i) => (
          <TR key={rowKey(r, i)}>
            {columns.map((c) => <TD key={c.header} numeric={c.numeric}>{c.cell(r)}</TD>)}
          </TR>
        ))}
      </TBody>
      {footer && (
        <TFoot>
          <TR>
            {footer.map((f, i) => <TD key={columns[i]?.header ?? String(i)} numeric={columns[i]?.numeric}>{f}</TD>)}
          </TR>
        </TFoot>
      )}
    </Table>
  );
}

/** Filing status card of a return with the "record as filed" and "undo" actions. */
export function FilingCard({
  returnType,
  period,
  filing,
}: {
  returnType: ReturnType;
  period: { from: string; to: string; label: string };
  filing: (FilingRecord & { changedSinceFiled: boolean; changedSections: string[] }) | null;
}) {
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  const label = `${RETURN_LABELS[returnType]} for ${period.label}`;
  const ended = todayIso() > period.to;
  return (
    <Card>
      <CardHeader title="Filing" description="Your record of filing this return on the GST portal." action={<FilingBadge filing={filing} />} />
      <CardBody className="space-y-4">
        {filing ? (
          <FilingDetails filing={filing} changedSections={filing.changedSinceFiled ? filing.changedSections : undefined} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {ended
              ? 'Not recorded as filed. After you file this return on the GST portal, record it here with the date and ARN.'
              : `The period ends on ${formatDate(period.to)}; the return can be recorded as filed after that.`}
          </p>
        )}
        {can('gst', 'approve') && (
          <div className="flex flex-wrap gap-2">
            {filing ? (
              <UndoFilingButton filing={filing} label={label} />
            ) : (
              ended && <Button variant="secondary" onClick={() => { setOpen(true); }}>Record as filed</Button>
            )}
          </div>
        )}
      </CardBody>
      <MarkFiledDialog open={open} onOpenChange={setOpen} returnType={returnType} period={period} />
    </Card>
  );
}
