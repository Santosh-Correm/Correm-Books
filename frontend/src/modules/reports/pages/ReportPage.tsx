import { Link, useParams } from 'react-router';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { NoResultsIcon } from '@/constants/icons';
import { findReport } from '../catalog';
import { ReportScreen } from '../components/ReportScreen';

/** /reports/:report — any of the backend's reports by its slug. */
export default function ReportPage() {
  const { report } = useParams();
  const def = findReport(report);
  if (!def) {
    return (
      <PageContainer>
        <PageHeader title="Report not found" breadcrumbs={[{ label: 'Reports', to: '/reports' }, { label: 'Not found' }]} />
        <Card>
          <EmptyState
            icon={<NoResultsIcon />}
            title="There is no such report"
            description="The link may be mistyped, or the report is not one CORREM BOOKS offers."
            action={
              <Button asChild variant="secondary">
                <Link to="/reports">All reports</Link>
              </Button>
            }
          />
        </Card>
      </PageContainer>
    );
  }
  return <ReportScreen key={def.slug} def={def} />;
}
