import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ErrorState } from '@/components/feedback/states';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/utils/cn';

/** Loading, error and "updating" states around a report body. */
export function ReportFrame<T>({ query, enabled, children, waiting }: { query: UseQueryResult<T>; enabled: boolean; children: (data: T) => ReactNode; waiting?: ReactNode }) {
  if (!enabled && !query.data) {
    return <Card>{waiting ?? <ReportSkeleton />}</Card>;
  }
  if (query.error && !query.data) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} title="Could not run this report" />
      </Card>
    );
  }
  if (!query.data) {
    return (
      <Card>
        <ReportSkeleton />
      </Card>
    );
  }
  const updating = query.isPlaceholderData;
  return (
    <Card aria-busy={updating || undefined} className={cn('overflow-hidden transition-opacity print:border-0', updating && 'opacity-60')}>
      {query.error && (
        <p role="alert" className="border-b border-border bg-danger-soft px-5 py-2 text-sm text-danger print-hidden">
          The report could not be refreshed; the figures below are from the previous run.
        </p>
      )}
      {children(query.data)}
    </Card>
  );
}

export function ReportSkeleton() {
  return (
    <div className="space-y-3 p-5" role="status" aria-live="polite">
      <span className="sr-only">Running the report</span>
      <Skeleton className="mx-auto h-5 w-56" />
      <Skeleton className="mx-auto h-4 w-40" />
      <div className="space-y-2 pt-4">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-4 w-full" />
        ))}
      </div>
    </div>
  );
}
