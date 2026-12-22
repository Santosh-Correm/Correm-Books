import { Check, Minus } from 'lucide-react';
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
      className={cn('flex size-5 shrink-0 items-center justify-center rounded-[4px] border border-checkbox-border bg-surface text-white disabled:opacity-40 data-[state=checked]:border-brand-navy data-[state=checked]:bg-brand-navy data-[state=indeterminate]:border-brand-navy data-[state=indeterminate]:bg-brand-navy dark:bg-transparent dark:text-brand-amber dark:data-[state=checked]:border-brand-amber/50 dark:data-[state=indeterminate]:border-brand-amber/50', className)}
    >
      <C.Indicator>
        {checked === 'indeterminate' ? <Minus className="size-3.5" strokeWidth={3} aria-hidden="true" /> : <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />}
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
      className="relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full bg-surface-strong transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-brand-navy dark:data-[state=checked]:ring-1 dark:data-[state=checked]:ring-brand-amber/50"
    >
      <S.Thumb className="block size-5 translate-x-1 rounded-full bg-white shadow-button transition-transform duration-150 data-[state=checked]:translate-x-6" />
    </S.Root>
  );
}
