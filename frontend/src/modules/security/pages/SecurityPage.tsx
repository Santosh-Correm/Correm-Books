import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DescriptionList } from '@/components/data-display/description-list';
import { NotAvailable } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { HistoryIcon } from '@/constants/icons';
import { formatDateTime } from '@/utils/dates';
import { ROLE_LABELS } from '@/utils/permissions';
import { PermissionMatrix } from '../components/PermissionMatrix';
import { AUTH_METHOD_LABELS, SessionsCard } from '../components/SessionsCard';

const ROLE_SUMMARY: Record<string, string> = {
  admin: 'Full access to every area, including settings and exports.',
  accountant: 'Records and approves transactions, runs and exports reports; can view settings.',
  staff: 'Creates and edits day-to-day records; cannot approve, delete or see reports.',
  viewer: 'Read-only access to records and reports.',
};

/** Security: my account, role, permissions and sessions; the audit log; user management stays in Correm Suite. */
export default function SecurityPage() {
  const { me, can } = useSession();
  const role = ROLE_LABELS[me.role] ?? me.role;
  return (
    <PageContainer>
      <PageHeader title="Security & Users" description="Your account, what your role allows, where you are signed in, and the audit log." />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="My account" description="From your Correm Suite identity; change your name or email in Correm Suite." />
          <CardBody>
            <DescriptionList
              items={[
                { label: 'Name', value: me.user.name },
                { label: 'Email', value: me.user.email },
                { label: 'Organisation', value: me.organisation.name },
                { label: 'Role', value: <Badge tone="accent">{role}</Badge> },
                { label: 'Signed in with', value: AUTH_METHOD_LABELS[me.session.authMethod] ?? me.session.authMethod },
                { label: 'This session ends', value: `${formatDateTime(me.session.idleExpiresAt)} if idle, at the latest ${formatDateTime(me.session.absoluteExpiresAt)}` },
                { label: 'Application', value: `${me.app.name} ${me.app.version}` },
              ]}
            />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Audit log" description="Every change to your organisation's records, who made it and when." />
          <CardBody>
            {can('audit', 'view') ? (
              <Button asChild variant="secondary" icon={<HistoryIcon />}>
                <Link to="/security/audit-log">Open the audit log</Link>
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">Your role cannot view the audit log.</p>
            )}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title={`My permissions · ${role}`} description={ROLE_SUMMARY[me.role] ?? 'Permissions come from your role in Correm Suite. The backend checks them on every request.'} />
        <CardBody className="-mx-5 -mb-5 px-0 pb-0">
          <PermissionMatrix permissions={me.permissions} />
        </CardBody>
      </Card>

      <div className="mt-6">
        <SessionsCard />
      </div>

      <Card className="mt-6">
        <CardHeader title="Users and roles" />
        <NotAvailable
          feature="User and role management in CORREM BOOKS"
          reason="People, their roles and seats are managed in Correm Suite, which signs users in to CORREM BOOKS. CORREM BOOKS has no user or role API, so nothing here can add, remove or change users. Ask an administrator of your organisation in Correm Suite."
          className="py-8"
        />
      </Card>
    </PageContainer>
  );
}
