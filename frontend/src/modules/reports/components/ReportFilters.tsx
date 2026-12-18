import { useState, type ReactNode } from 'react';
import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RefreshIcon } from '@/constants/icons';
import type { ReportDef } from '../catalog';
import { AS_OF_PRESETS, PERIOD_PRESETS, asOfDate, isAsOfPreset, isPeriodPreset, periodRange } from '../periods';
import { draftProblem, type Draft } from '../use-report-params';
import { LedgerAccountSelect } from './LedgerAccountSelect';

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/**
 * The report's filters (Zoho's "Customise report" bar): a preset or custom
 * dates, ageing options or the ledger account. Changes apply with "Run report".
 */
export function ReportFilters({ def, initial, fyStartMonth, accountLabel, onApply, fetching }: { def: ReportDef; initial: Draft; fyStartMonth: number; accountLabel?: string | undefined; onApply: (d: Draft) => void; fetching: boolean }) {
  const [d, setD] = useState<Draft>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => { setD((prev) => ({ ...prev, ...patch })); setProblem(null); };
  const ranged = def.kind === 'period' || def.kind === 'ledger';
  const id = (k: string) => `rf-${def.slug}-${k}`;

  const choosePreset = (preset: string) => {
    if (ranged && isPeriodPreset(preset) && preset !== 'custom') set({ preset, ...periodRange(preset, fyStartMonth) });
    else if (!ranged && isAsOfPreset(preset) && preset !== 'custom') set({ preset, asOf: asOfDate(preset, fyStartMonth) });
    else set({ preset: 'custom' });
  };

  return (
    <form
      className="mb-4 rounded-lg border border-border bg-surface p-4 print-hidden"
      aria-label={`${def.title} filters`}
      onSubmit={(e) => {
        e.preventDefault();
        const p = def.kind === 'ledger' && !d.accountId ? 'Choose the account whose ledger you want to see.' : draftProblem(def, d);
        setProblem(p);
        if (!p) onApply(d);
      }}
      noValidate
    >
      <div className="flex flex-wrap items-end gap-3">
        {def.kind === 'ledger' && (
          <div className="flex w-full max-w-sm min-w-64 flex-col gap-1.5">
            <Label htmlFor={id('account')} required>
              Account
            </Label>
            <LedgerAccountSelect id={id('account')} value={d.accountId || null} selectedLabel={d.accountId === initial.accountId ? accountLabel : undefined} onChange={(v) => { set({ accountId: v ?? '' }); }} />
          </div>
        )}
        <Field id={id('preset')} label={ranged ? 'Period' : 'As of'}>
          <NativeSelect id={id('preset')} className="w-56" value={d.preset} onChange={(e) => { choosePreset(e.target.value); }}>
            {(ranged ? PERIOD_PRESETS : AS_OF_PRESETS).map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {ranged ? (
          <>
            <Field id={id('from')} label="From">
              <Input id={id('from')} type="date" className="w-40" value={d.from} max={d.to || undefined} onChange={(e) => { set({ from: e.target.value, preset: 'custom' }); }} />
            </Field>
            <Field id={id('to')} label="To">
              <Input id={id('to')} type="date" className="w-40" value={d.to} min={d.from || undefined} onChange={(e) => { set({ to: e.target.value, preset: 'custom' }); }} />
            </Field>
          </>
        ) : (
          <Field id={id('asof')} label="Date">
            <Input id={id('asof')} type="date" className="w-40" value={d.asOf} onChange={(e) => { set({ asOf: e.target.value, preset: 'custom' }); }} />
          </Field>
        )}
        {def.kind === 'ageing' && (
          <>
            <Field id={id('interval')} label="Interval (days)">
              <Input id={id('interval')} type="number" inputMode="numeric" min={1} max={365} step={1} className="w-28" value={d.intervalDays} onChange={(e) => { set({ intervalDays: e.target.value }); }} />
            </Field>
            <Field id={id('intervals')} label="Number of intervals">
              <Input id={id('intervals')} type="number" inputMode="numeric" min={1} max={12} step={1} className="w-28" value={d.intervals} onChange={(e) => { set({ intervals: e.target.value }); }} />
            </Field>
          </>
        )}
        <Button type="submit" icon={<RefreshIcon />} loading={fetching}>
          Run report
        </Button>
      </div>
      {problem && (
        <InlineAlert tone="danger" className="mt-3">
          {problem}
        </InlineAlert>
      )}
    </form>
  );
}
