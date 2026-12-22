import { cn } from '@/utils/cn';

/** CORREM BOOKS mark in the Correm suite style (navy disc, yellow letter, thin yellow ring, like the HRMS mark) — original artwork. */
export function LogoMark({ className }: { className?: string }) {
  // Checklist 5: navy circle, bold yellow letter, 1px yellow ring at 40%. Small size 28px.
  return (
    <span aria-hidden="true" className={cn('flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-navy text-xs font-bold text-brand-amber ring-1 ring-brand-amber/40', className)}>
      B
    </span>
  );
}

/** Logo mark + app name + version line. `responsive` hides the name below 768px (top bar). */
export function Logo({ version, compact = false, responsive = false }: { version?: string; compact?: boolean; responsive?: boolean }) {
  const build = import.meta.env.PROD ? 'Production' : 'Development';
  return (
    <span className="flex shrink-0 items-center gap-2 rounded-md px-1.5 py-1" title={version ? `Version ${version} · build ${build}` : 'CORREM BOOKS'}>
      <LogoMark />
      {!compact && (
        <span className={cn('flex-col', responsive ? 'hidden md:flex' : 'flex')}>
          <span className="text-base leading-5 font-semibold text-foreground">Books</span>
          {version && <span className="text-[11px] leading-3 text-muted-foreground">v{version}</span>}
          <span className="sr-only">CORREM BOOKS</span>
        </span>
      )}
    </span>
  );
}
