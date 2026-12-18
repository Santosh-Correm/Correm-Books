import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { api, unwrap, unwrapPage } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { sourceLabel, sourcePath } from '@/components/common/source-links';
import { Money } from '@/components/data-display/money';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { CustomerSelect, VendorSelect } from '@/components/forms/entity-selects';
import { FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDate } from '@/utils/dates';
import { dec, formatMoney, normaliseAmountInput, sumAmounts, toAmount } from '@/utils/money';
import { bankKeys, PAYMENT_MODES, useIdempotentAttempt, type BankAccount, type CategorizeBody, type PaymentMode, type StatementLine } from '../api';
import { CounterAccountSelect, TransferAccountSelect } from './account-selects';

type CatType = CategorizeBody['type'];

/** Refreshes everything a match or categorisation can change. */
export function invalidateAfterLineChange(qc: QueryClient) {
  for (const key of [bankKeys.lines, bankKeys.all, ['bank-reconciliations'], bankKeys.transfers, ['accounts'], ['customer-payments'], ['vendor-payments'], ['invoices'], ['bills'], ['journals']]) {
    void qc.invalidateQueries({ queryKey: key });
  }
}

/**
 * Explains one uncategorised statement line, as in Zoho Books: match it to a
 * ledger entry that already records it, or categorise it (the backend then
 * creates the posting, transfer or customer / vendor payment).
 */
export function ReviewLineDialog({ line, account, onClose }: { line: StatementLine | null; account: BankAccount; onClose: () => void }) {
  return (
    <Dialog open={!!line} onOpenChange={(o) => { if (!o) onClose(); }}>
      {line && <ReviewContent key={line.id} line={line} account={account} onClose={onClose} />}
    </Dialog>
  );
}

function ReviewContent({ line, account, onClose }: { line: StatementLine; account: BankAccount; onClose: () => void }) {
  const { can } = useSession();
  const canMatch = can('banking', 'edit');
  const canCategorise = can('banking', 'create');
  // Same query as the match panel's first window: opens on "Match" only when something matches.
  const firstMatches = useQuery({ queryKey: bankKeys.suggestions(line.id, DEFAULT_WINDOW), queryFn: ({ signal }) => loadSuggestions(line.id, DEFAULT_WINDOW, signal), enabled: canMatch });
  const [chosen, setChosen] = useState<string | null>(null);
  const found = firstMatches.data?.length ?? 0;
  const tab = chosen ?? (!canCategorise || (canMatch && found > 0) ? 'match' : 'categorise');
  const deciding = canMatch && canCategorise && firstMatches.isPending;
  const deposit = line.direction === 'deposit';
  return (
    <DialogContent size="xl" title="Review statement line" description={`${account.name} · ${deposit ? 'Deposit' : 'Withdrawal'} of ${formatMoney(line.amount)} on ${formatDate(line.transactionDate)}`}>
      <Panel className="mb-4 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
        <div>
          <p className="text-[13px] text-muted-foreground">Date</p>
          <p className="text-foreground">{formatDate(line.transactionDate)}</p>
        </div>
        <div className="col-span-2 min-w-0">
          <p className="text-[13px] text-muted-foreground">Description</p>
          <p className="break-words text-foreground">{line.description}</p>
          {line.reference && <p className="text-xs text-muted-foreground">Reference: {line.reference}</p>}
        </div>
        <div className="text-right">
          <p className="text-[13px] text-muted-foreground">{deposit ? 'Deposit' : 'Withdrawal'}</p>
          <p className="text-base font-semibold text-foreground"><Money value={line.amount} /></p>
        </div>
      </Panel>
      {deciding && <Skeleton className="h-40 w-full" />}
      {!deciding && (canMatch || canCategorise) && (
        <Tabs value={tab} onValueChange={setChosen}>
          <TabsList label="Ways to explain this line">
            {canMatch && <TabsTrigger value="match">Match a transaction{firstMatches.data ? ` (${String(found)} found)` : ''}</TabsTrigger>}
            {canCategorise && <TabsTrigger value="categorise">Categorise</TabsTrigger>}
          </TabsList>
          {canMatch && (
            <TabsContent value="match">
              <MatchPanel line={line} onDone={onClose} />
            </TabsContent>
          )}
          {canCategorise && (
            <TabsContent value="categorise">
              <CategorisePanel line={line} account={account} onDone={onClose} />
            </TabsContent>
          )}
        </Tabs>
      )}
      {!canMatch && !canCategorise && <p className="text-sm text-muted-foreground">Your role can view statement lines but cannot match or categorise them.</p>}
    </DialogContent>
  );
}

const WINDOWS = [7, 15, 30, 60, 90];
const DEFAULT_WINDOW = 15;

const loadSuggestions = (id: string, windowDays: number, signal: AbortSignal) =>
  unwrap(api.GET('/api/v1/bank-statement-lines/{id}/suggestions', { params: { path: { id }, query: { windowDays } }, signal }));

function MatchPanel({ line, onDone }: { line: StatementLine; onDone: () => void }) {
  const qc = useQueryClient();
  const { can } = useSession();
  const [windowDays, setWindowDays] = useState(DEFAULT_WINDOW);
  const [selected, setSelected] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const radioName = useId();
  const q = useQuery({
    queryKey: bankKeys.suggestions(line.id, windowDays),
    queryFn: ({ signal }) => loadSuggestions(line.id, windowDays, signal),
  });
  const match = useMutation({
    mutationFn: (journalEntryId: string) => unwrap(api.POST('/api/v1/bank-statement-lines/{id}/match', { params: { path: { id: line.id } }, body: { version: line.version, journalEntryId } })),
    onSuccess: () => {
      invalidateAfterLineChange(qc);
      notify.success('Statement line matched');
      onDone();
    },
    onError: (err) => {
      const e = asApiError(err);
      setProblem(e.code === 'CONCURRENT_UPDATE' ? 'This line was changed by someone else. Close this window; the list is refreshed.' : e.message);
      if (e.code === 'CONCURRENT_UPDATE') void qc.invalidateQueries({ queryKey: bankKeys.lines });
    },
  });
  const choice = q.data?.find((s) => s.journalEntryId === selected);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-xl text-sm text-foreground-secondary">
          Ledger entries on this account for the same amount and direction, nearest date first. Pick the one that records this {line.direction}.
        </p>
        <FormField label="Search within" className="w-40">
          {(f) => (
            <NativeSelect {...f} value={windowDays} onChange={(e) => { setWindowDays(Number(e.target.value)); setSelected(null); }}>
              {WINDOWS.map((w) => <option key={w} value={w}>± {w} days</option>)}
            </NativeSelect>
          )}
        </FormField>
      </div>
      {q.isPending && <Skeleton className="h-24 w-full" />}
      {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
      {q.data?.length === 0 && (
        <EmptyState
          className="py-6"
          title="No matching transactions"
          description={`No ledger entry on this account moves ${formatMoney(line.amount)} within ${String(windowDays)} days of ${formatDate(line.transactionDate)}. Widen the search or categorise the line instead.`}
        />
      )}
      {q.data && q.data.length > 0 && (
        <fieldset>
          <legend className="sr-only">Matching ledger entries</legend>
          <Table caption="Ledger entries that could match this statement line">
            <THead>
              <TR>
                <TH><span className="sr-only">Select</span></TH>
                <TH>Date</TH>
                <TH>Entry</TH>
                <TH>Source</TH>
                <TH>Description</TH>
                <TH numeric>Amount</TH>
              </TR>
            </THead>
            <TBody>
              {q.data.map((s) => {
                const id = `${radioName}-${s.journalLineId}`;
                const path = sourcePath(s.source.type, s.source.id);
                return (
                  <TR key={s.journalLineId} className={selected === s.journalEntryId ? 'bg-accent-soft' : undefined}>
                    <TD className="w-10">
                      <input id={id} type="radio" name={radioName} checked={selected === s.journalEntryId} onChange={() => { setSelected(s.journalEntryId); }} className="size-4 accent-[var(--accent)]" />
                    </TD>
                    <TD>{formatDate(s.date)}</TD>
                    <TD>
                      <label htmlFor={id} className="cursor-pointer font-medium">
                        {s.entryNumber}
                      </label>
                    </TD>
                    <TD>
                      {sourceLabel(s.source.type)}
                      {s.source.number && (path ? <> · <Link to={path} className="text-accent hover:underline" target="_blank" rel="noopener">{s.source.number}</Link></> : ` · ${s.source.number}`)}
                    </TD>
                    <TD className="max-w-64 truncate" title={s.description ?? undefined}>{s.description ?? '—'}{s.reference && <span className="block text-xs text-muted-foreground">Ref {s.reference}</span>}</TD>
                    <TD numeric><Money value={dec(s.debit).isZero() ? s.credit : s.debit} /></TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </fieldset>
      )}
      {problem && <InlineAlert tone="danger" title="Not matched">{problem}</InlineAlert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onDone} disabled={match.isPending}>Cancel</Button>
        <Button disabled={!choice || !can('banking', 'edit')} loading={match.isPending} onClick={() => { if (choice) { setProblem(null); match.mutate(choice.journalEntryId); } }}>
          {choice ? `Match to ${choice.entryNumber}` : 'Match'}
        </Button>
      </div>
    </div>
  );
}

interface OpenDoc {
  id: string;
  number: string;
  date: string;
  dueDate: string | null;
  balanceDue: string;
}

const OPTIONS: Record<'deposit' | 'withdrawal', { value: CatType; label: string; hint: string }[]> = {
  deposit: [
    { value: 'customer_payment', label: 'Customer payment', hint: 'Records a payment received in Sales, optionally applied to invoices.' },
    { value: 'transfer', label: 'Transfer from another account', hint: 'Money moved in from another of your bank, cash or card accounts.' },
    { value: 'account', label: 'Income or other account', hint: 'Posts the deposit against an account of the chart of accounts.' },
  ],
  withdrawal: [
    { value: 'account', label: 'Expense or other account', hint: 'Posts the withdrawal against an account of the chart of accounts. For a purchase with GST, record a bill or an expense instead.' },
    { value: 'vendor_payment', label: 'Vendor payment', hint: 'Records a payment made in Purchases, optionally applied to bills.' },
    { value: 'transfer', label: 'Transfer to another account', hint: 'Money moved out to another of your bank, cash or card accounts.' },
  ],
};

const orNull = (s: string) => (s.trim() === '' ? null : s.trim());

function CategorisePanel({ line, account, onDone }: { line: StatementLine; account: BankAccount; onDone: () => void }) {
  const qc = useQueryClient();
  const attempt = useIdempotentAttempt();
  const options = OPTIONS[line.direction];
  const [type, setType] = useState<CatType>(options[0]?.value ?? 'account');
  const [accountId, setAccountId] = useState('');
  const [otherAccountId, setOtherAccountId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [mode, setMode] = useState<PaymentMode>('bank_transfer');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<{ title: string; text: string } | null>(null);
  const typeName = useId();
  const isPayment = type === 'customer_payment' || type === 'vendor_payment';

  const docs = useOpenDocuments(type, partyId);
  const applied = sumAmounts(Object.values(alloc).map((v) => normaliseAmountInput(v) ?? '0'));
  const unapplied = toAmount(dec(line.amount).minus(applied));

  const buildBody = (): CategorizeBody | null => {
    const errs: Record<string, string> = {};
    let body: CategorizeBody | null = null;
    if (type === 'account') {
      if (!accountId) errs.accountId = 'Choose the account';
      body = { type, version: line.version, accountId, description: orNull(description), notes: orNull(notes) };
    } else if (type === 'transfer') {
      if (!otherAccountId) errs.accountId = 'Choose the other account';
      body = { type, version: line.version, accountId: otherAccountId, description: orNull(description), notes: orNull(notes) };
    } else {
      if (!partyId) errs.partyId = type === 'customer_payment' ? 'Choose the customer' : 'Choose the vendor';
      const rows: { id: string; amount: string }[] = [];
      for (const d of docs.data ?? []) {
        const raw = (alloc[d.id] ?? '').trim();
        if (!raw) continue;
        const amt = normaliseAmountInput(raw);
        if (amt === null || dec(amt).lte(0)) errs[`alloc.${d.id}`] = 'Enter an amount above zero with up to 2 decimals';
        else if (dec(amt).gt(d.balanceDue)) errs[`alloc.${d.id}`] = `At most the balance due, ${formatMoney(d.balanceDue)}`;
        else rows.push({ id: d.id, amount: amt });
      }
      if (dec(applied).gt(line.amount)) errs.alloc = `The amounts applied (${formatMoney(applied)}) are more than the line amount (${formatMoney(line.amount)}).`;
      body =
        type === 'customer_payment'
          ? { type, version: line.version, customerId: partyId, mode, notes: orNull(notes), ...(rows.length ? { allocations: rows.map((r) => ({ invoiceId: r.id, amount: r.amount })) } : {}) }
          : { type, version: line.version, vendorId: partyId, mode, notes: orNull(notes), ...(rows.length ? { allocations: rows.map((r) => ({ billId: r.id, amount: r.amount })) } : {}) };
    }
    if ((orNull(description)?.length ?? 0) > 500) errs.description = 'At most 500 characters';
    if ((orNull(notes)?.length ?? 0) > 1000) errs.notes = 'At most 1000 characters';
    setErrors(errs);
    return Object.keys(errs).length ? null : body;
  };

  const save = useMutation({
    mutationFn: ({ body, key }: { body: CategorizeBody; key: string }) =>
      unwrap(api.POST('/api/v1/bank-statement-lines/{id}/categorize', { params: { path: { id: line.id } }, body, headers: { 'Idempotency-Key': key } })),
    onSuccess: () => {
      attempt.reset();
      invalidateAfterLineChange(qc);
      notify.success('Statement line categorised');
      onDone();
    },
    onError: (err) => {
      const e = asApiError(err);
      if (e.isNetwork || e.code === 'TIMEOUT') {
        setProblem({ title: 'Not confirmed', text: `${e.message} Press "Categorise" again to resend the same request; it is recorded only once.` });
        return;
      }
      if (e.code === 'CONCURRENT_UPDATE') {
        setProblem({ title: 'Not categorised', text: 'This line was changed by someone else. Close this window; the list is refreshed.' });
        void qc.invalidateQueries({ queryKey: bankKeys.lines });
        return;
      }
      const fieldErrs: Record<string, string> = {};
      for (const i of e.fieldIssues) {
        const p = (i.path ?? '').replace(/^body\./, '');
        if (p === 'accountId' || p === 'description' || p === 'notes') fieldErrs[p] = i.message;
        else if (p === 'customerId' || p === 'vendorId') fieldErrs.partyId = i.message;
      }
      setErrors(fieldErrs);
      setProblem({ title: 'Not categorised', text: e.message });
    },
  });

  const submit = () => {
    setProblem(null);
    const body = buildBody();
    if (!body) return;
    save.mutate({ body, key: attempt.keyFor({ line: line.id, body }) });
  };

  const fillInOrder = () => {
    let left = dec(line.amount);
    const next: Record<string, string> = {};
    for (const d of docs.data ?? []) {
      if (left.lte(0)) break;
      const take = left.gt(d.balanceDue) ? dec(d.balanceDue) : left;
      next[d.id] = toAmount(take);
      left = left.minus(take);
    }
    setAlloc(next);
  };

  const current = options.find((o) => o.value === type);
  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => { e.preventDefault(); submit(); }}
    >
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium text-foreground-secondary">What is this {line.direction}?</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {options.map((o) => (
            <label key={o.value} className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="radio"
                name={typeName}
                value={o.value}
                checked={type === o.value}
                onChange={() => { setType(o.value); setErrors({}); setProblem(null); setPartyId(''); setAlloc({}); }}
                className="size-4 accent-[var(--accent)]"
              />
              {o.label}
            </label>
          ))}
        </div>
        {current && <p className="mt-2 text-xs text-muted-foreground">{current.hint}</p>}
      </fieldset>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {type === 'account' && (
          <FormField label="Account" required error={errors.accountId}>
            {(f) => <CounterAccountSelect {...f} value={accountId} onChange={setAccountId} exclude={account.accountId} />}
          </FormField>
        )}
        {type === 'transfer' && (
          <FormField label={line.direction === 'deposit' ? 'Transferred from' : 'Transferred to'} required error={errors.accountId} hint="Creates a transfer between the two accounts.">
            {(f) => <TransferAccountSelect {...f} value={otherAccountId} onChange={setOtherAccountId} exclude={account.accountId} />}
          </FormField>
        )}
        {type === 'customer_payment' && (
          <FormField label="Customer" required error={errors.partyId}>
            {(f) => <CustomerSelect {...f} value={partyId || null} onChange={(v) => { setPartyId(v ?? ''); setAlloc({}); }} />}
          </FormField>
        )}
        {type === 'vendor_payment' && (
          <FormField label="Vendor" required error={errors.partyId}>
            {(f) => <VendorSelect {...f} value={partyId || null} onChange={(v) => { setPartyId(v ?? ''); setAlloc({}); }} />}
          </FormField>
        )}
        {isPayment && (
          <FormField label="Payment mode">
            {(f) => (
              <NativeSelect {...f} value={mode} onChange={(e) => { setMode(e.target.value as PaymentMode); }}>
                {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </NativeSelect>
            )}
          </FormField>
        )}
        {!isPayment && (
          <FormField label="Description" error={errors.description} hint="Leave empty to use the statement description.">
            {(f) => <Input {...f} value={description} onChange={(e) => { setDescription(e.target.value); }} maxLength={500} placeholder={line.description} />}
          </FormField>
        )}
        <FormField label="Notes" error={errors.notes} className="md:col-span-2">
          {(f) => <Textarea {...f} value={notes} onChange={(e) => { setNotes(e.target.value); }} rows={2} maxLength={1000} />}
        </FormField>
      </div>

      {isPayment && partyId && (
        <AllocationTable
          kind={type === 'customer_payment' ? 'invoice' : 'bill'}
          docs={docs}
          alloc={alloc}
          setAlloc={setAlloc}
          errors={errors}
          applied={applied}
          unapplied={unapplied}
          onFill={fillInOrder}
        />
      )}

      {problem && <InlineAlert tone="danger" title={problem.title}>{problem.text}</InlineAlert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onDone} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" loading={save.isPending}>Categorise</Button>
      </div>
    </form>
  );
}

/** Open invoices of a customer, or open bills of a vendor, oldest due first (needs sales / purchases view). */
function useOpenDocuments(type: CatType, partyId: string) {
  const { can } = useSession();
  const isCustomer = type === 'customer_payment';
  const allowed = isCustomer ? can('sales', 'view') : can('purchases', 'view');
  const q = useQuery({
    queryKey: ['banking', 'open-documents', type, partyId],
    enabled: !!partyId && (type === 'customer_payment' || type === 'vendor_payment') && allowed,
    queryFn: async ({ signal }): Promise<OpenDoc[]> => {
      if (isCustomer) {
        const p = await unwrapPage(api.GET('/api/v1/invoices', { params: { query: { customerId: partyId, pageSize: 200, sort: 'dueDate' } }, signal }));
        return p.items
          .filter((i) => ['approved', 'sent', 'partially_paid'].includes(i.status) && dec(i.balanceDue).gt(0))
          .map((i) => ({ id: i.id, number: i.invoiceNumber, date: i.invoiceDate, dueDate: i.dueDate, balanceDue: i.balanceDue }));
      }
      const p = await unwrapPage(api.GET('/api/v1/bills', { params: { query: { vendorId: partyId, pageSize: 200, sort: 'dueDate' } }, signal }));
      return p.items
        .filter((b) => ['open', 'partially_paid'].includes(b.status) && dec(b.balanceDue).gt(0))
        .map((b) => ({ id: b.id, number: b.billNumber, date: b.billDate, dueDate: b.dueDate, balanceDue: b.balanceDue }));
    },
  });
  return { ...q, allowed };
}

function AllocationTable({
  kind, docs, alloc, setAlloc, errors, applied, unapplied, onFill,
}: {
  kind: 'invoice' | 'bill';
  docs: ReturnType<typeof useOpenDocuments>;
  alloc: Record<string, string>;
  setAlloc: (fn: (a: Record<string, string>) => Record<string, string>) => void;
  errors: Record<string, string>;
  applied: string;
  unapplied: string;
  onFill: () => void;
}) {
  const plural = kind === 'invoice' ? 'invoices' : 'bills';
  const party = kind === 'invoice' ? 'customer' : 'vendor';
  if (!docs.allowed) {
    return <InlineAlert tone="info">Your role cannot list {plural}, so the payment is recorded without applying it. It can be applied to {plural} later from the payment.</InlineAlert>;
  }
  if (docs.isPending) return <Skeleton className="h-20 w-full" />;
  if (docs.error) return <ErrorState error={docs.error} onRetry={() => void docs.refetch()} />;
  if (docs.data.length === 0) return <InlineAlert tone="info">This {party} has no open {plural}. The whole amount is recorded as an advance (unused credit) of the {party}.</InlineAlert>;
  const negative = dec(unapplied).isNegative();
  return (
    <section aria-labelledby="alloc-title" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="alloc-title" className="text-sm font-semibold text-foreground">Apply to {plural} (optional)</h3>
        <Button variant="ghost" size="sm" onClick={onFill}>Apply oldest first</Button>
      </div>
      <Table caption={`Open ${plural} of this ${party}`}>
        <THead>
          <TR>
            <TH>{kind === 'invoice' ? 'Invoice' : 'Bill'}</TH>
            <TH>Date</TH>
            <TH>Due</TH>
            <TH numeric>Balance due</TH>
            <TH numeric>Amount to apply</TH>
          </TR>
        </THead>
        <TBody>
          {docs.data.map((d) => {
            const err = errors[`alloc.${d.id}`];
            return (
              <TR key={d.id}>
                <TD className="font-medium">{d.number}</TD>
                <TD>{formatDate(d.date)}</TD>
                <TD>{formatDate(d.dueDate)}</TD>
                <TD numeric><Money value={d.balanceDue} /></TD>
                <TD numeric className="w-44">
                  <Input
                    aria-label={`Amount to apply to ${d.number}`}
                    aria-invalid={err ? true : undefined}
                    aria-describedby={err ? `alloc-err-${d.id}` : undefined}
                    inputMode="decimal"
                    className="h-8 text-right tabular"
                    value={alloc[d.id] ?? ''}
                    onChange={(e) => { const v = e.target.value; setAlloc((a) => ({ ...a, [d.id]: v })); }}
                  />
                  {err && <p id={`alloc-err-${d.id}`} className="mt-1 text-left text-xs font-medium text-danger">{err}</p>}
                </TD>
              </TR>
            );
          })}
        </TBody>
        <TFoot>
          <TR>
            <TD colSpan={4} className="text-right">Applied (preview)</TD>
            <TD numeric><Money value={applied} /></TD>
          </TR>
          <TR>
            <TD colSpan={4} className="text-right">Not applied: recorded as an advance of the {party}</TD>
            <TD numeric><Money value={unapplied} signed /></TD>
          </TR>
        </TFoot>
      </Table>
      {(errors.alloc || negative) && <p className="text-xs font-medium text-danger" role="alert">{errors.alloc ?? 'The amounts applied are more than the line amount.'}</p>}
    </section>
  );
}
