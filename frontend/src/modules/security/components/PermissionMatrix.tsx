import { CheckIcon } from '@/constants/icons';
import { RESOURCES, type Action, type Resource } from '@/utils/permissions';

const ACTIONS: { key: Action; label: string }[] = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'delete', label: 'Delete' },
  { key: 'approve', label: 'Approve' },
  { key: 'export', label: 'Export' },
];

export const RESOURCE_LABELS: Record<Resource, string> = {
  customers: 'Customers',
  vendors: 'Vendors',
  items: 'Items',
  sales: 'Sales',
  purchases: 'Purchases',
  expenses: 'Expenses',
  banking: 'Banking',
  accounting: 'Accounting',
  gst: 'GST',
  reports: 'Reports',
  projects: 'Projects and timesheets',
  employees: 'Employees',
  payroll: 'Payroll',
  approvals: 'Approvals',
  documents: 'Documents and attachments',
  settings: 'Settings',
  integrations: 'Integrations',
  audit: 'Audit log',
  users: 'Users',
};

/** The signed-in user's permissions (from GET /me) as a resource × action grid. */
export function PermissionMatrix({ permissions }: { permissions: Partial<Record<string, readonly string[]>> }) {
  return (
    <div className="w-full overflow-x-auto scrollbar-thin">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">My permissions by area and action</caption>
        <thead className="bg-surface-muted">
          <tr className="border-b border-border">
            <th scope="col" className="h-10 px-5 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">Area</th>
            {ACTIONS.map((a) => (
              <th key={a.key} scope="col" className="h-10 px-3 text-center text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {a.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {RESOURCES.map((r) => {
            const granted = permissions[r] ?? [];
            return (
              <tr key={r} className="border-b border-border last:border-b-0 hover:bg-surface-muted">
                <th scope="row" className="px-5 py-2.5 text-left font-medium text-foreground">
                  {RESOURCE_LABELS[r]}
                  {granted.length === 0 && <span className="ml-2 text-xs font-normal text-muted-foreground">no access</span>}
                </th>
                {ACTIONS.map((a) => {
                  const ok = granted.includes(a.key);
                  return (
                    <td key={a.key} className="px-3 py-2.5 text-center">
                      {ok ? (
                        <span className="inline-flex size-6 items-center justify-center rounded-full bg-success-soft text-success">
                          <CheckIcon className="size-3.5" aria-hidden="true" />
                          <span className="sr-only">Allowed</span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">Not allowed</span>
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
