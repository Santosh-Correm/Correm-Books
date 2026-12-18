import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { DocListPage } from '@/components/trade/DocListPage';
import { renderRoute } from '@/test/render';
import { server } from '@/test/server';
import { challanTypeLabel, deliveryChallanConfig } from '../delivery-challans';

const customer = { id: 'c-1', displayName: 'Test Customer' };
const rows = [
  { id: 'd-1', challanNumber: 'DC-000001', customer, challanDate: '2026-12-01', challanType: 'job_work', reference: null, status: 'delivered', invoiced: true, displayStatus: 'invoiced', total: '1180.00', version: 3 },
  { id: 'd-2', challanNumber: 'DC-000002', customer, challanDate: '2026-12-02', challanType: 'supply_on_approval', reference: 'REF-9', status: 'open', invoiced: false, displayStatus: 'open', total: '500.00', version: 2 },
];

function mockChallans(seen: URLSearchParams[] = []) {
  server.use(
    http.get('*/api/v1/delivery-challans', ({ request }) => {
      const q = new URL(request.url).searchParams;
      seen.push(q);
      const data = rows.filter((r) => (!q.get('status') || r.displayStatus === q.get('status')) && (!q.get('challanType') || r.challanType === q.get('challanType')));
      return HttpResponse.json({ success: true, data, meta: { page: 1, pageSize: 25, total: data.length, totalPages: 1 } });
    }),
  );
}

describe('Delivery challan list', () => {
  it('shows the challan type and the derived "Invoiced" status', async () => {
    mockChallans();
    renderRoute(<DocListPage config={deliveryChallanConfig} />, { path: '/sales/delivery-challans', url: '/sales/delivery-challans' });
    const invoiced = within((await screen.findByRole('link', { name: 'DC-000001' })).closest('tr') as HTMLElement);
    expect(invoiced.getByText('Job work')).toBeInTheDocument();
    expect(invoiced.getByText(/invoiced/i)).toBeInTheDocument();
    const open = within(screen.getByRole('link', { name: 'DC-000002' }).closest('tr') as HTMLElement);
    expect(open.getByText('Supply on approval')).toBeInTheDocument();
    expect(open.getByText('REF-9')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /New delivery challan/ })).toBeInTheDocument();
  });

  it('sends the status and challan type filters from the URL to the API', async () => {
    const seen: URLSearchParams[] = [];
    mockChallans(seen);
    renderRoute(<DocListPage config={deliveryChallanConfig} />, { path: '/sales/delivery-challans', url: '/sales/delivery-challans?status=invoiced&docType=job_work' });
    expect(await screen.findByRole('link', { name: 'DC-000001' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'DC-000002' })).not.toBeInTheDocument();
    expect(seen.at(-1)?.get('status')).toBe('invoiced');
    expect(seen.at(-1)?.get('challanType')).toBe('job_work');
  });

  it('offers no create action to a viewer', async () => {
    mockChallans();
    renderRoute(<DocListPage config={deliveryChallanConfig} />, { path: '/sales/delivery-challans', url: '/sales/delivery-challans', role: 'viewer' });
    await screen.findByRole('link', { name: 'DC-000001' });
    expect(screen.queryByRole('link', { name: /New delivery challan/ })).not.toBeInTheDocument();
  });

  it('labels every challan type the way Zoho does', () => {
    expect(['job_work', 'supply_on_approval', 'supply_of_liquid_gas', 'others'].map(challanTypeLabel)).toEqual(['Job work', 'Supply on approval', 'Supply of liquid gas', 'Others']);
  });
});
