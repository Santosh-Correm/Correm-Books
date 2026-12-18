import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';

/** Label/value pairs for record details. Empty values show an em dash. */
export function DescriptionList({ items, columns = 2, className }: { items: { label: string; value: ReactNode; wide?: boolean }[]; columns?: 1 | 2 | 3; className?: string }) {
  const cols = { 1: '', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3' }[columns];
  return (
    <dl className={cn('grid grid-cols-1 gap-x-8 gap-y-4', cols, className)}>
      {items.map((i) => (
        <div key={i.label} className={cn('min-w-0', i.wide && 'sm:col-span-full')}>
          <dt className="text-[13px] text-muted-foreground">{i.label}</dt>
          <dd className="mt-0.5 text-sm break-words text-foreground">{i.value === null || i.value === undefined || i.value === '' ? '—' : i.value}</dd>
        </div>
      ))}
    </dl>
  );
}
