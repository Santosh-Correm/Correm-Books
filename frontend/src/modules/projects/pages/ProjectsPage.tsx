import { RequirePermission } from '@/app/route-guards/require-permission';
import { NotAvailablePage } from '@/components/feedback/not-available-page';

export default function ProjectsPage() {
  return (
    <RequirePermission resource="projects">
      <NotAvailablePage
        title="Projects"
        feature="Projects and timesheets"
        reason="Projects, tasks, timesheets, billable hours and project profitability are not built in the backend yet. Billable expenses can already be marked against a customer in Expenses."
        alternatives={[{ label: 'Go to Expenses', to: '/expenses' }]}
      />
    </RequirePermission>
  );
}
