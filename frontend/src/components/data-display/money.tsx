import { cn } from '@/utils/cn';
import { dec, formatMoney, type Amount } from '@/utils/money';

/** An amount, formatted exactly (Indian grouping, ₹, 2 decimals, tabular digits). */
export function Money({ value, className, signed = false, muted = false, currency }: { value: Amount | null | undefined; className?: string; signed?: boolean; muted?: boolean; currency?: string }) {
  if (value === null || value === undefined) return <span className={cn('text-muted-foreground', className)}>—</span>;
  const negative = dec(value).isNegative() && !dec(value).isZero();
  return (
    <span className={cn('tabular whitespace-nowrap', negative && signed && 'text-danger', muted && 'text-muted-foreground', className)}>
      {formatMoney(value, currency ? { currency } : {})}
    </span>
  );
}

/** Debit / credit column cell: empty when zero. */
export function LedgerAmount({ value }: { value: Amount | null | undefined }) {
  if (value === null || value === undefined || dec(value).isZero()) return <span className="text-muted-foreground" aria-label="none">—</span>;
  return <Money value={value} />;
}
