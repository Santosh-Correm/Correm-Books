import { describe, expect, it } from 'vitest';
import type { Employee, PayrollDefaults, PayrollRun } from '../api';
import { employeeFormSchema, employeeFormToCreateBody, employeeFormToUpdateBody, employeeToForm, emptyEmployeeForm, type EmployeeFormValues } from '../components/employee-form-model';
import { cleanAmount, componentsToBody, previewPay, previewTotals } from '../components/pay-model';
import { addActiveEmployees, copyFromRun, emptyPayrollForm, monthPeriod, payrollFormSchema, payrollFormToBody, periodAfter, runToForm, type PayrollFormValues } from '../components/payroll-form-model';
import { runStanding, STATEMENT_DISCLAIMER } from '../components/statement-parts';
import { MANUAL_PAYROLL_NOTICE, STATUTORY_NOTICE } from '../api';

// Fixture values only (no real people, accounts or rates).
const earning = (name: string, amount: string, pfWage = false) => ({ kind: 'earning' as const, name, amount, pfWage });
const deduction = (name: string, amount: string) => ({ kind: 'deduction' as const, name, amount, pfWage: false });
/** As sent to the API: the PF-wage flag only on earnings that have it. */
const sent = (c: { kind: 'earning' | 'deduction'; name: string; amount: string; pfWage: boolean }) => ({ kind: c.kind, name: c.name, amount: c.amount, ...(c.pfWage ? { pfWage: true } : {}) });
const NO_STATUTORY = { pfEnabled: false, esiEnabled: false, ptEnabled: false, tdsEnabled: false, anyEnabled: false, settingsVersion: 0, notice: 'n', rounding: 'r' };

describe('pay sums (the only arithmetic CORREM BOOKS does)', () => {
  it('gross = Σ earnings, deductions = Σ deductions, net = gross − deductions, exactly in decimals', () => {
    expect(previewPay([earning('Basic', '30000.10'), earning('HRA', '0.20'), deduction('Advance recovery', '1000.05')])).toEqual({ gross: '30000.30', deductions: '1000.05', net: '29000.25', negative: false });
    // 0.1 + 0.2 is not 0.30000000000000004 here.
    expect(previewPay([earning('A', '0.1'), earning('B', '0.2')]).gross).toBe('0.30');
    expect(previewPay([earning('Basic', '100'), deduction('Loan', '100.01')])).toEqual({ gross: '100.00', deductions: '100.01', net: '-0.01', negative: true });
    expect(previewPay([]).net).toBe('0.00');
  });

  it('ignores what is not yet a valid amount and accepts commas and ₹ as typed', () => {
    expect(previewPay([earning('Basic', '1,250.50'), earning('Bonus', 'abc'), earning('Other', '1.234')]).gross).toBe('1250.50');
    expect(cleanAmount('₹ 1,00,000.00')).toBe('100000.00');
    expect(componentsToBody([earning('  Basic ', '1,000')])).toEqual([{ kind: 'earning', name: 'Basic', amount: '1000' }]);
  });

  it('adds up run totals line by line', () => {
    const t = previewTotals([previewPay([earning('Basic', '50000.50'), deduction('Advance', '5000')]), previewPay([earning('Basic', '25000')])]);
    expect(t).toEqual({ gross: '75000.50', deductions: '5000.00', net: '70000.50', negative: false });
  });
});

describe('payroll periods', () => {
  it('starts a new run on the current calendar month, paid on its last day', () => {
    expect(monthPeriod(new Date(2026, 1, 14))).toEqual({ periodStart: '2026-02-01', periodEnd: '2026-02-28', payDate: '2026-02-28' });
  });

  it('moves a whole-month period to the next month, keeping a month-end pay date at month end', () => {
    expect(periodAfter({ periodStart: '2026-01-01', periodEnd: '2026-01-31', payDate: '2026-01-31' })).toEqual({ periodStart: '2026-02-01', periodEnd: '2026-02-28', payDate: '2026-02-28' });
    expect(periodAfter({ periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-12-05' })).toEqual({ periodStart: '2026-12-01', periodEnd: '2026-12-31', payDate: '2027-01-05' });
  });

  it('moves any other period by a month, clamping month ends', () => {
    expect(periodAfter({ periodStart: '2026-01-16', periodEnd: '2026-02-15', payDate: '2026-02-20' })).toEqual({ periodStart: '2026-02-16', periodEnd: '2026-03-15', payDate: '2026-03-20' });
    expect(periodAfter({ periodStart: '2026-01-31', periodEnd: '2026-02-27', payDate: '2026-02-27' })).toEqual({ periodStart: '2026-02-28', periodEnd: '2026-03-27', payDate: '2026-03-27' });
  });
});

const defaults: PayrollDefaults = {
  employees: [
    { id: 'e-1', employeeNumber: 'EMP-1', displayName: 'First Fixture', department: 'Ops', designation: null, components: [{ kind: 'earning', name: 'Basic', amount: '30000.00', position: 0, pfWage: true }, { kind: 'deduction', name: 'Advance', amount: '500.00', position: 1, pfWage: false }] },
    { id: 'e-2', employeeNumber: 'EMP-2', displayName: 'Second Fixture', department: null, designation: null, components: [] },
  ],
  accounts: { expense: [{ id: 'a-exp', name: 'Salaries and Employee Wages', code: null, subtype: 'expense' }], liability: [{ id: 'a-pay', name: 'Salaries Payable', code: null, subtype: 'other_current_liability' }, { id: 'a-ded', name: 'Payroll Deductions Payable', code: null, subtype: 'other_current_liability' }], payment: [] },
  suggested: { expenseAccountId: 'a-exp', payableAccountId: null, deductionsAccountId: null },
  statutory: NO_STATUTORY,
};

const account = (id: string, name: string) => ({ id, name, code: null });
const previousRun = {
  id: 'r-1', payrollNumber: 'PR-0007', periodStart: '2026-10-01', periodEnd: '2026-10-31', payDate: '2026-10-31', status: 'paid', employeeCount: 2,
  grossTotal: '60000.00', deductionsTotal: '2200.00', netTotal: '57800.00', employerContributionsTotal: '1300.00', paymentDate: '2026-11-01', version: 3,
  expenseAccount: account('a-exp', 'Salaries and Employee Wages'), payableAccount: account('a-pay', 'Salaries Payable'), deductionsAccount: account('a-ded', 'Payroll Deductions Payable'),
  paidThroughAccount: account('a-bank', 'Current account'), paymentReference: null, notes: 'October', approvedAt: '2026-10-31T10:00:00Z', paidAt: '2026-11-01T10:00:00Z',
  voidedAt: null, voidReason: null, createdAt: '2026-10-30T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z',
  lines: [
    {
      lineNumber: 1, employee: { id: 'e-1', employeeNumber: 'EMP-1', displayName: 'First Fixture', department: 'Ops', designation: null, status: 'active' }, grossAmount: '31000.00', deductions: '2200.00', netAmount: '28800.00', employerPf: '1300.00', employerEsi: '0.00',
      components: [
        { kind: 'earning', name: 'Basic', amount: '30000.00', position: 0, pfWage: true, statutoryCode: null },
        { kind: 'earning', name: 'Overtime', amount: '1000.00', position: 1, pfWage: false, statutoryCode: null },
        { kind: 'deduction', name: 'Advance', amount: '1000.00', position: 2, pfWage: false, statutoryCode: null },
        // Calculated by the server from the organisation's own settings: never copied or sent back.
        { kind: 'deduction', name: 'Provident fund (employee share)', amount: '1200.00', position: 3, pfWage: false, statutoryCode: 'pf_employee' },
      ],
      statutory: { pfWages: '30000.00', pfWagesCounted: '10000.00', esiWages: null, warnings: [], notes: ['PF wages capped at the ceiling you entered.'] },
    },
    {
      lineNumber: 2, employee: { id: 'e-9', employeeNumber: 'EMP-9', displayName: 'Left Fixture', department: null, designation: null, status: 'inactive' }, grossAmount: '29000.00', deductions: '0.00', netAmount: '29000.00', employerPf: '0.00', employerEsi: '0.00',
      components: [{ kind: 'earning', name: 'Basic', amount: '29000.00', position: 0, pfWage: false, statutoryCode: null }],
      statutory: { pfWages: '0.00', pfWagesCounted: null, esiWages: null, warnings: [], notes: [] },
    },
  ],
  statutory: {
    notice: 'n', rounding: 'r', calculated: true, anyEnabled: true, settingsVersion: 2, calculatedAt: '2026-10-30T10:00:00Z', currentSettingsVersion: 2, upToDate: true,
    settings: { pfEnabled: true, pfEmployeeRate: '12', pfEmployerRate: '13', pfWageCeiling: '10000.00', esiEnabled: false, esiEmployeeRate: null, esiEmployerRate: null, esiWageLimit: null, ptEnabled: false, tdsEnabled: false },
    totals: { pfEmployee: '1200.00', pfEmployer: '1300.00', esiEmployee: '0.00', esiEmployer: '0.00', professionalTax: '0.00', tds: '0.00', otherDeductions: '1000.00', employerContributions: '1300.00' },
    accounts: { pfPayable: account('a-pf', 'PF Payable'), esiPayable: null, ptPayable: null, tdsPayable: null, employerContribution: account('a-emp', 'Employer PF & ESI Contribution') },
  },
  journals: { approval: null, payment: null },
} satisfies PayrollRun;

describe('filling a payroll run', () => {
  it('starts from the suggested accounts and never invents one', () => {
    const v = emptyPayrollForm(new Date(2026, 11, 18), defaults);
    expect(v).toMatchObject({ periodStart: '2026-12-01', periodEnd: '2026-12-31', payDate: '2026-12-31', expenseAccountId: 'a-exp', payableAccountId: '', deductionsAccountId: '', lines: [] });
  });

  it('"Load active employees" adds each active employee once, with their standing pay (or an empty Basic row)', () => {
    const first = addActiveEmployees([], defaults.employees);
    expect(first.added).toBe(2);
    expect(first.lines[0]).toEqual({ employeeId: 'e-1', employeeName: 'First Fixture', employeeNumber: 'EMP-1', components: [earning('Basic', '30000.00', true), deduction('Advance', '500.00')] });
    expect(first.lines[1]?.components).toEqual([earning('Basic', '')]);
    expect(addActiveEmployees(first.lines, defaults.employees).added).toBe(0);
  });

  it('"Copy from the last run" takes its employees, figures and accounts for the next period, leaving out inactive employees and statutory rows', () => {
    const { values, skipped } = copyFromRun(previousRun, defaults.employees);
    expect(skipped).toBe(1);
    expect(values).toEqual({
      periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-11-30',
      expenseAccountId: 'a-exp', payableAccountId: 'a-pay', deductionsAccountId: 'a-ded',
      lines: [{ employeeId: 'e-1', employeeName: 'First Fixture', employeeNumber: 'EMP-1', components: [earning('Basic', '30000.00', true), earning('Overtime', '1000.00'), deduction('Advance', '1000.00')] }],
    });
  });

  it('a saved run fills its edit form and goes back to the same body, without the calculated statutory rows', () => {
    const v = runToForm(previousRun);
    expect(payrollFormToBody(v)).toEqual({
      periodStart: '2026-10-01', periodEnd: '2026-10-31', payDate: '2026-10-31', expenseAccountId: 'a-exp', payableAccountId: 'a-pay', deductionsAccountId: 'a-ded', notes: 'October',
      lines: [
        { employeeId: 'e-1', components: [{ kind: 'earning', name: 'Basic', amount: '30000.00', pfWage: true }, sent(earning('Overtime', '1000.00')), sent(deduction('Advance', '1000.00'))] },
        { employeeId: 'e-9', components: [sent(earning('Basic', '29000.00'))] },
      ],
    });
  });

  it('sends the PF-wage flag only on earnings that count toward PF wages', () => {
    expect(componentsToBody([earning('Basic', '20000', true), earning('Bonus', '500'), { ...deduction('Advance', '100'), pfWage: true }])).toEqual([
      { kind: 'earning', name: 'Basic', amount: '20000', pfWage: true },
      { kind: 'earning', name: 'Bonus', amount: '500' },
      { kind: 'deduction', name: 'Advance', amount: '100' },
    ]);
  });
});

describe('payroll run checks before saving (the backend checks again)', () => {
  const valid = (): PayrollFormValues => ({
    periodStart: '2026-12-01', periodEnd: '2026-12-31', payDate: '2026-12-31', expenseAccountId: 'a-exp', payableAccountId: 'a-pay', deductionsAccountId: 'a-ded', notes: '',
    lines: [{ employeeId: 'e-1', employeeName: 'First Fixture', employeeNumber: 'EMP-1', components: [earning('Basic', '1000'), deduction('Advance', '100')] }],
  });
  const issues = (v: PayrollFormValues) => {
    const r = payrollFormSchema.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  };

  it('accepts a valid run', () => { expect(issues(valid())).toEqual([]); });

  it('refuses an empty run, a period that ends before it starts and negative net pay', () => {
    expect(issues({ ...valid(), lines: [] })).toEqual(['lines: Add at least one employee']);
    expect(issues({ ...valid(), periodEnd: '2026-11-30' })).toEqual(['periodEnd: The period cannot end before it starts']);
    const negative = valid();
    negative.lines[0]!.components = [earning('Basic', '100'), deduction('Advance', '100.01')];
    expect(issues(negative)).toEqual(['lines.0.components: Deductions are more than earnings; net pay cannot be negative']);
  });

  it('needs a separate deductions account only when something is deducted', () => {
    expect(issues({ ...valid(), deductionsAccountId: '' })).toEqual(['deductionsAccountId: Choose the liability account the deductions are credited to']);
    expect(issues({ ...valid(), deductionsAccountId: 'a-pay' })).toEqual(['deductionsAccountId: Use a separate account for deductions, not the net pay account']);
    const noDeductions = { ...valid(), deductionsAccountId: '' };
    noDeductions.lines[0]!.components = [earning('Basic', '1000'), deduction('Advance', '0')];
    expect(issues(noDeductions)).toEqual([]);
  });

  it('refuses component names over 60 characters and amounts with more than 2 decimals or below zero', () => {
    const v = valid();
    v.lines[0]!.components = [earning('x'.repeat(61), '1.234'), deduction('', '-5')];
    expect(issues(v)).toEqual([
      'lines.0.components.0.name: At most 60 characters',
      'lines.0.components.0.amount: Enter an amount of 0 or more with up to 2 decimals',
      'lines.0.components.1.name: Name the component',
      'lines.0.components.1.amount: Enter an amount of 0 or more with up to 2 decimals',
    ]);
  });
});

const storedEmployee = {
  id: 'e-1', employeeNumber: 'EMP-1', firstName: 'First', lastName: 'Fixture', displayName: 'First Fixture', email: null, phone: null, department: 'Ops', designation: null,
  dateOfJoining: '2026-01-05', dateOfExit: null, status: 'active', version: 4, pan: 'ABCPK1234F', workState: '29',
  bankAccount: { accountHolderName: 'First Fixture', bankName: 'Fixture Bank', ifsc: 'FIXT0001234', accountNumberLast4: '9012', accountNumberMasked: 'XXXXXX9012' },
  notes: null, salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '30000.00', position: 0, pfWage: true }], standingPay: { gross: '30000.00', deductions: '0.00', net: '30000.00' },
  statutory: { pfApplicable: true, uan: '100200300400', esiApplicable: false, esiNumber: null, ptApplicable: true, monthlyTds: '1500.00' },
  usage: { payrollRuns: 0, projects: 0, timeEntries: 0 }, createdAt: '2026-01-05T00:00:00Z', updatedAt: '2026-01-05T00:00:00Z',
} satisfies Employee;

describe('employee form', () => {
  const issues = (v: EmployeeFormValues) => {
    const r = employeeFormSchema.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  };

  it('checks PAN, IFSC, the account number and the exit date like the backend', () => {
    const v = { ...emptyEmployeeForm(), firstName: 'New', pan: 'ABCDE1234F', dateOfJoining: '2026-02-01', dateOfExit: '2026-01-01', salaryComponents: [earning('Basic', '25000')] };
    v.bank = { accountHolderName: 'New', bankName: 'Fixture Bank', ifsc: 'FIXT1001234', accountNumber: '12AB' };
    expect(issues(v)).toEqual([
      'pan: PAN must be 5 letters, 4 digits and a letter (the 4th letter is the holder type)',
      'dateOfExit: The date of exit cannot be before the date of joining',
      'bank.ifsc: IFSC is 4 letters, a zero and 6 letters or digits',
      'bank.accountNumber: Account number must be 6 to 20 digits',
    ]);
    // Lower-case PAN and IFSC are accepted and sent upper-cased.
    const ok = { ...v, pan: 'abcpk1234f', dateOfExit: '', bank: { ...v.bank, ifsc: 'fixt0001234', accountNumber: '123456789012' } };
    expect(issues(ok)).toEqual([]);
    expect(employeeFormToCreateBody(ok)).toMatchObject({ pan: 'ABCPK1234F', bankAccount: { ifsc: 'FIXT0001234', accountNumber: '123456789012' } });
  });

  it('never sends the stored account number back, and sends a new one only when replaced', () => {
    const form = employeeToForm(storedEmployee);
    expect(form.bank.accountNumber).toBe('');
    expect(form.bankStoredLast4).toBe('9012');
    expect(issues(form)).toEqual([]);
    const keep = employeeFormToUpdateBody(form, 4);
    expect(keep.bankAccount).toEqual({ accountHolderName: 'First Fixture', bankName: 'Fixture Bank', ifsc: 'FIXT0001234' });
    expect(keep.version).toBe(4);

    const replacing = { ...form, bankReplace: true };
    expect(issues(replacing)).toEqual(['bank.accountNumber: Account number must be 6 to 20 digits']);
    expect(employeeFormToUpdateBody({ ...replacing, bank: { ...replacing.bank, accountNumber: '111122223333' } }, 4).bankAccount).toMatchObject({ accountNumber: '111122223333' });

    const removed = { ...form, bankRemoved: true, bank: { accountHolderName: '', bankName: '', ifsc: '', accountNumber: '' } };
    expect(issues(removed)).toEqual([]);
    expect(employeeFormToUpdateBody(removed, 4).bankAccount).toBeNull();
  });

  it('a new employee may leave the number empty for the next EMP number; standing pay is optional', () => {
    const v = { ...emptyEmployeeForm(), firstName: 'Solo', salaryComponents: [] };
    expect(issues(v)).toEqual([]);
    const body = employeeFormToCreateBody(v);
    expect(body.employeeNumber).toBeNull();
    expect(body).not.toHaveProperty('bankAccount');
    expect(body.salaryComponents).toEqual([]);
    expect(body).toMatchObject({ pfApplicable: false, uan: null, esiApplicable: false, esiNumber: null, ptApplicable: false, monthlyTds: null });
  });

  it('checks the UAN, ESI number and monthly TDS like the backend, and round-trips the statutory details', () => {
    const v = { ...emptyEmployeeForm(), firstName: 'Solo', salaryComponents: [], uan: '12345', esiNumber: '12AB', monthlyTds: '-1' };
    expect(issues(v)).toEqual([
      'uan: UAN is 12 digits',
      'esiNumber: ESI number is 10 to 17 digits',
      'monthlyTds: Enter an amount of 0 or more with up to 2 decimals, or leave it empty',
    ]);
    const ok = { ...v, pfApplicable: true, uan: '100200300400', esiApplicable: true, esiNumber: '1234567890', ptApplicable: true, monthlyTds: '₹ 1,500.50' };
    expect(issues(ok)).toEqual([]);
    expect(employeeFormToCreateBody(ok)).toMatchObject({ pfApplicable: true, uan: '100200300400', esiApplicable: true, esiNumber: '1234567890', ptApplicable: true, monthlyTds: '1500.50' });

    const form = employeeToForm(storedEmployee);
    expect(form).toMatchObject({ pfApplicable: true, uan: '100200300400', esiApplicable: false, esiNumber: '', ptApplicable: true, monthlyTds: '1500.00' });
    expect(form.salaryComponents).toEqual([earning('Basic', '30000.00', true)]);
    expect(employeeFormToUpdateBody(form, 4)).toMatchObject({ salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '30000.00', pfWage: true }], monthlyTds: '1500.00', esiNumber: null });
  });
});

describe('statements never claim statutory compliance', () => {
  it('says plainly that statutory figures come from the organisation’s own rates, are not verified and nothing is filed', () => {
    expect(MANUAL_PAYROLL_NOTICE).toBe(
      'You enter every earning and other deduction. PF, ESI, professional tax and TDS are added only when switched on in Payroll settings, calculated from the rates, ceilings and slabs your organisation entered — none are built in. CORREM BOOKS does not verify them as statutorily compliant and does not file statutory returns; check the figures with your payroll adviser.',
    );
    expect(STATUTORY_NOTICE).toBe("Calculated from your organisation's payroll settings (rates entered by you). Not verified as statutorily compliant.");
    expect(STATEMENT_DISCLAIMER).toContain('not a statutory payslip');
    expect(STATEMENT_DISCLAIMER).toContain('not verified as statutorily compliant');
    expect(STATEMENT_DISCLAIMER).toContain('CORREM BOOKS files nothing');
    for (const text of [MANUAL_PAYROLL_NOTICE, STATUTORY_NOTICE, STATEMENT_DISCLAIMER]) expect(text).not.toMatch(/\bis (statutorily )?compliant\b/i);
  });

  it('prints where the run stands', () => {
    expect(runStanding(previousRun)).toBe('Paid on 01 Nov 2026');
    expect(runStanding({ ...previousRun, status: 'draft' })).toMatch(/^Draft — not approved/);
    expect(runStanding({ ...previousRun, status: 'void', voidReason: 'Entered twice' })).toBe('Void — Entered twice');
  });
});
