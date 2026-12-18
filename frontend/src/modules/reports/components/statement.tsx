import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Money } from '@/components/data-display/money';
import { cn } from '@/utils/cn';
import type { ReportAccountLine, ReportSection } from '../api';

/**
 * Statement layout used by the profit and loss, balance sheet and cash flow:
 * one table, a row group per section (heading, accounts, section total) and
 * highlighted result rows. Every figure is the backend's; nothing is added up here.
 */
export function StatementTable({ caption, amountLabel = 'Amount', children }: { caption: string; amountLabel?: string; children: ReactNode }) {
  return (
    <div className="w-full overflow-x-auto scrollbar-thin">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface-muted">
          <tr className="border-b border-border">
            <th scope="col" className="h-10 px-5 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">Account</th>
            <th scope="col" className="h-10 w-48 px-5 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">{amountLabel}</th>
          </tr>
        </thead>
        {children}
      </table>
    </div>
  );
}

export function accountName(a: { code: string | null; name: string }, showCodes: boolean): string {
  return showCodes && a.code ? `${a.code} · ${a.name}` : a.name;
}

/** One account line; the name links to its general ledger for the same dates. */
export function AccountRow({ line, href, showCodes, indent = 1 }: { line: ReportAccountLine; href: string | undefined; showCodes: boolean; indent?: 1 | 2 }) {
  const name = accountName(line, showCodes);
  return (
    <tr className="border-b border-border/60 hover:bg-surface-muted">
      <th scope="row" className={cn('py-2 pr-4 text-left font-normal text-foreground', indent === 1 ? 'pl-9' : 'pl-14')}>
        {href ? (
          <Link to={href} className="text-accent hover:underline">
            {name}
          </Link>
        ) : (
          name
        )}
      </th>
      <td className="px-5 py-2 text-right whitespace-nowrap tabular">
        <Money value={line.amount} />
      </td>
    </tr>
  );
}

/** A heading row that starts a row group (e.g. "Current Assets"). */
export function GroupHeadingRow({ label, level = 1 }: { label: string; level?: 0 | 1 }) {
  return (
    <tr className={cn('border-b border-border', level === 0 ? 'bg-surface-hover' : 'bg-surface')}>
      <th scope="rowgroup" colSpan={2} className={cn('py-2.5 text-left', level === 0 ? 'px-5 text-sm font-semibold tracking-wide text-foreground uppercase' : 'pr-5 pl-5 font-semibold text-foreground')}>
        {label}
      </th>
    </tr>
  );
}

/** A total or result row. "grand" rows are the statement's bottom line. */
export function TotalRow({ label, value, tone = 'subtotal', indent = false, hint }: { label: string; value: string; tone?: 'subtotal' | 'result' | 'grand'; indent?: boolean; hint?: string }) {
  return (
    <tr className={cn('border-b border-border', tone === 'result' && 'bg-surface-muted', tone === 'grand' && 'border-t-2 border-t-border-strong bg-surface-hover')}>
      <th scope="row" className={cn('py-2.5 pr-4 text-left', indent ? 'pl-9' : 'pl-5', tone === 'subtotal' ? 'font-medium text-foreground-secondary' : 'font-semibold text-foreground')}>
        {label}
        {hint && <span className="ml-2 text-xs font-normal text-muted-foreground">{hint}</span>}
      </th>
      <td className={cn('px-5 py-2.5 text-right whitespace-nowrap tabular', tone === 'subtotal' ? 'font-medium' : 'font-semibold', tone === 'grand' && 'text-base')}>
        <Money value={value} />
      </td>
    </tr>
  );
}

/** A section of a statement: heading, its accounts (or "no transactions") and its total. */
export function SectionRows({ section, ledgerHref, showCodes, totalLabel }: { section: ReportSection; ledgerHref: (accountId: string) => string | undefined; showCodes: boolean; totalLabel?: string }) {
  return (
    <tbody>
      <GroupHeadingRow label={section.label} />
      {section.accounts.map((a) => (
        <AccountRow key={a.accountId} line={a} href={ledgerHref(a.accountId)} showCodes={showCodes} />
      ))}
      {section.accounts.length === 0 && (
        <tr className="border-b border-border/60">
          <td colSpan={2} className="py-2 pr-5 pl-9 text-sm text-muted-foreground italic">
            No balances in this section
          </td>
        </tr>
      )}
      <TotalRow label={totalLabel ?? `Total ${section.label}`} value={section.total} indent />
    </tbody>
  );
}

/** Title block printed at the top of every report (organisation, report, dates as returned by the API). */
export function ReportHeading({ organisation, title, subtitle, children }: { organisation: string; title: string; subtitle: ReactNode; children?: ReactNode }) {
  return (
    <div className="border-b border-border px-5 py-6 text-center">
      <p className="text-sm text-muted-foreground">{organisation}</p>
      <p className="mt-1 text-xl font-semibold text-foreground">{title}</p>
      <p className="mt-1 text-sm text-foreground-secondary">{subtitle}</p>
      {children}
    </div>
  );
}
