import { DropdownMenu as M } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';

export const DropdownMenu = M.Root;
export const DropdownMenuTrigger = M.Trigger;
export const DropdownMenuGroup = M.Group;

export function DropdownMenuContent({
  children,
  align = 'end',
  side = 'bottom',
  className,
}: {
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        side={side}
        sideOffset={6}
        collisionPadding={8}
        className={cn('z-(--z-popover) min-w-56 rounded-lg border border-border bg-surface-elevated p-1.5 shadow-popover', className)}
      >
        {children}
      </M.Content>
    </M.Portal>
  );
}

export function DropdownMenuItem({ children, onSelect, disabled, destructive, className, asChild }: { children: ReactNode; onSelect?: (e: Event) => void; disabled?: boolean; destructive?: boolean; className?: string; asChild?: boolean }) {
  return (
    <M.Item
      asChild={asChild}
      disabled={disabled}
      onSelect={onSelect}
      className={cn(
        'flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-3 text-sm text-foreground-secondary outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-40 data-highlighted:bg-surface-hover data-highlighted:text-foreground [&_svg]:size-4 [&_svg]:shrink-0',
        destructive && 'font-medium text-danger data-highlighted:bg-danger-soft data-highlighted:text-danger',
        className,
      )}
    >
      {children}
    </M.Item>
  );
}

export function DropdownMenuLabel({ children }: { children: ReactNode }) {
  return <M.Label className="px-3 py-1.5 text-xs font-medium text-muted-foreground">{children}</M.Label>;
}

export function DropdownMenuSeparator() {
  return <M.Separator className="mx-1.5 my-1 h-px bg-border" />;
}
