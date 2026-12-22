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
      <span className="flex items-center gap-1.5 text-sm leading-5 font-medium text-foreground-secondary [&_svg]:size-4 [&_svg]:shrink-0">
        {icon}
        {label}
      </span>
      <span className={cn('mt-auto block pt-1 text-xl leading-7 font-semibold tabular', empty ? 'text-muted-foreground' : 'text-foreground')}>{value}</span>
      {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
    </>
  );
  // Checklist 15.2: white tile, 1px border, 12px radius; a zero value only changes the border (dashed) and the number (muted).
  const cls = cn('flex h-full flex-col rounded-lg border bg-surface px-3 py-2.5 sm:px-3.5 sm:py-3', empty ? 'border-dashed border-border-strong' : 'border-border', to && 'transition-colors duration-150 hover:border-border-strong', className);
  return to ? (
    <Link to={to} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
