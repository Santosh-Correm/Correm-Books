import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { Slot } from 'radix-ui';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from '@/utils/cn';

/**
 * Buttons (Common UI checklist 11). Every solid button is brand navy: white text and a yellow
 * icon in light mode, yellow text and icon with a 1px yellow 60% edge in dark mode. "secondary"
 * looks the same as primary; Cancel / Close / Back use "outline"; danger stays red.
 * Medium 44px, small 36px; at least 44 × 44px on phones.
 */
const solid =
  'border border-transparent bg-primary text-primary-foreground shadow-button hover:bg-primary-hover [&_svg]:text-brand-amber dark:border-brand-amber/60';

export const buttonVariants = cva(
  'inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md font-medium transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: solid,
        secondary: solid,
        outline: 'border border-border bg-surface text-foreground hover:bg-surface-hover',
        ghost: 'border border-transparent text-foreground-secondary hover:bg-surface-hover hover:text-foreground',
        destructive: 'border border-transparent bg-danger-strong text-white shadow-button hover:bg-danger-hover',
        link: 'h-auto px-0 text-accent underline-offset-4 hover:underline',
      },
      size: {
        sm: 'min-h-11 gap-1.5 px-3 text-sm sm:h-9 sm:min-h-0',
        md: 'h-11 gap-2 px-4 text-sm',
        lg: 'h-11 gap-2 px-4 text-sm',
        icon: 'size-11 sm:size-9 [&_svg]:size-5 sm:[&_svg]:size-4',
        'icon-sm': 'size-11 sm:size-9',
      },
    },
    compoundVariants: [
      { variant: 'link', size: ['sm', 'md', 'lg'], className: 'h-auto min-h-0 px-0' },
      // Icon-only buttons are never navy: they read as tools, not actions (checklist 11.4).
      { variant: ['secondary', 'outline'], size: ['icon', 'icon-sm'], className: 'border-transparent bg-transparent text-foreground-secondary shadow-none hover:bg-surface-hover hover:text-foreground dark:border-transparent [&_svg]:text-current' },
    ],
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
  /** Icon placed before the label (hidden while loading). */
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ className, variant, size, asChild = false, loading = false, icon, children, disabled, type, ...props }: ButtonProps) {
  if (asChild) {
    return (
      <Slot.Root className={cn(buttonVariants({ variant, size }), className)} {...props}>
        {icon}
        <Slot.Slottable>{children}</Slot.Slottable>
      </Slot.Root>
    );
  }
  return (
    <button
      type={type ?? 'button'}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}
