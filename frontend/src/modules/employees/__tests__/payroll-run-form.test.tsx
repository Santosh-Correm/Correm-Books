import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderRoute } from '@/test/render';
import { server } from '@/test/server';
import type { PayrollDefaults, PayrollRun } from '../api';
import PayrollRunFormPage from '../pages/PayrollRunFormPage';

// Fixture values only (no real people, accounts or figures).
const ok = (data: unknown, meta?: unknown) => HttpResponse.json({ success: true, data, ...(meta ? { meta } : {}) });
const page = (items: unknown[]) => ok(items, { page: 1, pageSize: 1, total: items.length, totalPages: items.length ? 1 : 0, totals: { gross: '0.00', deductions: '0.00', net: '0.00' } });

const defaults = (liability = true): PayrollDefaults => ({
  employees: [
    { id: 'e-1', employeeNumber: 'EMP-1', displayName: 'First Fixture', department: null, designation: null, components: [{ kind: 'earning', name: 'Basic', amount: '30000.00', position: 0 }] },
    { id: 'e-2', employeeNumber: 'EMP-2', displayName: 'Second Fixture', department: null, designation: null, components: [] },
  ],
  accounts: {
    expense: [{ id: 'a-exp', name: 'Salaries and Employee Wages', code: null, subtype: 'expense' }],
    liability: liability ? [{ id: 'a-pay', name: 'Salaries Payable', code: null, subtype: 'other_current_liability' }, { id: 'a-ded', name: 'Payroll Deductions Payable', code: null, subtype: 'other_current_liability' }] : [],
    payment: [],
  },
  suggested: { expenseAccountId: 'a-exp', payableAccountId: liability ? 'a-pay' : null, deductionsAccountId: null },
});

const account = (id: string, name: string) => ({ id, name, code: null });
const lastRun: PayrollRun = {
  id: 'r-7', payrollNumber: 'PR-0007', periodStart: '2026-10-01', periodEnd: '2026-10-31', payDate: '2026-10-31', status: 'approved', employeeCount: 2,
  grossTotal: '61000.00', deductionsTotal: '1000.00', netTotal: '60000.00', paymentDate: null, version: 2,
  expenseAccount: account('a-exp', 'Salaries and Employee Wages'), payableAccount: account('a-pay', 'Salaries Payable'), deductionsAccount: account('a-ded', 'Payroll Deductions Payable'),
  paidThroughAccount: null, paymentReference: null, notes: null, approvedAt: '2026-10-31T10:00:00Z', paidAt: null, voidedAt: null, voidReason: null,
  createdAt: '2026-10-30T10:00:00Z', updatedAt: '2026-10-31T10:00:00Z',
  lines: [
    { lineNumber: 1, employee: { id: 'e-1', employeeNumber: 'EMP-1', displayName: 'First Fixture', department: null, designation: null, status: 'active' }, grossAmount: '32000.00', deductions: '1000.00', netAmount: '31000.00', components: [{ kind: 'earning', name: 'Basic', amount: '30000.00', position: 0 }, { kind: 'earning', name: 'Overtime', amount: '2000.00', position: 1 }, { kind: 'deduction', name: 'Advance recovery', amount: '1000.00', position: 2 }] },
    { lineNumber: 2, employee: { id: 'e-9', employeeNumber: 'EMP-9', displayName: 'Left Fixture', department: null, designation: null, status: 'inactive' }, grossAmount: '29000.00', deductions: '0.00', netAmount: '29000.00', components: [{ kind: 'earning', name: 'Basic', amount: '29000.00', position: 0 }] },
  ],
  journals: { approval: { id: 'j-1', entryNumber: '41' }, payment: null },
};

const render = () => renderRoute(<PayrollRunFormPage />, { path: '/employees/payroll/new', url: '/employees/payroll/new', extra: [{ path: '/employees/payroll/:id', element: <p>Run page</p> }] });

describe('New payroll run', () => {
  it('says payroll is manual and explains how to add a liability account when the chart has none', async () => {
    server.use(http.get('*/api/v1/payroll-runs/defaults', () => ok(defaults(false))));
    render();
    const notice = await screen.findByText(/CORREM BOOKS does not calculate PF, ESI, professional tax or TDS/);
    expect(notice).toBeInTheDocument();
    expect(screen.getByText('No liability account for payroll yet')).toBeInTheDocument();
    expect(screen.getByText('Other current liability')).toBeInTheDocument();
    expect(screen.getByText(/does not create accounts for you/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the Chart of accounts' })).toHaveAttribute('href', '/accounting/chart-of-accounts');
    // No account is invented: the payable select offers nothing to choose.
    const payable = screen.getByLabelText(/^Net pay payable account/);
    expect(within(payable).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose an account']);
  });

  it('"Load active employees" adds each active employee with their standing pay, once', async () => {
    server.use(http.get('*/api/v1/payroll-runs/defaults', () => ok(defaults())));
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByRole('button', { name: 'Load active employees' }));
    expect(screen.getByRole('heading', { name: /First Fixture/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Second Fixture/ })).toBeInTheDocument();
    expect(screen.getByLabelText('First Fixture component 1 amount in rupees')).toHaveValue('30000.00');
    expect(screen.getByLabelText('Second Fixture component 1 name')).toHaveValue('Basic');
    expect(screen.getByLabelText('Second Fixture component 1 amount in rupees')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Load active employees' }));
    expect(screen.getByText('Every active employee is already on this run.')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: /Fixture/ })).toHaveLength(2);
  });

  it('"Copy from the last run" fills the next period with the last approved/paid run’s employees and figures, and saves them as typed', async () => {
    let posted: unknown;
    server.use(
      http.get('*/api/v1/payroll-runs/defaults', () => ok(defaults())),
      http.get('*/api/v1/payroll-runs', ({ request }) => page(new URL(request.url).searchParams.get('status') === 'approved' ? [lastRun] : [])),
      http.get('*/api/v1/payroll-runs/r-7', () => ok(lastRun)),
      http.post('*/api/v1/payroll-runs', async ({ request }) => {
        posted = await request.json();
        return ok({ ...lastRun, id: 'r-8', payrollNumber: 'PR-0008', status: 'draft' }, undefined);
      }),
    );
    const user = userEvent.setup();
    const { router } = render();
    await user.click(await screen.findByRole('button', { name: 'Copy from the last run' }));
    expect(await screen.findByText(/Copied 1 employee and their figures from PR-0007/)).toBeInTheDocument();
    expect(await screen.findByText('1 on this run')).toBeInTheDocument();
    expect(screen.getByText(/1 employee is no longer active and was left out/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Period start/)).toHaveValue('2026-11-01');
    expect(screen.getByLabelText(/^Period end/)).toHaveValue('2026-11-30');
    expect(screen.getByLabelText(/^Pay date/)).toHaveValue('2026-11-30');
    expect(screen.getByLabelText(/^Deductions payable account/)).toHaveValue('a-ded');
    expect(screen.queryByRole('heading', { name: /Left Fixture/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('First Fixture component 2 name')).toHaveValue('Overtime');
    expect(screen.getByLabelText('Run totals preview')).toHaveTextContent('31,000.00');

    await user.clear(screen.getByLabelText('First Fixture component 2 amount in rupees'));
    await user.type(screen.getByLabelText('First Fixture component 2 amount in rupees'), '2500.50');
    await user.click(screen.getByRole('button', { name: 'Save as draft' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/employees/payroll/r-8'); });
    expect(posted).toEqual({
      periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-11-30', expenseAccountId: 'a-exp', payableAccountId: 'a-pay', deductionsAccountId: 'a-ded', notes: null,
      lines: [{ employeeId: 'e-1', components: [{ kind: 'earning', name: 'Basic', amount: '30000.00' }, { kind: 'earning', name: 'Overtime', amount: '2500.50' }, { kind: 'deduction', name: 'Advance recovery', amount: '1000.00' }] }],
    });
  });

  it('says so when there is no approved or paid run to copy', async () => {
    server.use(
      http.get('*/api/v1/payroll-runs/defaults', () => ok(defaults())),
      http.get('*/api/v1/payroll-runs', () => page([])),
    );
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByRole('button', { name: 'Copy from the last run' }));
    expect(await screen.findByText('There is no approved or paid payroll run to copy yet.')).toBeInTheDocument();
  });

  it('puts the backend’s refusal on the employee it names', async () => {
    server.use(
      http.get('*/api/v1/payroll-runs/defaults', () => ok(defaults())),
      http.post('*/api/v1/payroll-runs', () =>
        HttpResponse.json(
          { success: false, error: { code: 'BUSINESS_RULE_VIOLATION', message: 'First Fixture: deductions of ₹40000.00 are more than earnings of ₹30000.00; net pay cannot be negative.', details: { rule: 'net_pay_negative', field: 'lines.0' } } },
          { status: 422 },
        ),
      ),
    );
    const user = userEvent.setup();
    render();
    await user.selectOptions(await screen.findByLabelText('Add employee'), 'e-1');
    await user.click(screen.getByRole('button', { name: 'Add to run' }));
    await user.click(screen.getByRole('button', { name: 'Save as draft' }));
    expect(await screen.findAllByText(/net pay cannot be negative/)).not.toHaveLength(0);
    const section = screen.getByRole('region', { name: /First Fixture/ });
    expect(within(section).getByText(/net pay cannot be negative/)).toBeInTheDocument();
  });
});
