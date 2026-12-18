import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/utils/cn';

/**
 * HRMS stat tile: icon + label, then the value. A tile whose value is zero or
 * empty gets the dashed border (as in HRMS); a linked tile is one big link.
 */
export function StatTile({ label, value, icon, empty = false, to, hint, className }: { label: string; value: ReactNode; icon?: ReactNode; empty?: boolean; to?: string; hint?: ReactNode; className?: string }) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-[15px] text-foreground-secondary [&_svg]:size-4">
        {icon}
        {label}
      </span>
      <span className="mt-2 block text-2xl font-semibold text-foreground tabular">{value}</span>
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </>
  );
  const cls = cn('block rounded-lg border bg-surface p-4', empty ? 'border-dashed border-border-strong' : 'border-border', to && 'transition-colors hover:border-accent hover:bg-surface-hover', className);
  return to ? (
    <Link to={to} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
