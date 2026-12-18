import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { DataTable, DateRangeFilter, TableFilter, TableSearch } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { DeleteIcon, MoreIcon, ReverseIcon, SuccessIcon, UploadIcon, ViewIcon, VoidIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { formatMoney } from '@/utils/money';
import { bankKeys, CATEGORIZATION_LABEL, documentPath, LINE_STATUS_LABEL, useAccountNames, type BankAccount, type LineQuery, type LineStatus, type StatementLine } from '../api';
import { invalidateAfterLineChange, ReviewLineDialog } from './ReviewLineDialog';

const col = createColumnHelper<StatementLine>();
const dash = <span className="text-muted-foreground">—</span>;

type Pending = { kind: 'delete' | 'uncategorize'; line: StatementLine } | null;

/**
 * Statement lines of one account. "review" shows the uncategorised lines to
 * explain (Zoho's "Uncategorized"); "all" shows every line with how it was
 * explained, and lets you undo, restore or delete.
 */
export function StatementLines({ account, mode, onImport }: { account: BankAccount; mode: 'review' | 'all'; onImport?: (() => void) | undefined }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const lp = useListParams(['status', 'direction', 'from', 'to'], { pageSize: 25 });
  const [reviewing, setReviewing] = useState<StatementLine | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const accountName = useAccountNames();
  const status = mode === 'review' ? 'uncategorized' : (lp.filters.status as LineStatus | undefined);
  const query: LineQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(status ? { status } : {}),
    ...(lp.filters.direction ? { direction: lp.filters.direction as 'deposit' | 'withdrawal' } : {}),
    ...(lp.filters.from ? { from: lp.filters.from } : {}),
    ...(lp.filters.to ? { to: lp.filters.to } : {}),
    ...(lp.search ? { search: lp.search } : {}),
  };
  const list = useQuery({
    queryKey: bankKeys.lineList(account.accountId, query),
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/bank-accounts/{accountId}/transactions', { params: { path: { accountId: account.accountId }, query }, signal })),
    placeholderData: keepPreviousData,
  });

  const action = useMutation({
    mutationFn: async ({ kind, line }: { kind: 'exclude' | 'restore' | 'uncategorize' | 'delete'; line: StatementLine }) => {
      const path = { params: { path: { id: line.id } } };
      if (kind === 'delete') return unwrapEmpty(api.DELETE('/api/v1/bank-statement-lines/{id}', path));
      const body = { version: line.version };
      if (kind === 'exclude') return unwrap(api.POST('/api/v1/bank-statement-lines/{id}/exclude', { ...path, body }));
      if (kind === 'restore') return unwrap(api.POST('/api/v1/bank-statement-lines/{id}/restore', { ...path, body }));
      return unwrap(api.POST('/api/v1/bank-statement-lines/{id}/uncategorize', { ...path, body }));
    },
    onSuccess: (_r, { kind }) => {
      invalidateAfterLineChange(qc);
      notify.success({ exclude: 'Line excluded', restore: 'Line restored to review', uncategorize: 'Line is open for review again', delete: 'Line deleted' }[kind]);
      setPending(null);
    },
    onError: (err, { kind }) => {
      notify.error(err, { exclude: 'Could not exclude the line', restore: 'Could not restore the line', uncategorize: 'Could not uncategorise the line', delete: 'Could not delete the line' }[kind]);
      setPending(null);
      void qc.invalidateQueries({ queryKey: bankKeys.lines });
    },
  });

  const columns = useMemo(() => {
    const base = [
      col.accessor('transactionDate', { header: 'Date', meta: { hideable: false }, cell: (c) => <span className="whitespace-nowrap">{formatDate(c.getValue())}</span> }),
      col.accessor('description', {
        header: 'Description',
        cell: (c) => (
          <div className="max-w-md min-w-48">
            <p className="break-words">{c.getValue()}</p>
            {c.row.original.notes && <p className="text-xs text-muted-foreground">{c.row.original.notes}</p>}
          </div>
        ),
      }),
      col.accessor('reference', { header: 'Reference', cell: (c) => c.getValue() ?? dash }),
      col.display({ id: 'withdrawal', header: 'Withdrawal', meta: { numeric: true }, cell: (c) => (c.row.original.direction === 'withdrawal' ? <Money value={c.row.original.amount} /> : dash) }),
      col.display({ id: 'deposit', header: 'Deposit', meta: { numeric: true }, cell: (c) => (c.row.original.direction === 'deposit' ? <Money value={c.row.original.amount} /> : dash) }),
    ];
    const explain =
      mode === 'all'
        ? [
            col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} label={LINE_STATUS_LABEL[c.getValue()]} /> }),
            col.display({
              id: 'explained',
              header: 'Explained by',
              cell: (c) => {
                const l = c.row.original;
                if (l.status === 'matched') {
                  return l.journalEntryId && can('accounting', 'view') ? <Link to={`/accounting/journals/${l.journalEntryId}`} className="text-accent hover:underline">Matched ledger entry</Link> : 'Matched ledger entry';
                }
                if (l.status !== 'categorized') return dash;
                const doc = documentPath(l.categorization, l.documentId);
                const label = CATEGORIZATION_LABEL[l.categorization ?? ''] ?? 'Categorised';
                return (
                  <div className="min-w-40">
                    {doc ? <Link to={doc} className="text-accent hover:underline">{label}</Link> : <span>{label}</span>}
                    {l.counterAccountId && <p className="text-xs text-muted-foreground">{accountName(l.counterAccountId) ?? 'Account'}</p>}
                  </div>
                );
              },
            }),
          ]
        : [];
    const actions = col.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      meta: { hideable: false, label: 'Actions', className: 'w-px text-right' },
      cell: (c) => <RowActions line={c.row.original} onReview={setReviewing} onAction={(kind, line) => { if (kind === 'delete' || kind === 'uncategorize') setPending({ kind, line }); else action.mutate({ kind, line }); }} busy={action.isPending} />,
    });
    return [...base, ...explain, actions];
  }, [mode, can, accountName, action]);

  const filtered = lp.activeFilterCount > 0;
  const total = list.data?.meta.total;
  return (
    <div className="space-y-3">
      {mode === 'review' && total !== undefined && (
        <p className="text-sm text-foreground-secondary" aria-live="polite">
          {total === 0 && !filtered ? 'Every imported line is explained.' : `${String(total)} line${total === 1 ? '' : 's'} to review${filtered ? ' (filtered)' : ''}. Match each one to a transaction already in the books, or categorise it.`}
        </p>
      )}
      <DataTable
        id={`bank-lines-${mode}`}
        caption={mode === 'review' ? `Statement lines to review, ${account.name}` : `All statement lines, ${account.name}`}
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        rowClassName={(r) => (r.status === 'excluded' ? 'text-muted-foreground [&_td]:text-muted-foreground' : undefined)}
        toolbar={
          <>
            <TableSearch label="Search statement lines" placeholder="Description or reference" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            {mode === 'all' && (
              <TableFilter
                label="Status"
                value={lp.filters.status}
                onChange={(v) => { lp.update({ status: v }); }}
                options={(['uncategorized', 'matched', 'categorized', 'excluded'] as const).map((s) => ({ value: s, label: LINE_STATUS_LABEL[s] }))}
              />
            )}
            <TableFilter label="Direction" value={lp.filters.direction} onChange={(v) => { lp.update({ direction: v }); }} options={[{ value: 'deposit', label: 'Deposits' }, { value: 'withdrawal', label: 'Withdrawals' }]} />
            <DateRangeFilter from={lp.filters.from} to={lp.filters.to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />
            {filtered && (
              <Button variant="ghost" size="sm" onClick={() => { lp.update({ search: undefined, status: undefined, direction: undefined, from: undefined, to: undefined }); }}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No lines match" description="Try another search or clear the filters." />
          ) : mode === 'review' ? (
            <EmptyState
              icon={<SuccessIcon />}
              title="Nothing to review"
              description="Every imported statement line is matched, categorised or excluded. Import the next statement to continue."
              action={onImport && can('banking', 'create') && <Button variant="secondary" icon={<UploadIcon />} onClick={onImport}>Import statement</Button>}
            />
          ) : (
            <EmptyState
              title="No statement lines yet"
              description="Statement lines appear here after you import a bank statement file."
              action={onImport && can('banking', 'create') && <Button variant="secondary" icon={<UploadIcon />} onClick={onImport}>Import statement</Button>}
            />
          )
        }
      />
      <ReviewLineDialog line={reviewing} account={account} onClose={() => { setReviewing(null); }} />
      <ConfirmDialog
        open={pending?.kind === 'delete'}
        onOpenChange={(o) => { if (!o) setPending(null); }}
        title="Delete this statement line?"
        description={pending ? `${formatDate(pending.line.transactionDate)} · ${pending.line.description} · ${formatMoney(pending.line.amount)}. Delete only a line imported in error; nothing in the books changes. Importing the same statement again brings the line back.` : ''}
        confirmLabel="Delete line"
        pending={action.isPending}
        onConfirm={() => { if (pending) action.mutate({ kind: 'delete', line: pending.line }); }}
      />
      {pending?.kind === 'uncategorize' && (
        <UncategorizeConfirm
          line={pending.line}
          busy={action.isPending}
          onCancel={() => { setPending(null); }}
          onConfirm={() => { action.mutate({ kind: 'uncategorize', line: pending.line }); }}
          onOpenPayment={(to) => { setPending(null); void navigate(to); }}
        />
      )}
    </div>
  );
}

function RowActions({ line, onReview, onAction, busy }: { line: StatementLine; onReview: (l: StatementLine) => void; onAction: (kind: 'exclude' | 'restore' | 'uncategorize' | 'delete', l: StatementLine) => void; busy: boolean }) {
  const { can } = useSession();
  const label = `${formatDate(line.transactionDate)} ${line.description}`;
  const items: { key: string; node: ReactNode }[] = [];
  if (line.status === 'uncategorized' && can('banking', 'edit')) items.push({ key: 'exclude', node: <DropdownMenuItem onSelect={() => { onAction('exclude', line); }} disabled={busy}><VoidIcon aria-hidden="true" /> Exclude (not a real movement)</DropdownMenuItem> });
  if (line.status === 'excluded' && can('banking', 'edit')) items.push({ key: 'restore', node: <DropdownMenuItem onSelect={() => { onAction('restore', line); }} disabled={busy}><ReverseIcon aria-hidden="true" /> Restore to review</DropdownMenuItem> });
  if ((line.status === 'matched' || line.status === 'categorized') && can('banking', 'edit')) items.push({ key: 'uncat', node: <DropdownMenuItem onSelect={() => { onAction('uncategorize', line); }} disabled={busy}><ReverseIcon aria-hidden="true" /> {line.status === 'matched' ? 'Unmatch' : 'Uncategorise'}</DropdownMenuItem> });
  const doc = documentPath(line.categorization, line.documentId);
  if (doc) items.push({ key: 'doc', node: <DropdownMenuItem asChild><Link to={doc}><ViewIcon aria-hidden="true" /> Open {CATEGORIZATION_LABEL[line.categorization ?? '']?.toLowerCase() ?? 'record'}</Link></DropdownMenuItem> });
  const canDelete = (line.status === 'uncategorized' || line.status === 'excluded') && can('banking', 'delete');
  const showReview = line.status === 'uncategorized' && (can('banking', 'edit') || can('banking', 'create'));
  if (!showReview && items.length === 0 && !canDelete) return null;
  return (
    <div className="flex items-center justify-end gap-1">
      {showReview && (
        <Button size="sm" variant="secondary" onClick={() => { onReview(line); }}>
          Review<span className="sr-only"> line {label}</span>
        </Button>
      )}
      {(items.length > 0 || canDelete) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`More actions for line ${label}`}>
              <MoreIcon aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {items.map((i) => <Fragment key={i.key}>{i.node}</Fragment>)}
            {canDelete && (
              <>
                {items.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuItem destructive onSelect={() => { onAction('delete', line); }} disabled={busy}><DeleteIcon aria-hidden="true" /> Delete line</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** What undoing does depends on how the line was explained (backend rules). */
function UncategorizeConfirm({ line, busy, onCancel, onConfirm, onOpenPayment }: { line: StatementLine; busy: boolean; onCancel: () => void; onConfirm: () => void; onOpenPayment: (to: string) => void }) {
  const payment = line.categorization === 'customer_payment' || line.categorization === 'vendor_payment';
  const doc = documentPath(line.categorization, line.documentId);
  if (payment) {
    const where = line.categorization === 'customer_payment' ? 'Sales' : 'Purchases';
    return (
      <ConfirmDialog
        open
        onOpenChange={(o) => { if (!o) onCancel(); }}
        title="Void the payment to release this line"
        description={`This line was categorised as a ${line.categorization === 'customer_payment' ? 'customer' : 'vendor'} payment, which belongs to ${where}. Void that payment there; the line then returns to review automatically.`}
        confirmLabel="Open payment"
        tone="primary"
        onConfirm={() => { if (doc) onOpenPayment(doc); else onCancel(); }}
      />
    );
  }
  const effect =
    line.status === 'matched'
      ? 'The link to the ledger entry is removed; the entry itself stays in the books.'
      : line.categorization === 'transfer'
        ? 'The transfer created for this line is voided (its posting is reversed).'
        : 'The posting created for this line is reversed.';
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => { if (!o) onCancel(); }}
      title={line.status === 'matched' ? 'Unmatch this line?' : 'Uncategorise this line?'}
      description={`${effect} The line goes back to review. A transaction cleared in a completed reconciliation cannot be changed until that reconciliation is undone.`}
      confirmLabel={line.status === 'matched' ? 'Unmatch' : 'Uncategorise'}
      tone="primary"
      pending={busy}
      onConfirm={onConfirm}
    />
  );
}
