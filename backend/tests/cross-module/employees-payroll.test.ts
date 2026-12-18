/**
 * Employees and MANUAL payroll (Module 11) across modules: employee records
 * with an encrypted salary account → payroll run drafted from typed figures →
 * approval posting one journal → payment posting → void reversing both, with
 * the overlap, active-employee, account-type, lock-date, idempotency, tenant
 * isolation and permission rules. Nothing statutory is calculated anywhere.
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
let pettyCash: string;
let salariesPayable: string;
let deductionsPayable: string;
let outputCgst: string;
let reimbursements: string;

interface Employee {
  id: string;
  employeeNumber: string;
  displayName: string;
  status: string;
  version: number;
  pan: string | null;
  bankAccount: { accountHolderName: string | null; ifsc: string | null; accountNumberLast4: string | null; accountNumberMasked: string | null } | null;
  salaryComponents: { kind: string; name: string; amount: string; position: number }[];
  standingPay: { gross: string; deductions: string; net: string };
  usage: { payrollRuns: number; projects: number; timeEntries: number };
}
interface Run {
  id: string;
  payrollNumber: string;
  status: string;
  version: number;
  employeeCount: number;
  grossTotal: string;
  deductionsTotal: string;
  netTotal: string;
  paymentDate: string | null;
  paidThroughAccount: { id: string } | null;
  lines: { lineNumber: number; employee: { id: string; displayName: string }; grossAmount: string; deductions: string; netAmount: string; components: { kind: string; name: string; amount: string }[] }[];
  journals: { approval: { id: string; entryNumber: string } | null; payment: { id: string; entryNumber: string } | null };
}
interface Journal {
  id: string;
  date: string;
  reversalOfId: string | null;
  source: { module: string; type: string; id: string | null };
  lines: { account: { id: string; name: string }; debit: string; credit: string }[];
}

const ACCOUNT_NUMBER = '123456789012';

async function journalsOf(sourceType: string, sourceId: string): Promise<Journal[]> {
  return admin.ok<Journal[]>(admin.get(`/journals?sourceType=${sourceType}&sourceId=${sourceId}`));
}
const lineView = (j: Journal) => j.lines.map((l) => [l.account.name, l.debit, l.credit]);

async function newEmployee(b: Books, body: Record<string, unknown>): Promise<Employee> {
  return b.ok<Employee>(b.post('/employees', body), 201);
}

const pay = (basic: string, hra: string, tds: string) => [
  { kind: 'earning', name: 'Basic', amount: basic },
  { kind: 'earning', name: 'House rent allowance', amount: hra },
  { kind: 'deduction', name: 'Income tax withheld (entered manually)', amount: tds },
];

function runBody(over: Record<string, unknown> & { lines: unknown[] }) {
  return {
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    payDate: '2026-11-30',
    expenseAccountId: salaries,
    payableAccountId: salariesPayable,
    deductionsAccountId: deductionsPayable,
    ...over,
  };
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
  pettyCash = await admin.accountId('petty_cash');
  outputCgst = await admin.accountId('output_cgst');
  reimbursements = await admin.accountId('employee_reimbursements');
});

afterAll(async () => {
  await rt.close();
});

describe('payroll defaults never invent accounts', () => {
  it('suggests the salary expense account but no payable account until the chart has one', async () => {
    const d = await admin.ok<{ suggested: { expenseAccountId: string | null; payableAccountId: string | null; deductionsAccountId: string | null }; accounts: { liability: { id: string; name: string }[]; payment: { id: string }[] } }>(
      admin.get('/payroll-runs/defaults'),
    );
    expect(d.suggested).toEqual({ expenseAccountId: salaries, payableAccountId: null, deductionsAccountId: null });
    // GST and expense-reimbursement liabilities are never offered for payroll.
    expect(d.accounts.liability.map((a) => a.id)).not.toContain(outputCgst);
    expect(d.accounts.liability.map((a) => a.id)).not.toContain(reimbursements);
    expect(d.accounts.payment.map((a) => a.id)).toContain(pettyCash);
  });

  it('suggests liability accounts the organisation created, by name', async () => {
    salariesPayable = (await admin.ok<{ id: string }>(admin.post('/accounts', { name: 'Salaries Payable', subtype: 'other_current_liability' }), 201)).id;
    deductionsPayable = (await admin.ok<{ id: string }>(admin.post('/accounts', { name: 'Payroll Deductions Payable', subtype: 'other_current_liability' }), 201)).id;
    const d = await admin.ok<{ suggested: Record<string, string | null> }>(admin.get('/payroll-runs/defaults'));
    expect(d.suggested).toEqual({ expenseAccountId: salaries, payableAccountId: salariesPayable, deductionsAccountId: deductionsPayable });
  });
});

describe('employees', () => {
  let asha: Employee;

  it('numbers a new employee from the EMP series, encrypts the salary account and returns only its last four digits', async () => {
    asha = await newEmployee(admin, {
      firstName: 'Asha', lastName: 'Patil', email: 'asha@example.test', department: 'Accounts', designation: 'Accountant', dateOfJoining: '2026-04-01',
      pan: 'abcpk1234f', workState: '27',
      bankAccount: { accountHolderName: 'Asha Patil', bankName: 'Test Bank', ifsc: 'test0001234', accountNumber: ACCOUNT_NUMBER },
      salaryComponents: pay('30000', '12000', '1800'),
    });
    expect(asha.employeeNumber).toMatch(/^EMP-/);
    expect(asha).toMatchObject({ displayName: 'Asha Patil', status: 'active', pan: 'ABCPK1234F', standingPay: { gross: '42000.00', deductions: '1800.00', net: '40200.00' } });
    expect(asha.bankAccount).toMatchObject({ ifsc: 'TEST0001234', accountNumberLast4: '9012', accountNumberMasked: 'XXXXXX9012' });
    expect(asha.usage).toEqual({ payrollRuns: 0, projects: 0, timeEntries: 0 });
    for (const body of [asha, await admin.ok(admin.get(`/employees/${asha.id}`)), await admin.ok(admin.get('/employees?search=Patil'))]) {
      expect(JSON.stringify(body)).not.toContain(ACCOUNT_NUMBER);
    }
    const raw = await db.$queryRaw<{ enc: string; last4: string }[]>`SELECT account_number_encrypted AS enc, account_number_last4 AS last4 FROM employees WHERE id = ${asha.id}::uuid`;
    expect(raw[0]?.enc).toMatch(/^enc:v1:/);
    expect(raw[0]?.enc).not.toContain(ACCOUNT_NUMBER);
    expect(raw[0]?.last4).toBe('9012');
    // No bank number in the audit log either.
    const audit = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM audit_log WHERE entity_id = ${asha.id} AND (coalesce(metadata::text, '') LIKE ${`%${ACCOUNT_NUMBER}%`} OR coalesce(changes::text, '') LIKE ${`%${ACCOUNT_NUMBER}%`})`;
    expect(Number(audit[0]?.n)).toBe(0);
  });

  it('validates PAN, IFSC, account number and dates', async () => {
    await admin.fails(admin.post('/employees', { firstName: 'Bad', pan: 'ABCDE12345' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', pan: 'ABCDK1234F' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', bankAccount: { accountHolderName: 'B', bankName: 'B', ifsc: 'TEST1234567', accountNumber: '12345678' } }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', bankAccount: { accountHolderName: 'B', bankName: 'B', ifsc: 'TEST0001234', accountNumber: '12AB' } }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', bankAccount: { accountHolderName: 'B', bankName: 'B', ifsc: 'TEST0001234' } }), 422, 'bank_account_number_required');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', dateOfJoining: '2026-05-01', dateOfExit: '2026-04-30' }), 422, 'invalid_exit_date');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '100.123' }] }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Bad', salaryComponents: [{ kind: 'earning', name: 'x'.repeat(61), amount: '1' }] }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/employees', { firstName: 'Dup', employeeNumber: asha.employeeNumber }), 409, 'DUPLICATE_RECORD');
  });

  it('keeps the stored account number unless a new one is sent, and replaces standing pay when sent', async () => {
    const before = await db.$queryRaw<{ enc: string }[]>`SELECT account_number_encrypted AS enc FROM employees WHERE id = ${asha.id}::uuid`;
    asha = await admin.ok<Employee>(admin.put(`/employees/${asha.id}`, { version: asha.version, designation: 'Senior Accountant', bankAccount: { accountHolderName: 'Asha P', bankName: 'Test Bank', ifsc: 'TEST0001234' } }));
    expect(asha.bankAccount).toMatchObject({ accountHolderName: 'Asha P', accountNumberLast4: '9012' });
    const kept = await db.$queryRaw<{ enc: string }[]>`SELECT account_number_encrypted AS enc FROM employees WHERE id = ${asha.id}::uuid`;
    expect(kept[0]?.enc).toBe(before[0]?.enc);

    asha = await admin.ok<Employee>(admin.put(`/employees/${asha.id}`, { version: asha.version, bankAccount: { accountHolderName: 'Asha Patil', bankName: 'Test Bank', ifsc: 'TEST0001234', accountNumber: '9988776655' }, salaryComponents: pay('50000', '0', '5000') }));
    expect(asha.bankAccount?.accountNumberLast4).toBe('6655');
    expect(asha.salaryComponents.map((c) => [c.kind, c.name, c.amount])).toEqual([['earning', 'Basic', '50000.00'], ['earning', 'House rent allowance', '0.00'], ['deduction', 'Income tax withheld (entered manually)', '5000.00']]);
    // Stale version
    await admin.fails(admin.put(`/employees/${asha.id}`, { version: asha.version - 1, notes: 'stale' }), 409, 'CONCURRENT_UPDATE');
  });

  it('deletes an unused employee, and exports the directory without PAN or bank details', async () => {
    const temp = await newEmployee(admin, { firstName: 'Temp', lastName: 'Worker', pan: 'ABCPT1234Z' });
    const csv = await admin.client.get('/api/v1/employees/export');
    expect(csv.status).toBe(200);
    expect(String(csv.headers['content-type'])).toContain('text/csv');
    const text = csv.text;
    expect(text.split('\r\n')[0]).toBe('employeeNumber,name,department,designation,email,phone,dateOfJoining,status');
    expect(text).toContain('Asha Patil');
    expect(text).toContain('Temp Worker');
    expect(text).not.toContain('ABCPK1234F');
    expect(text).not.toContain('ABCPT1234Z');
    expect(text).not.toContain('6655');
    await admin.ok(admin.delete(`/employees/${temp.id}`), 204);
    await admin.fails(admin.get(`/employees/${temp.id}`), 404);
  });
});

describe('payroll runs', () => {
  let asha: Employee;
  let ravi: Employee;
  let run: Run;

  beforeAll(async () => {
    asha = (await admin.ok<Employee[]>(admin.get('/employees?search=Asha')))[0] as Employee;
    ravi = await newEmployee(admin, { firstName: 'Ravi', lastName: 'Kumar', department: 'Sales', salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '25000.50' }] });
  });

  it('drafts a run from typed figures; the server only sums them', async () => {
    run = await admin.ok<Run>(
      admin.post('/payroll-runs', runBody({ notes: 'November', lines: [{ employeeId: asha.id, components: pay('50000', '0', '5000') }, { employeeId: ravi.id, components: [{ kind: 'earning', name: 'Basic', amount: '25000.50' }] }] })),
      201,
    );
    expect(run.payrollNumber).toMatch(/^PAY-/);
    expect(run).toMatchObject({ status: 'draft', employeeCount: 2, grossTotal: '75000.50', deductionsTotal: '5000.00', netTotal: '70000.50', journals: { approval: null, payment: null } });
    expect(run.lines.map((l) => [l.employee.displayName, l.grossAmount, l.deductions, l.netAmount])).toEqual([['Asha Patil', '50000.00', '5000.00', '45000.00'], ['Ravi Kumar', '25000.50', '0.00', '25000.50']]);
    expect(await journalsOf('payroll_run', run.id)).toHaveLength(0);
    const list = await admin.client.get('/api/v1/payroll-runs?status=draft');
    expect((list.body as { meta: { totals: { gross: string } } }).meta.totals.gross).toBe('75000.50');
  });

  it('refuses inconsistent runs', async () => {
    const one = (components: unknown[]) => [{ employeeId: ravi.id, components }];
    const earning = [{ kind: 'earning', name: 'Basic', amount: '100' }];
    const base = { periodStart: '2027-01-01', periodEnd: '2027-01-31', payDate: '2027-01-31' };
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, periodEnd: '2026-12-31', lines: one(earning) })), 422, 'invalid_period');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, expenseAccountId: pettyCash, lines: one(earning) })), 422, 'account_not_allowed');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, payableAccountId: rent, lines: one(earning) })), 422, 'account_not_allowed');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, payableAccountId: outputCgst, lines: one(earning) })), 422, 'account_not_allowed');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, deductionsAccountId: reimbursements, lines: one(earning) })), 422, 'account_not_allowed');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, deductionsAccountId: salariesPayable, lines: one(earning) })), 422, 'deductions_account_same_as_payable');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, deductionsAccountId: null, lines: one([...earning, { kind: 'deduction', name: 'Advance recovery', amount: '10' }]) })), 422, 'deductions_account_required');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, lines: one([...earning, { kind: 'deduction', name: 'Advance recovery', amount: '100.01' }]) })), 422, 'net_pay_negative');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, lines: [...one(earning), ...one(earning)] })), 422, 'duplicate_employee');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, lines: [] })), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, lines: one([{ kind: 'earning', name: 'Basic', amount: '-1' }]) })), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, lines: one([{ kind: 'earning', name: 'Basic', amount: '1.005' }]) })), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/payroll-runs', runBody({ ...base, lines: [{ employeeId: '0190a1b2-0000-7000-8000-000000000000', components: earning }] })), 422, 'employee_unknown');
  });

  it('refuses an employee on two runs whose periods overlap', async () => {
    const err = await admin.fails(admin.post('/payroll-runs', runBody({ periodStart: '2026-11-15', periodEnd: '2026-12-14', payDate: '2026-12-14', lines: [{ employeeId: ravi.id, components: [{ kind: 'earning', name: 'Basic', amount: '1' }] }] })), 422, 'payroll_period_overlap');
    expect(err.message).toContain(run.payrollNumber);
    // The next month is fine.
    const dec = await admin.ok<Run>(admin.post('/payroll-runs', runBody({ periodStart: '2026-12-01', periodEnd: '2026-12-31', payDate: '2026-12-31', lines: [{ employeeId: ravi.id, components: [{ kind: 'earning', name: 'Basic', amount: '1' }] }] })), 201);
    await admin.ok(admin.delete(`/payroll-runs/${dec.id}`), 204);
  });

  it('approves once, even when the request is sent twice at the same time, posting Dr expense / Cr net pay / Cr deductions', async () => {
    const [a, b] = await Promise.all([admin.post(`/payroll-runs/${run.id}/approve`, { version: run.version }), admin.post(`/payroll-runs/${run.id}/approve`, { version: run.version })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    run = await admin.ok<Run>(admin.get(`/payroll-runs/${run.id}`));
    expect(run.status).toBe('approved');
    const journals = await journalsOf('payroll_run', run.id);
    expect(journals).toHaveLength(1);
    const j = journals[0] as Journal;
    expect(j.date).toBe('2026-11-30');
    expect(j.source).toMatchObject({ module: 'employees', type: 'payroll_run', id: run.id });
    expect(lineView(j)).toEqual(
      expect.arrayContaining([
        ['Salaries and Employee Wages', '75000.50', '0.00'],
        ['Salaries Payable', '0.00', '70000.50'],
        ['Payroll Deductions Payable', '0.00', '5000.00'],
      ]),
    );
    expect(j.lines).toHaveLength(3);
    expect(run.journals.approval?.id).toBe(j.id);
    // Approved runs are not edited or deleted.
    await admin.fails(admin.put(`/payroll-runs/${run.id}`, { version: run.version, notes: 'x' }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.delete(`/payroll-runs/${run.id}`), 409, 'INVALID_STATE_TRANSITION');
    // The employee is now in use: delete is refused, deactivation suggested.
    const refused = await admin.fails(admin.delete(`/employees/${asha.id}`), 409, 'employee_in_use');
    expect(refused.message).toMatch(/Deactivate/);
    expect((await admin.ok<Employee>(admin.get(`/employees/${asha.id}`))).usage.payrollRuns).toBe(1);
  });

  it('records the payment: Dr net pay payable / Cr the bank or cash account, once', async () => {
    await admin.fails(admin.post(`/payroll-runs/${run.id}/pay`, { version: run.version, paymentDate: '2026-11-29', paidThroughAccountId: pettyCash }), 422, 'invalid_date');
    await admin.fails(admin.post(`/payroll-runs/${run.id}/pay`, { version: run.version, paymentDate: '2026-12-01', paidThroughAccountId: salaries }), 422, 'account_not_allowed');
    run = await admin.ok<Run>(admin.post(`/payroll-runs/${run.id}/pay`, { version: run.version, paymentDate: '2026-12-01', paidThroughAccountId: pettyCash, reference: 'NEFT-NOV' }));
    expect(run).toMatchObject({ status: 'paid', paymentDate: '2026-12-01', paidThroughAccount: { id: pettyCash } });
    const journals = await journalsOf('payroll_payment', run.id);
    expect(journals).toHaveLength(1);
    expect(lineView(journals[0] as Journal)).toEqual(expect.arrayContaining([['Salaries Payable', '70000.50', '0.00'], ['Petty Cash', '0.00', '70000.50']]));
    await admin.fails(admin.post(`/payroll-runs/${run.id}/pay`, { version: run.version, paymentDate: '2026-12-01', paidThroughAccountId: pettyCash }), 422, 'already_paid');

    const history = await admin.ok<{ payrollNumber: string; status: string; netAmount: string }[]>(admin.get(`/employees/${asha.id}/payroll-history`));
    expect(history).toEqual([expect.objectContaining({ payrollNumber: run.payrollNumber, status: 'paid', netAmount: '45000.00' })]);
  });

  it('voids a paid run by reversing the payment and the approval postings', async () => {
    run = await admin.ok<Run>(admin.post(`/payroll-runs/${run.id}/void`, { version: run.version, reason: 'Entered against the wrong month' }));
    expect(run.status).toBe('void');
    expect(run.journals).toEqual({ approval: null, payment: null });
    const approval = await journalsOf('payroll_run', run.id);
    const payment = await journalsOf('payroll_payment', run.id);
    expect(approval.filter((j) => j.reversalOfId)).toHaveLength(1);
    expect(payment.filter((j) => j.reversalOfId)).toHaveLength(1);
    expect(lineView(approval.find((j) => j.reversalOfId) as Journal)).toEqual(expect.arrayContaining([['Salaries and Employee Wages', '0.00', '75000.50'], ['Salaries Payable', '70000.50', '0.00']]));
    // Every account is back to zero.
    const balances = await db.$queryRaw<{ account_id: string; net: string }[]>`
      SELECT account_id, sum(debit - credit)::text AS net FROM journal_lines WHERE account_id IN (${salaries}::uuid, ${salariesPayable}::uuid, ${deductionsPayable}::uuid, ${pettyCash}::uuid) GROUP BY account_id`;
    for (const b of balances) expect(Number(b.net)).toBe(0);
    await admin.fails(admin.post(`/payroll-runs/${run.id}/void`, { version: run.version, reason: 'again' }), 409, 'INVALID_STATE_TRANSITION');
    // A void run no longer blocks the period.
    const again = await admin.ok<Run>(admin.post('/payroll-runs', runBody({ lines: [{ employeeId: ravi.id, components: [{ kind: 'earning', name: 'Basic', amount: '25000.50' }] }] })), 201);
    await admin.ok(admin.delete(`/payroll-runs/${again.id}`), 204);
  });

  it('refuses inactive employees at create and at approval', async () => {
    const draft = await admin.ok<Run>(admin.post('/payroll-runs', runBody({ periodStart: '2027-02-01', periodEnd: '2027-02-28', payDate: '2027-02-28', lines: [{ employeeId: ravi.id, components: [{ kind: 'earning', name: 'Basic', amount: '100' }] }] })), 201);
    let r = await admin.ok<Employee>(admin.get(`/employees/${ravi.id}`));
    r = await admin.ok<Employee>(admin.post(`/employees/${ravi.id}/deactivate`, { version: r.version }));
    expect(r.status).toBe('inactive');
    await admin.fails(admin.post(`/payroll-runs/${draft.id}/approve`, { version: draft.version }), 422, 'employee_inactive');
    await admin.fails(admin.post('/payroll-runs', runBody({ periodStart: '2027-03-01', periodEnd: '2027-03-31', payDate: '2027-03-31', lines: [{ employeeId: ravi.id, components: [{ kind: 'earning', name: 'Basic', amount: '100' }] }] })), 422, 'employee_inactive');
    r = await admin.ok<Employee>(admin.post(`/employees/${ravi.id}/activate`, { version: r.version }));
    expect(r.status).toBe('active');
    await admin.ok(admin.delete(`/payroll-runs/${draft.id}`), 204);
  });

  it('refuses to approve into a locked period', async () => {
    const draft = await admin.ok<Run>(admin.post('/payroll-runs', runBody({ periodStart: '2026-10-01', periodEnd: '2026-10-31', payDate: '2026-10-31', lines: [{ employeeId: ravi.id, components: [{ kind: 'earning', name: 'Basic', amount: '100' }] }] })), 201);
    await admin.ok(admin.put('/settings/lock-date', { lockDate: '2026-10-31', reason: 'October closed' }));
    try {
      await admin.fails(admin.post(`/payroll-runs/${draft.id}/approve`, { version: draft.version }), 422, 'period_locked');
      expect((await admin.ok<Run>(admin.get(`/payroll-runs/${draft.id}`))).status).toBe('draft');
    } finally {
      await admin.ok(admin.put('/settings/lock-date', { lockDate: null, reason: 'reopen for test' }));
    }
    await admin.ok(admin.delete(`/payroll-runs/${draft.id}`), 204);
  });

  it('lets the accountant run payroll end to end', async () => {
    const r = await accountant.ok<Run>(accountant.post('/payroll-runs', runBody({ periodStart: '2027-04-01', periodEnd: '2027-04-30', payDate: '2027-04-30', lines: [{ employeeId: ravi.id, components: [{ kind: 'earning', name: 'Basic', amount: '100' }] }] })), 201);
    const approved = await accountant.ok<Run>(accountant.post(`/payroll-runs/${r.id}/approve`, { version: r.version }));
    expect(approved.status).toBe('approved');
    const voided = await accountant.ok<Run>(accountant.post(`/payroll-runs/${r.id}/void`, { version: approved.version, reason: 'Test run' }));
    expect(voided.status).toBe('void');
  });
});

describe('isolation and permissions', () => {
  it('keeps each organisation to its own employees and payroll runs', async () => {
    const e = (await admin.ok<Employee[]>(admin.get('/employees?search=Asha')))[0] as Employee;
    const r = (await admin.ok<Run[]>(admin.get('/payroll-runs')))[0] as Run;
    await beta.fails(beta.get(`/employees/${e.id}`), 404);
    await beta.fails(beta.put(`/employees/${e.id}`, { version: e.version, notes: 'x' }), 404);
    await beta.fails(beta.delete(`/employees/${e.id}`), 404);
    await beta.fails(beta.get(`/employees/${e.id}/payroll-history`), 404);
    await beta.fails(beta.get(`/payroll-runs/${r.id}`), 404);
    await beta.fails(beta.post(`/payroll-runs/${r.id}/void`, { version: r.version, reason: 'not mine' }), 404);
    expect(await beta.ok<unknown[]>(beta.get('/employees'))).toEqual([]);
    expect(await beta.ok<unknown[]>(beta.get('/payroll-runs'))).toEqual([]);
    // An employee of another organisation cannot be put on a run.
    const betaSalaries = await beta.accountId('Salaries and Employee Wages');
    const betaPayable = (await beta.ok<{ id: string }>(beta.post('/accounts', { name: 'Salaries Payable', subtype: 'other_current_liability' }), 201)).id;
    await beta.fails(
      beta.post('/payroll-runs', { periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-11-30', expenseAccountId: betaSalaries, payableAccountId: betaPayable, lines: [{ employeeId: e.id, components: [{ kind: 'earning', name: 'Basic', amount: '1' }] }] }),
      422,
      'employee_unknown',
    );
  });

  it('gives staff and viewers no access to employees or payroll', async () => {
    const e = (await admin.ok<Employee[]>(admin.get('/employees')))[0] as Employee;
    for (const user of [staff, viewer]) {
      await user.fails(user.get('/employees'), 403, 'FORBIDDEN');
      await user.fails(user.get(`/employees/${e.id}`), 403, 'FORBIDDEN');
      await user.fails(user.post('/employees', { firstName: 'Nope' }), 403, 'FORBIDDEN');
      await user.fails(user.get('/employees/export'), 403, 'FORBIDDEN');
      await user.fails(user.get('/payroll-runs'), 403, 'FORBIDDEN');
      await user.fails(user.get('/payroll-runs/defaults'), 403, 'FORBIDDEN');
      await user.fails(user.get(`/employees/${e.id}/payroll-history`), 403, 'FORBIDDEN');
      await user.fails(user.post('/payroll-runs', {}), 403, 'FORBIDDEN');
    }
  });
});
