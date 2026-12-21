import { AlertDialog as A } from 'radix-ui';
import type { ReactNode } from 'react';
import { Button } from './button';

/**
 * Confirmation for destructive or irreversible actions. The confirm button shows
 * a spinner while `onConfirm` runs; the dialog closes only after it resolves.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  tone = 'danger',
  onConfirm,
  pending = false,
  confirmDisabled = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => void;
  pending?: boolean;
  /** Keeps the confirm button disabled (e.g. until a required reason is entered). */
  confirmDisabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <A.Root open={open} onOpenChange={(o) => { if (!pending) onOpenChange(o); }}>
      <A.Portal>
        <A.Overlay className="fixed inset-0 z-(--z-overlay) bg-overlay backdrop-blur-sm" />
        <A.Content className="fixed top-1/2 left-1/2 z-(--z-overlay) w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-surface-elevated p-5 shadow-popover">
          <A.Title className="text-base font-semibold text-foreground">{title}</A.Title>
          <A.Description asChild>
            <div className="mt-2 text-sm text-foreground-secondary">{description}</div>
          </A.Description>
          {children && <div className="mt-4">{children}</div>}
          <div className="mt-5 flex justify-end gap-2">
            <A.Cancel asChild>
              <Button variant="secondary" disabled={pending}>
                Cancel
              </Button>
            </A.Cancel>
            <Button variant={tone === 'danger' ? 'destructive' : 'primary'} loading={pending} disabled={confirmDisabled} onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}
