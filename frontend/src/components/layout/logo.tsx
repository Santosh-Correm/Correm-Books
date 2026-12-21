import { cn } from '@/utils/cn';

/** CORREM BOOKS mark in the Correm suite style (navy disc, yellow letter, thin yellow ring, like the HRMS mark) — original artwork. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-navy text-[15px] font-bold text-brand-amber ring-1 ring-brand-amber/40', className)}>
      B
    </span>
  );
}

export function Logo({ version, compact = false }: { version?: string; compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5" title="CORREM BOOKS">
      <LogoMark />
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="text-[17px] font-semibold text-foreground">Books</span>
          {version && <span className="mt-0.5 text-[11px] text-muted-foreground">v{version}</span>}
          <span className="sr-only">CORREM BOOKS</span>
        </span>
      )}
    </span>
  );
}
