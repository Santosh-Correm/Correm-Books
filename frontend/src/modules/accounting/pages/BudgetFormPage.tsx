import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useFieldArray, useForm, useWatch, type Control, type FieldErrors, type UseFormRegister, type UseFormSetValue } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { asApiError, errorMessage } from '@/api/errors';
import { Money } from '@/components/data-display/money';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { CalculatorIcon, DeleteIcon, HistoryIcon } from '@/constants/icons';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { cn } from '@/utils/cn';
import { formatDate } from '@/utils/dates';
import type { Account } from '../api';
import { budgetApi, budgetKeys, type Budget, type BudgetCreateBody, type BudgetFiscalYear, type BudgetFiscalYears } from '../budget-api';
import {
  BUDGET_SECTIONS,
  PERIOD_COUNT,
  PERIOD_OPTIONS,
  blankAmounts,
  compareAccounts,
  fillAll,
  gridTotals,
  hasAnyAmount,
  isValidAmountInput,
  parseAmountInput,
  periodColumns,
  sectionOf,
  sumInputs,
  groupOf,
  isBudgetSection,
  type BudgetGroup,
  type BudgetSection,
  type PeriodColumn,
  type PeriodKind,
} from '../budget-grid';
import { AccountPicker } from '../components/AccountPicker';

// ---- form model -----------------------------------------------------------------------------

const AMOUNT_MESSAGE = 'Use an amount of 0 or more with up to 2 decimals.';

const lineSchema = z.object({
  accountId: z.string(),
  name: z.string(),
  code: z.string().nullable(),
  type: z.enum(['income', 'expense', 'asset', 'liability', 'equity']),
  isActive: z.boolean(),
  amounts: z.array(z.string().refine(isValidAmountInput, AMOUNT_MESSAGE)),
});

const schema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name for the budget.').max(100, 'At most 100 characters.'),
    fiscalYear: z.string().regex(/^\d{4}$/, 'Choose the financial year.'),
    period: z.enum(['monthly', 'quarterly', 'half_yearly', 'yearly']),
    notes: z.string().max(2000, 'At most 2000 characters.'),
    /** Zoho's two checkboxes: which kinds of account the grid offers (not sent; the lines are). */
    includePnl: z.boolean(),
    includeBalanceSheet: z.boolean(),
    lines: z.array(lineSchema).min(1, 'Add at least one account.').max(500, 'At most 500 accounts.'),
  })
  .refine((v) => v.includePnl || v.includeBalanceSheet, { path: ['includePnl'], error: 'Choose income and expense accounts, asset, liability and equity accounts, or both.' });

type Values = z.infer<typeof schema>;
type LineValues = Values['lines'][number];

const GROUP_FIELD: Readonly<Record<BudgetGroup, 'includePnl' | 'includeBalanceSheet'>> = { pnl: 'includePnl', balance_sheet: 'includeBalanceSheet' };
const GROUP_NAME: Readonly<Record<BudgetGroup, string>> = { pnl: 'income and expense', balance_sheet: 'asset, liability and equity' };

const ADJUST = /^-?(0|[1-9]\d{0,3})(\.\d{1,2})?$/;
function adjustError(v: string): string | undefined {
  const s = v.trim();
  if (s === '') return undefined;
  if (!ADJUST.test(s)) return 'Use a percentage with up to 2 decimals, e.g. 10 or -5.';
  const n = Number(s);
  return n < -100 || n > 1000 ? 'Use a percentage from -100 to 1000.' : undefined;
}

// ---- page -------------------------------------------------------------------------------------

/** New budget, or edit one (Zoho's budget editor): accounts × periods, with prefill from last year's actuals. */
export default function BudgetFormPage() {
  const { id } = useParams();
  const years = useQuery({ queryKey: budgetKeys.fiscalYears, queryFn: ({ signal }) => budgetApi.fiscalYears(signal), staleTime: 5 * 60_000 });
  const budget = useQuery({ queryKey: budgetKeys.budget(id ?? ''), queryFn: ({ signal }) => budgetApi.get(id ?? '', signal), enabled: !!id });
  const title = id ? 'Edit budget' : 'New budget';
  const crumbs = [{ label: 'Accounting' }, { label: 'Budgets', to: '/accounting/budgets' }, ...(id && budget.data ? [{ label: budget.data.name, to: `/accounting/budgets/${id}` }] : []), { label: title }];

  if (years.isPending || (id && budget.isPending)) return <PageLoader />;
  const error = years.error ?? (id ? budget.error : null);
  if (error || !years.data || (id && !budget.data)) {
    return (
      <PageContainer>
        <PageHeader title={title} breadcrumbs={crumbs} />
        <Card><ErrorState error={error} onRetry={() => { void years.refetch(); if (id) void budget.refetch(); }} /></Card>
      </PageContainer>
    );
  }
  return <BudgetForm key={`${id ?? 'new'}-${String(budget.data?.version ?? 0)}`} years={years.data} budget={budget.data} title={title} crumbs={crumbs} />;
}

function BudgetForm({ years, budget, title, crumbs }: { years: BudgetFiscalYears; budget: Budget | undefined; title: string; crumbs: { label: string; to?: string }[] }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [formError, setFormError] = useState<{ title: string; message: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [pendingPeriod, setPendingPeriod] = useState<PeriodKind | null>(null);
  const [adjust, setAdjust] = useState('');
  const [confirmPrefill, setConfirmPrefill] = useState(false);
  const [pendingGroup, setPendingGroup] = useState<BudgetGroup | null>(null);

  const savedLines = budget?.lines.map((l): LineValues => ({ accountId: l.accountId, name: l.account.name, code: l.account.code, type: l.account.type, isActive: l.account.isActive, amounts: [...l.amounts] })) ?? [];
  const hasBalanceSheet = savedLines.some((l) => groupOf(l.type) === 'balance_sheet');
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: budget
      ? {
          name: budget.name,
          fiscalYear: String(budget.fiscalYear.startYear),
          period: budget.period,
          notes: budget.notes ?? '',
          // An existing budget shows the kinds of account it holds (income and expenses when it holds nothing else).
          includePnl: savedLines.some((l) => groupOf(l.type) === 'pnl') || !hasBalanceSheet,
          includeBalanceSheet: hasBalanceSheet,
          lines: savedLines,
        }
      : { name: '', fiscalYear: String(years.current.startYear), period: 'monthly', notes: '', includePnl: true, includeBalanceSheet: false, lines: [] },
    mode: 'onTouched',
  });
  const { register, control, handleSubmit, setValue, setError, getValues, formState } = form;
  const { errors, isDirty } = formState;
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const period = useWatch({ control, name: 'period' });
  const fiscalYear = useWatch({ control, name: 'fiscalYear' });
  const lines = useWatch({ control, name: 'lines' });
  const [includePnl, includeBalanceSheet] = useWatch({ control, name: ['includePnl', 'includeBalanceSheet'] });
  const count = PERIOD_COUNT[period];

  // Year options: the organisation's years, plus the budget's own year if it is older or newer.
  const yearOptions = useMemo(() => {
    const list: BudgetFiscalYear[] = [...years.years];
    if (budget && !list.some((y) => y.startYear === budget.fiscalYear.startYear)) list.push(budget.fiscalYear);
    return list.sort((a, b) => a.startYear - b.startYear);
  }, [years.years, budget]);
  const year = budget && Number(fiscalYear) === budget.fiscalYear.startYear ? budget.fiscalYear : yearOptions.find((y) => String(y.startYear) === fiscalYear);
  const columns = year ? periodColumns(year.start, period, year.label) : [];

  const save = useMutation({
    mutationFn: (body: BudgetCreateBody) => (budget ? budgetApi.update(budget.id, { ...body, version: budget.version }) : budgetApi.create(body)),
    onSuccess: (b) => {
      qc.setQueryData(budgetKeys.budget(b.id), b);
      void qc.invalidateQueries({ queryKey: budgetKeys.all });
      notify.success(budget ? 'Budget saved' : 'Budget created', `${b.name} · ${b.fiscalYear.label}`);
      setSaved(true);
      void navigate(`/accounting/budgets/${b.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      if (e.isNetwork) {
        setFormError({ title: 'Not confirmed', message: 'The server did not confirm whether the budget was saved. Check the budgets list before saving again.' });
        return;
      }
      let attached = 0;
      for (const issue of e.fieldIssues) {
        const path = (issue.path ?? '').replace(/^body\./, '');
        const m = /^lines\.(\d+)\.(amounts|accountId)/.exec(path);
        if (m) {
          setError(`lines.${Number(m[1])}.accountId`, { type: 'server', message: issue.message });
          attached++;
        } else if (/^(name|fiscalYear|period|notes)$/.test(path)) {
          setError(path as 'name', { type: 'server', message: issue.message });
          attached++;
        }
      }
      const d = e.details as { line?: unknown } | null;
      if (d && !Array.isArray(d) && typeof d.line === 'number') {
        setError(`lines.${d.line - 1}.accountId`, { type: 'server', message: e.message.replace(/^Line \d+: /, '') });
      }
      if (e.code === 'CONCURRENT_UPDATE') {
        setFormError({ title: 'Changed by someone else', message: 'This budget was changed after you opened it. Open it again to see the latest figures, then make your changes.' });
        return;
      }
      setFormError({ title: 'Not saved', message: attached > 0 && !e.rule ? 'Some details need attention. They are marked below.' : errorMessage(err) });
    },
  });

  const onSubmit = handleSubmit(
    (v) => {
      setFormError(null);
      save.mutate({
        name: v.name.trim(),
        fiscalYear: Number(v.fiscalYear),
        period: v.period,
        notes: v.notes.trim() || null,
        lines: v.lines.filter((l) => (groupOf(l.type) === 'pnl' ? v.includePnl : v.includeBalanceSheet)).map((l) => ({ accountId: l.accountId, amounts: l.amounts.map((a) => parseAmountInput(a) ?? a) })),
      });
    },
    () => { setFormError({ title: 'Not saved', message: 'Some details need attention. They are marked below.' }); },
  );

  const applyPeriod = (p: PeriodKind) => {
    setValue('period', p, { shouldDirty: true });
    getValues('lines').forEach((_, i) => { setValue(`lines.${i}.amounts`, blankAmounts(PERIOD_COUNT[p]), { shouldDirty: true }); });
  };

  const prefill = useMutation({
    mutationFn: () =>
      budgetApi.prefill({
        fiscalYear: Number(getValues('fiscalYear')),
        period: getValues('period'),
        basis: 'previous_year_actuals',
        accountIds: getValues('lines').map((l) => l.accountId).join(','),
        ...(adjust.trim() ? { adjustPercent: adjust.trim() } : {}),
      }),
    onSuccess: (p) => {
      const current = getValues('lines');
      for (const l of p.lines) {
        const i = current.findIndex((r) => r.accountId === l.accountId);
        if (i >= 0 && l.amounts.length === PERIOD_COUNT[getValues('period')]) setValue(`lines.${i}.amounts`, [...l.amounts], { shouldDirty: true, shouldValidate: true });
      }
      const pct = p.adjustPercent !== '0.00' ? ` adjusted by ${p.adjustPercent}%` : '';
      notify.success('Prefilled from actuals', `Amounts are the ${p.sourceYear.label} actuals${pct}. Review them before saving.`);
    },
    onError: (err) => { notify.error(err, 'Could not prefill'); },
  });
  const adjustProblem = adjustError(adjust);
  const startPrefill = () => {
    if (adjustProblem) return;
    if (hasAnyAmount(getValues('lines'))) setConfirmPrefill(true);
    else prefill.mutate();
  };

  const ids = useMemo(() => new Set(lines.map((l) => l.accountId)), [lines]);
  const addAccount = (account: Account | null) => {
    if (!account || ids.has(account.id) || !isBudgetSection(account.type)) return;
    append({ accountId: account.id, name: account.name, code: account.code, type: account.type, isActive: account.isActive, amounts: blankAmounts(count) });
  };

  /** Zoho's checkboxes: turning a kind of account off removes its accounts from the budget (after asking when there are any). */
  const linesOf = (group: BudgetGroup) => getValues('lines').flatMap((l, i) => (groupOf(l.type) === group ? [i] : []));
  const toggleGroup = (group: BudgetGroup, on: boolean) => {
    if (!on && linesOf(group).length > 0) {
      setPendingGroup(group);
      return;
    }
    setValue(GROUP_FIELD[group], on, { shouldDirty: true, shouldValidate: true });
  };
  const dropGroup = (group: BudgetGroup) => {
    remove(linesOf(group));
    setValue(GROUP_FIELD[group], false, { shouldDirty: true, shouldValidate: true });
  };
  const pendingCount = pendingGroup ? lines.filter((l) => groupOf(l.type) === pendingGroup).length : 0;

  const linesError = errors.lines?.message ?? errors.lines?.root?.message;

  return (
    <PageContainer>
      <PageHeader
        title={title}
        description="Enter the amount you plan to earn or spend on each account in each period, and optionally how much you plan asset, liability and equity accounts to move. Budgets never post to the ledger; Budget vs Actuals compares them with the books."
        breadcrumbs={crumbs}
      />
      <UnsavedChangesGuard when={isDirty && !saved} />
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="space-y-6">
        {formError && <InlineAlert tone={formError.title === 'Not saved' ? 'danger' : 'warning'} title={formError.title}>{formError.message}</InlineAlert>}
        <Card>
          <CardBody className="pt-6">
            <FormSection title="Budget">
              <FormField label="Name" required error={errors.name?.message} hint="Unique in your organisation, e.g. “Operating plan 2026-27”.">
                {(f) => <Input {...f} {...register('name')} maxLength={100} autoComplete="off" />}
              </FormField>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Financial year" required error={errors.fiscalYear?.message}>
                  {(f) => (
                    <NativeSelect {...f} {...register('fiscalYear')}>
                      {yearOptions.map((y) => (
                        <option key={y.startYear} value={String(y.startYear)}>
                          {y.label}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
                <FormField label="Budget period" required error={errors.period?.message} hint={`${String(count)} ${count === 1 ? 'amount' : 'amounts'} per account`}>
                  {(f) => (
                    <NativeSelect
                      {...f}
                      value={period}
                      onChange={(e) => {
                        const next = e.target.value as PeriodKind;
                        if (next === period) return;
                        if (hasAnyAmount(getValues('lines'))) setPendingPeriod(next);
                        else applyPeriod(next);
                      }}
                    >
                      {PERIOD_OPTIONS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
              </div>
              <FormField label="Notes" error={errors.notes?.message} hint="Optional: assumptions behind the figures." className="md:col-span-2">
                {(f) => <Textarea {...f} {...register('notes')} maxLength={2000} rows={2} />}
              </FormField>
              <fieldset className="md:col-span-2" aria-describedby={errors.includePnl ? 'budget-kinds-error' : 'budget-kinds-hint'}>
                <legend className="mb-2 text-sm font-medium text-foreground">Accounts to budget</legend>
                <div className="flex flex-wrap gap-x-8 gap-y-2">
                  <div className="flex items-center gap-2">
                    <Checkbox id="budget-include-pnl" checked={includePnl} onCheckedChange={(on) => { toggleGroup('pnl', on); }} />
                    <Label htmlFor="budget-include-pnl" className="text-sm text-foreground">Income and expense accounts</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox id="budget-include-bs" checked={includeBalanceSheet} onCheckedChange={(on) => { toggleGroup('balance_sheet', on); }} />
                    <Label htmlFor="budget-include-bs" className="text-sm text-foreground">Asset, liability and equity accounts</Label>
                  </div>
                </div>
                {errors.includePnl?.message ? (
                  <p id="budget-kinds-error" className="mt-1 text-xs font-medium text-danger">{errors.includePnl.message}</p>
                ) : (
                  <p id="budget-kinds-hint" className="mt-1 text-xs text-muted-foreground">
                    For asset, liability and equity accounts, budget the net movement you plan in each period (for example the increase in a bank loan), not the closing balance.
                  </p>
                )}
              </fieldset>
            </FormSection>
            {year && (
              <p className="mt-4 text-[13px] text-muted-foreground">
                Financial year {year.label}: {formatDate(year.start)} to {formatDate(year.end)}.
              </p>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardBody className="flex flex-wrap items-end gap-3 pt-6">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="budget-adjust">Increase by % (optional)</Label>
              <Input
                id="budget-adjust"
                value={adjust}
                onChange={(e) => { setAdjust(e.target.value); }}
                inputMode="decimal"
                placeholder="0"
                className="w-32 text-right tabular"
                aria-invalid={adjustProblem ? true : undefined}
                aria-describedby={adjustProblem ? 'budget-adjust-error' : 'budget-adjust-hint'}
              />
            </div>
            <Button type="button" variant="secondary" icon={<HistoryIcon />} loading={prefill.isPending} disabled={lines.length === 0 || !!adjustProblem} onClick={startPrefill}>
              Prefill from last year&rsquo;s actuals
            </Button>
            {adjustProblem ? (
              <p id="budget-adjust-error" className="w-full text-xs font-medium text-danger">{adjustProblem}</p>
            ) : (
              <p id="budget-adjust-hint" className="w-full text-xs text-muted-foreground">
                {lines.length === 0
                  ? 'Add accounts first, then fill them with what the books show for the same periods of the previous financial year.'
                  : 'Fills every account with the previous financial year’s actuals from the ledger (a negative % lowers them). You can change any amount afterwards.'}
              </p>
            )}
          </CardBody>
        </Card>

        <BudgetGrid
          control={control}
          register={register}
          setValue={setValue}
          errors={errors}
          columns={columns}
          fieldKeys={fields.map((f) => f.id)}
          onRemove={remove}
          onAdd={addAccount}
          takenIds={ids}
          includePnl={includePnl}
          includeBalanceSheet={includeBalanceSheet}
        />
        {linesError && <InlineAlert tone="danger">{linesError}</InlineAlert>}

        <FormActions>
          <Button type="submit" loading={save.isPending}>
            {budget ? 'Save budget' : 'Create budget'}
          </Button>
          <Button variant="outline" asChild>
            <Link to={budget ? `/accounting/budgets/${budget.id}` : '/accounting/budgets'}>Cancel</Link>
          </Button>
          <p className="ml-auto text-sm text-muted-foreground">Totals are shown while you type; the saved amounts are exactly what you enter.</p>
        </FormActions>
      </form>

      <ConfirmDialog
        open={pendingPeriod !== null}
        onOpenChange={(o) => { if (!o) setPendingPeriod(null); }}
        title="Change the budget period?"
        description="The amounts you entered belong to the current periods and will be cleared. You can prefill from last year’s actuals or fill each row again."
        confirmLabel="Change period"
        tone="primary"
        onConfirm={() => {
          if (pendingPeriod) applyPeriod(pendingPeriod);
          setPendingPeriod(null);
        }}
      />
      <ConfirmDialog
        open={pendingGroup !== null}
        onOpenChange={(o) => { if (!o) setPendingGroup(null); }}
        title={`Remove the ${pendingGroup ? GROUP_NAME[pendingGroup] : ''} accounts?`}
        description={`${String(pendingCount)} ${pendingCount === 1 ? 'account is' : 'accounts are'} removed from the budget with ${pendingCount === 1 ? 'its' : 'their'} amounts. Nothing is saved until you save the budget.`}
        confirmLabel="Remove accounts"
        onConfirm={() => {
          if (pendingGroup) dropGroup(pendingGroup);
          setPendingGroup(null);
        }}
      />
      <ConfirmDialog
        open={confirmPrefill}
        onOpenChange={setConfirmPrefill}
        title="Replace the amounts with last year’s actuals?"
        description="Every account on the budget gets the previous financial year’s actual figures, replacing what is entered now."
        confirmLabel="Replace amounts"
        tone="primary"
        pending={prefill.isPending}
        onConfirm={() => {
          prefill.mutate(undefined, { onSettled: () => { setConfirmPrefill(false); } });
        }}
      />
    </PageContainer>
  );
}

// ---- grid -------------------------------------------------------------------------------------

/** Arrow up / down (and Enter) move between rows in the same column, like a spreadsheet. */
function moveFocus(e: KeyboardEvent<HTMLInputElement>, row: number, col: number) {
  const delta = e.key === 'ArrowDown' || e.key === 'Enter' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
  if (delta === 0) return;
  const table = e.currentTarget.closest('table');
  const next = table?.querySelector<HTMLInputElement>(`input[data-cell="${String(row + delta)}:${String(col)}"]`);
  if (e.key === 'Enter') e.preventDefault();
  if (next) {
    e.preventDefault();
    next.focus();
    next.select();
  }
}

interface GridProps {
  control: Control<Values>;
  register: UseFormRegister<Values>;
  setValue: UseFormSetValue<Values>;
  errors: FieldErrors<Values>;
  columns: PeriodColumn[];
  fieldKeys: string[];
  onRemove: (index: number) => void;
  onAdd: (account: Account | null) => void;
  takenIds: ReadonlySet<string>;
  includePnl: boolean;
  includeBalanceSheet: boolean;
}

const SECTION_COPY: Readonly<Record<BudgetSection, { add: string; total: string }>> = {
  income: { add: 'Add an income account', total: 'Total income' },
  expense: { add: 'Add an expense account', total: 'Total expenses' },
  asset: { add: 'Add an asset account', total: 'Total assets' },
  liability: { add: 'Add a liability account', total: 'Total liabilities' },
  equity: { add: 'Add an equity account', total: 'Total equity' },
};

function BudgetGrid({ control, register, setValue, errors, columns, fieldKeys, onRemove, onAdd, takenIds, includePnl, includeBalanceSheet }: GridProps) {
  const lines = useWatch({ control, name: 'lines' });
  const count = columns.length;
  const order = lines.map((_, i) => i).sort((a, b) => compareAccounts(lines[a] as LineValues, lines[b] as LineValues));
  const bySection = (s: BudgetSection) => order.filter((i) => { const l = lines[i]; return !!l && sectionOf(l.type) === s; });
  const shown = BUDGET_SECTIONS.filter((s) => (s.group === 'pnl' ? includePnl : includeBalanceSheet));
  const totals = gridTotals(lines.map((l) => ({ section: sectionOf(l.type), amounts: l.amounts })), count);
  const invalidCells = lines.some((l) => l.amounts.some((a) => !isValidAmountInput(a)));
  const width = count + 3;
  let pos = 0;

  const row = (i: number) => {
    const l = lines[i];
    if (!l) return null;
    const r = pos++;
    const e = errors.lines?.[i];
    const rowError = e?.accountId?.message;
    const label = l.code ? `${l.code} · ${l.name}` : l.name;
    return (
      <tr key={fieldKeys[i] ?? l.accountId} className="border-b border-border align-top">
        <th scope="row" className="sticky left-0 z-[1] min-w-56 bg-surface px-3 py-2.5 text-left font-medium text-foreground">
          <span className="block">{l.name}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-normal text-muted-foreground">
            {l.code && <span className="font-mono">{l.code}</span>}
            {!l.isActive && <Badge tone="warning">Inactive</Badge>}
          </span>
          {rowError && <p className="mt-1 text-xs font-medium text-danger" role="alert">{rowError}</p>}
        </th>
        {columns.map((c) => {
          const invalid = !!e?.amounts?.[c.index] || !isValidAmountInput(l.amounts[c.index] ?? '');
          return (
            <td key={c.index} className="px-1.5 py-2">
              <Input
                {...register(`lines.${i}.amounts.${c.index}`)}
                data-cell={`${String(r)}:${String(c.index)}`}
                aria-label={`${l.name}, ${c.title}`}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? 'budget-amount-error' : undefined}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                onKeyDown={(ev) => { moveFocus(ev, r, c.index); }}
                className={cn('h-9 min-w-28 text-right tabular', invalid && 'border-danger')}
              />
            </td>
          );
        })}
        <td className="px-3 py-2.5 text-right whitespace-nowrap">
          <span className="sr-only">Total for {l.name}: </span>
          <Money value={sumInputs(l.amounts)} />
        </td>
        <td className="px-2 py-2">
          <div className="flex items-center gap-1">
            <FillRow name={label} count={count} onFill={(amounts) => { setValue(`lines.${i}.amounts`, amounts, { shouldDirty: true, shouldValidate: true }); }} />
            <Button variant="ghost" size="icon-sm" aria-label={`Remove ${l.name} from the budget`} onClick={() => { onRemove(i); }}>
              <DeleteIcon aria-hidden="true" />
            </Button>
          </div>
        </td>
      </tr>
    );
  };

  const totalRow = (label: string, values: readonly string[], total: string, strong = false) => (
    <tr className={cn('border-b border-border bg-surface-muted', strong && 'font-semibold')}>
      <th scope="row" className="sticky left-0 z-[1] bg-surface-muted px-3 py-2.5 text-left">{label}</th>
      {values.map((v, p) => (
        <td key={columns[p]?.index ?? p} className="px-3 py-2.5 text-right whitespace-nowrap">
          <Money value={v} signed={strong} />
        </td>
      ))}
      <td className="px-3 py-2.5 text-right whitespace-nowrap"><Money value={total} signed={strong} /></td>
      <td />
    </tr>
  );

  const sectionHeader = (label: string) => (
    <tr className="border-b border-border">
      <th scope="rowgroup" colSpan={width} className="sticky left-0 bg-surface px-3 pt-4 pb-2 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {label}
      </th>
    </tr>
  );

  const addRow = (type: BudgetSection, label: string) => (
    <tr className="border-b border-border">
      <td colSpan={width} className="px-3 py-2.5">
        <AccountPicker
          aria-label={label}
          placeholder={label}
          type={type}
          disabledIds={takenIds}
          disabledDetail="already in the budget"
          value={null}
          onChange={(_, account) => { onAdd(account); }}
          className="w-full max-w-sm"
        />
      </td>
    </tr>
  );

  return (
    <div className="space-y-2">
      <div className="relative overflow-x-auto rounded-lg border border-border bg-surface scrollbar-thin">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Budget amounts per account and period. Arrow up and down move between accounts.</caption>
          <thead className="bg-surface-muted">
            <tr className="border-b border-border text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <th scope="col" className="sticky left-0 z-[2] bg-surface-muted px-3 py-2.5 text-left">Account</th>
              {columns.map((c) => (
                <th key={c.index} scope="col" className="px-3 py-2.5 text-right whitespace-nowrap" title={c.title}>
                  <abbr title={c.title} className="no-underline">{c.label}</abbr>
                </th>
              ))}
              <th scope="col" className="px-3 py-2.5 text-right">Total</th>
              <th scope="col" className="px-2 py-2.5"><span className="sr-only">Row actions</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <Fragment key={s.key}>
                {sectionHeader(s.label)}
                {bySection(s.key).map(row)}
                {addRow(s.key, SECTION_COPY[s.key].add)}
                {totalRow(SECTION_COPY[s.key].total, totals[s.key].periods, totals[s.key].total)}
              </Fragment>
            ))}
          </tbody>
          {includePnl && <tfoot>{totalRow('Net profit/loss', totals.net.periods, totals.net.total, true)}</tfoot>}
        </table>
      </div>
      {invalidCells ? (
        <p id="budget-amount-error" className="text-xs font-medium text-danger" role="alert">
          Amounts marked in red are not valid. {AMOUNT_MESSAGE}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Blank amounts count as zero.{includePnl ? ' Income accounts include other income; expenses include cost of goods sold and other expenses.' : ''}
          {includeBalanceSheet ? ' Asset, liability and equity amounts are the planned net movement of each period (assets: increase; liabilities and equity: increase), and never enter net profit.' : ''}
        </p>
      )}
    </div>
  );
}

/** "Fill all periods with" for one row. */
function FillRow({ name, count, onFill }: { name: string; count: number; onFill: (amounts: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const apply = () => {
    const parsed = parseAmountInput(value);
    if (parsed === null || value.trim() === '') {
      setError(AMOUNT_MESSAGE);
      return;
    }
    onFill(fillAll(count, parsed));
    setOpen(false);
    setValue('');
    setError(null);
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setError(null); }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Fill all periods of ${name}`}>
          <CalculatorIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3" ariaLabel={`Fill all periods of ${name}`}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-fill`}>Fill all periods with</Label>
          <div className="flex gap-2">
            <Input
              id={`${id}-fill`}
              value={value}
              onChange={(e) => { setValue(e.target.value); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } }}
              inputMode="decimal"
              placeholder="0.00"
              className="text-right tabular"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-err` : undefined}
            />
            <Button type="button" onClick={apply}>Apply</Button>
          </div>
          {error && <p id={`${id}-err`} className="text-xs font-medium text-danger">{error}</p>}
          <p className="text-xs text-muted-foreground">Sets the same amount in every period of {name}.</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
