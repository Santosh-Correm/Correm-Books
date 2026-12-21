import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { useTour } from '@/components/layout/tour/tour';
import { Button } from '@/components/ui/button';
import { TourIcon } from '@/constants/icons';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import type { Permission } from '@/utils/permissions';

interface Topic {
  title: string;
  to: string;
  permission?: Permission;
  steps: string[];
}

/** Main screens and how to use them (the same content as docs/BUBBLE_HELP.md for the suite's Bubble). */
const TOPICS: Topic[] = [
  {
    title: 'Sales: from quote to payment',
    to: '/sales/invoices',
    permission: ['sales', 'view'],
    steps: [
      'Create an estimate or sales order, then convert it to an invoice (or create the invoice directly).',
      'Approve the invoice to post it to the books; then record the customer payment against it.',
      'Use credit notes for returns, delivery challans for goods sent without a sale, and recurring invoices for repeat billing.',
    ],
  },
  {
    title: 'Purchases: from order to payment',
    to: '/purchases/bills',
    permission: ['purchases', 'view'],
    steps: [
      'Raise a purchase order, then record the vendor’s bill against it.',
      'Approve the bill to post it; record vendor payments, vendor credits and purchase returns.',
      'Recurring bills create Open bills on schedule for rent and other repeat costs.',
    ],
  },
  {
    title: 'Items, stock and warehouses',
    to: '/inventory/stock',
    permission: ['items', 'view'],
    steps: [
      'Turn on “Track inventory” for goods and enter opening stock per warehouse.',
      'Approved bills and credit notes bring stock in; approved invoices and vendor credits take it out. Stock is valued first-in, first-out.',
      'Use inventory adjustments for damage or stock counts, and transfer orders to move stock between warehouses. Stock never goes below zero.',
    ],
  },
  {
    title: 'GST returns and e-invoicing',
    to: '/gst/returns',
    permission: ['gst', 'view'],
    steps: [
      'GSTR-1 and GSTR-3B are prepared from your approved documents; download them and file on the GST portal yourself.',
      'After filing, record the ARN and date with “Mark as filed”. CORREM BOOKS is not connected to the GST portal or the IRP.',
      'For e-invoicing, download the e-invoice JSON, generate the IRN on the IRP, then record the IRN here.',
    ],
  },
  {
    title: 'Accounting, banking and reports',
    to: '/reports',
    permission: ['reports', 'view'],
    steps: [
      'Manual journals, chart of accounts, budgets and the transaction lock live under Accounting.',
      'Import bank statements and match or categorise each line under Banking.',
      'Profit and loss, balance sheet, cash flow, ageing and GST reports are always worked out from the ledger.',
    ],
  },
  {
    title: 'Employees, payroll and projects',
    to: '/employees',
    permission: ['employees', 'view'],
    steps: [
      'Payroll is entered by you; PF, ESI and professional tax are calculated only from the rates you enter in Payroll settings and are not verified as statutorily compliant.',
      'Projects collect timesheets and are invoiced by project, task or staff hours, or for a fixed cost.',
    ],
  },
];

/** Help & Tutorial: what CORREM BOOKS does and how the main screens fit together. */
export default function HelpPage() {
  const { can } = useSession();
  const tour = useTour();
  const topics = TOPICS.filter((t) => !t.permission || can(t.permission[0], t.permission[1]));
  return (
    <PageContainer>
      <PageHeader
        title="Help & Tutorial"
        description="CORREM BOOKS is the accounting app of Correm Suite: sales, purchases, stock, GST, banking, payroll and reports for Indian businesses. For anything else, ask Bubble, the suite’s support assistant."
        actions={<Button icon={<TourIcon aria-hidden="true" />} onClick={() => { tour.start(); }}>Take the guided tour</Button>}
      />
      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {topics.map((t) => (
          <li key={t.title}>
            <Card className="h-full">
              <CardHeader title={t.title} />
              <CardBody>
                <ol className="list-decimal space-y-2 pl-5 text-sm text-foreground">
                  {t.steps.map((s) => <li key={s}>{s}</li>)}
                </ol>
                <Link to={t.to} className="mt-4 inline-block text-sm font-medium text-accent underline-offset-4 hover:underline">
                  Open {t.title.split(':')[0]?.toLowerCase()}
                </Link>
              </CardBody>
            </Card>
          </li>
        ))}
      </ul>
    </PageContainer>
  );
}
