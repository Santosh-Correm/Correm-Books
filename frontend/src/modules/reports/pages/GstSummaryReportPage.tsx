import { reportBySlug } from '../catalog';
import { ReportScreen } from '../components/ReportScreen';

/** /reports/gst-summary — guarded by gst:view (the endpoint's permission), not reports:view. */
export default function GstSummaryReportPage() {
  return <ReportScreen def={reportBySlug('gst-summary')} />;
}
