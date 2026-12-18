import { Loader2 } from 'lucide-react';
import { ErrorState } from './states';

export function FullPageLoader({ label }: { label: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background text-muted-foreground" role="status" aria-live="polite">
      <Loader2 className="size-6 animate-spin text-accent" aria-hidden="true" />
      <span className="text-sm">{label}…</span>
    </div>
  );
}

export function FullPageError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-lg rounded-lg border border-border bg-surface">
        <ErrorState error={error} onRetry={onRetry} title="CORREM BOOKS could not start" />
      </div>
    </main>
  );
}
