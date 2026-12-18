/**
 * Budgets (Module 5) across modules: CRUD and validation → Budget vs Actuals
 * from the ledger (approved invoice, approved expense, manual journal and its
 * reversal, void) → quarterly / half-yearly / yearly periods → a January
 * financial year → prefill from last year's actuals (with an adjustment) →
 * tenant isolation and permissions. Balance sheet accounts (assets,
 * liabilities, equity) can be budgeted too: their actual is the net movement
 * in the period, and the net profit row stays profit and loss only.
 * Uses the dedicated test organisations 9001/9002 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let beta: Books;
let serviceIncome: string;
let sales: string;
let rent: string;
let travel: string;
let pettyCash: string;
let customer: string;

interface Cell {
  budget: string;
  actual: string;
  variance: string;
  variancePercent: string | null;
}
interface Row {
  periods: Cell[];
  total: Cell;
}
interface Budget {
  id: string;
  name: string;
  version: number;
  period: string;
  notes: string | null;
  fiscalYear: { startYear: number; label: string; start: string; end: string };
  periods: { index: number; label: string; title: string; start: string; end: string }[];
  lines: { accountId: string; account: { name: string; type: string; isActive: boolean }; amounts: string[]; total: string }[];
  totals: Record<'income' | 'expense' | 'asset' | 'liability' | 'equity' | 'net', { periods: string[]; total: string }>;
}
interface Summary {
  id: string;
  name: string;
  period: string;
  fiscalYear: { label: string };
  accountCount: number;
  incomeTotal: string;
  expenseTotal: string;
  assetTotal: string;
  liabilityTotal: string;
  equityTotal: string;
  netTotal: string;
}
interface VsActuals {
  budget: { id: string; name: string; period: string };
  periods: { label: string }[];
  through: number;
  accounts: (Row & { accountId: string; section: string; account: { name: string } })[];
  totals: Record<'income' | 'expense' | 'asset' | 'liability' | 'equity' | 'net', Row>;
}
interface Prefill {
  fiscalYear: { label: string };
  sourceYear: { label: string; start: string };
  adjustPercent: string;
  periods: { label: string }[];
  lines: { accountId: string; amounts: string[] }[];
}

const times = (n: number, v: string) => Array.from({ length: n }, () => v);
const accountRow = (r: VsActuals, accountId: string) => {
  const a = r.accounts.find((x) => x.accountId === accountId);
  if (!a) throw new Error(`account ${accountId} not in the comparison`);
  return a;
};

async function journal(date: string, debit: string, credit: string, amount: string): Promise<{ id: string }> {
  return admin.ok<{ id: string }>(admin.post('/journals', { date, lines: [{ accountId: debit, debit: amount }, { accountId: credit, credit: amount }] }), 201);
}

async function journalCount(): Promise<number> {
  const r = await admin.get('/journals?pageSize=1');
  return (r.body as { meta: { total: number } }).meta.total;
}

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  await admin.registerForGst('27');
  serviceIncome = await admin.accountId('Service Income');
  sales = await admin.accountId('sales');
  rent = await admin.accountId('Rent Expense');
  travel = await admin.accountId('Travel Expense');
  pettyCash = await admin.accountId('petty_cash');
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Budget Test Traders', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('creating and reading budgets', () => {
  let plan: Budget;

  it('creates a monthly budget for 2026-27 (April start) and posts nothing', async () => {
    const journalsBefore = await journalCount();
    plan = await admin.ok<Budget>(
      admin.post('/budgets', {
        name: 'Operating plan 2026-27',
        fiscalYear: 2026,
        period: 'monthly',
        notes: 'Board approved',
        lines: [
          { accountId: travel, amounts: ['0', '0', '0', '0', '1500', '0', '0', '0', '0', '0', '0', '0'] },
          { accountId: serviceIncome, amounts: times(12, '40000') },
          { accountId: rent, amounts: times(12, '3000.50') },
        ],
      }),
      201,
    );
    expect(plan).toMatchObject({ name: 'Operating plan 2026-27', period: 'monthly', notes: 'Board approved', version: 1, fiscalYear: { startYear: 2026, label: '2026-27', start: '2026-04-01', end: '2027-03-31' } });
    expect(plan.periods).toHaveLength(12);
    expect(plan.periods[0]).toEqual({ index: 0, label: 'Apr 2026', title: 'April 2026', start: '2026-04-01', end: '2026-04-30' });
    expect(plan.periods[11]).toMatchObject({ label: 'Mar 2027', end: '2027-03-31' });
    // Income first, then expenses in chart order; amounts exactly as sent (2 decimals).
    expect(plan.lines.map((l) => l.account.name)).toEqual(['Service Income', 'Rent Expense', 'Travel Expense']);
    expect(plan.lines[1]?.amounts[0]).toBe('3000.50');
    expect(plan.lines[1]?.total).toBe('36006.00');
    expect(plan.totals.income.total).toBe('480000.00');
    expect(plan.totals.expense.periods[4]).toBe('4500.50');
    expect(plan.totals.expense.total).toBe('37506.00');
    expect(plan.totals.net.periods[0]).toBe('36999.50');
    expect(plan.totals.net.total).toBe('442494.00');
    expect(await journalCount()).toBe(journalsBefore);
  });

  it('lists budgets with their year, period, account count and totals; filters by financial year', async () => {
    const list = await admin.ok<Summary[]>(admin.get('/budgets'));
    expect(list.find((b) => b.id === plan.id)).toMatchObject({ name: 'Operating plan 2026-27', period: 'monthly', fiscalYear: { label: '2026-27' }, accountCount: 3, incomeTotal: '480000.00', expenseTotal: '37506.00', netTotal: '442494.00' });
    expect((await admin.ok<Summary[]>(admin.get('/budgets?fiscalYear=2026'))).map((b) => b.id)).toContain(plan.id);
    expect((await admin.ok<Summary[]>(admin.get('/budgets?fiscalYear=2025'))).map((b) => b.id)).not.toContain(plan.id);
    await admin.fails(admin.get('/budgets?fiscalYear=abc'), 400);
  });

  it('offers the organisation\'s financial years', async () => {
    const fy = await admin.ok<{ fiscalYearStartMonth: number; current: { label: string; start: string }; years: { startYear: number; label: string }[] }>(admin.get('/budgets/fiscal-years'));
    expect(fy.fiscalYearStartMonth).toBe(4);
    expect(fy.current.start.slice(5)).toBe('04-01');
    expect(fy.years).toHaveLength(6);
    expect(fy.years.map((y) => y.label)).toContain(fy.current.label);
  });

  it('returns one budget by id', async () => {
    const got = await admin.ok<Budget>(admin.get(`/budgets/${plan.id}`));
    expect(got).toEqual(plan);
    await admin.fails(admin.get('/budgets/0190a0c4-0000-7000-8000-000000000001'), 404);
    await admin.fails(admin.get('/budgets/not-a-uuid'), 400);
  });

  it('orders accounts like Zoho: income section (income, other income), then expense section (COGS, expenses, other expenses), by code', async () => {
    const ids = await Promise.all(['Rounding Off', 'Interest Income', 'cost_of_goods_sold', 'Rent Expense', 'sales', 'Other Income'].map((k) => admin.accountId(k)));
    const b = await admin.ok<Budget>(admin.post('/budgets', { name: 'Ordering check', fiscalYear: 2026, period: 'yearly', lines: ids.map((accountId) => ({ accountId, amounts: ['100'] })) }), 201);
    expect(b.lines.map((l) => l.account.name)).toEqual(['Sales', 'Other Income', 'Interest Income', 'Cost of Goods Sold', 'Rent Expense', 'Rounding Off']);
    const none = { periods: ['0.00'], total: '0.00' };
    expect(b.totals).toEqual({ income: { periods: ['300.00'], total: '300.00' }, expense: { periods: ['300.00'], total: '300.00' }, asset: none, liability: none, equity: none, net: none });
    const r = await admin.ok<VsActuals>(admin.get(`/budgets/${b.id}/vs-actuals`));
    expect(r.accounts.map((a) => [a.account.name, a.section])).toEqual([
      ['Sales', 'income'], ['Other Income', 'income'], ['Interest Income', 'income'], ['Cost of Goods Sold', 'expense'], ['Rent Expense', 'expense'], ['Rounding Off', 'expense'],
    ]);
    expect((await admin.delete(`/budgets/${b.id}`)).status).toBe(204);
  });
});

describe('validation', () => {
  const ok = () => ({ name: `Plan ${String(Math.random()).slice(2, 8)}`, fiscalYear: 2026, period: 'quarterly', lines: [{ accountId: rent, amounts: times(4, '100') }] });

  it('needs one amount per period (12 / 4 / 2 / 1)', async () => {
    const e = await admin.fails(admin.post('/budgets', { ...ok(), lines: [{ accountId: rent, amounts: times(12, '100') }] }), 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(e.details)).toContain('lines.0.amounts');
    await admin.fails(admin.post('/budgets', { ...ok(), period: 'yearly' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/budgets', { ...ok(), period: 'half_yearly' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/budgets', { ...ok(), period: 'monthly' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/budgets', { ...ok(), period: 'weekly' }), 400, 'VALIDATION_FAILED');
  });

  it('accepts only non-negative amounts with up to 2 decimals, as strings', async () => {
    await admin.fails(admin.post('/budgets', { ...ok(), lines: [{ accountId: rent, amounts: ['-1', '0', '0', '0'] }] }), 400);
    await admin.fails(admin.post('/budgets', { ...ok(), lines: [{ accountId: rent, amounts: ['1.005', '0', '0', '0'] }] }), 400);
    await admin.fails(admin.post('/budgets', { ...ok(), lines: [{ accountId: rent, amounts: [100, 0, 0, 0] }] }), 400);
  });

  it('takes any account of the chart (income, expense, asset, liability, equity), each once', async () => {
    // Balance sheet accounts of any subtype, system accounts included (Zoho's "Asset, liability and equity accounts").
    const bs = await admin.ok<Budget>(admin.post('/budgets', { ...ok(), lines: [{ accountId: pettyCash, amounts: times(4, '1') }, { accountId: await admin.accountId('accounts_receivable'), amounts: times(4, '2') }] }), 201);
    expect(bs.lines.map((l) => [l.account.name, l.account.type])).toEqual([['Petty Cash', 'asset'], ['Accounts Receivable', 'asset']]);
    expect((await admin.delete(`/budgets/${bs.id}`)).status).toBe(204);
    await admin.fails(admin.post('/budgets', { ...ok(), lines: [{ accountId: '0190a0c4-0000-7000-8000-000000000009', amounts: times(4, '1') }] }), 422, 'account_unknown');
    const dup = await admin.fails(admin.post('/budgets', { ...ok(), lines: [{ accountId: rent, amounts: times(4, '1') }, { accountId: rent, amounts: times(4, '2') }] }), 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(dup.details)).toContain('lines.1.accountId');
    await admin.fails(admin.post('/budgets', { ...ok(), lines: [] }), 400);
    await admin.fails(admin.post('/budgets', { ...ok(), name: '   ' }), 400);
    await admin.fails(admin.post('/budgets', { ...ok(), fiscalYear: 1999 }), 400);
    await admin.fails(admin.post('/budgets', { ...ok(), total: '100.00' }), 400);
  });

  it('refuses a duplicate name regardless of case and spacing', async () => {
    const first = await admin.ok<Budget>(admin.post('/budgets', { ...ok(), name: 'Marketing Push' }), 201);
    const e = await admin.fails(admin.post('/budgets', { ...ok(), name: '  marketing   push ' }), 409, 'DUPLICATE_RECORD');
    expect(e.message).toBe('A budget with this name already exists.');
    const other = await admin.ok<Budget>(admin.post('/budgets', { ...ok(), name: 'Marketing Push 2' }), 201);
    await admin.fails(admin.put(`/budgets/${other.id}`, { version: other.version, name: 'MARKETING PUSH' }), 409, 'DUPLICATE_RECORD');
    expect((await admin.delete(`/budgets/${first.id}`)).status).toBe(204);
    expect((await admin.delete(`/budgets/${other.id}`)).status).toBe(204);
  });

  it('keeps an inactive account that is already on a budget, but does not add one', async () => {
    const acct = await admin.ok<{ id: string; version: number }>(admin.post('/accounts', { name: 'Budget Test Subscriptions', subtype: 'expense' }), 201);
    const b = await admin.ok<Budget>(admin.post('/budgets', { ...ok(), lines: [{ accountId: acct.id, amounts: times(4, '10') }] }), 201);
    await admin.ok(admin.put(`/accounts/${acct.id}`, { version: acct.version, isActive: false }));
    const kept = await admin.ok<Budget>(admin.put(`/budgets/${b.id}`, { version: b.version, lines: [{ accountId: acct.id, amounts: times(4, '20') }, { accountId: rent, amounts: times(4, '5') }] }));
    expect(kept.lines.find((l) => l.accountId === acct.id)).toMatchObject({ amounts: times(4, '20.00'), account: { isActive: false } });
    await admin.fails(admin.post('/budgets', { ...ok(), lines: [{ accountId: acct.id, amounts: times(4, '1') }] }), 422, 'account_inactive');
    // Removed from the budget, it cannot come back while inactive.
    const removed = await admin.ok<Budget>(admin.put(`/budgets/${b.id}`, { version: kept.version, lines: [{ accountId: rent, amounts: times(4, '5') }] }));
    await admin.fails(admin.put(`/budgets/${b.id}`, { version: removed.version, lines: [{ accountId: acct.id, amounts: times(4, '1') }] }), 422, 'account_inactive');
    expect((await admin.delete(`/budgets/${b.id}`)).status).toBe(204);
  });
});

describe('changing a budget', () => {
  let b: Budget;

  beforeAll(async () => {
    b = await admin.ok<Budget>(admin.post('/budgets', { name: 'Change me', fiscalYear: 2026, period: 'monthly', lines: [{ accountId: rent, amounts: times(12, '100') }] }), 201);
  });

  it('renames with the current version and refuses a stale one', async () => {
    const renamed = await admin.ok<Budget>(admin.put(`/budgets/${b.id}`, { version: b.version, name: 'Changed', notes: 'Revised' }));
    expect(renamed).toMatchObject({ name: 'Changed', notes: 'Revised', version: b.version + 1 });
    expect(renamed.lines[0]?.amounts).toEqual(times(12, '100.00'));
    await admin.fails(admin.put(`/budgets/${b.id}`, { version: b.version, name: 'Lost update' }), 409, 'CONCURRENT_UPDATE');
    b = renamed;
  });

  it('changes the period only together with amounts for the new periods', async () => {
    await admin.fails(admin.put(`/budgets/${b.id}`, { version: b.version, period: 'quarterly' }), 422, 'budget_lines_required');
    await admin.fails(admin.put(`/budgets/${b.id}`, { version: b.version, period: 'quarterly', lines: [{ accountId: rent, amounts: times(12, '1') }] }), 400, 'VALIDATION_FAILED');
    const q = await admin.ok<Budget>(admin.put(`/budgets/${b.id}`, { version: b.version, period: 'quarterly', lines: [{ accountId: rent, amounts: ['300', '300', '300', '300.25'] }] }));
    expect(q.period).toBe('quarterly');
    expect(q.periods.map((p) => p.label)).toEqual(['Q1 (Apr–Jun 2026)', 'Q2 (Jul–Sep 2026)', 'Q3 (Oct–Dec 2026)', 'Q4 (Jan–Mar 2027)']);
    expect(q.lines[0]?.total).toBe('1200.25');
    // Lines without the period: amounts must match the stored period.
    await admin.fails(admin.put(`/budgets/${q.id}`, { version: q.version, lines: [{ accountId: rent, amounts: times(12, '1') }] }), 400, 'VALIDATION_FAILED');
    const h = await admin.ok<Budget>(admin.put(`/budgets/${q.id}`, { version: q.version, period: 'half_yearly', lines: [{ accountId: rent, amounts: ['600', '600.25'] }] }));
    expect(h.periods.map((p) => [p.label, p.start, p.end])).toEqual([
      ['Apr 2026 – Sep 2026', '2026-04-01', '2026-09-30'],
      ['Oct 2026 – Mar 2027', '2026-10-01', '2027-03-31'],
    ]);
    b = h;
  });

  it('moves to another financial year and keeps its lines', async () => {
    const moved = await admin.ok<Budget>(admin.put(`/budgets/${b.id}`, { version: b.version, fiscalYear: 2027 }));
    expect(moved.fiscalYear).toMatchObject({ startYear: 2027, label: '2027-28', start: '2027-04-01' });
    expect(moved.lines[0]?.amounts).toEqual(['600.00', '600.25']);
    b = moved;
  });

  it('records history and deletes', async () => {
    const audit = await admin.ok<{ action: string }[]>(admin.get(`/audit-logs?entityType=budget&entityId=${b.id}`));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['budget.created', 'budget.updated']));
    expect((await admin.delete(`/budgets/${b.id}`)).status).toBe(204);
    await admin.fails(admin.get(`/budgets/${b.id}`), 404);
    await admin.fails(admin.delete(`/budgets/${b.id}`), 404);
    await admin.fails(admin.put(`/budgets/${b.id}`, { version: b.version, name: 'Gone' }), 404);
    const after = await admin.ok<{ action: string }[]>(admin.get(`/audit-logs?entityType=budget&entityId=${b.id}`));
    expect(after.map((a) => a.action)).toContain('budget.deleted');
  });
});

describe('Budget vs Actuals from the ledger', () => {
  let monthly: Budget;
  let invoiceId: string;

  beforeAll(async () => {
    monthly = await admin.ok<Budget>(
      admin.post('/budgets', {
        name: 'Actuals check',
        fiscalYear: 2026,
        period: 'monthly',
        lines: [
          { accountId: serviceIncome, amounts: times(12, '40000') },
          { accountId: sales, amounts: times(12, '0') },
          { accountId: rent, amounts: times(12, '3000') },
          { accountId: travel, amounts: ['0', '0', '0', '0', '1500', '0', '0', '0', '0', '0', '0', '0'] },
        ],
      }),
      201,
    );
  });

  it('starts with no actuals: variance is minus the budget', async () => {
    const r = await admin.ok<VsActuals>(admin.get(`/budgets/${monthly.id}/vs-actuals`));
    expect(r.through).toBe(11);
    expect(r.periods).toHaveLength(12);
    expect(accountRow(r, rent).periods[0]).toEqual({ budget: '3000.00', actual: '0.00', variance: '-3000.00', variancePercent: '-100.00' });
    expect(accountRow(r, sales).periods[0]?.variancePercent).toBeNull();
    expect(r.totals.income.total).toMatchObject({ budget: '480000.00', actual: '0.00' });
  });

  it('an approved invoice lands in its month as income (credit − debit)', async () => {
    const d = await admin.ok<{ id: string; version: number }>(
      admin.post('/invoices', { customerId: customer, invoiceDate: '2026-05-20', lines: [{ description: 'Consulting', hsnSac: '998311', quantity: '1', rate: '45000', accountId: serviceIncome, taxRateId: null }] }),
      201,
    );
    const inv = await admin.ok<{ id: string; status: string }>(admin.post(`/invoices/${d.id}/approve`, { version: d.version }));
    expect(inv.status).toBe('approved');
    invoiceId = inv.id;
    const r = await admin.ok<VsActuals>(admin.get(`/budgets/${monthly.id}/vs-actuals`));
    const income = accountRow(r, serviceIncome);
    expect(income.section).toBe('income');
    expect(income.periods[1]).toEqual({ budget: '40000.00', actual: '45000.00', variance: '5000.00', variancePercent: '12.50' });
    expect(income.periods[0]?.actual).toBe('0.00');
    expect(income.periods[2]?.actual).toBe('0.00');
    expect(r.totals.income.periods[1]).toMatchObject({ actual: '45000.00' });
    expect(r.totals.net.periods[1]).toEqual({ budget: '37000.00', actual: '45000.00', variance: '8000.00', variancePercent: '21.62' });
  });

  it('an approved expense lands in its month as expense (debit − credit)', async () => {
    const e = await admin.ok<{ id: string; version: number }>(
      admin.post('/expenses', { expenseDate: '2026-08-05', paidBy: 'company', paidThroughAccountId: pettyCash, lines: [{ accountId: travel, amount: '1800' }] }),
      201,
    );
    await admin.ok(admin.post(`/expenses/${e.id}/approve`, { version: e.version }));
    const r = await admin.ok<VsActuals>(admin.get(`/budgets/${monthly.id}/vs-actuals`));
    expect(accountRow(r, travel).section).toBe('expense');
    expect(accountRow(r, travel).periods[4]).toEqual({ budget: '1500.00', actual: '1800.00', variance: '300.00', variancePercent: '20.00' });
    expect(accountRow(r, travel).total).toEqual({ budget: '1500.00', actual: '1800.00', variance: '300.00', variancePercent: '20.00' });
  });

  it('a reversal reduces actuals in the period it is dated', async () => {
    const j = await journal('2026-06-10', rent, pettyCash, '3000');
    let r = await admin.ok<VsActuals>(admin.get(`/budgets/${monthly.id}/vs-actuals`));
    expect(accountRow(r, rent).periods[2]).toMatchObject({ actual: '3000.00', variance: '0.00', variancePercent: '0.00' });
    await admin.ok(admin.post(`/journals/${j.id}/reverse`, { date: '2026-07-01', reason: 'Posted to the wrong month' }), 201);
    r = await admin.ok<VsActuals>(admin.get(`/budgets/${monthly.id}/vs-actuals`));
    expect(accountRow(r, rent).periods[2]?.actual).toBe('3000.00');
    expect(accountRow(r, rent).periods[3]).toEqual({ budget: '3000.00', actual: '-3000.00', variance: '-6000.00', variancePercent: '-200.00' });
    expect(accountRow(r, rent).total.actual).toBe('0.00');
  });

  it('voiding the invoice takes its income back out (reversed on the invoice date)', async () => {
    await admin.ok(admin.post(`/invoices/${invoiceId}/void`, { reason: 'Raised in error' }));
    const r = await admin.ok<VsActuals>(admin.get(`/budgets/${monthly.id}/vs-actuals`));
    expect(accountRow(r, serviceIncome).periods[1]).toMatchObject({ actual: '0.00', variance: '-40000.00' });
  });

  it('limits the figures to the periods up to "through"', async () => {
    const r = await admin.ok<VsActuals>(admin.get(`/budgets/${monthly.id}/vs-actuals?through=4`));
    expect(r.through).toBe(4);
    expect(r.periods).toHaveLength(12);
    expect(accountRow(r, rent).periods).toHaveLength(5);
    expect(accountRow(r, rent).total).toEqual({ budget: '15000.00', actual: '0.00', variance: '-15000.00', variancePercent: '-100.00' });
    expect(r.totals.expense.total).toMatchObject({ budget: '16500.00', actual: '1800.00' });
    expect(r.totals.income.total).toMatchObject({ budget: '200000.00', actual: '0.00' });
    expect(r.totals.net.total).toMatchObject({ budget: '183500.00', actual: '-1800.00', variance: '-185300.00' });
    await admin.fails(admin.get(`/budgets/${monthly.id}/vs-actuals?through=12`), 400);
    await admin.fails(admin.get(`/budgets/${monthly.id}/vs-actuals?through=-1`), 400);
  });

  it('adds the same ledger lines into quarters, halves and one year', async () => {
    const lines = [
      { accountId: rent, amounts: ['9000', '9000', '9000', '9000'] },
      { accountId: travel, amounts: ['0', '2000', '0', '0'] },
    ];
    const q = await admin.ok<Budget>(admin.post('/budgets', { name: 'Quarterly check', fiscalYear: 2026, period: 'quarterly', lines }), 201);
    const rq = await admin.ok<VsActuals>(admin.get(`/budgets/${q.id}/vs-actuals`));
    expect(rq.periods.map((p) => p.label)).toEqual(['Q1 (Apr–Jun 2026)', 'Q2 (Jul–Sep 2026)', 'Q3 (Oct–Dec 2026)', 'Q4 (Jan–Mar 2027)']);
    expect(accountRow(rq, rent).periods.map((c) => c.actual)).toEqual(['3000.00', '-3000.00', '0.00', '0.00']);
    expect(accountRow(rq, travel).periods[1]).toEqual({ budget: '2000.00', actual: '1800.00', variance: '-200.00', variancePercent: '-10.00' });
    await admin.fails(admin.get(`/budgets/${q.id}/vs-actuals?through=4`), 400);

    const h = await admin.ok<Budget>(admin.post('/budgets', { name: 'Half-yearly check', fiscalYear: 2026, period: 'half_yearly', lines: [{ accountId: travel, amounts: ['1200', '0'] }, { accountId: rent, amounts: ['18000', '18000'] }] }), 201);
    const rh = await admin.ok<VsActuals>(admin.get(`/budgets/${h.id}/vs-actuals`));
    expect(rh.periods.map((p) => p.label)).toEqual(['Apr 2026 – Sep 2026', 'Oct 2026 – Mar 2027']);
    expect(accountRow(rh, travel).periods).toEqual([
      { budget: '1200.00', actual: '1800.00', variance: '600.00', variancePercent: '50.00' },
      { budget: '0.00', actual: '0.00', variance: '0.00', variancePercent: null },
    ]);
    expect(accountRow(rh, rent).periods[0]?.actual).toBe('0.00');
    expect(rh.totals.expense.total).toMatchObject({ budget: '37200.00', actual: '1800.00' });
    await admin.fails(admin.get(`/budgets/${h.id}/vs-actuals?through=2`), 400);

    const y = await admin.ok<Budget>(admin.post('/budgets', { name: 'Yearly check', fiscalYear: 2026, period: 'yearly', lines: [{ accountId: travel, amounts: ['1000'] }] }), 201);
    expect(y.periods).toEqual([{ index: 0, label: 'FY 2026-27', title: 'Financial year 2026-27', start: '2026-04-01', end: '2027-03-31' }]);
    const ry = await admin.ok<VsActuals>(admin.get(`/budgets/${y.id}/vs-actuals`));
    expect(accountRow(ry, travel).periods).toEqual([{ budget: '1000.00', actual: '1800.00', variance: '800.00', variancePercent: '80.00' }]);
    await admin.fails(admin.get(`/budgets/${y.id}/vs-actuals?through=1`), 400);
  });

  it('ignores postings outside the financial year', async () => {
    await journal('2026-03-31', rent, pettyCash, '777');
    await journal('2027-04-01', rent, pettyCash, '888');
    const r = await admin.ok<VsActuals>(admin.get(`/budgets/${monthly.id}/vs-actuals`));
    expect(accountRow(r, rent).total.actual).toBe('0.00');
  });
});

describe('prefill from last year\'s actuals', () => {
  beforeAll(async () => {
    await journal('2025-04-15', pettyCash, serviceIncome, '20000');
    await journal('2025-04-20', serviceIncome, pettyCash, '500');
    await journal('2025-07-01', rent, pettyCash, '2500.75');
    await journal('2026-01-10', rent, pettyCash, '1000');
  });

  it('returns per account and period the actuals of the year before', async () => {
    const p = await admin.ok<Prefill>(admin.get(`/budgets/prefill?fiscalYear=2026&period=monthly&basis=previous_year_actuals&accountIds=${serviceIncome},${rent}`));
    expect(p.fiscalYear.label).toBe('2026-27');
    expect(p.sourceYear).toMatchObject({ label: '2025-26', start: '2025-04-01' });
    expect(p.adjustPercent).toBe('0.00');
    expect(p.periods[0]?.label).toBe('Apr 2026');
    expect(p.lines.map((l) => l.accountId)).toEqual([serviceIncome, rent]);
    expect(p.lines[0]?.amounts[0]).toBe('19500.00');
    expect(p.lines[0]?.amounts.slice(1)).toEqual(times(11, '0.00'));
    expect(p.lines[1]?.amounts[3]).toBe('2500.75');
    // 2026-03-31 (777) belongs to 2025-26 as well: March is the last month.
    expect(p.lines[1]?.amounts[9]).toBe('1000.00');
    expect(p.lines[1]?.amounts[11]).toBe('777.00');
  });

  it('adds up into quarters, halves and the year', async () => {
    const q = await admin.ok<Prefill>(admin.get(`/budgets/prefill?fiscalYear=2026&period=quarterly&accountIds=${rent}`));
    expect(q.lines[0]?.amounts).toEqual(['0.00', '2500.75', '0.00', '1777.00']);
    const h = await admin.ok<Prefill>(admin.get(`/budgets/prefill?fiscalYear=2026&period=half_yearly&accountIds=${rent}`));
    expect(h.lines[0]?.amounts).toEqual(['2500.75', '1777.00']);
    const y = await admin.ok<Prefill>(admin.get(`/budgets/prefill?fiscalYear=2026&period=yearly&accountIds=${rent}`));
    expect(y.lines[0]?.amounts).toEqual(['4277.75']);
  });

  it('raises or lowers the actuals by a percentage, with exact decimals', async () => {
    const up = await admin.ok<Prefill>(admin.get(`/budgets/prefill?fiscalYear=2026&period=yearly&accountIds=${rent},${serviceIncome}&adjustPercent=10`));
    expect(up.adjustPercent).toBe('10.00');
    expect(up.lines.map((l) => l.amounts[0])).toEqual(['4705.53', '21450.00']);
    const down = await admin.ok<Prefill>(admin.get(`/budgets/prefill?fiscalYear=2026&period=yearly&accountIds=${rent}&adjustPercent=-5.5`));
    expect(down.lines[0]?.amounts).toEqual(['4042.47']);
    const none = await admin.ok<Prefill>(admin.get(`/budgets/prefill?fiscalYear=2026&period=yearly&accountIds=${rent}&adjustPercent=-100`));
    expect(none.lines[0]?.amounts).toEqual(['0.00']);
    await admin.fails(admin.get(`/budgets/prefill?fiscalYear=2026&period=yearly&accountIds=${rent}&adjustPercent=-101`), 400);
    await admin.fails(admin.get(`/budgets/prefill?fiscalYear=2026&period=yearly&accountIds=${rent}&adjustPercent=1001`), 400);
    await admin.fails(admin.get(`/budgets/prefill?fiscalYear=2026&period=yearly&accountIds=${rent}&adjustPercent=1.234`), 400);
    await admin.fails(admin.get(`/budgets/prefill?fiscalYear=2026&period=yearly&accountIds=${rent}&adjustPercent=ten`), 400);
  });

  it('never proposes a negative amount (a budget cannot be below zero)', async () => {
    // Rent in 2026-27: +3000 (June) and −3000 (July reversal) → July proposes 0.00 for 2027-28.
    const p = await admin.ok<Prefill>(admin.get(`/budgets/prefill?fiscalYear=2027&period=monthly&accountIds=${rent}`));
    expect(p.lines[0]?.amounts[2]).toBe('3000.00');
    expect(p.lines[0]?.amounts[3]).toBe('0.00');
  });

  it('checks the accounts and the query', async () => {
    await admin.fails(admin.get('/budgets/prefill?fiscalYear=2026&period=monthly&accountIds=0190a0c4-0000-7000-8000-000000000009'), 422, 'account_unknown');
    await admin.fails(admin.get('/budgets/prefill?fiscalYear=2026&period=monthly'), 400);
    await admin.fails(admin.get(`/budgets/prefill?fiscalYear=2026&period=weekly&accountIds=${rent}`), 400);
    await admin.fails(admin.get('/budgets/prefill?fiscalYear=2026&period=monthly&accountIds=nope'), 400);
  });
});

describe('balance sheet accounts (assets, liabilities and equity)', () => {
  let furniture: string;
  let loans: string;
  let capital: string;
  let plan: Budget;

  beforeAll(async () => {
    furniture = await admin.accountId('Furniture and Equipment');
    loans = await admin.accountId('Long-term Loans');
    capital = await admin.accountId('owners_equity');
    // 2028-29 has no other postings on these accounts.
    plan = await admin.ok<Budget>(
      admin.post('/budgets', {
        name: 'Balance sheet plan 2028-29',
        fiscalYear: 2028,
        period: 'monthly',
        lines: [
          { accountId: capital, amounts: ['200000', ...times(11, '0')] },
          { accountId: furniture, amounts: ['50000', ...times(11, '0')] },
          { accountId: rent, amounts: times(12, '1000') },
          { accountId: loans, amounts: ['100000', ...times(11, '0')] },
        ],
      }),
      201,
    );
  });

  it('orders the sections income, expenses, assets, liabilities, equity and totals each one; net profit stays profit and loss only', async () => {
    expect(plan.lines.map((l) => [l.account.name, l.account.type])).toEqual([
      ['Rent Expense', 'expense'], ['Furniture and Equipment', 'asset'], ['Long-term Loans', 'liability'], ["Owner's Equity", 'equity'],
    ]);
    expect(plan.totals.asset).toMatchObject({ total: '50000.00' });
    expect(plan.totals.asset.periods[0]).toBe('50000.00');
    expect(plan.totals.liability.total).toBe('100000.00');
    expect(plan.totals.equity.total).toBe('200000.00');
    expect(plan.totals.income.total).toBe('0.00');
    expect(plan.totals.expense.total).toBe('12000.00');
    expect(plan.totals.net.total).toBe('-12000.00');
    expect(plan.totals.net.periods[0]).toBe('-1000.00');
    const list = await admin.ok<Summary[]>(admin.get('/budgets?fiscalYear=2028'));
    expect(list.find((b) => b.id === plan.id)).toMatchObject({ accountCount: 4, incomeTotal: '0.00', expenseTotal: '12000.00', assetTotal: '50000.00', liabilityTotal: '100000.00', equityTotal: '200000.00', netTotal: '-12000.00' });
  });

  it('compares the net movement in each period in the account\'s normal direction (assets debit − credit; liabilities and equity credit − debit)', async () => {
    await journal('2028-04-05', pettyCash, capital, '200000');
    await journal('2028-04-10', pettyCash, loans, '80000');
    await journal('2028-04-15', furniture, pettyCash, '60000');
    await journal('2028-05-02', loans, pettyCash, '5000');
    await journal('2028-05-20', pettyCash, furniture, '1000');
    const r = await admin.ok<VsActuals>(admin.get(`/budgets/${plan.id}/vs-actuals`));
    expect(r.accounts.map((a) => [a.account.name, a.section])).toEqual([
      ['Rent Expense', 'expense'], ['Furniture and Equipment', 'asset'], ['Long-term Loans', 'liability'], ["Owner's Equity", 'equity'],
    ]);
    // Asset: bought 60,000 against a plan of 50,000 (above budget); sold 1,000 in May (a decrease).
    expect(accountRow(r, furniture).periods[0]).toEqual({ budget: '50000.00', actual: '60000.00', variance: '10000.00', variancePercent: '20.00' });
    expect(accountRow(r, furniture).periods[1]).toEqual({ budget: '0.00', actual: '-1000.00', variance: '-1000.00', variancePercent: null });
    // Liability: borrowed 80,000 against 100,000 (below budget), repaid 5,000 in May.
    expect(accountRow(r, loans).periods[0]).toEqual({ budget: '100000.00', actual: '80000.00', variance: '-20000.00', variancePercent: '-20.00' });
    expect(accountRow(r, loans).periods[1]).toEqual({ budget: '0.00', actual: '-5000.00', variance: '-5000.00', variancePercent: null });
    // Equity: capital introduced exactly as planned.
    expect(accountRow(r, capital).periods[0]).toEqual({ budget: '200000.00', actual: '200000.00', variance: '0.00', variancePercent: '0.00' });
    expect(r.totals.asset.total).toEqual({ budget: '50000.00', actual: '59000.00', variance: '9000.00', variancePercent: '18.00' });
    expect(r.totals.liability.total).toEqual({ budget: '100000.00', actual: '75000.00', variance: '-25000.00', variancePercent: '-25.00' });
    expect(r.totals.equity.total).toEqual({ budget: '200000.00', actual: '200000.00', variance: '0.00', variancePercent: '0.00' });
    // Net profit/loss ignores the balance sheet: only rent (budget 12,000, no actuals).
    expect(r.totals.net.total).toMatchObject({ budget: '-12000.00', actual: '0.00', variance: '12000.00' });
    expect(r.totals.income.total).toMatchObject({ budget: '0.00', actual: '0.00' });
  });

  it('limits balance sheet figures to the periods up to "through" too', async () => {
    const r = await admin.ok<VsActuals>(admin.get(`/budgets/${plan.id}/vs-actuals?through=0`));
    expect(r.totals.asset.total).toMatchObject({ budget: '50000.00', actual: '60000.00' });
    expect(r.totals.liability.total).toMatchObject({ budget: '100000.00', actual: '80000.00' });
  });

  it('prefills balance sheet accounts from last year\'s movement, never below zero', async () => {
    const p = await admin.ok<Prefill>(admin.get(`/budgets/prefill?fiscalYear=2029&period=monthly&accountIds=${furniture},${loans},${capital}`));
    expect(p.sourceYear.label).toBe('2028-29');
    expect(p.lines.map((l) => l.amounts.slice(0, 2))).toEqual([['60000.00', '0.00'], ['80000.00', '0.00'], ['200000.00', '0.00']]);
  });

  it('keeps budget amounts non-negative for balance sheet accounts as well', async () => {
    await admin.fails(admin.post('/budgets', { name: 'Planned repayment', fiscalYear: 2028, period: 'yearly', lines: [{ accountId: loans, amounts: ['-5000'] }] }), 400);
  });
});

describe('a financial year starting in January (organisation 9002)', () => {
  let betaRent: string;
  let betaCash: string;

  beforeAll(async () => {
    const s = await beta.ok<{ version: number }>(beta.get('/settings/organisation'));
    await beta.ok(beta.put('/settings/organisation', { version: s.version, fiscalYearStartMonth: 1 }));
    betaRent = await beta.accountId('Rent Expense');
    betaCash = await beta.accountId('petty_cash');
  });

  it('uses calendar years for new budgets and their periods', async () => {
    const fy = await beta.ok<{ fiscalYearStartMonth: number; current: { label: string; start: string } }>(beta.get('/budgets/fiscal-years'));
    expect(fy.fiscalYearStartMonth).toBe(1);
    expect(fy.current.start.slice(5)).toBe('01-01');
    const b = await beta.ok<Budget>(beta.post('/budgets', { name: 'Calendar 2026', fiscalYear: 2026, period: 'quarterly', lines: [{ accountId: betaRent, amounts: times(4, '500') }] }), 201);
    expect(b.fiscalYear).toEqual({ startYear: 2026, label: '2026', start: '2026-01-01', end: '2026-12-31' });
    expect(b.periods.map((p) => p.label)).toEqual(['Q1 (Jan–Mar 2026)', 'Q2 (Apr–Jun 2026)', 'Q3 (Jul–Sep 2026)', 'Q4 (Oct–Dec 2026)']);
    await beta.ok(beta.post('/journals', { date: '2026-02-10', lines: [{ accountId: betaRent, debit: '600' }, { accountId: betaCash, credit: '600' }] }), 201);
    await beta.ok(beta.post('/journals', { date: '2025-12-31', lines: [{ accountId: betaRent, debit: '50' }, { accountId: betaCash, credit: '50' }] }), 201);
    const r = await beta.ok<VsActuals>(beta.get(`/budgets/${b.id}/vs-actuals`));
    expect(accountRow(r, betaRent).periods.map((c) => c.actual)).toEqual(['600.00', '0.00', '0.00', '0.00']);
    expect(accountRow(r, betaRent).periods[0]).toMatchObject({ variance: '100.00', variancePercent: '20.00' });
    const p = await beta.ok<Prefill>(beta.get(`/budgets/prefill?fiscalYear=2026&period=monthly&accountIds=${betaRent}`));
    expect(p.sourceYear).toMatchObject({ label: '2025', start: '2025-01-01' });
    expect(p.lines[0]?.amounts[11]).toBe('50.00');
    const h = await beta.ok<Budget>(beta.post('/budgets', { name: 'Calendar halves', fiscalYear: 2026, period: 'half_yearly', lines: [{ accountId: betaRent, amounts: ['1000', '1000'] }] }), 201);
    expect(h.periods.map((x) => x.label)).toEqual(['Jan 2026 – Jun 2026', 'Jul 2026 – Dec 2026']);
  });
});

describe('tenant isolation', () => {
  let alpha: Budget;

  beforeAll(async () => {
    alpha = await admin.ok<Budget>(admin.post('/budgets', { name: 'Alpha only', fiscalYear: 2026, period: 'yearly', lines: [{ accountId: rent, amounts: ['100'] }] }), 201);
  });

  it('another organisation cannot see, change or delete a budget (404)', async () => {
    await beta.fails(beta.get(`/budgets/${alpha.id}`), 404);
    await beta.fails(beta.get(`/budgets/${alpha.id}/vs-actuals`), 404);
    await beta.fails(beta.put(`/budgets/${alpha.id}`, { version: alpha.version, name: 'Taken over' }), 404);
    await beta.fails(beta.delete(`/budgets/${alpha.id}`), 404);
    expect((await beta.ok<Summary[]>(beta.get('/budgets'))).map((b) => b.id)).not.toContain(alpha.id);
    expect((await admin.ok<Budget>(admin.get(`/budgets/${alpha.id}`))).name).toBe('Alpha only');
  });

  it('another organisation\'s account cannot be budgeted or prefilled', async () => {
    await beta.fails(beta.post('/budgets', { name: 'Borrowed account', fiscalYear: 2026, period: 'yearly', lines: [{ accountId: rent, amounts: ['1'] }] }), 422, 'account_unknown');
    await beta.fails(beta.get(`/budgets/prefill?fiscalYear=2026&period=yearly&accountIds=${rent}`), 422, 'account_unknown');
  });
});

describe('permissions (checked by the backend)', () => {
  let b: Budget;

  beforeAll(async () => {
    b = await admin.ok<Budget>(admin.post('/budgets', { name: 'Permission check', fiscalYear: 2026, period: 'yearly', lines: [{ accountId: rent, amounts: ['100'] }] }), 201);
  });

  it('staff have no access to accounting budgets', async () => {
    const staff = await Books.signIn(rt, 'staff', '9001');
    await staff.fails(staff.get('/budgets'), 403);
    await staff.fails(staff.get(`/budgets/${b.id}`), 403);
    await staff.fails(staff.post('/budgets', { name: 'Staff plan', fiscalYear: 2026, period: 'yearly', lines: [{ accountId: rent, amounts: ['1'] }] }), 403);
  });

  it('viewers can read budgets and Budget vs Actuals but not change them', async () => {
    const viewer = await Books.signIn(rt, 'viewer', '9001');
    expect((await viewer.ok<Summary[]>(viewer.get('/budgets'))).map((x) => x.id)).toContain(b.id);
    await viewer.ok(viewer.get(`/budgets/${b.id}`));
    await viewer.ok(viewer.get(`/budgets/${b.id}/vs-actuals`));
    await viewer.ok(viewer.get('/budgets/fiscal-years'));
    await viewer.fails(viewer.post('/budgets', { name: 'Viewer plan', fiscalYear: 2026, period: 'yearly', lines: [{ accountId: rent, amounts: ['1'] }] }), 403);
    await viewer.fails(viewer.put(`/budgets/${b.id}`, { version: b.version, name: 'Viewer edit' }), 403);
    await viewer.fails(viewer.delete(`/budgets/${b.id}`), 403);
  });

  it('accountants manage budgets', async () => {
    const accountant = await Books.signIn(rt, 'accountant', '9001');
    const mine = await accountant.ok<Budget>(accountant.post('/budgets', { name: 'Accountant plan', fiscalYear: 2026, period: 'yearly', lines: [{ accountId: travel, amounts: ['10'] }] }), 201);
    const edited = await accountant.ok<Budget>(accountant.put(`/budgets/${mine.id}`, { version: mine.version, lines: [{ accountId: travel, amounts: ['20'] }] }));
    expect(edited.totals.expense.total).toBe('20.00');
    expect((await accountant.delete(`/budgets/${mine.id}`)).status).toBe(204);
  });
});
