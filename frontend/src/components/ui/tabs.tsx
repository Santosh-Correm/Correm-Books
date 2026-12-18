import { Tabs as T } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';

export const Tabs = T.Root;

export function TabsList({ children, className, label }: { children: ReactNode; className?: string; label: string }) {
  return (
    <T.List aria-label={label} className={cn('flex gap-1 overflow-x-auto border-b border-border scrollbar-thin', className)}>
      {children}
    </T.List>
  );
}

/** `issues` marks a tab holding fields with errors (shown as a count and announced). */
export function TabsTrigger({ value, children, issues = 0 }: { value: string; children: ReactNode; issues?: number }) {
  return (
    <T.Trigger
      value={value}
      className="-mb-px inline-flex items-center gap-1.5 border-b-2 border-transparent px-3 py-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground data-[state=active]:border-accent data-[state=active]:text-accent"
    >
      {children}
      {issues > 0 && (
        <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-xs font-semibold text-white">
          {issues}
          <span className="sr-only"> {issues === 1 ? 'field needs' : 'fields need'} attention</span>
        </span>
      )}
    </T.Trigger>
  );
}

/** `keepMounted` keeps form fields of hidden tabs mounted, so their values and errors stay. */
export function TabsContent({ value, children, className, keepMounted = false }: { value: string; children: ReactNode; className?: string; keepMounted?: boolean }) {
  return (
    <T.Content value={value} forceMount={keepMounted || undefined} className={cn('pt-5 outline-none data-[state=inactive]:hidden', className)}>
      {children}
    </T.Content>
  );
}
