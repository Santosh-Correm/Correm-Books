import type { InputHTMLAttributes, Ref } from 'react';
import { cn } from '@/utils/cn';

/** Fields (checklist 12): 44px, 16px text (no zoom on phones), 8px radius, control border, accent focus ring. */
export const inputClass =
  'h-11 w-full rounded-md border border-input bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground transition-colors duration-150 focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:focus-visible:outline-danger [&:is(input,textarea):read-only]:bg-surface-muted';

export function Input({ className, ref, ...props }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input ref={ref} className={cn(inputClass, className)} {...props} />;
}

export function Textarea({ className, ref, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea ref={ref} className={cn(inputClass, 'h-auto min-h-20 resize-y py-2.5', className)} {...props} />;
}

/** Native select (best keyboard and screen-reader support) styled like the inputs. */
export function NativeSelect({ className, ref, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { ref?: Ref<HTMLSelectElement> }) {
  return (
    <select ref={ref} className={cn(inputClass, 'appearance-none bg-[length:16px] bg-[right_0.75rem_center] bg-no-repeat pr-10 select-chevron', className)} {...props}>
      {children}
    </select>
  );
}
