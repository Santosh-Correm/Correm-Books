import { X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

/** Modal dialog: focus is trapped inside and returns to the trigger on close (Radix). */
export function DialogContent({
  title,
  description,
  children,
  footer,
  className,
  size = 'md',
  onCloseAutoFocus,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Where focus goes when the dialog closes (default: back to the trigger). */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const width = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-(--z-overlay) bg-overlay backdrop-blur-sm data-[state=open]:animate-in" />
      <D.Content
        className={cn(
          'fixed top-1/2 left-1/2 z-(--z-overlay) flex max-h-[90vh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-border bg-surface-elevated shadow-popover',
          width,
          className,
        )}
        {...(description ? {} : { 'aria-describedby': undefined })}
        {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div>
            <D.Title className="text-base font-semibold text-foreground">{title}</D.Title>
            {description && <D.Description className="mt-1 text-[13px] text-muted-foreground">{description}</D.Description>}
          </div>
          <D.Close className="rounded-md p-1 text-muted-foreground hover:bg-surface-hover hover:text-foreground" aria-label="Close">
            <X className="size-4" aria-hidden="true" />
          </D.Close>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>}
      </D.Content>
    </D.Portal>
  );
}

/** Side drawer (mobile navigation, quick panels). */
export function SheetContent({ side = 'left', title, children, className }: { side?: 'left' | 'right'; title: string; children: ReactNode; className?: string }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-(--z-overlay) bg-overlay backdrop-blur-sm" />
      <D.Content
        aria-describedby={undefined}
        className={cn(
          'fixed top-0 z-(--z-overlay) flex h-full w-[86vw] max-w-sm flex-col bg-surface shadow-popover',
          side === 'left' ? 'left-0 border-r border-border' : 'right-0 border-l border-border',
          className,
        )}
      >
        <D.Title className="sr-only">{title}</D.Title>
        {children}
      </D.Content>
    </D.Portal>
  );
}
