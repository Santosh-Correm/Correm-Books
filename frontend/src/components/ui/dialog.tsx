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
  const width = { sm: 'sm:max-w-sm', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl', xl: 'sm:max-w-4xl' }[size];
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-(--z-overlay) bg-overlay backdrop-blur-[2px]" />
      <D.Content
        className={cn(
          // Phones: a full-screen sheet. From 640px: centred, 12px radius, at most 90% of the viewport high.
          'fixed inset-0 z-(--z-overlay) flex h-dvh w-full flex-col bg-surface-elevated pt-[env(safe-area-inset-top)] shadow-dialog sm:inset-auto sm:top-1/2 sm:left-1/2 sm:h-auto sm:max-h-[90vh] sm:w-[calc(100%-2rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg sm:border sm:border-border sm:pt-0',
          width,
          className,
        )}
        {...(description ? {} : { 'aria-describedby': undefined })}
        {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-4 py-3 sm:px-5">
          <div>
            <D.Title className="text-base font-semibold text-foreground">{title}</D.Title>
            {description && <D.Description className="mt-1 text-sm text-muted-foreground">{description}</D.Description>}
          </div>
          <D.Close className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-surface-hover hover:text-foreground" aria-label="Close">
            <X className="size-5" aria-hidden="true" />
          </D.Close>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>
        {footer && <div className="flex flex-col-reverse gap-2 border-t border-border px-4 py-3 sm:flex-row sm:flex-wrap sm:justify-end sm:px-5 [&>*]:w-full sm:[&>*]:w-auto">{footer}</div>}
      </D.Content>
    </D.Portal>
  );
}

/** Side drawer (mobile navigation, quick panels). */
export function SheetContent({ side = 'left', title, children, className }: { side?: 'left' | 'right'; title: string; children: ReactNode; className?: string }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-(--z-overlay) bg-black/50" />
      <D.Content
        aria-describedby={undefined}
        className={cn(
          'fixed top-0 z-(--z-overlay) flex h-full w-72 max-w-[85vw] flex-col bg-surface py-[env(safe-area-inset-top)] shadow-float',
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
