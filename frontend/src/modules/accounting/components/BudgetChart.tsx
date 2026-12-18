import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/utils/money';

export interface BudgetChartPoint {
  label: string;
  title: string;
  /** Exact decimal strings (shown); converted to numbers only to draw the bars. */
  budget: string;
  actual: string;
  variance: string;
}

const axis = { fill: 'var(--muted-foreground)', fontSize: 12 };

function compact(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (a >= 1e7) return `${sign}₹${String(Math.round(a / 1e5) / 100)}Cr`;
  if (a >= 1e5) return `${sign}₹${String(Math.round(a / 1e3) / 100)}L`;
  if (a >= 1e4) return `${sign}₹${String(Math.round(a / 100) / 10)}K`;
  return `${sign}₹${a.toLocaleString('en-IN')}`;
}

interface TooltipProps {
  active?: boolean;
  payload?: { payload?: BudgetChartPoint & { budgetValue: number; actualValue: number } }[];
}

function ChartTooltip({ active, payload }: TooltipProps) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div className="rounded-md border border-border bg-surface-elevated px-3 py-2 text-xs shadow-popover">
      <p className="mb-1 font-medium text-foreground">{p.title}</p>
      <p className="flex items-center gap-2 text-foreground-secondary">
        <span className="size-2 rounded-full bg-(--bva-budget)" aria-hidden="true" />
        Budget: <span className="tabular text-foreground">{formatMoney(p.budget)}</span>
      </p>
      <p className="flex items-center gap-2 text-foreground-secondary">
        <span className="size-2 rounded-full bg-(--bva-actual)" aria-hidden="true" />
        Actual: <span className="tabular text-foreground">{formatMoney(p.actual)}</span>
      </p>
      <p className="mt-1 text-foreground-secondary">
        Variance: <span className="tabular text-foreground">{formatMoney(p.variance)}</span>
      </p>
    </div>
  );
}

/**
 * Budget and actual per period for one section (grouped columns, one axis).
 * The figures in the tooltip and the screen-reader table are the server's
 * exact strings; the table on the page lists every figure as well.
 * Colours: two validated categorical slots (light and dark), never status colours.
 */
export function BudgetChart({ caption, points }: { caption: string; points: BudgetChartPoint[] }) {
  const data = points.map((p) => ({ ...p, budgetValue: Number(p.budget), actualValue: Number(p.actual) }));
  const hasNegative = data.some((d) => d.budgetValue < 0 || d.actualValue < 0);
  return (
    <figure className="[--bva-actual:#f47230] [--bva-budget:#257de0] dark:[--bva-actual:#e76624] dark:[--bva-budget:#338ced]">
      <div className="h-72" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="20%" accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axis} interval="preserveStartEnd" minTickGap={8} />
            <YAxis tickFormatter={compact} tickLine={false} axisLine={false} tick={axis} width={72} />
            {hasNegative && <ReferenceLine y={0} stroke="var(--muted-foreground)" />}
            <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--surface-hover)' }} />
            <Legend iconType="circle" itemSorter={null} wrapperStyle={{ fontSize: 12, color: 'var(--foreground-secondary)' }} formatter={(v: string) => <span className="text-foreground-secondary">{v}</span>} />
            <Bar dataKey="budgetValue" name="Budget" fill="var(--bva-budget)" radius={[4, 4, 0, 0]} maxBarSize={24} />
            <Bar dataKey="actualValue" name="Actual" fill="var(--bva-actual)" radius={[4, 4, 0, 0]} maxBarSize={24} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">{caption}</figcaption>
      <table className="sr-only">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">Budget</th>
            <th scope="col">Actual</th>
            <th scope="col">Variance</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.label}>
              <th scope="row">{p.title}</th>
              <td>{formatMoney(p.budget)}</td>
              <td>{formatMoney(p.actual)}</td>
              <td>{formatMoney(p.variance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
