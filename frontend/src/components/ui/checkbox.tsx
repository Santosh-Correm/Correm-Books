import { Check } from 'lucide-react';
import { Checkbox as C, Switch as S } from 'radix-ui';
import { cn } from '@/utils/cn';

export function Checkbox({ id, checked, onCheckedChange, disabled, className, 'aria-label': ariaLabel }: { id?: string; checked: boolean | 'indeterminate'; onCheckedChange: (v: boolean) => void; disabled?: boolean; className?: string; 'aria-label'?: string }) {
  return (
    <C.Root
      id={id}
      checked={checked}
      onCheckedChange={(v) => { onCheckedChange(v === true); }}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn('flex size-4 shrink-0 items-center justify-center rounded-sm border border-input bg-surface data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground disabled:opacity-50', className)}
    >
      <C.Indicator>
        <Check className="size-3" strokeWidth={3} aria-hidden="true" />
      </C.Indicator>
    </C.Root>
  );
}

export function Switch({ id, checked, onCheckedChange, disabled, 'aria-label': ariaLabel }: { id?: string; checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; 'aria-label'?: string }) {
  return (
    <S.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent bg-border-strong transition-colors data-[state=checked]:bg-accent disabled:opacity-50"
    >
      <S.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow-button transition-transform data-[state=checked]:translate-x-4" />
    </S.Root>
  );
}
