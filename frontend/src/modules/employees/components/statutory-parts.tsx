import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { WarningIcon } from '@/constants/icons';
import { formatDateTime } from '@/utils/dates';
import { accountLabel, type PayrollRun } from '../api';
import { StatutoryNotice } from './shared';

type Ref = { id: string; name: string; code: string | null } | null;
const acct = (a: Ref) => (a ? accountLabel(a) : null);
const pct = (v: string | null) => (v === null ? null : `${v}%`);

/** Things to check (warnings) and plain notes the server attached to one employee's statutory figures. */
export function LineStatutoryMessages({ warnings, notes, className }: { warnings: readonly string[]; notes: readonly string[]; className?: string }) {
  if (warnings.length === 0 && notes.length === 0) return null;
  return (
    <ul className={className ?? 'mt-1 space-y-0.5 text-xs'}>
      {warnings.map((w) => (
        <li key={`w-${w}`} className="flex items-start gap-1 text-foreground">
          <WarningIcon className="mt-0.5 size-3 shrink-0 text-warning" aria-hidden="true" />
          <span><span className="sr-only">Check: </span>{w}</span>
        </li>
      ))}
      {notes.map((n) => (
        <li key={`n-${n}`} className="text-muted-foreground">{n}</li>
      ))}
    </ul>
  );
}

/**
 * The statutory side of a payroll run: the totals the server worked out, the
 * rates and accounts they came from, and the notice that they are the
 * organisation's own figures, not verified as compliant.
 */
export function RunStatutoryDetails({ run }: { run: PayrollRun }) {
  const s = run.statutory;
  const t = s.totals;
  const cfg = s.settings;
  const rows: { label: string; employee: string | null; employer: string | null; account: string | null }[] = [];
  if (cfg?.pfEnabled) rows.push({ label: 'Provident fund', employee: t.pfEmployee, employer: t.pfEmployer, account: acct(s.accounts.pfPayable) });
  if (cfg?.esiEnabled) rows.push({ label: "Employees' State Insurance", employee: t.esiEmployee, employer: t.esiEmployer, account: acct(s.accounts.esiPayable) });
  if (cfg?.ptEnabled) rows.push({ label: 'Professional tax', employee: t.professionalTax, employer: null, account: acct(s.accounts.ptPayable) });
  if (cfg?.tdsEnabled) rows.push({ label: 'TDS on salary', employee: t.tds, employer: null, account: acct(s.accounts.tdsPayable) });
  return (
    <div className="space-y-4">
      <StatutoryNotice>
        <p className="mt-1">{s.rounding}</p>
      </StatutoryNotice>
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border scrollbar-thin">
          <Table caption={`Statutory deductions on ${run.payrollNumber}`}>
            <THead>
              <TR>
                <TH>Deduction</TH>
                <TH numeric>Employee share</TH>
                <TH numeric>Employer share</TH>
                <TH>Payable account</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.label}>
                  <TD>{r.label}</TD>
                  <TD numeric>{r.employee === null ? '—' : <Money value={r.employee} />}</TD>
                  <TD numeric>{r.employer === null ? <span className="text-muted-foreground">—</span> : <Money value={r.employer} />}</TD>
                  <TD>{r.account ?? <span className="text-muted-foreground">Not set</span>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
      <DescriptionList
        items={[
          { label: 'Other deductions (typed in)', value: <Money value={t.otherDeductions} /> },
          { label: 'Employer PF and ESI contributions', value: <Money value={t.employerContributions} /> },
          { label: 'Employer contributions expense account', value: acct(s.accounts.employerContribution) },
          ...(cfg?.pfEnabled
            ? [{ label: 'PF rates used', value: `Employee ${pct(cfg.pfEmployeeRate) ?? '—'} · employer ${pct(cfg.pfEmployerRate) ?? '—'}${cfg.pfWageCeiling ? ` · on PF wages up to ₹${cfg.pfWageCeiling}` : ' · no wage ceiling'}` }]
            : []),
          ...(cfg?.esiEnabled
            ? [{ label: 'ESI rates used', value: `Employee ${pct(cfg.esiEmployeeRate) ?? '—'} · employer ${pct(cfg.esiEmployerRate) ?? '—'}${cfg.esiWageLimit ? ` · for gross pay up to ₹${cfg.esiWageLimit}` : ' · no gross pay limit'}` }]
            : []),
          { label: 'Calculated', value: s.calculatedAt ? `${formatDateTime(s.calculatedAt)} (payroll settings version ${String(s.settingsVersion ?? '—')})` : null },
        ]}
      />
    </div>
  );
}
