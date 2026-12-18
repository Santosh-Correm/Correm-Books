import { NotAvailablePage } from '@/components/feedback/not-available-page';
import { Card, CardBody, CardHeader } from '@/components/ui/card';

const MISSING = [
  { name: 'GSTR-1', what: 'Outward supplies return (invoices, credit notes, HSN summary) prepared and uploaded to the GST Network.' },
  { name: 'GSTR-3B', what: 'Monthly or quarterly summary return with tax payment and input tax credit set-off.' },
  { name: 'e-Invoicing (IRN)', what: 'Registering invoices with the Invoice Registration Portal to get an IRN and signed QR code.' },
  { name: 'e-Way bills', what: 'Generating e-way bills for the movement of goods.' },
  { name: 'GSTR-2A / 2B matching', what: 'Reconciling your purchase register with suppliers’ filed returns.' },
];

/** GST filing, e-invoicing and e-way bills need a GST Suvidha Provider integration (gap G-10). Never simulated. */
export default function FilingPage() {
  return (
    <NotAvailablePage
      title="Returns & e-invoicing"
      feature="GST return filing and e-invoicing"
      breadcrumbs={[{ label: 'GST & Tax', to: '/gst' }, { label: 'Returns & e-invoicing' }]}
      reason={
        <>
          Filing GST returns, generating e-invoice IRNs and e-way bills requires an integration with a GST Suvidha Provider (GSP), which CORREM BOOKS does
          not have. Nothing is prepared, uploaded or submitted to the GST Network from here, and no filing status is ever shown as complete. The GST summary
          gives the figures from your books to file on the GST portal or through your tax practitioner.
        </>
      }
      alternatives={[{ label: 'Open the GST summary', to: '/gst' }]}
    >
      <Card className="mt-6">
        <CardHeader title="Not integrated" description="These statutory services are not available in CORREM BOOKS." />
        <CardBody>
          <ul className="divide-y divide-border">
            {MISSING.map((m) => (
              <li key={m.name} className="flex flex-col gap-0.5 py-3 sm:flex-row sm:gap-6">
                <span className="w-48 shrink-0 text-sm font-medium text-foreground">{m.name}</span>
                <span className="text-sm text-foreground-secondary">{m.what}</span>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </NotAvailablePage>
  );
}
