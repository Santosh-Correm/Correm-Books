import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { invoiceConfig } from '@/modules/sales/docs';
import { renderRoute } from '@/test/render';
import { server } from '@/test/server';
import { DocListPage } from '../DocListPage';

const customer = { id: 'c-1', displayName: 'Test Customer' };
function mockInvoices() {
  server.use(
    http.get('*/api/v1/invoices', ({ request }) => {
      const status = new URL(request.url).searchParams.get('status');
      const rows = [
        { id: 'i-1', invoiceNumber: 'INV-000001', customer, invoiceDate: '2026-12-01', dueDate: '2026-12-15', status: 'approved', overdue: true, total: '1234567.50', balanceDue: '1234567.50', version: 1 },
        { id: 'i-2', invoiceNumber: 'INV-000002', customer, invoiceDate: '2026-12-02', dueDate: '2026-12-16', status: 'paid', overdue: false, total: '100.00', balanceDue: '0.00', version: 2 },
      ].filter((r) => !status || r.status === status);
      return HttpResponse.json({ success: true, data: rows, meta: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 } });
    }),
  );
}

describe('Invoice list', () => {
  it('shows backend rows with exact Indian-formatted amounts and overdue status', async () => {
    mockInvoices();
    renderRoute(<DocListPage config={invoiceConfig} />, { path: '/sales/invoices', url: '/sales/invoices' });
    const row = (await screen.findByRole('link', { name: 'INV-000001' })).closest('tr');
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getAllByText('₹12,34,567.50')).toHaveLength(2);
    expect(cells.getByText(/overdue/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /New invoice/ })).toBeInTheDocument();
  });

  it('passes the status filter from the URL to the API', async () => {
    mockInvoices();
    renderRoute(<DocListPage config={invoiceConfig} />, { path: '/sales/invoices', url: '/sales/invoices?status=paid' });
    expect(await screen.findByRole('link', { name: 'INV-000002' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'INV-000001' })).not.toBeInTheDocument();
  });

  it('offers no create action to a viewer', async () => {
    mockInvoices();
    renderRoute(<DocListPage config={invoiceConfig} />, { path: '/sales/invoices', url: '/sales/invoices', role: 'viewer' });
    await screen.findByRole('link', { name: 'INV-000001' });
    expect(screen.queryByRole('link', { name: /New invoice/ })).not.toBeInTheDocument();
  });
});
