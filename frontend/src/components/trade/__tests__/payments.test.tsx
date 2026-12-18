import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { customerPaymentConfig } from '@/modules/sales/payments';
import { renderRoute } from '@/test/render';
import { server } from '@/test/server';
import { PaymentFormPage } from '../payments';

const ok = (data: unknown, meta?: unknown) => HttpResponse.json({ success: true, data, ...(meta ? { meta } : {}) });
const customer = { id: 'c-1', displayName: 'Test Customer' };
const invoice = (id: string, number: string, balanceDue: string, status = 'approved') => ({
  id, invoiceNumber: number, customer, invoiceDate: '2026-12-01', dueDate: '2026-12-15', status, overdue: false, total: balanceDue, balanceDue, version: 1,
});

function mockOpenInvoices() {
  server.use(
    http.get('*/api/v1/customers/c-1', () => ok({ ...customer, gstTreatment: 'consumer' })),
    http.get('*/api/v1/invoices', () => ok([invoice('i-1', 'INV-1', '1500.00'), invoice('i-2', 'INV-2', '250.50', 'partially_paid'), invoice('i-3', 'INV-3', '99.00', 'draft')], { page: 1, pageSize: 200, total: 3, totalPages: 1 })),
  );
}

const renderForm = (url: string) =>
  renderRoute(<PaymentFormPage config={customerPaymentConfig} />, { path: '/sales/payments/new', url, extra: [{ path: '/sales/payments/:id', element: <p>Payment page</p> }] });

describe('Record payment', () => {
  it('starts from the invoice it was opened for and lists only open invoices', async () => {
    mockOpenInvoices();
    renderForm('/sales/payments/new?customerId=c-1&invoiceId=i-1');
    expect(await screen.findByLabelText('Amount to apply to INV-1')).toHaveValue('1500.00');
    expect(screen.getByLabelText(/^Amount \(₹\)/)).toHaveValue('1500.00');
    expect(screen.getByText('INV-2')).toBeInTheDocument();
    expect(screen.queryByText('INV-3')).not.toBeInTheDocument(); // drafts are not payable
  });

  it('sends one Idempotency-Key and reuses it when the user retries after a failure', async () => {
    mockOpenInvoices();
    const keys: (string | null)[] = [];
    const bodies: unknown[] = [];
    let calls = 0;
    server.use(
      http.post('*/api/v1/customer-payments', async ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        bodies.push(await request.json());
        calls += 1;
        if (calls === 1) return HttpResponse.json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Temporary failure' } }, { status: 503 });
        return ok({ id: 'p-1', paymentNumber: 'PR-1', customer, paymentDate: '2026-12-17', amount: '1500.00', amountApplied: '1500.00', unusedAmount: '0.00', mode: 'bank_transfer', depositAccountId: 'a-1', reference: null, notes: null, status: 'recorded', voidedAt: null, voidReason: null, allocations: [], version: 1 });
      }),
    );
    const user = userEvent.setup();
    renderForm('/sales/payments/new?customerId=c-1&invoiceId=i-1');
    await screen.findByLabelText('Amount to apply to INV-1');
    await user.click(screen.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => { expect(calls).toBe(1); });
    // No automatic retry: nothing more is sent until the user presses the button again.
    expect(calls).toBe(1);
    await user.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(await screen.findByText('Payment page')).toBeInTheDocument();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(bodies[0]).toMatchObject({ customerId: 'c-1', amount: '1500.00', mode: 'bank_transfer', allocations: [{ invoiceId: 'i-1', amount: '1500.00' }] });
  });

  it('refuses to send more than the payment amount to invoices', async () => {
    mockOpenInvoices();
    let posted = false;
    server.use(http.post('*/api/v1/customer-payments', () => { posted = true; return ok({}); }));
    const user = userEvent.setup();
    renderForm('/sales/payments/new?customerId=c-1&invoiceId=i-1');
    await screen.findByLabelText('Amount to apply to INV-1');
    const amount = screen.getByLabelText(/^Amount \(₹\)/);
    await user.clear(amount);
    await user.type(amount, '1000');
    expect(await screen.findByText(/more than the available/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(screen.getByText('Fix the highlighted fields before saving.')).toBeInTheDocument();
    expect(posted).toBe(false);
  });
});
