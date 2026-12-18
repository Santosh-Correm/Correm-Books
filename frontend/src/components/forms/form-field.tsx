import { useId, type ReactNode } from 'react';
import { Label } from '@/components/ui/label';
import { cn } from '@/utils/cn';

export interface FieldControlProps {
  id: string;
  'aria-invalid': boolean | undefined;
  'aria-describedby': string | undefined;
  'aria-required': boolean | undefined;
}

/**
 * Label + control + hint + error, wired for assistive technology: the error and
 * hint are linked to the control with aria-describedby, and the control is
 * marked aria-invalid while it has an error.
 */
export function FormField({ label, required, hint, error, children, className, labelHidden = false }: { label: string; required?: boolean; hint?: ReactNode; error?: string | undefined; children: (props: FieldControlProps) => ReactNode; className?: string; labelHidden?: boolean }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Label htmlFor={id} required={required} className={labelHidden ? 'sr-only' : undefined}>
        {label}
      </Label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy, 'aria-required': required || undefined })}
      {hint && !error && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** A titled group of fields inside a form card. */
export function FormSection({ title, description, children, className }: { title: string; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <fieldset className={cn('min-w-0', className)}>
      <legend className="sr-only">{title}</legend>
      <div className="mb-4">
        <p aria-hidden="true" className="text-base font-semibold text-foreground">
          {title}
        </p>
        {description && <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p>}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{children}</div>
    </fieldset>
  );
}

/** Sticky footer with the form's buttons. */
export function FormActions({ children }: { children: ReactNode }) {
  return <div className="sticky bottom-4 z-10 mt-6 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/95 px-4 py-3 shadow-popover backdrop-blur print-hidden">{children}</div>;
}
