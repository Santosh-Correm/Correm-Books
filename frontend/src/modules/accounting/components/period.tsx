import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { api, unwrap } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { financialYear, todayIso } from '@/utils/dates';

/**
 * The organisation's financial-year start month. Read only when the role may
 * see settings (others get April, India's default, without a refused request).
 */
export function useFinancialYear() {
  const { can } = useSession();
  const org = useQuery({
    queryKey: ['settings', 'organisation'],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/settings/organisation', { signal })),
    staleTime: 5 * 60_000,
    enabled: can('settings', 'view'),
  });
  return { fy: financialYear(new Date(), org.data?.fiscalYearStartMonth ?? 4), lockDate: org.data?.lockDate ?? null, today: todayIso() };
}

/** From / to date pair with visible labels; reports refuse a reversed range. */
export function PeriodInputs({ from, to, onChange, className }: { from: string; to: string; onChange: (p: { from: string; to: string }) => void; className?: string }) {
  const id = useId();
  const invalid = !!from && !!to && from > to;
  return (
    <div className={className}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-from`}>From</Label>
          <Input id={`${id}-from`} type="date" value={from} max={to || undefined} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-err` : undefined} onChange={(e) => { onChange({ from: e.target.value, to }); }} className="w-40" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-to`}>To</Label>
          <Input id={`${id}-to`} type="date" value={to} min={from || undefined} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-err` : undefined} onChange={(e) => { onChange({ from, to: e.target.value }); }} className="w-40" />
        </div>
      </div>
      {invalid && <p id={`${id}-err`} className="mt-1.5 text-sm text-danger">The start date must be on or before the end date.</p>}
    </div>
  );
}
