import { Tooltip as T } from 'radix-ui';
import type { ReactNode } from 'react';

export const TooltipProvider = T.Provider;

/** Tooltip for icon-only controls; the control must still have its own accessible name. */
export function Tooltip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left' }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          className="z-(--z-popover) rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background shadow-popover"
        >
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
