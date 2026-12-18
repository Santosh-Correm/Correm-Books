import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/utils/cn';

/** HRMS card: white surface, 1 px border, 12 px radius, no shadow. */
export function Card({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <section className={cn('rounded-lg border border-border bg-surface', className)} {...props} />;
}

export function CardHeader({ title, description, action, className, titleId }: { title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string; titleId?: string }) {
  return (
    <div className={cn('flex items-start justify-between gap-4 px-5 pt-5 pb-3', className)}>
      <div className="min-w-0">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {title}
        </h2>
        {description && <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-5 pb-5', className)} {...props} />;
}

/** HRMS inner panel: muted fill inside a card. */
export function Panel({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-md border border-border bg-surface-muted p-4', className)} {...props} />;
}
