import { describe, expect, it } from 'vitest';
import type { Employee, PayrollDefaults, PayrollRun } from '../api';
import { employeeFormSchema, employeeFormToCreateBody, employeeFormToUpdateBody, employeeToForm, emptyEmployeeForm, type EmployeeFormValues } from '../components/employee-form-model';
import { cleanAmount, componentsToBody, previewPay, previewTotals } from '../components/pay-model';
import { addActiveEmployees, copyFromRun, emptyPayrollForm, monthPeriod, payrollFormSchema, payrollFormToBody, periodAfter, runToForm, type PayrollFormValues } from '../components/payroll-form-model';
import { runStanding, STATEMENT_DISCLAIMER } from '../components/statement-parts';
import { MANUAL_PAYROLL_NOTICE } from '../api';

// Fixture values only (no real people or accounts).
const earning = (name: string, amount: string) => ({ kind: 'earning' as const, name, amount });
const deduction = (name: string, amount: string) => ({ kind: 'deduction' as const, name, amount });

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
    { id: 'e-1', employeeNumber: 'EMP-1', displayName: 'First Fixture', department: 'Ops', designation: null, components: [{ kind: 'earning', name: 'Basic', amount: '30000.00', position: 0 }, { kind: 'deduction', name: 'Advance', amount: '500.00', position: 1 }] },
    { id: 'e-2', employeeNumber: 'EMP-2', displayName: 'Second Fixture', department: null, designation: null, components: [] },
  ],
  accounts: { expense: [{ id: 'a-exp', name: 'Salaries and Employee Wages', code: null, subtype: 'expense' }], liability: [{ id: 'a-pay', name: 'Salaries Payable', code: null, subtype: 'other_current_liability' }, { id: 'a-ded', name: 'Payroll Deductions Payable', code: null, subtype: 'other_current_liability' }], payment: [] },
  suggested: { expenseAccountId: 'a-exp', payableAccountId: null, deductionsAccountId: null },
};

const account = (id: string, name: string) => ({ id, name, code: null });
const previousRun = {
  id: 'r-1', payrollNumber: 'PR-0007', periodStart: '2026-10-01', periodEnd: '2026-10-31', payDate: '2026-10-31', status: 'paid', employeeCount: 2,
  grossTotal: '60000.00', deductionsTotal: '1000.00', netTotal: '59000.00', paymentDate: '2026-11-01', version: 3,
  expenseAccount: account('a-exp', 'Salaries and Employee Wages'), payableAccount: account('a-pay', 'Salaries Payable'), deductionsAccount: account('a-ded', 'Payroll Deductions Payable'),
  paidThroughAccount: account('a-bank', 'Current account'), paymentReference: null, notes: 'October', approvedAt: '2026-10-31T10:00:00Z', paidAt: '2026-11-01T10:00:00Z',
  voidedAt: null, voidReason: null, createdAt: '2026-10-30T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z',
  lines: [
    { lineNumber: 1, employee: { id: 'e-1', employeeNumber: 'EMP-1', displayName: 'First Fixture', department: 'Ops', designation: null, status: 'active' }, grossAmount: '31000.00', deductions: '1000.00', netAmount: '30000.00', components: [{ kind: 'earning', name: 'Basic', amount: '30000.00', position: 0 }, { kind: 'earning', name: 'Overtime', amount: '1000.00', position: 1 }, { kind: 'deduction', name: 'Advance', amount: '1000.00', position: 2 }] },
    { lineNumber: 2, employee: { id: 'e-9', employeeNumber: 'EMP-9', displayName: 'Left Fixture', department: null, designation: null, status: 'inactive' }, grossAmount: '29000.00', deductions: '0.00', netAmount: '29000.00', components: [{ kind: 'earning', name: 'Basic', amount: '29000.00', position: 0 }] },
  ],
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
    expect(first.lines[0]).toEqual({ employeeId: 'e-1', employeeName: 'First Fixture', employeeNumber: 'EMP-1', components: [earning('Basic', '30000.00'), deduction('Advance', '500.00')] });
    expect(first.lines[1]?.components).toEqual([earning('Basic', '')]);
    expect(addActiveEmployees(first.lines, defaults.employees).added).toBe(0);
  });

  it('"Copy from the last run" takes its employees, figures and accounts for the next period, leaving out inactive employees', () => {
    const { values, skipped } = copyFromRun(previousRun, defaults.employees);
    expect(skipped).toBe(1);
    expect(values).toEqual({
      periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-11-30',
      expenseAccountId: 'a-exp', payableAccountId: 'a-pay', deductionsAccountId: 'a-ded',
      lines: [{ employeeId: 'e-1', employeeName: 'First Fixture', employeeNumber: 'EMP-1', components: [earning('Basic', '30000.00'), earning('Overtime', '1000.00'), deduction('Advance', '1000.00')] }],
    });
  });

  it('a saved run fills its edit form and goes back to the same body', () => {
    const v = runToForm(previousRun);
    expect(payrollFormToBody(v)).toEqual({
      periodStart: '2026-10-01', periodEnd: '2026-10-31', payDate: '2026-10-31', expenseAccountId: 'a-exp', payableAccountId: 'a-pay', deductionsAccountId: 'a-ded', notes: 'October',
      lines: [
        { employeeId: 'e-1', components: [earning('Basic', '30000.00'), earning('Overtime', '1000.00'), deduction('Advance', '1000.00')] },
        { employeeId: 'e-9', components: [earning('Basic', '29000.00')] },
      ],
    });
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
  notes: null, salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '30000.00', position: 0 }], standingPay: { gross: '30000.00', deductions: '0.00', net: '30000.00' },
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
  });
});

describe('statements never claim statutory compliance', () => {
  it('says plainly that nothing statutory is calculated or filed', () => {
    expect(MANUAL_PAYROLL_NOTICE).toBe(
      'Manual payroll: you enter every earning and deduction. CORREM BOOKS does not calculate PF, ESI, professional tax or TDS and does not file statutory returns — check the figures with your payroll adviser.',
    );
    expect(STATEMENT_DISCLAIMER).toContain('not a statutory payslip');
    expect(STATEMENT_DISCLAIMER).toContain('does not calculate PF, ESI, professional tax or TDS');
  });

  it('prints where the run stands', () => {
    expect(runStanding(previousRun)).toBe('Paid on 1 Nov 2026');
    expect(runStanding({ ...previousRun, status: 'draft' })).toMatch(/^Draft — not approved/);
    expect(runStanding({ ...previousRun, status: 'void', voidReason: 'Entered twice' })).toBe('Void — Entered twice');
  });
});
