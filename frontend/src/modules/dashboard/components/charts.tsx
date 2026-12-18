import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/utils/money';

const axis = { stroke: 'var(--muted-foreground)', fontSize: 12 };
const compact = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e7) return `₹${String(Math.round(v / 1e5) / 100)}Cr`;
  if (a >= 1e5) return `₹${String(Math.round(v / 1e3) / 100)}L`;
  if (a >= 1e3) return `₹${String(Math.round(v / 100) / 10)}K`;
  return `₹${String(v)}`;
};

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: { name?: string; color?: string; payload?: Record<string, string> ; dataKey?: string | number }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-surface-elevated px-3 py-2 text-xs shadow-popover">
      <p className="mb-1 font-medium text-foreground">{label}</p>
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-2 text-foreground-secondary">
          <span className="size-2 rounded-full" style={{ background: p.color }} aria-hidden="true" />
          {p.name}: <span className="tabular text-foreground">{formatMoney(p.payload?.[`${String(p.dataKey)}Text`] ?? '0')}</span>
        </p>
      ))}
    </div>
  );
}

/**
 * Revenue vs expenses per month. Bar heights use numbers only for drawing; the
 * figures shown (tooltip and the screen-reader table) are the exact decimal strings.
 */
export function RevenueExpensesChart({ data }: { data: { month: string; revenue: number; expenses: number; revenueText: string; expensesText: string }[] }) {
  return (
    <figure>
      <div className="h-64" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={4} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="month" tickLine={false} axisLine={false} tick={axis} />
            <YAxis tickFormatter={compact} tickLine={false} axisLine={false} tick={axis} width={64} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--surface-hover)' }} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 12, color: 'var(--foreground-secondary)' }} />
            <Bar dataKey="revenue" name="Revenue" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={28} />
            <Bar dataKey="expenses" name="Expenses" fill="var(--chart-2)" radius={[4, 4, 0, 0]} maxBarSize={28} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>Revenue and expenses by month</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Revenue</th>
            <th scope="col">Expenses</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.month}>
              <th scope="row">{d.month}</th>
              <td>{formatMoney(d.revenueText)}</td>
              <td>{formatMoney(d.expensesText)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Horizontal bars for the cash flow sections (operating, investing, financing, net). */
export function CashFlowBars({ rows }: { rows: { label: string; value: string; amount: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.amount)));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="mb-1 flex justify-between text-sm">
            <span className="text-foreground-secondary">{r.label}</span>
            <span className={r.amount < 0 ? 'tabular text-danger' : 'tabular text-foreground'}>{formatMoney(r.value)}</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-surface-hover" aria-hidden="true">
            <div className={r.amount < 0 ? 'h-full rounded-full bg-chart-4' : 'h-full rounded-full bg-chart-3'} style={{ width: `${String(Math.round((Math.abs(r.amount) / max) * 100))}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
