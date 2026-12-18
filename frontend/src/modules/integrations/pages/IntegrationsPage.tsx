import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  BankingIcon, CardIcon, CustomersIcon, DocumentIcon, DownloadIcon, ExternalLinkIcon, GstIcon, ReportsIcon, SecurityIcon, SendIcon, UploadIcon, VendorsIcon, WaitingIcon,
} from '@/constants/icons';
import type { Resource } from '@/utils/permissions';

const OPENAPI_URL = '/api/docs/openapi.json';

/** Whether this server publishes its OpenAPI document (the backend serves it outside production only). */
function useOpenApiAvailable() {
  return useQuery({
    queryKey: ['integrations', 'openapi-available'],
    queryFn: async ({ signal }) => {
      const res = await fetch(OPENAPI_URL, { method: 'HEAD', credentials: 'same-origin', signal });
      return res.ok;
    },
    staleTime: 10 * 60_000,
    retry: false,
  });
}

interface DataRow {
  icon: typeof CustomersIcon;
  title: string;
  description: string;
  actions: { label: string; kind: 'link' | 'download'; to: string; icon: ReactNode; permission: [Resource, 'create' | 'export' | 'view']; denied: string }[];
}

const DATA: DataRow[] = [
  {
    icon: CustomersIcon,
    title: 'Customers',
    description: 'Import customers from a CSV file in the same columns as the export, or export all customers.',
    actions: [
      { label: 'Import from CSV', kind: 'link', to: '/customers', icon: <UploadIcon />, permission: ['customers', 'create'], denied: 'Importing needs permission to create customers.' },
      { label: 'Export as CSV', kind: 'download', to: '/api/v1/customers/export', icon: <DownloadIcon />, permission: ['customers', 'export'], denied: 'Exporting needs the customers export permission.' },
    ],
  },
  {
    icon: VendorsIcon,
    title: 'Vendors',
    description: 'Import vendors from a CSV file in the same columns as the export, or export all vendors.',
    actions: [
      { label: 'Import from CSV', kind: 'link', to: '/vendors', icon: <UploadIcon />, permission: ['vendors', 'create'], denied: 'Importing needs permission to create vendors.' },
      { label: 'Export as CSV', kind: 'download', to: '/api/v1/vendors/export', icon: <DownloadIcon />, permission: ['vendors', 'export'], denied: 'Exporting needs the vendors export permission.' },
    ],
  },
  {
    icon: BankingIcon,
    title: 'Bank statements',
    description: 'Import a bank statement CSV into a bank account, then categorise and match its lines.',
    actions: [{ label: 'Open Banking', kind: 'link', to: '/banking', icon: <UploadIcon />, permission: ['banking', 'create'], denied: 'Importing statements needs permission to create banking records.' }],
  },
  {
    icon: ReportsIcon,
    title: 'Reports',
    description: 'Every report can be downloaded as CSV with the dates and options on screen.',
    actions: [{ label: 'Open Reports', kind: 'link', to: '/reports', icon: <DownloadIcon />, permission: ['reports', 'export'], denied: 'Downloading reports needs the reports export permission.' }],
  },
];

type ConnectorStatus = 'managed' | 'unavailable';
const CONNECTORS: { icon: typeof GstIcon; name: string; description: string; status: ConnectorStatus; note?: ReactNode }[] = [
  {
    icon: SecurityIcon,
    name: 'Correm Suite single sign-on',
    description: 'Sign-in, users, roles and seats come from Correm Suite. There is nothing to connect here.',
    status: 'managed',
  },
  {
    icon: BankingIcon,
    name: 'Bank feeds',
    description: 'Automatic import of bank transactions from your bank.',
    status: 'unavailable',
    note: 'Import statements as CSV from Banking instead.',
  },
  {
    icon: GstIcon,
    name: 'GST Network (GSP)',
    description: 'Filing GSTR-1 and GSTR-3B, e-invoicing (IRN) and e-way bills through a GST Suvidha Provider.',
    status: 'unavailable',
    note: 'GSTIN checks in CORREM BOOKS are offline and structural only; nothing is sent to or verified with the GST Network.',
  },
  {
    icon: CardIcon,
    name: 'Payment gateways',
    description: 'Online payment links on invoices and automatic recording of gateway payments.',
    status: 'unavailable',
    note: 'Record payments received manually in Sales.',
  },
  {
    icon: SendIcon,
    name: 'Email delivery',
    description: 'Sending invoices, statements and payment reminders by email from CORREM BOOKS.',
    status: 'unavailable',
    note: 'Download or print documents and send them yourself.',
  },
];

function StatusBadge({ status }: { status: ConnectorStatus }) {
  return status === 'managed' ? (
    <Badge tone="success">
      <SecurityIcon aria-hidden="true" /> Managed by Correm Suite
    </Badge>
  ) : (
    <Badge tone="neutral">
      <WaitingIcon aria-hidden="true" /> Not available yet
    </Badge>
  );
}

/** Integrations & APIs: the API reference, the real CSV import/export paths and an honest list of connectors. */
export default function IntegrationsPage() {
  const { can } = useSession();
  const openapi = useOpenApiAvailable();

  return (
    <PageContainer>
      <PageHeader title="Integrations & APIs" description="Connect CORREM BOOKS to other systems, and move data in and out." />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-1">
          <CardHeader title="API reference" description="The REST API that this web app uses, described as an OpenAPI 3 document." />
          <CardBody className="space-y-4 text-sm text-foreground-secondary">
            <div aria-live="polite">
              {openapi.isPending && <Skeleton className="h-6 w-48" />}
              {openapi.data === true && <Badge tone="success">Published on this server</Badge>}
              {(openapi.data === false || openapi.error) && <Badge tone="neutral">Not published on this server</Badge>}
            </div>
            {openapi.data === true ? (
              <Button asChild variant="secondary" icon={<DocumentIcon />}>
                <a href={OPENAPI_URL} target="_blank" rel="noopener noreferrer">
                  Open the OpenAPI document <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </Button>
            ) : (
              !openapi.isPending && <p>The backend publishes the document at <span className="font-mono text-xs">{OPENAPI_URL}</span> in development and test environments only. Ask your administrator for a copy.</p>
            )}
            <p>Requests are authenticated with your Correm Suite session; every endpoint checks the same role permissions as this app. Changes need the <span className="font-mono text-xs">X-App-Request: 1</span> header.</p>
            <p className="flex items-start gap-2">
              <WaitingIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>API keys, OAuth apps and webhooks are not available yet, so other systems cannot call the API on their own.</span>
            </p>
          </CardBody>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader title="Import and export data" description="CSV files in and out of CORREM BOOKS. Contact imports are all-or-nothing: if any row has an error, nothing is saved." />
          <CardBody>
            <ul className="divide-y divide-border">
              {DATA.map((d) => (
                <li key={d.title} className="flex flex-wrap items-start gap-4 py-4 first:pt-0 last:pb-0">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent" aria-hidden="true">
                    <d.icon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-foreground">{d.title}</p>
                    <p className="text-sm text-muted-foreground">{d.description}</p>
                    {d.actions.filter((a) => !can(a.permission[0], a.permission[1])).map((a) => (
                      <p key={a.label} className="mt-1 text-xs text-muted-foreground">{a.denied}</p>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {d.actions
                      .filter((a) => can(a.permission[0], a.permission[1]))
                      .map((a) =>
                        a.kind === 'download' ? (
                          <Button key={a.label} asChild variant="secondary" size="sm" icon={a.icon}>
                            <a href={a.to} download>{a.label}</a>
                          </Button>
                        ) : (
                          <Button key={a.label} asChild variant="secondary" size="sm" icon={a.icon}>
                            <Link to={a.to}>{a.label}</Link>
                          </Button>
                        ),
                      )}
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted-foreground">Customer and vendor imports open from the list page: choose “More actions”, then “Import from CSV”.</p>
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Connectors" description="Each connector's real status. None of these can be switched on from here until the backend supports it." />
        <CardBody>
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {CONNECTORS.map((c) => (
              <li key={c.name} className="flex flex-col gap-3 rounded-lg border border-border p-4">
                <div className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-hover text-foreground-secondary" aria-hidden="true">
                    <c.icon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-foreground">{c.name}</p>
                    <div className="mt-1"><StatusBadge status={c.status} /></div>
                  </div>
                </div>
                <p className="text-sm text-foreground-secondary">{c.description}</p>
                {c.note && <p className="text-xs text-muted-foreground">{c.note}</p>}
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </PageContainer>
  );
}
