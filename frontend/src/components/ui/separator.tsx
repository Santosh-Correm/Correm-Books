import { Separator as S } from 'radix-ui';
import { cn } from '@/utils/cn';

export function Separator({ className, orientation = 'horizontal', decorative = true }: { className?: string; orientation?: 'horizontal' | 'vertical'; decorative?: boolean }) {
  return (
    <S.Root
      decorative={decorative}
      orientation={orientation}
      className={cn('shrink-0 bg-border', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', className)}
    />
  );
}
