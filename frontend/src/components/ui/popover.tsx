import { Popover as P } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverAnchor = P.Anchor;

export function PopoverContent({ children, align = 'start', className, ariaLabel }: { children: ReactNode; align?: 'start' | 'center' | 'end'; className?: string; ariaLabel?: string }) {
  return (
    <P.Portal>
      <P.Content
        align={align}
        sideOffset={6}
        aria-label={ariaLabel}
        className={cn('z-(--z-popover) rounded-md border border-border bg-surface-elevated shadow-popover outline-none', className)}
      >
        {children}
      </P.Content>
    </P.Portal>
  );
}
