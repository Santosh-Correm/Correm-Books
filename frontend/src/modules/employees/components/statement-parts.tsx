import type { ReactNode } from 'react';
import { formatDate } from '@/utils/dates';
import type { PayrollRun } from '../api';

/** Printed under every pay statement and payroll summary. Never claims statutory compliance. */
export const STATEMENT_DISCLAIMER =
  "This is not a statutory payslip or return. Earnings and other deductions are as entered in CORREM BOOKS; any PF, ESI, professional tax or TDS shown was calculated from your organisation's payroll settings (rates entered by you) and is not verified as statutorily compliant. CORREM BOOKS files nothing — check the figures with your payroll adviser.";

/** Where the run stands, in words printed on the statement. */
export function runStanding(r: PayrollRun): string {
  switch (r.status) {
    case 'draft':
      return 'Draft — not approved; figures may still change';
    case 'approved':
      return 'Approved — payment not yet recorded';
    case 'paid':
      return `Paid${r.paymentDate ? ` on ${formatDate(r.paymentDate)}` : ''}`;
    case 'void':
      return `Void${r.voidReason ? ` — ${r.voidReason}` : ''}`;
  }
}

/** The printable sheet: organisation, title and run facts on top, the disclaimer at the foot. */
export function StatementSheet({ organisation, title, run, children, labelledBy }: { organisation: string; title: string; run: PayrollRun; children: ReactNode; labelledBy: string }) {
  return (
    <article aria-labelledby={labelledBy} className="print-sheet rounded-lg border border-border bg-surface p-6 sm:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{organisation}</p>
          <h2 id={labelledBy} className="mt-1 text-xl font-semibold text-foreground">{title}</h2>
          <p className="mt-1 text-sm text-foreground-secondary">
            Pay period {formatDate(run.periodStart)} – {formatDate(run.periodEnd)} · Pay date {formatDate(run.payDate)}
          </p>
        </div>
        <dl className="text-right text-sm">
          <div><dt className="inline text-muted-foreground">Payroll </dt><dd className="inline font-medium">{run.payrollNumber}</dd></div>
          <div><dt className="sr-only">Status</dt><dd className={run.status === 'void' || run.status === 'draft' ? 'font-semibold text-foreground uppercase' : 'text-foreground-secondary'}>{runStanding(run)}</dd></div>
        </dl>
      </header>
      <div className="py-5">{children}</div>
      <footer className="border-t border-border pt-4 text-xs text-muted-foreground">
        <p>{STATEMENT_DISCLAIMER}</p>
      </footer>
    </article>
  );
}
