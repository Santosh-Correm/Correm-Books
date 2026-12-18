import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { AddIcon, BankingIcon, CardIcon, CashIcon, EditIcon, MoreIcon, TransferIcon, UploadIcon } from '@/constants/icons';
import { formatDate, todayIso } from '@/utils/dates';
import { dec, sumAmounts } from '@/utils/money';
import { KIND_LABEL, KIND_PLURAL, useBankAccounts, type AccountKind, type BankAccount } from '../api';
import { AccountFormDialog } from '../components/AccountFormDialog';

const KINDS: AccountKind[] = ['bank', 'credit_card', 'cash'];
const KIND_ICON = { bank: BankingIcon, credit_card: CardIcon, cash: CashIcon } as const;

/** Banking home: every bank, card and cash account with its balance and the lines waiting for review. */
export default function OverviewPage() {
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const today = todayIso();
  const asOf = params.get('asOf') ?? today;
  const showInactive = params.get('inactive') === '1';
  const q = useBankAccounts(asOf);
  const [editing, setEditing] = useState<BankAccount | null>(null);
  const [adding, setAdding] = useState(false);

  const setParam = (k: string, v: string | undefined) => {
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (v) n.set(k, v);
      else n.delete(k);
      return n;
    }, { replace: true });
  };

  const visible = (q.data ?? []).filter((a) => showInactive || a.isActive);
  const inactiveCount = (q.data ?? []).filter((a) => !a.isActive).length;
  const toReview = visible.reduce((n, a) => n + a.uncategorizedLines, 0);
  const byKind = (k: AccountKind) => visible.filter((a) => a.kind === k);
  const asOfLabel = asOf === today ? 'today' : formatDate(asOf);

  return (
    <PageContainer>
      <PageHeader
        title="Banking"
        description="Bank, credit card and cash accounts. Statements are imported from CSV files; live bank feeds are not available."
        actions={
          <>
            {can('banking', 'create') && (
              <Button icon={<AddIcon />} onClick={() => { setAdding(true); }}>
                Add account
              </Button>
            )}
            {can('banking', 'create') && (
              <Button variant="outline" asChild icon={<TransferIcon />}>
                <Link to="/banking/transfers/new">Transfer money</Link>
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link to="/banking/transfers">Transfers</Link>
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="banking-as-of">Balances as of</Label>
          <Input id="banking-as-of" type="date" className="w-44" value={asOf} max="9999-12-31" onChange={(e) => { setParam('asOf', e.target.value && e.target.value !== today ? e.target.value : undefined); }} />
        </div>
        {inactiveCount > 0 && (
          <div className="flex items-center gap-2 pb-2">
            <Checkbox id="banking-inactive" checked={showInactive} onCheckedChange={(v) => { setParam('inactive', v ? '1' : undefined); }} />
            <Label htmlFor="banking-inactive">Show inactive accounts ({inactiveCount})</Label>
          </div>
        )}
      </div>

      {q.error ? (
        <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
      ) : (
        <>
          <h2 className="sr-only">Totals</h2>
          <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {KINDS.map((k) => {
              const list = byKind(k);
              const Icon = KIND_ICON[k];
              const total = sumAmounts(list.map((a) => a.balance));
              return (
                <StatTile
                  key={k}
                  label={k === 'credit_card' ? 'Owed on credit cards' : k === 'cash' ? 'Cash in hand' : 'In bank accounts'}
                  icon={<Icon className="text-accent" aria-hidden="true" />}
                  value={q.isPending ? <Skeleton className="h-7 w-28" /> : <Money value={total} />}
                  empty={!q.isPending && dec(total).isZero()}
                  hint={q.isPending ? undefined : `${String(list.length)} account${list.length === 1 ? '' : 's'} · as of ${asOfLabel}`}
                />
              );
            })}
            <StatTile
              label="Statement lines to review"
              icon={<UploadIcon className="text-accent" aria-hidden="true" />}
              value={q.isPending ? <Skeleton className="h-7 w-16" /> : toReview}
              empty={!q.isPending && toReview === 0}
              hint="Imported lines not yet matched or categorised"
            />
          </div>

          {q.isPending && <Skeleton className="h-48 w-full" />}
          {q.data && visible.length === 0 && (
            <Card>
              <EmptyState
                icon={<BankingIcon />}
                title="No bank or card accounts yet"
                description="Add your bank and credit card accounts to import statements, reconcile and record transfers."
                action={can('banking', 'create') && <Button icon={<AddIcon />} onClick={() => { setAdding(true); }}>Add account</Button>}
              />
            </Card>
          )}
          <div className="space-y-6">
            {q.data &&
              KINDS.filter((k) => byKind(k).length > 0).map((k) => (
                <AccountsCard key={k} kind={k} accounts={byKind(k)} asOfLabel={asOfLabel} onEdit={setEditing} />
              ))}
          </div>
          {q.data && visible.length > 0 && (
            <InlineAlert tone="info" className="mt-6">
              Balances are the ledger balances in CORREM BOOKS. Compare them with your bank by importing statements and reconciling; CORREM BOOKS never fetches figures from a bank.
            </InlineAlert>
          )}
        </>
      )}

      <AccountFormDialog open={adding} onOpenChange={setAdding} />
      <AccountFormDialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }} account={editing ?? undefined} />
    </PageContainer>
  );
}

function AccountsCard({ kind, accounts, asOfLabel, onEdit }: { kind: AccountKind; accounts: BankAccount[]; asOfLabel: string; onEdit: (a: BankAccount) => void }) {
  const { can } = useSession();
  const total = sumAmounts(accounts.map((a) => a.balance));
  return (
    <Card>
      <CardHeader title={KIND_PLURAL[kind]} description={kind === 'credit_card' ? 'Balances are the amounts owed on each card.' : undefined} />
      <CardBody className="px-0 pb-0">
        <Table caption={`${KIND_PLURAL[kind]} with balances as of ${asOfLabel}`}>
          <THead>
            <TR>
              <TH>Account</TH>
              <TH>Bank details</TH>
              <TH numeric>To review</TH>
              <TH>Last reconciled</TH>
              <TH numeric>{kind === 'credit_card' ? 'Amount owed' : 'Balance'}</TH>
              <TH><span className="sr-only">Actions</span></TH>
            </TR>
          </THead>
          <TBody>
            {accounts.map((a) => {
              const d = a.details;
              const bank = d ? [d.bankName, d.ifsc ? `IFSC ${d.ifsc}` : null].filter(Boolean).join(' · ') : '';
              const canEdit = can('banking', 'edit') && a.kind !== 'cash';
              const canTransfer = can('banking', 'create') && a.isActive;
              return (
                <TR key={a.accountId}>
                  <TD>
                    <Link to={`/banking/accounts/${a.accountId}`} className="font-medium text-accent hover:underline">{a.name}</Link>
                    <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {a.code && <span>Code {a.code}</span>}
                      {d?.isPrimary && <span>Primary</span>}
                      {!a.isActive && <StatusBadge status="inactive" />}
                    </span>
                  </TD>
                  <TD>
                    {bank || d?.accountNumberMasked ? (
                      <span className="text-[13px]">
                        {d?.accountNumberMasked && <span className="font-mono">{d.accountNumberMasked}</span>}
                        {d?.accountNumberMasked && bank && ' · '}
                        {bank}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{a.kind === 'cash' ? '—' : 'Not added'}</span>
                    )}
                  </TD>
                  <TD numeric>
                    {a.uncategorizedLines > 0 ? (
                      <Link to={`/banking/accounts/${a.accountId}?tab=review`} className="font-medium text-accent hover:underline">
                        {a.uncategorizedLines}<span className="sr-only"> {a.uncategorizedLines === 1 ? 'line' : 'lines'} to review in {a.name}</span>
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </TD>
                  <TD>{a.lastReconciled ? <>{formatDate(a.lastReconciled.statementDate)} · <Money value={a.lastReconciled.balance} /></> : <span className="text-muted-foreground">Never</span>}</TD>
                  <TD numeric><Money value={a.balance} signed /></TD>
                  <TD className="w-px text-right">
                    {(canEdit || canTransfer) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${a.name}`}>
                            <MoreIcon aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          {canEdit && <DropdownMenuItem onSelect={() => { onEdit(a); }}><EditIcon aria-hidden="true" /> Edit bank details</DropdownMenuItem>}
                          {canTransfer && (
                            <DropdownMenuItem asChild>
                              <Link to={`/banking/transfers/new?fromAccountId=${a.accountId}`}><TransferIcon aria-hidden="true" /> Transfer from this account</Link>
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </TD>
                </TR>
              );
            })}
          </TBody>
          <TFoot>
            <TR>
              <TD colSpan={4}>Total of {accounts.length} {KIND_LABEL[kind].toLowerCase()} account{accounts.length === 1 ? '' : 's'}</TD>
              <TD numeric><Money value={total} signed /></TD>
              <TD />
            </TR>
          </TFoot>
        </Table>
      </CardBody>
    </Card>
  );
}
