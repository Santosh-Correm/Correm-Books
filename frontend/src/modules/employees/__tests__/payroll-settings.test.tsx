import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { SessionProvider, type Me } from '@/app/providers/session';
import { server } from '@/test/server';
import { hasPermission, type PermissionMap } from '@/utils/permissions';
import { STATUTORY_CONFIRMATION, type StatutorySettings } from '../api';
import { settingsToForm, sortSlabs, statutoryFormSchema, statutoryFormToBody, type StatutoryFormValues } from '../components/statutory-settings-model';
import PayrollSettingsPage from '../pages/PayrollSettingsPage';

// Fixture values only: no real accounts, and no real statutory rates (the figures below are arbitrary test numbers).
const ok = (data: unknown) => HttpResponse.json({ success: true, data });
const liability = [
  { id: 'a-pf', name: 'Fixture PF Payable', code: null, subtype: 'other_current_liability' },
  { id: 'a-tds', name: 'TDS Payable', code: null, subtype: 'other_current_liability' },
];
const expense = [{ id: 'a-exp', name: 'Fixture Employer Contribution', code: null, subtype: 'expense' }];

const fresh = (over: Partial<StatutorySettings> = {}): StatutorySettings => ({
  version: 0, pfEnabled: false, pfEmployeeRate: null, pfEmployerRate: null, pfWageCeiling: null, esiEnabled: false, esiEmployeeRate: null, esiEmployerRate: null, esiWageLimit: null,
  ptEnabled: false, tdsEnabled: false, pfPayableAccountId: null, esiPayableAccountId: null, ptPayableAccountId: null, tdsPayableAccountId: 'a-tds', employerContributionAccountId: null,
  ptSlabs: [], confirmedBy: null, confirmedAt: null, updatedAt: null, anyEnabled: false,
  notice: "Calculated from your organisation's payroll settings (rates entered by you). Not verified as statutorily compliant.",
  rounding: 'Fixture rounding rule.',
  accountOptions: { liability, expense }, systemTdsPayableAccountId: 'a-tds',
  ...over,
});

const issues = (v: StatutoryFormValues) => {
  const r = statutoryFormSchema.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('statutory settings form model', () => {
  it('starts from the saved settings with nothing pre-filled and the confirmation unticked', () => {
    const v = settingsToForm(fresh());
    expect(v).toMatchObject({ pfEnabled: false, pfEmployeeRate: '', pfEmployerRate: '', pfWageCeiling: '', esiEmployeeRate: '', ptSlabs: [], tdsPayableAccountId: 'a-tds', confirm: false });
    expect(issues(v)).toEqual([]);
  });

  it('needs rates, accounts and the confirmation for whatever is switched on', () => {
    const v = { ...settingsToForm(fresh()), pfEnabled: true, ptEnabled: true, tdsPayableAccountId: '', tdsEnabled: true };
    expect(issues(v)).toEqual([
      'pfEmployeeRate: Enter the employee PF rate',
      'pfEmployerRate: Enter the employer PF rate',
      'pfPayableAccountId: Choose the PF payable account',
      'employerContributionAccountId: Choose the expense account for the employer PF and ESI contributions',
      'ptPayableAccountId: Choose the professional tax payable account',
      'tdsPayableAccountId: Choose the TDS payable account',
      'ptSlabs: Enter at least one professional tax slab, or switch professional tax off',
      'confirm: Tick the confirmation to save settings with anything switched on',
    ]);
  });

  it('checks percentages, limits and each slab like the backend', () => {
    const v: StatutoryFormValues = {
      ...settingsToForm(fresh()),
      pfEmployeeRate: '101', esiEmployerRate: '1.23456', pfWageCeiling: '0', esiWageLimit: 'abc',
      ptSlabs: [
        { stateCode: '', minMonthlyGross: '1000', maxMonthlyGross: '500', monthlyAmount: 'x', specialMonth: '2', specialAmount: '' },
        { stateCode: '27', minMonthlyGross: '0', maxMonthlyGross: '', monthlyAmount: '0', specialMonth: '', specialAmount: '10' },
      ],
    };
    expect(issues(v)).toEqual([
      'pfEmployeeRate: Enter a percentage from 0 to 100 with up to 4 decimals',
      'esiEmployerRate: Enter a percentage from 0 to 100 with up to 4 decimals',
      'pfWageCeiling: Enter an amount greater than 0 with up to 2 decimals, or leave it empty for no ceiling',
      'esiWageLimit: Enter an amount greater than 0 with up to 2 decimals, or leave it empty for no limit',
      'ptSlabs.0.stateCode: Choose the state',
      'ptSlabs.0.maxMonthlyGross: Cannot be below the lower amount',
      'ptSlabs.0.monthlyAmount: Enter an amount of 0 or more',
      'ptSlabs.0.specialAmount: Enter the amount for the special month',
      'ptSlabs.1.specialMonth: Choose the month',
    ]);
  });

  it('sends empty fields as null, amounts without commas, and months as numbers', () => {
    const v: StatutoryFormValues = {
      ...settingsToForm(fresh()),
      ptEnabled: true, ptPayableAccountId: 'a-pf', confirm: true, pfWageCeiling: '1,000',
      ptSlabs: [{ stateCode: '27', minMonthlyGross: '0', maxMonthlyGross: '', monthlyAmount: '1,00', specialMonth: '3', specialAmount: '20' }],
    };
    expect(statutoryFormToBody(v, 4)).toEqual({
      version: 4, pfEnabled: false, pfEmployeeRate: null, pfEmployerRate: null, pfWageCeiling: '1000', esiEnabled: false, esiEmployeeRate: null, esiEmployerRate: null, esiWageLimit: null,
      ptEnabled: true, tdsEnabled: false, pfPayableAccountId: null, esiPayableAccountId: null, ptPayableAccountId: 'a-pf', tdsPayableAccountId: 'a-tds', employerContributionAccountId: null,
      ptSlabs: [{ stateCode: '27', minMonthlyGross: '0', maxMonthlyGross: null, monthlyAmount: '100', specialMonth: 3, specialAmount: '20' }],
      confirm: true,
    });
  });

  it('orders slabs by state, then by their lower amount (decimals, not text)', () => {
    const slab = (stateCode: string, min: string) => ({ stateCode, minMonthlyGross: min, maxMonthlyGross: '', monthlyAmount: '0', specialMonth: '', specialAmount: '' });
    expect(sortSlabs([slab('29', '15000'), slab('27', '7501'), slab('29', '9000'), slab('27', '0')]).map((s) => `${s.stateCode}:${s.minMonthlyGross}`)).toEqual(['27:0', '27:7501', '29:9000', '29:15000']);
  });
});

const PAYROLL: PermissionMap = { payroll: ['view', 'create', 'edit', 'delete', 'approve', 'export'], employees: ['view'], accounting: ['view'] };
function renderPage(permissions: PermissionMap = PAYROLL) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const me = { user: { id: 'u-test', name: 'Test User', email: 'user@example.test' }, organisation: { id: '9001', name: 'Test organisation' }, role: 'admin', permissions } as unknown as Me;
  const session = { me, can: (r: Parameters<typeof hasPermission>[1], a: Parameters<typeof hasPermission>[2]) => hasPermission(permissions, r, a) };
  const router = createMemoryRouter([{ path: '/employees/payroll/settings', element: <PayrollSettingsPage /> }], { initialEntries: ['/employees/payroll/settings'] });
  render(
    <QueryClientProvider client={qc}>
      <SessionProvider value={session}>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const states = () => http.get('*/api/v1/gst/states', () => ok([{ code: '27', name: 'Maharashtra' }, { code: '29', name: 'Karnataka' }]));

describe('Payroll settings page', () => {
  it('shows that nothing is built in or verified, with empty rates and the exact confirmation', async () => {
    server.use(http.get('*/api/v1/payroll/statutory-settings', () => ok(fresh())), states());
    renderPage();
    expect(await screen.findByText('Not verified as compliant')).toBeInTheDocument();
    expect(screen.getByText(/Nothing is built in: CORREM BOOKS has no PF, ESI or professional tax rates of its own/)).toBeInTheDocument();
    expect(screen.getByText('Not saved yet: every statutory deduction is off.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Employee PF rate/)).toHaveValue('');
    expect(screen.getByLabelText(/^Employer PF rate/)).toHaveValue('');
    expect(screen.getByLabelText(/^PF wage ceiling/)).toHaveValue('');
    expect(screen.getByLabelText(/^Employee ESI rate/)).toHaveValue('');
    expect(screen.getByLabelText(/^ESI gross pay limit/)).toHaveValue('');
    expect(screen.getByText('No slabs yet.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: STATUTORY_CONFIRMATION })).not.toBeChecked();
    expect(STATUTORY_CONFIRMATION).toBe("I confirm these rates, ceilings and slabs are our organisation's own and have been checked by us or our tax adviser. CORREM BOOKS does not verify them.");
  });

  it('refuses to save anything switched on without the confirmation, then sends the confirmed settings', async () => {
    let put: unknown;
    server.use(
      http.get('*/api/v1/payroll/statutory-settings', () => ok(fresh())),
      states(),
      http.put('*/api/v1/payroll/statutory-settings', async ({ request }) => {
        put = await request.json();
        return ok(fresh({ version: 1, tdsEnabled: true, anyEnabled: true, confirmedBy: 'Test User', confirmedAt: '2026-12-18T10:00:00Z' }));
      }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('switch', { name: 'Deduct TDS on salary' }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Tick the confirmation to save settings with anything switched on')).toBeInTheDocument();
    expect(put).toBeUndefined();
    await user.click(screen.getByRole('checkbox', { name: STATUTORY_CONFIRMATION }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => { expect(put).toMatchObject({ version: 0, tdsEnabled: true, tdsPayableAccountId: 'a-tds', confirm: true, ptSlabs: [] }); });
    expect(await screen.findByText(/Last confirmed by Test User/)).toBeInTheDocument();
    // After saving, the confirmation starts unticked again.
    expect(screen.getByRole('checkbox', { name: STATUTORY_CONFIRMATION })).not.toBeChecked();
  });

  it('puts the backend’s slab refusal on the row it names', async () => {
    server.use(
      http.get('*/api/v1/payroll/statutory-settings', () =>
        ok(fresh({ version: 2, ptSlabs: [{ stateCode: '27', minMonthlyGross: '0.00', maxMonthlyGross: '9000.00', monthlyAmount: '0.00', specialMonth: null, specialAmount: null }, { stateCode: '27', minMonthlyGross: '8000.00', maxMonthlyGross: null, monthlyAmount: '100.00', specialMonth: null, specialAmount: null }] })),
      ),
      states(),
      http.put('*/api/v1/payroll/statutory-settings', () =>
        HttpResponse.json({ success: false, error: { code: 'BUSINESS_RULE_VIOLATION', message: 'Professional tax slabs of state 27 overlap.', details: { rule: 'pt_slabs_invalid', field: 'ptSlabs.1' } } }, { status: 422 }),
      ),
    );
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByLabelText('Slab 2 gross from in rupees')).toHaveValue('8000.00');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Not saved')).toBeInTheDocument();
    // Shown at the top of the form and on the slab row the backend named.
    expect(screen.getAllByText('Professional tax slabs of state 27 overlap.')).toHaveLength(2);
    const row = screen.getByLabelText('Slab 2 state').closest('tr');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('Professional tax slabs of state 27 overlap.')).toBeInTheDocument();
  });

  it('“Create default accounts” fills only the empty account choices', async () => {
    let created = false;
    const withNew = () => fresh({ accountOptions: { liability: [...liability, { id: 'a-esi', name: 'ESI Payable', code: null, subtype: 'other_current_liability' }, { id: 'a-pt', name: 'Professional Tax Payable', code: null, subtype: 'other_current_liability' }], expense } });
    server.use(
      http.get('*/api/v1/payroll/statutory-settings', () => ok(created ? withNew() : fresh({ pfPayableAccountId: 'a-pf' }))),
      states(),
      http.post('*/api/v1/payroll/statutory-settings/default-accounts', () => {
        created = true;
        return ok({ pfPayableAccountId: 'a-pf2', esiPayableAccountId: 'a-esi', ptPayableAccountId: 'a-pt', employerContributionAccountId: 'a-exp', tdsPayableAccountId: 'a-tds', created: ['ESI Payable', 'Professional Tax Payable'] });
      }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Create default accounts' }));
    expect(await screen.findByText(/Created ESI Payable, Professional Tax Payable/)).toBeInTheDocument();
    await waitFor(() => { expect(screen.getByLabelText(/^ESI payable account/)).toHaveValue('a-esi'); });
    expect(screen.getByLabelText(/^Professional tax payable account/)).toHaveValue('a-pt');
    expect(screen.getByLabelText(/^Employer contributions expense account/)).toHaveValue('a-exp');
    expect(screen.getByLabelText(/^PF payable account/)).toHaveValue('a-pf'); // already chosen: kept
  });

  it('is view only without payroll edit permission', async () => {
    server.use(http.get('*/api/v1/payroll/statutory-settings', () => ok(fresh())), states());
    renderPage({ payroll: ['view'] });
    expect(await screen.findByText('View only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create default accounts' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Employee PF rate/)).toBeDisabled();
  });
});
