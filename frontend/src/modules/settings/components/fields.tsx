import { useId, type ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';

/** A checkbox with its (clickable) label, a one-line explanation and an error message. */
export function CheckField({ label, description, checked, onChange, disabled, error }: { label: string; description?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; error?: string | undefined }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} className="mt-0.5" />
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
        {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
        {error && (
          <p role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
