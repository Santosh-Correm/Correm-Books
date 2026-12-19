import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { cn } from '@/utils/cn';

const REPORTS = [
  { key: 'inventory-summary', label: 'Inventory summary', to: '/inventory/reports/inventory-summary', reports: false },
  { key: 'valuation', label: 'Inventory valuation', to: '/inventory/reports/valuation', reports: true },
  { key: 'movement-summary', label: 'Stock movement summary', to: '/inventory/reports/movement-summary', reports: true },
] as const;

/** Links between the three inventory reports (valuation and movements need reports:view, like their endpoints). */
export function InventoryReportTabs({ current }: { current: (typeof REPORTS)[number]['key'] }) {
  const { can } = useSession();
  const visible = REPORTS.filter((r) => !r.reports || can('reports', 'view'));
  if (visible.length < 2) return null;
  return (
    <nav aria-label="Inventory reports" className="mb-5 flex flex-wrap gap-2 border-b border-border print-hidden">
      {visible.map((r) => (
        <Link
          key={r.key}
          to={r.to}
          aria-current={r.key === current ? 'page' : undefined}
          className={cn('-mb-px border-b-2 px-3 py-2 text-sm', r.key === current ? 'border-accent font-medium text-accent' : 'border-transparent text-foreground-secondary hover:text-foreground')}
        >
          {r.label}
        </Link>
      ))}
    </nav>
  );
}
