import type { LabelHTMLAttributes } from 'react';
import { cn } from '@/utils/cn';

/** Field label. The asterisk is visual only: the control itself carries required / aria-required. */
export function Label({ className, children, required, ...props }: LabelHTMLAttributes<HTMLLabelElement> & { required?: boolean }) {
  return (
    <label className={cn('text-[13px] font-medium text-foreground-secondary', className)} {...props}>
      {children}
      {required && (
        <span className="ml-0.5 text-danger" aria-hidden="true">
          *
        </span>
      )}
    </label>
  );
}
