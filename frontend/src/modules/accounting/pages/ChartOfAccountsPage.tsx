import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { TableFilter, TableSearch } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AccountingIcon, AddIcon, DeleteIcon, EditIcon, LockIcon, MoreIcon, ViewIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { cn } from '@/utils/cn';
import { ACCOUNT_TYPES, accountingApi, keys, normalSide, subtypeLabel, type Account, type AccountListQuery, type AccountType } from '../api';
import { AccountDeleteDialog, AccountStatusDialog } from '../components/account-actions';
import { AccountFormDialog } from '../components/AccountFormDialog';
import { LedgerCheckCard } from '../components/LedgerCheckCard';

const byCode = (a: Account, b: Account) => (a.code ?? '\uffff').localeCompare(b.code ?? '\uffff') || a.name.localeCompare(b.name);

/** Depth-first order with sub-accounts under their parent (a parent outside the filtered list makes a row top level). */
function asTree(accounts: Account[]): { account: Account; depth: number }[] {
  const ids = new Set(accounts.map((a) => a.id));
  const children = new Map<string, Account[]>();
  const roots: Account[] = [];
  for (const a of accounts) {
    if (a.parentId && ids.has(a.parentId)) children.set(a.parentId, [...(children.get(a.parentId) ?? []), a]);
    else roots.push(a);
  }
  const out: { account: Account; depth: number }[] = [];
  const walk = (list: Account[], depth: number) => {
    for (const a of [...list].sort(byCode)) {
      out.push({ account: a, depth });
      if (depth < 10) walk(children.get(a.id) ?? [], depth + 1);
    }
  };
  walk(roots, 0);
  return out;
}

const STATUS_OPTIONS = [
  { value: 'active', label: 'Active accounts' },
  { value: 'inactive', label: 'Inactive accounts' },
  { value: 'all', label: 'All accounts' },
];

/** Chart of accounts grouped by account type (Zoho's Accountant → Chart of Accounts). */
export default function ChartOfAccountsPage() {
  const { can } = useSession();
  const lp = useListParams(['type', 'status']);
  const status = lp.filters.status ?? 'active';
  const typeFilter = ACCOUNT_TYPES.find((t) => t.value === lp.filters.type)?.value;
  const query: AccountListQuery = {
    ...(typeFilter ? { type: typeFilter } : {}),
    ...(status === 'active' ? { active: 'true' as const } : status === 'inactive' ? { active: 'false' as const } : {}),
    ...(lp.search ? { search: lp.search } : {}),
  };
  const list = useQuery({ queryKey: keys.accountList(query), queryFn: ({ signal }) => accountingApi.listAccounts(query, signal), placeholderData: keepPreviousData });

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [statusOf, setStatusOf] = useState<Account | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const filtered = lp.activeFilterCount > 0 || status !== 'active';
  const groups = ACCOUNT_TYPES.filter((t) => !typeFilter || t.value === typeFilter).map((t) => ({ ...t, rows: asTree((list.data ?? []).filter((a) => a.type === t.value)) }));
  const total = list.data?.length ?? 0;

  return (
    <PageContainer>
      <PageHeader
        title="Chart of accounts"
        description="Every account the ledger posts to, with its balance as of today."
        breadcrumbs={[{ label: 'Accounting' }, { label: 'Chart of accounts' }]}
        actions={
          can('accounting', 'create') && (
            <Button icon={<AddIcon />} onClick={() => { setCreating(true); }}>
              New account
            </Button>
          )
        }
      />

      <LedgerCheckCard className="mb-6" />

      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-3">
        <TableSearch label="Search accounts" placeholder="Account name or code" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
        <TableFilter
          label="Account type"
          value={typeFilter}
          onChange={(v) => { lp.update({ type: v }); }}
          options={ACCOUNT_TYPES.map((t) => ({ value: t.value, label: t.plural }))}
        />
        <TableFilter label="Status" value={status} includeAll={false} onChange={(v) => { lp.update({ status: v === 'active' ? undefined : v }); }} options={STATUS_OPTIONS} />
        {filtered && (
          <Button variant="ghost" size="sm" onClick={lp.reset}>
            Clear filters
          </Button>
        )}
        <p className="ml-auto text-[13px] text-muted-foreground" aria-live="polite">
          {list.data ? `${String(total)} account${total === 1 ? '' : 's'}` : ''}
        </p>
      </div>

      {list.error ? (
        <Card><ErrorState error={list.error} onRetry={() => void list.refetch()} /></Card>
      ) : list.isPending ? (
        <Card className="space-y-3 p-5" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-6 w-full" />)}
        </Card>
      ) : total === 0 ? (
        <Card>
          {filtered ? (
            <EmptyState title="No accounts match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={<AccountingIcon />} title="No accounts yet" description="The default chart of accounts is created with the organisation." />
          )}
        </Card>
      ) : (
        <div className="space-y-6">
          {groups.filter((g) => g.rows.length > 0).map((g) => (
            <AccountGroup
              key={g.value}
              type={g.value}
              title={g.plural}
              rows={g.rows}
              onEdit={setEditing}
              onStatus={setStatusOf}
              onDelete={setDeleting}
            />
          ))}
        </div>
      )}

      <AccountFormDialog open={creating} onOpenChange={setCreating} />
      <AccountFormDialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }} account={editing ?? undefined} />
      <AccountStatusDialog account={statusOf} onClose={() => { setStatusOf(null); }} />
      <AccountDeleteDialog account={deleting} onClose={() => { setDeleting(null); }} />
    </PageContainer>
  );
}

function AccountGroup({ type, title, rows, onEdit, onStatus, onDelete }: { type: AccountType; title: string; rows: { account: Account; depth: number }[]; onEdit: (a: Account) => void; onStatus: (a: Account) => void; onDelete: (a: Account) => void }) {
  const { can } = useSession();
  const canEdit = can('accounting', 'edit');
  const canDelete = can('accounting', 'delete');
  const headingId = `coa-${type}`;
  return (
    <Card aria-labelledby={headingId}>
      <CardHeader titleId={headingId} title={title} description={`${String(rows.length)} account${rows.length === 1 ? '' : 's'} · balances shown on the normal ${normalSide(type) === 'Dr' ? 'debit' : 'credit'} side`} />
      <Table caption={`${title} accounts`}>
        <THead>
          <TR>
            <TH className="w-28">Code</TH>
            <TH>Account name</TH>
            <TH>Account type</TH>
            <TH numeric>Balance</TH>
            <TH className="w-14"><span className="sr-only">Actions</span></TH>
          </TR>
        </THead>
        <TBody>
          {rows.map(({ account: a, depth }) => (
            <TR key={a.id} className={cn('hover:bg-surface-muted', !a.isActive && 'text-muted-foreground')}>
              <TD className="font-mono text-xs text-muted-foreground">{a.code ?? '—'}</TD>
              <TD>
                <div className="flex flex-wrap items-center gap-2" style={{ paddingLeft: `${String(depth * 1.25)}rem` }}>
                  {depth > 0 && <span className="text-muted-foreground" aria-hidden="true">└</span>}
                  <Link to={`/accounting/chart-of-accounts/${a.id}`} className="font-medium text-accent hover:underline">
                    {a.name}
                  </Link>
                  {depth > 0 && <span className="sr-only">(sub-account)</span>}
                  {a.systemKey && (
                    <Badge tone="neutral" title="Maintained by CORREM BOOKS">
                      <LockIcon aria-hidden="true" /> System
                    </Badge>
                  )}
                  {!a.isActive && <Badge tone="neutral">Inactive</Badge>}
                </div>
              </TD>
              <TD className="text-foreground-secondary">{subtypeLabel(a.subtype)}</TD>
              <TD numeric>
                <Money value={a.balance ?? null} signed />
              </TD>
              <TD className="py-1.5 text-right">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${a.name}`}>
                      <MoreIcon aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuLabel>{a.name}</DropdownMenuLabel>
                    <DropdownMenuItem asChild>
                      <Link to={`/accounting/chart-of-accounts/${a.id}`}>
                        <ViewIcon aria-hidden="true" /> View transactions
                      </Link>
                    </DropdownMenuItem>
                    {canEdit && (
                      <DropdownMenuItem onSelect={() => { onEdit(a); }}>
                        <EditIcon aria-hidden="true" /> Edit
                      </DropdownMenuItem>
                    )}
                    {canEdit && !a.systemKey && (
                      <DropdownMenuItem onSelect={() => { onStatus(a); }}>{a.isActive ? 'Mark as inactive' : 'Mark as active'}</DropdownMenuItem>
                    )}
                    {canDelete && !a.systemKey && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem destructive onSelect={() => { onDelete(a); }}>
                          <DeleteIcon aria-hidden="true" /> Delete
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}
