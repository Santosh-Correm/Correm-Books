import { cn } from '@/utils/cn';

/** HRMS progress bar: blue fill on a light track. */
export function Progress({ value, label, className }: { value: number; label: string; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} className={cn('h-2.5 w-full overflow-hidden rounded-full bg-surface-hover', className)}>
      <div className="h-full rounded-full bg-accent transition-[width] duration-(--duration-base)" style={{ width: `${String(v)}%` }} />
    </div>
  );
}
