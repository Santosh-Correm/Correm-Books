/**
 * Statutory payroll deductions calculated from the ORGANISATION'S OWN settings
 * (Module 11): settings validation and confirmation, default accounts, employee
 * statutory details, calculation and recalculation of PF, ESI, professional tax
 * and TDS on a run, the approval posting to the statutory accounts, the
 * stale-settings guard, the statutory summary, void, the all-off case (exactly
 * the manual flow), permissions and tenant isolation.
 *
 * Every rate, ceiling, limit and slab below is a FIXTURE chosen for easy
 * arithmetic, not a statutory figure: CORREM BOOKS has no built-in rates.
 * Uses the dedicated test organisations 9001 and 9002 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantDb } from '../../src/database/prisma-client.js';
import { Books } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let accountant: Books;
let staff: Books;
let viewer: Books;
let beta: Books;
let db: TenantDb;

let salaries: string;
let rent: string;
let outputCgst: string;
let systemTds: string;
let salariesPayable: string;
let deductionsPayable: string;
let pfPayable: string;
let esiPayable: string;
let ptPayable: string;
let employerCost: string;

const NOTICE = "Calculated from your organisation's payroll settings (rates entered by you). Not verified as statutorily compliant.";

interface Settings {
  version: number;
  pfEnabled: boolean;
  pfEmployeeRate: string | null;
  esiEnabled: boolean;
  ptEnabled: boolean;
  tdsEnabled: boolean;
  tdsPayableAccountId: string | null;
  ptSlabs: { stateCode: string; minMonthlyGross: string; maxMonthlyGross: string | null; monthlyAmount: string; specialMonth: number | null; specialAmount: string | null }[];
  confirmedBy: string | null;
  confirmedAt: string | null;
  notice: string;
  anyEnabled: boolean;
  accountOptions: { liability: { id: string }[]; expense: { id: string }[] };
  systemTdsPayableAccountId: string | null;
}
interface Component { kind: string; name: string; amount: string; position: number; pfWage: boolean; statutoryCode: string | null }
interface Line {
  employee: { id: string; displayName: string };
  grossAmount: string;
  deductions: string;
  netAmount: string;
  employerPf: string;
  employerEsi: string;
  components: Component[];
  statutory: { pfWages: string; pfWagesCounted: string | null; esiWages: string | null; warnings: string[]; notes: string[] };
}
interface Run {
  id: string;
  payrollNumber: string;
  status: string;
  version: number;
  grossTotal: string;
  deductionsTotal: string;
  netTotal: string;
  employerContributionsTotal: string;
  lines: Line[];
  statutory: {
    notice: string;
    calculated: boolean;
    anyEnabled: boolean;
    settingsVersion: number | null;
    currentSettingsVersion: number;
    upToDate: boolean;
    totals: Record<string, string>;
    accounts: Record<string, { id: string } | null>;
  };
}
interface Journal {
  id: string;
  reversalOfId: string | null;
  lines: { account: { id: string; name: string }; debit: string; credit: string }[];
}

const journalsOf = (sourceType: string, sourceId: string) => admin.ok<Journal[]>(admin.get(`/journals?sourceType=${sourceType}&sourceId=${sourceId}`));
const posted = (j: Journal) => j.lines.map((l) => [l.account.name, l.debit, l.credit]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
const cents = (s: string) => BigInt(s.replace('.', ''));
const lineOf = (r: Run, id: string) => r.lines.find((l) => l.employee.id === id) as Line;
const statutoryRows = (l: Line): Record<string, string> => Object.fromEntries(l.components.filter((c) => c.statutoryCode).map((c): [string, string] => [String(c.statutoryCode), c.amount]));

const SLABS = [
  { stateCode: '27', minMonthlyGross: '0', maxMonthlyGross: '9999.99', monthlyAmount: '0' },
  { stateCode: '27', minMonthlyGross: '10000', maxMonthlyGross: '19999.99', monthlyAmount: '100' },
  { stateCode: '27', minMonthlyGross: '20000', maxMonthlyGross: null, monthlyAmount: '300', specialMonth: 2, specialAmount: '500' },
];

function settingsBody(over: Record<string, unknown> = {}) {
  return {
    version: 0,
    pfEnabled: true, pfEmployeeRate: '10', pfEmployerRate: '11', pfWageCeiling: '20000',
    esiEnabled: true, esiEmployeeRate: '1', esiEmployerRate: '3.5', esiWageLimit: '25000',
    ptEnabled: true, tdsEnabled: true,
    pfPayableAccountId: pfPayable, esiPayableAccountId: esiPayable, ptPayableAccountId: ptPayable, tdsPayableAccountId: null, employerContributionAccountId: employerCost,
    ptSlabs: SLABS,
    confirm: true,
    ...over,
  };
}
const ALL_OFF = { pfEnabled: false, esiEnabled: false, ptEnabled: false, tdsEnabled: false, confirm: false };

function runBody(over: Record<string, unknown> & { lines: unknown[] }) {
  return { periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-11-30', expenseAccountId: salaries, payableAccountId: salariesPayable, deductionsAccountId: deductionsPayable, ...over };
}

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  accountant = await Books.signIn(rt, 'accountant', '9001');
  staff = await Books.signIn(rt, 'staff', '9001');
  viewer = await Books.signIn(rt, 'viewer', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  const { rows } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
  db = await rt.tenants.get(Number(rows[0]?.id));
  salaries = await admin.accountId('Salaries and Employee Wages');
  rent = await admin.accountId('Rent Expense');
  outputCgst = await admin.accountId('output_cgst');
  systemTds = await admin.accountId('tds_payable');
  salariesPayable = (await admin.ok<{ id: string }>(admin.post('/accounts', { name: 'Salaries Payable', subtype: 'other_current_liability' }), 201)).id;
  deductionsPayable = (await admin.ok<{ id: string }>(admin.post('/accounts', { name: 'Payroll Deductions Payable', subtype: 'other_current_liability' }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('statutory settings', () => {
  it('start with everything off and nothing pre-filled (no built-in rates); TDS defaults to the system TDS Payable account', async () => {
    const s = await admin.ok<Settings>(admin.get('/payroll/statutory-settings'));
    expect(s).toMatchObject({ version: 0, pfEnabled: false, pfEmployeeRate: null, esiEnabled: false, ptEnabled: false, tdsEnabled: false, ptSlabs: [], confirmedBy: null, confirmedAt: null, anyEnabled: false, notice: NOTICE });
    expect(s.tdsPayableAccountId).toBe(systemTds);
    expect(s.systemTdsPayableAccountId).toBe(systemTds);
    expect(s.accountOptions.liability.map((a) => a.id)).toContain(systemTds);
    expect(s.accountOptions.liability.map((a) => a.id)).not.toContain(outputCgst);
    expect(s.accountOptions.expense.map((a) => a.id)).toContain(salaries);
  });

  it('creates the default accounts once (plain ledger accounts) and reuses them after', async () => {
    const first = await admin.ok<{ pfPayableAccountId: string; esiPayableAccountId: string; ptPayableAccountId: string; employerContributionAccountId: string; tdsPayableAccountId: string; created: string[] }>(
      admin.post('/payroll/statutory-settings/default-accounts'),
    );
    expect(first.created.sort()).toEqual(['ESI Payable', 'Employer PF & ESI Contribution', 'PF Payable', 'Professional Tax Payable']);
    expect(first.tdsPayableAccountId).toBe(systemTds);
    ({ pfPayableAccountId: pfPayable, esiPayableAccountId: esiPayable, ptPayableAccountId: ptPayable, employerContributionAccountId: employerCost } = first);
    const accounts = await admin.ok<{ id: string; name: string; subtype: string; systemKey: string | null }[]>(admin.get('/accounts'));
    const byId = new Map(accounts.map((a) => [a.id, a]));
    expect(byId.get(pfPayable)).toMatchObject({ name: 'PF Payable', subtype: 'other_current_liability', systemKey: null });
    expect(byId.get(employerCost)).toMatchObject({ name: 'Employer PF & ESI Contribution', subtype: 'expense', systemKey: null });
    const again = await accountant.ok<typeof first>(accountant.post('/payroll/statutory-settings/default-accounts'));
    expect(again).toMatchObject({ pfPayableAccountId: pfPayable, esiPayableAccountId: esiPayable, ptPayableAccountId: ptPayable, employerContributionAccountId: employerCost, created: [] });
    // Nothing was switched on by creating accounts.
    expect((await admin.ok<Settings>(admin.get('/payroll/statutory-settings'))).version).toBe(0);
  });

  it('refuses incomplete, unconfirmed, wrongly-accounted and overlapping settings', async () => {
    const put = (over: Record<string, unknown>) => admin.put('/payroll/statutory-settings', settingsBody(over));
    await admin.fails(put({ pfEmployeeRate: null }), 422, 'statutory_incomplete');
    await admin.fails(put({ esiPayableAccountId: null }), 422, 'statutory_incomplete');
    await admin.fails(put({ employerContributionAccountId: null }), 422, 'statutory_incomplete');
    await admin.fails(put({ ptSlabs: [] }), 422, 'pt_slabs_required');
    // Confirmation is required whenever anything stays switched on.
    const unconfirmed = await admin.fails(put({ confirm: undefined }), 422, 'statutory_confirmation_required');
    expect(unconfirmed.message).toMatch(/checked by you or your tax adviser/);
    await admin.fails(put({ ...ALL_OFF, tdsEnabled: true }), 422, 'statutory_confirmation_required');
    // Payables must be other current liabilities; employer contributions an expense.
    await admin.fails(put({ pfPayableAccountId: rent }), 422, 'account_not_allowed');
    await admin.fails(put({ esiPayableAccountId: outputCgst }), 422, 'account_not_allowed');
    await admin.fails(put({ employerContributionAccountId: salariesPayable }), 422, 'account_not_allowed');
    await admin.fails(put({ tdsPayableAccountId: '0190a1b2-0000-7000-8000-000000000000' }), 422, 'account_unknown');
    // Slabs: per state, ascending, non-overlapping.
    const overlap = await admin.fails(put({ ptSlabs: [SLABS[0], { ...SLABS[1], minMonthlyGross: '9999.99' }] }), 422, 'pt_slabs_invalid');
    expect(overlap.details).toMatchObject({ field: 'ptSlabs.1' });
    await admin.fails(put({ ptSlabs: [SLABS[1], SLABS[0]] }), 422, 'pt_slabs_invalid');
    await admin.fails(put({ ptSlabs: [{ ...SLABS[0], maxMonthlyGross: null }, SLABS[1]] }), 422, 'pt_slabs_invalid');
    // Shape errors.
    await admin.fails(put({ pfEmployeeRate: '100.5' }), 400, 'VALIDATION_FAILED');
    await admin.fails(put({ pfWageCeiling: '0' }), 400, 'VALIDATION_FAILED');
    await admin.fails(put({ ptSlabs: [{ ...SLABS[0], stateCode: '99' }] }), 400, 'VALIDATION_FAILED');
    await admin.fails(put({ ptSlabs: [{ ...SLABS[0], specialMonth: 3 }] }), 400, 'VALIDATION_FAILED');
    await admin.fails(put({ ptSlabs: [{ ...SLABS[0], specialMonth: 13, specialAmount: '1' }] }), 400, 'VALIDATION_FAILED');
    expect((await admin.ok<Settings>(admin.get('/payroll/statutory-settings'))).version).toBe(0);
  });

  it('saves confirmed settings, recording who confirmed and when; a stale version is refused', async () => {
    const s = await admin.ok<Settings>(admin.put('/payroll/statutory-settings', settingsBody()));
    expect(s).toMatchObject({ version: 1, pfEnabled: true, pfEmployeeRate: '10', esiEnabled: true, ptEnabled: true, tdsEnabled: true, tdsPayableAccountId: systemTds, anyEnabled: true });
    expect(s.confirmedBy).toBeTruthy();
    expect(s.confirmedAt).toBeTruthy();
    expect(s.ptSlabs).toEqual([
      { stateCode: '27', minMonthlyGross: '0.00', maxMonthlyGross: '9999.99', monthlyAmount: '0.00', specialMonth: null, specialAmount: null },
      { stateCode: '27', minMonthlyGross: '10000.00', maxMonthlyGross: '19999.99', monthlyAmount: '100.00', specialMonth: null, specialAmount: null },
      { stateCode: '27', minMonthlyGross: '20000.00', maxMonthlyGross: null, monthlyAmount: '300.00', specialMonth: 2, specialAmount: '500.00' },
    ]);
    await admin.fails(admin.put('/payroll/statutory-settings', settingsBody({ version: 0 })), 409, 'CONCURRENT_UPDATE');
    const audit = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM audit_log WHERE action = 'payroll_statutory_settings.updated'`;
    expect(Number(audit[0]?.n)).toBe(1);
  });
});

describe('employee statutory details', () => {
  it('validates UAN, ESI number, monthly TDS and PF-wage flags', async () => {
    await admin.fails(admin.post('/employees', { firstName: 'Bad', uan: '12345' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', esiNumber: '123456789' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', monthlyTds: '-1' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', monthlyTds: '10.001' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', salaryComponents: [{ kind: 'deduction', name: 'Loan', amount: '1', pfWage: true }] }), 400, 'VALIDATION_FAILED');
  });
});

describe('a run with statutory deductions', () => {
  let asha: { id: string; version: number };
  let ravi: { id: string; version: number };
  let run: Run;

  beforeAll(async () => {
    asha = await admin.ok<{ id: string; version: number }>(
      admin.post('/employees', {
        firstName: 'Asha', lastName: 'Statutory', workState: '27', pfApplicable: true, uan: '100200300400', esiApplicable: true, esiNumber: '1234567890', ptApplicable: true, monthlyTds: '1500',
        salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '15000', pfWage: true }, { kind: 'earning', name: 'House rent allowance', amount: '5000' }],
      }),
      201,
    );
    ravi = await admin.ok<{ id: string; version: number }>(
      admin.post('/employees', {
        firstName: 'Ravi', lastName: 'Statutory', workState: '29', pfApplicable: true, esiApplicable: true, ptApplicable: true,
        salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '40000', pfWage: true }],
      }),
      201,
    );
  });

  it('shows the statutory details on the employee and copies PF-wage flags into the run defaults', async () => {
    const e = await admin.ok<{ statutory: Record<string, unknown>; salaryComponents: { name: string; pfWage: boolean }[] }>(admin.get(`/employees/${asha.id}`));
    expect(e.statutory).toEqual({ pfApplicable: true, uan: '100200300400', esiApplicable: true, esiNumber: '1234567890', ptApplicable: true, monthlyTds: '1500.00' });
    expect(e.salaryComponents.map((c) => [c.name, c.pfWage])).toEqual([['Basic', true], ['House rent allowance', false]]);
    const d = await admin.ok<{ employees: { id: string; components: { name: string; pfWage: boolean }[] }[]; statutory: Record<string, unknown> }>(admin.get('/payroll-runs/defaults'));
    expect(d.employees.find((x) => x.id === asha.id)?.components.map((c) => [c.name, c.pfWage])).toEqual([['Basic', true], ['House rent allowance', false]]);
    expect(d.statutory).toMatchObject({ pfEnabled: true, esiEnabled: true, ptEnabled: true, tdsEnabled: true, anyEnabled: true, settingsVersion: 1, notice: NOTICE });
  });

  it('calculates PF, ESI, professional tax and TDS on save, after the rows the user typed', async () => {
    run = await admin.ok<Run>(
      admin.post(
        '/payroll-runs',
        runBody({
          lines: [
            { employeeId: asha.id, components: [{ kind: 'earning', name: 'Basic', amount: '15000', pfWage: true }, { kind: 'earning', name: 'House rent allowance', amount: '5000' }, { kind: 'deduction', name: 'Advance recovery', amount: '700' }] },
            { employeeId: ravi.id, components: [{ kind: 'earning', name: 'Basic', amount: '40000', pfWage: true }] },
          ],
        }),
      ),
      201,
    );
    const a = lineOf(run, asha.id);
    // PF on PF wages 15000 (under the ceiling): 10% / 11%; ESI on gross 20000 (within the limit): 1% / 3.5%; PT slab 20000+ = 300; TDS as entered.
    expect(a.components.map((c) => [c.name, c.amount, c.statutoryCode])).toEqual([
      ['Basic', '15000.00', null],
      ['House rent allowance', '5000.00', null],
      ['Advance recovery', '700.00', null],
      ['Provident fund (employee share)', '1500.00', 'pf_employee'],
      ['ESI (employee share)', '200.00', 'esi_employee'],
      ['Professional tax', '300.00', 'professional_tax'],
      ['TDS on salary', '1500.00', 'tds'],
    ]);
    expect(a).toMatchObject({ grossAmount: '20000.00', deductions: '4200.00', netAmount: '15800.00', employerPf: '1650.00', employerEsi: '700.00' });
    expect(a.statutory).toMatchObject({ pfWages: '15000.00', pfWagesCounted: '15000.00', esiWages: '20000.00', warnings: [] });
    // PF wages 40000 capped at 20000; gross above the ESI limit; no PT slabs for state 29 (warning); no TDS entered.
    const r = lineOf(run, ravi.id);
    expect(statutoryRows(r)).toEqual({ pf_employee: '2000.00' });
    expect(r).toMatchObject({ grossAmount: '40000.00', deductions: '2000.00', netAmount: '38000.00', employerPf: '2200.00', employerEsi: '0.00' });
    expect(r.statutory.pfWagesCounted).toBe('20000.00');
    expect(r.statutory.esiWages).toBeNull();
    expect(r.statutory.warnings).toEqual([expect.stringMatching(/No professional tax slabs are entered for state 29/)]);
    expect(r.statutory.notes.join(' ')).toMatch(/above the ESI wage limit/);
    expect(run).toMatchObject({ grossTotal: '60000.00', deductionsTotal: '6200.00', netTotal: '53800.00', employerContributionsTotal: '4550.00' });
    expect(run.statutory).toMatchObject({ notice: NOTICE, calculated: true, anyEnabled: true, settingsVersion: 1, currentSettingsVersion: 1, upToDate: true });
    expect(run.statutory.totals).toEqual({ pfEmployee: '3500.00', pfEmployer: '3850.00', esiEmployee: '200.00', esiEmployer: '700.00', professionalTax: '300.00', tds: '1500.00', otherDeductions: '700.00', employerContributions: '4550.00' });
    expect(run.statutory.accounts.pfPayable?.id).toBe(pfPayable);
    expect(run.statutory.accounts.tdsPayable?.id).toBe(systemTds);
  });

  it('never accepts typed statutory rows, and refuses a net pay account that is also a statutory payable', async () => {
    await admin.fails(
      admin.put(`/payroll-runs/${run.id}`, { version: run.version, lines: [{ employeeId: asha.id, components: [{ kind: 'deduction', name: 'PF', amount: '1', statutoryCode: 'pf_employee' }] }] }),
      400,
      'VALIDATION_FAILED',
    );
    await admin.fails(admin.put(`/payroll-runs/${run.id}`, { version: run.version, payableAccountId: pfPayable }), 422, 'statutory_account_same_as_payable');
  });

  it('refuses a run whose statutory deductions would make net pay negative', async () => {
    const poor = await admin.ok<{ id: string }>(admin.post('/employees', { firstName: 'Low', lastName: 'Pay', monthlyTds: '5000' }), 201);
    const err = await admin.fails(admin.post('/payroll-runs', runBody({ lines: [{ employeeId: poor.id, components: [{ kind: 'earning', name: 'Basic', amount: '100' }] }] })), 422, 'net_pay_negative');
    expect(err.message).toMatch(/calculated from the statutory settings/);
  });

  it('recalculates only the statutory rows after employee details change (also on every save of the draft)', async () => {
    let a = await admin.ok<{ version: number }>(admin.get(`/employees/${asha.id}`));
    a = await admin.ok<{ version: number }>(admin.put(`/employees/${asha.id}`, { version: a.version, monthlyTds: '2000' }));
    expect(statutoryRows(lineOf(await admin.ok<Run>(admin.get(`/payroll-runs/${run.id}`)), asha.id)).tds).toBe('1500.00');
    run = await admin.ok<Run>(admin.post(`/payroll-runs/${run.id}/recalculate`, { version: run.version }));
    const l = lineOf(run, asha.id);
    expect(statutoryRows(l)).toEqual({ pf_employee: '1500.00', esi_employee: '200.00', professional_tax: '300.00', tds: '2000.00' });
    expect(l.components.filter((c) => !c.statutoryCode).map((c) => [c.name, c.amount, c.position])).toEqual([['Basic', '15000.00', 0], ['House rent allowance', '5000.00', 1], ['Advance recovery', '700.00', 2]]);
    expect(run).toMatchObject({ deductionsTotal: '6700.00', netTotal: '53300.00' });
    await admin.fails(admin.post(`/payroll-runs/${run.id}/recalculate`, { version: run.version - 1 }), 409, 'CONCURRENT_UPDATE');
    // A header-only save recalculates too (TDS back to 1500 on the employee).
    await admin.ok(admin.put(`/employees/${asha.id}`, { version: a.version, monthlyTds: '1500' }));
    run = await admin.ok<Run>(admin.put(`/payroll-runs/${run.id}`, { version: run.version, notes: 'November' }));
    expect(statutoryRows(lineOf(run, asha.id)).tds).toBe('1500.00');
    expect(run).toMatchObject({ deductionsTotal: '6200.00', netTotal: '53800.00' });
  });

  it('uses the special professional tax amount when the period ends in the special month', async () => {
    const feb = await admin.ok<Run>(
      admin.post('/payroll-runs', runBody({ periodStart: '2027-02-01', periodEnd: '2027-02-28', payDate: '2027-02-28', lines: [{ employeeId: asha.id, components: [{ kind: 'earning', name: 'Basic', amount: '20000' }] }] })),
      201,
    );
    expect(statutoryRows(lineOf(feb, asha.id)).professional_tax).toBe('500.00');
    // No earning counts toward PF wages here: no PF, and a warning says why.
    expect(statutoryRows(lineOf(feb, asha.id)).pf_employee).toBeUndefined();
    expect(lineOf(feb, asha.id).statutory.warnings.join(' ')).toMatch(/Counts toward PF wages/);
    await admin.ok(admin.delete(`/payroll-runs/${feb.id}`), 204);
  });

  it('refuses approval (409) when the settings changed after the run was calculated, until it is recalculated', async () => {
    const s = await admin.ok<Settings>(admin.put('/payroll/statutory-settings', settingsBody({ version: 1, ptSlabs: SLABS.map((x, i) => (i === 2 ? { ...x, monthlyAmount: '250' } : x)) })));
    expect(s.version).toBe(2);
    const stale = await admin.ok<Run>(admin.get(`/payroll-runs/${run.id}`));
    expect(stale.statutory).toMatchObject({ settingsVersion: 1, currentSettingsVersion: 2, upToDate: false });
    const err = await admin.fails(admin.post(`/payroll-runs/${run.id}/approve`, { version: stale.version }), 409, 'statutory_settings_changed');
    expect(err.message).toMatch(/Recalculate/);
    expect(await journalsOf('payroll_run', run.id)).toHaveLength(0);
    run = await admin.ok<Run>(admin.post(`/payroll-runs/${run.id}/recalculate`, { version: stale.version }));
    expect(run.statutory).toMatchObject({ settingsVersion: 2, upToDate: true });
    expect(statutoryRows(lineOf(run, asha.id)).professional_tax).toBe('250.00');
    expect(run).toMatchObject({ deductionsTotal: '6150.00', netTotal: '53850.00', employerContributionsTotal: '4550.00' });
  });

  it('approves into one balanced journal: Dr salaries + employer cost / Cr net pay, PF, ESI, PT, TDS and other deductions', async () => {
    run = await accountant.ok<Run>(accountant.post(`/payroll-runs/${run.id}/approve`, { version: run.version }));
    expect(run.status).toBe('approved');
    const journals = await journalsOf('payroll_run', run.id);
    expect(journals).toHaveLength(1);
    const j = journals[0] as Journal;
    expect(posted(j)).toEqual(
      [
        ['Salaries and Employee Wages', '60000.00', '0.00'],
        ['Employer PF & ESI Contribution', '4550.00', '0.00'],
        ['Salaries Payable', '0.00', '53850.00'],
        ['PF Payable', '0.00', '7350.00'], // 1500 + 2000 employee, 1650 + 2200 employer
        ['ESI Payable', '0.00', '900.00'], // 200 employee + 700 employer
        ['Professional Tax Payable', '0.00', '250.00'],
        ['TDS Payable', '0.00', '1500.00'],
        ['Payroll Deductions Payable', '0.00', '700.00'], // the typed deduction only
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    const debit = j.lines.reduce((a, l) => a + cents(l.debit), 0n);
    const credit = j.lines.reduce((a, l) => a + cents(l.credit), 0n);
    expect(debit).toBe(credit);
    expect(debit).toBe(6455000n);
  });

  it('summarises the statutory deductions of the period per employee, with a CSV export', async () => {
    const s = await admin.ok<{
      notice: string;
      runs: { payrollNumber: string }[];
      employees: { employee: { id: string; uan: string | null; esiNumber: string | null }; pfWages: string; pfEmployee: string; pfEmployer: string; esiEmployee: string; esiEmployer: string; professionalTax: string; tds: string; total: string }[];
      totals: Record<string, string>;
    }>(admin.get('/payroll/statutory-summary?from=2026-11-01&to=2026-11-30'));
    expect(s.notice).toBe(NOTICE);
    expect(s.runs.map((r) => r.payrollNumber)).toEqual([run.payrollNumber]);
    const a = s.employees.find((e) => e.employee.id === asha.id);
    expect(a).toMatchObject({ employee: { uan: '100200300400', esiNumber: '1234567890' }, pfWages: '15000.00', pfEmployee: '1500.00', pfEmployer: '1650.00', esiEmployee: '200.00', esiEmployer: '700.00', professionalTax: '250.00', tds: '1500.00', total: '5800.00' });
    expect(s.employees.find((e) => e.employee.id === ravi.id)).toMatchObject({ pfWages: '20000.00', pfEmployee: '2000.00', pfEmployer: '2200.00', esiEmployee: '0.00', total: '4200.00' });
    expect(s.totals).toMatchObject({ pfWages: '35000.00', pfEmployee: '3500.00', pfEmployer: '3850.00', esiEmployee: '200.00', esiEmployer: '700.00', professionalTax: '250.00', tds: '1500.00', total: '10000.00' });
    const csv = await admin.client.get('/api/v1/payroll/statutory-summary/export?from=2026-11-01&to=2026-11-30');
    expect(csv.status).toBe(200);
    expect(String(csv.headers['content-type'])).toContain('text/csv');
    const rows = csv.text.split('\r\n');
    expect(rows[0]).toBe('employeeNumber,name,uan,esiNumber,runs,pfWages,pfEmployee,pfEmployer,esiWages,esiEmployee,esiEmployer,professionalTax,tds,total');
    expect(csv.text).toContain('Asha Statutory,100200300400,1234567890,1,15000.00,1500.00,1650.00,20000.00,200.00,700.00,250.00,1500.00,5800.00');
    expect(rows.find((r) => r.startsWith('TOTAL,'))).toContain('10000.00');
    expect(csv.text).toContain('Not verified as statutorily compliant');
    await admin.fails(admin.get('/payroll/statutory-summary?from=2026-12-01&to=2026-11-01'), 422, 'invalid_period');
  });

  it('voids by reversing the whole posting: every statutory account is back to zero', async () => {
    run = await admin.ok<Run>(admin.post(`/payroll-runs/${run.id}/void`, { version: run.version, reason: 'Statutory test' }));
    expect(run.status).toBe('void');
    const journals = await journalsOf('payroll_run', run.id);
    const reversal = journals.find((j) => j.reversalOfId) as Journal;
    expect(reversal).toBeDefined();
    expect(posted(reversal).find((l) => l[0] === 'PF Payable')).toEqual(['PF Payable', '7350.00', '0.00']);
    const balances = await db.$queryRaw<{ net: string }[]>`
      SELECT coalesce(sum(debit - credit), 0)::text AS net FROM journal_lines
       WHERE account_id IN (${salaries}::uuid, ${employerCost}::uuid, ${salariesPayable}::uuid, ${pfPayable}::uuid, ${esiPayable}::uuid, ${ptPayable}::uuid, ${systemTds}::uuid, ${deductionsPayable}::uuid)
       GROUP BY account_id`;
    for (const b of balances) expect(Number(b.net)).toBe(0);
    // A void run leaves the summary.
    const s = await admin.ok<{ runs: unknown[]; employees: unknown[] }>(admin.get('/payroll/statutory-summary?from=2026-11-01&to=2026-11-30'));
    expect(s.runs).toEqual([]);
    expect(s.employees).toEqual([]);
  });
});

describe('with everything switched off', () => {
  it('saves without confirmation, clears the confirmation, and a run is exactly the manual flow', async () => {
    const cur = await admin.ok<Settings>(admin.get('/payroll/statutory-settings'));
    const off = await admin.ok<Settings>(admin.put('/payroll/statutory-settings', settingsBody({ version: cur.version, ...ALL_OFF })));
    expect(off).toMatchObject({ anyEnabled: false, confirmedBy: null, confirmedAt: null, pfEmployeeRate: '10' });
    const e = await admin.ok<{ id: string }>(admin.post('/employees', { firstName: 'Manual', lastName: 'Only', workState: '27', pfApplicable: true, esiApplicable: true, ptApplicable: true, monthlyTds: '900' }), 201);
    const r = await admin.ok<Run>(
      admin.post(
        '/payroll-runs',
        runBody({
          periodStart: '2026-12-01', periodEnd: '2026-12-31', payDate: '2026-12-31',
          lines: [{ employeeId: e.id, components: [{ kind: 'earning', name: 'Basic', amount: '30000', pfWage: true }, { kind: 'deduction', name: 'Income tax withheld (entered manually)', amount: '1800' }] }],
        }),
      ),
      201,
    );
    expect(r).toMatchObject({ grossTotal: '30000.00', deductionsTotal: '1800.00', netTotal: '28200.00', employerContributionsTotal: '0.00' });
    expect(r.lines[0]?.components.every((c) => c.statutoryCode === null)).toBe(true);
    expect(r.lines[0]).toMatchObject({ employerPf: '0.00', employerEsi: '0.00' });
    expect(r.statutory).toMatchObject({ anyEnabled: false, upToDate: true });
    const approved = await admin.ok<Run>(admin.post(`/payroll-runs/${r.id}/approve`, { version: r.version }));
    const j = (await journalsOf('payroll_run', approved.id))[0] as Journal;
    expect(posted(j)).toEqual([
      ['Payroll Deductions Payable', '0.00', '1800.00'],
      ['Salaries and Employee Wages', '30000.00', '0.00'],
      ['Salaries Payable', '0.00', '28200.00'],
    ]);
  });

  it('still refuses to approve a draft calculated while something was switched on', async () => {
    const cur = await admin.ok<Settings>(admin.get('/payroll/statutory-settings'));
    await admin.ok(admin.put('/payroll/statutory-settings', settingsBody({ version: cur.version, ...ALL_OFF, tdsEnabled: true, confirm: true })));
    const e = await admin.ok<{ id: string }>(admin.post('/employees', { firstName: 'Tds', lastName: 'Only', monthlyTds: '100' }), 201);
    const r = await admin.ok<Run>(admin.post('/payroll-runs', runBody({ periodStart: '2027-01-01', periodEnd: '2027-01-31', payDate: '2027-01-31', deductionsAccountId: null, lines: [{ employeeId: e.id, components: [{ kind: 'earning', name: 'Basic', amount: '1000' }] }] })), 201);
    // Only statutory deductions: no deductions account is needed for them.
    expect(statutoryRows(lineOf(r, e.id))).toEqual({ tds: '100.00' });
    const now = await admin.ok<Settings>(admin.get('/payroll/statutory-settings'));
    await admin.ok(admin.put('/payroll/statutory-settings', settingsBody({ version: now.version, ...ALL_OFF })));
    await admin.fails(admin.post(`/payroll-runs/${r.id}/approve`, { version: r.version }), 409, 'statutory_settings_changed');
    const again = await admin.ok<Run>(admin.post(`/payroll-runs/${r.id}/recalculate`, { version: r.version }));
    expect(statutoryRows(lineOf(again, e.id))).toEqual({});
    expect(again.statutory.upToDate).toBe(true);
    await admin.ok(admin.delete(`/payroll-runs/${r.id}`), 204);
  });
});

describe('permissions and isolation', () => {
  it('gives staff and viewers no access to statutory settings, summaries or recalculation', async () => {
    const r = (await admin.ok<Run[]>(admin.get('/payroll-runs')))[0] as Run;
    for (const user of [staff, viewer]) {
      await user.fails(user.get('/payroll/statutory-settings'), 403, 'FORBIDDEN');
      await user.fails(user.put('/payroll/statutory-settings', settingsBody({ version: 1 })), 403, 'FORBIDDEN');
      await user.fails(user.post('/payroll/statutory-settings/default-accounts'), 403, 'FORBIDDEN');
      await user.fails(user.get('/payroll/statutory-summary?from=2026-11-01&to=2026-11-30'), 403, 'FORBIDDEN');
      await user.fails(user.get('/payroll/statutory-summary/export?from=2026-11-01&to=2026-11-30'), 403, 'FORBIDDEN');
      await user.fails(user.post(`/payroll-runs/${r.id}/recalculate`, { version: r.version }), 403, 'FORBIDDEN');
    }
  });

  it('keeps each organisation to its own settings, runs and summary', async () => {
    const r = (await admin.ok<Run[]>(admin.get('/payroll-runs')))[0] as Run;
    await beta.fails(beta.post(`/payroll-runs/${r.id}/recalculate`, { version: r.version }), 404);
    const mine = await beta.ok<Settings>(beta.get('/payroll/statutory-settings'));
    expect(mine).toMatchObject({ version: 0, pfEnabled: false, ptSlabs: [] });
    expect(mine.accountOptions.liability.map((a) => a.id)).not.toContain(pfPayable);
    // Organisation A's accounts cannot be used in organisation B's settings.
    await beta.fails(beta.put('/payroll/statutory-settings', settingsBody()), 422, 'account_unknown');
    const s = await beta.ok<{ employees: unknown[] }>(beta.get('/payroll/statutory-summary?from=2026-01-01&to=2027-12-31'));
    expect(s.employees).toEqual([]);
  });
});
