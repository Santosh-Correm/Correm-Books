import { AppError, businessRule } from '../../../common/errors/app-error.js';
import type { ServiceContext, TxContext } from '../../../common/http/context.js';
import { dec, toAmountString, ZERO, type Decimal } from '../../../common/money/money.js';
import { fromDbDate, money, moneyOrNull, nameKey, plainOrNull, toDbDate } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import type { Account, AccountSubtype, PayrollStatutorySettings, ProfessionalTaxSlab } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import { accountService } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import {
  anyStatutoryEnabled, slabProblem, STATUTORY_NOTICE, STATUTORY_ROUNDING,
  type ProfessionalTaxSlabInput, type StatutoryCode, type StatutoryConfig,
} from '../domain/statutory.js';
import { PayrollRepository } from '../repositories/payroll.repository.js';
import { StatutoryRepository, type SlabRow, type StatutorySettingsData } from '../repositories/statutory.repository.js';
import type { StatutorySettingsInput } from '../validators/statutory.schema.js';
import { employeeDisplayName } from './employee-lookup.js';
import { isPayrollExpenseAccount, isStatutoryPayableAccount, requirePayrollAccount } from './payroll-accounts.js';

/** The organisation's accounts for statutory amounts (ids as stored). */
export interface StatutoryAccountIds {
  pfPayableAccountId: string | null;
  esiPayableAccountId: string | null;
  ptPayableAccountId: string | null;
  tdsPayableAccountId: string | null;
  employerContributionAccountId: string | null;
}

/** The settings as they stand, ready for calculation. Version 0 means never saved (everything off). */
export interface StatutoryState {
  version: number;
  config: StatutoryConfig;
  accounts: StatutoryAccountIds;
  settings: PayrollStatutorySettings | null;
  slabs: ProfessionalTaxSlab[];
}

const SlabSnapshot = z.object({
  stateCode: z.string(),
  minMonthlyGross: z.string(),
  maxMonthlyGross: z.string().nullable(),
  monthlyAmount: z.string(),
  specialMonth: z.number().nullable(),
  specialAmount: z.string().nullable(),
});

/** What a run was calculated with (stored on the run as JSON). */
export const StatutorySnapshotSchema = z.object({
  settingsVersion: z.number().int(),
  calculatedAt: z.string(),
  anyEnabled: z.boolean(),
  pf: z.object({ enabled: z.boolean(), employeeRate: z.string().nullable(), employerRate: z.string().nullable(), wageCeiling: z.string().nullable(), payableAccountId: z.string().nullable() }),
  esi: z.object({ enabled: z.boolean(), employeeRate: z.string().nullable(), employerRate: z.string().nullable(), wageLimit: z.string().nullable(), payableAccountId: z.string().nullable() }),
  pt: z.object({ enabled: z.boolean(), payableAccountId: z.string().nullable(), slabs: z.array(SlabSnapshot) }),
  tds: z.object({ enabled: z.boolean(), payableAccountId: z.string().nullable() }),
  employerContributionAccountId: z.string().nullable(),
  lines: z.array(
    z.object({
      employeeId: z.string(),
      pfWages: z.string(),
      pfWagesCounted: z.string().nullable(),
      esiWages: z.string().nullable(),
      ptStateCode: z.string().nullable(),
      warnings: z.array(z.string()),
      notes: z.array(z.string()),
    }),
  ),
});
export type StatutorySnapshot = z.output<typeof StatutorySnapshotSchema>;
export type StatutorySnapshotLine = StatutorySnapshot['lines'][number];

/** The stored snapshot, or null when there is none (runs made before statutory settings existed) or it cannot be read. */
export function parseSnapshot(json: unknown): StatutorySnapshot | null {
  if (json === null || json === undefined) return null;
  const r = StatutorySnapshotSchema.safeParse(json);
  return r.success ? r.data : null;
}

/** The payable account of each statutory code in a snapshot (or the current settings). */
export function payableAccountOf(code: StatutoryCode, s: Pick<StatutorySnapshot, 'pf' | 'esi' | 'pt' | 'tds'>): string | null {
  switch (code) {
    case 'pf_employee':
      return s.pf.payableAccountId;
    case 'esi_employee':
      return s.esi.payableAccountId;
    case 'professional_tax':
      return s.pt.payableAccountId;
    case 'tds':
      return s.tds.payableAccountId;
  }
}

/**
 * Whether a run's statutory figures still match the settings: always when
 * nothing statutory is switched on, either then or now; otherwise only when
 * the settings version is the one the run was calculated with.
 */
export function snapshotIsCurrent(snapshot: StatutorySnapshot | null, current: Pick<StatutoryState, 'version' | 'config'>): boolean {
  const before = snapshot?.anyEnabled ?? false;
  if (!before && !anyStatutoryEnabled(current.config)) return true;
  return snapshot !== null && snapshot.settingsVersion === current.version;
}

const NO_SETTINGS: StatutoryConfig = {
  pf: { enabled: false, employeeRate: null, employerRate: null, wageCeiling: null },
  esi: { enabled: false, employeeRate: null, employerRate: null, wageLimit: null },
  pt: { enabled: false, slabs: [] },
  tds: { enabled: false },
};

/** Accounts "Create default accounts" makes when missing (plain ledger accounts; no system keys). */
const DEFAULT_ACCOUNTS: readonly { key: keyof StatutoryAccountIds; name: string; subtype: AccountSubtype; description: string }[] = [
  { key: 'pfPayableAccountId', name: 'PF Payable', subtype: 'other_current_liability', description: 'Employee and employer provident fund withheld from payroll and owed.' },
  { key: 'esiPayableAccountId', name: 'ESI Payable', subtype: 'other_current_liability', description: 'Employee and employer ESI withheld from payroll and owed.' },
  { key: 'ptPayableAccountId', name: 'Professional Tax Payable', subtype: 'other_current_liability', description: 'Professional tax withheld from salaries and owed.' },
  { key: 'employerContributionAccountId', name: 'Employer PF & ESI Contribution', subtype: 'expense', description: "The employer's share of PF and ESI on payroll." },
];

const SUMMARY_MAX_RUNS = 400;

const slabInput = (s: ProfessionalTaxSlab): ProfessionalTaxSlabInput => ({
  stateCode: s.stateCode,
  minMonthlyGross: moneyOrNull(s.minMonthlyGross) ?? '0.00',
  maxMonthlyGross: moneyOrNull(s.maxMonthlyGross),
  monthlyAmount: moneyOrNull(s.monthlyAmount) ?? '0.00',
  specialMonth: s.specialMonth,
  specialAmount: moneyOrNull(s.specialAmount),
});

/**
 * Module 11 — the organisation's statutory payroll settings (PF, ESI,
 * professional tax slabs, TDS on salary) and the statutory summary.
 *
 * Everything is OFF until switched on, nothing is pre-filled, and switching
 * anything on requires the person saving to confirm the figures are the
 * organisation's own (recorded with who and when). Nothing here is presented
 * as statutorily compliant.
 */
export class StatutoryService {
  constructor(
    private readonly repo = new StatutoryRepository(),
    private readonly runs = new PayrollRepository(),
  ) {}

  /** The settings as they stand (defaults when never saved: everything off, version 0). */
  async state(db: TenantDb, organisationId: number): Promise<StatutoryState> {
    const [settings, slabs] = await Promise.all([this.repo.find(db, organisationId), this.repo.slabs(db, organisationId)]);
    if (!settings) {
      return {
        version: 0, config: NO_SETTINGS, settings: null, slabs: [],
        accounts: { pfPayableAccountId: null, esiPayableAccountId: null, ptPayableAccountId: null, tdsPayableAccountId: null, employerContributionAccountId: null },
      };
    }
    return {
      version: settings.version,
      settings,
      slabs,
      config: {
        pf: { enabled: settings.pfEnabled, employeeRate: plainOrNull(settings.pfEmployeeRate), employerRate: plainOrNull(settings.pfEmployerRate), wageCeiling: moneyOrNull(settings.pfWageCeiling) },
        esi: { enabled: settings.esiEnabled, employeeRate: plainOrNull(settings.esiEmployeeRate), employerRate: plainOrNull(settings.esiEmployerRate), wageLimit: moneyOrNull(settings.esiWageLimit) },
        pt: { enabled: settings.ptEnabled, slabs: slabs.map(slabInput) },
        tds: { enabled: settings.tdsEnabled },
      },
      accounts: {
        pfPayableAccountId: settings.pfPayableAccountId,
        esiPayableAccountId: settings.esiPayableAccountId,
        ptPayableAccountId: settings.ptPayableAccountId,
        tdsPayableAccountId: settings.tdsPayableAccountId,
        employerContributionAccountId: settings.employerContributionAccountId,
      },
    };
  }

  /** A snapshot of the settings for a run, with per-employee detail (states' slabs used only). */
  snapshotOf(state: StatutoryState, lines: StatutorySnapshotLine[], calculatedAt = new Date()): StatutorySnapshot {
    const c = state.config;
    const states = new Set(lines.map((l) => l.ptStateCode).filter((s): s is string => s !== null));
    return {
      settingsVersion: state.version,
      calculatedAt: calculatedAt.toISOString(),
      anyEnabled: anyStatutoryEnabled(c),
      pf: { ...c.pf, payableAccountId: state.accounts.pfPayableAccountId },
      esi: { ...c.esi, payableAccountId: state.accounts.esiPayableAccountId },
      pt: { enabled: c.pt.enabled, payableAccountId: state.accounts.ptPayableAccountId, slabs: c.pt.slabs.filter((s) => states.has(s.stateCode)) },
      tds: { enabled: c.tds.enabled, payableAccountId: state.accounts.tdsPayableAccountId },
      employerContributionAccountId: state.accounts.employerContributionAccountId,
      lines: anyStatutoryEnabled(c) ? lines : [],
    };
  }

  /** The settings for the settings page: values, the accounts each choice accepts, and the system TDS account. */
  async view(ctx: ServiceContext) {
    const [state, accounts] = await Promise.all([this.state(ctx.db, ctx.organisationId), accountService.list(ctx, { isActive: true })]);
    const tdsSystem = await accountService.bySystemKey(ctx.db, ctx.organisationId, 'tds_payable').catch(() => null);
    const s = state.settings;
    const option = (a: Account) => ({ id: a.id, name: a.name, code: a.code, subtype: a.subtype });
    return {
      version: state.version,
      pfEnabled: state.config.pf.enabled,
      pfEmployeeRate: state.config.pf.employeeRate,
      pfEmployerRate: state.config.pf.employerRate,
      pfWageCeiling: state.config.pf.wageCeiling,
      esiEnabled: state.config.esi.enabled,
      esiEmployeeRate: state.config.esi.employeeRate,
      esiEmployerRate: state.config.esi.employerRate,
      esiWageLimit: state.config.esi.wageLimit,
      ptEnabled: state.config.pt.enabled,
      tdsEnabled: state.config.tds.enabled,
      pfPayableAccountId: state.accounts.pfPayableAccountId,
      esiPayableAccountId: state.accounts.esiPayableAccountId,
      ptPayableAccountId: state.accounts.ptPayableAccountId,
      // The system TDS Payable account until another is chosen.
      tdsPayableAccountId: state.accounts.tdsPayableAccountId ?? tdsSystem?.id ?? null,
      employerContributionAccountId: state.accounts.employerContributionAccountId,
      ptSlabs: state.config.pt.slabs.map((x) => ({ ...x })),
      confirmedBy: s?.confirmedBy ?? null,
      confirmedAt: s?.confirmedAt?.toISOString() ?? null,
      updatedAt: s?.updatedAt.toISOString() ?? null,
      anyEnabled: anyStatutoryEnabled(state.config),
      notice: STATUTORY_NOTICE,
      rounding: STATUTORY_ROUNDING,
      accountOptions: {
        liability: accounts.filter(isStatutoryPayableAccount).map(option),
        expense: accounts.filter(isPayrollExpenseAccount).map(option),
      },
      systemTdsPayableAccountId: tdsSystem?.id ?? null,
    };
  }

  /**
   * Replaces the settings and every professional tax slab. Anything switched
   * on needs its rates and accounts, and `confirm: true` (recorded with the
   * user and time); a save that leaves everything off clears the confirmation.
   */
  async update(ctx: ServiceContext, input: StatutorySettingsInput) {
    await inTransaction(ctx.db, async (tx) => {
      const txc: TxContext = { ...ctx, db: tx };
      await this.repo.lockOrganisation(tx, ctx.organisationId);
      const before = await this.state(tx, ctx.organisationId);
      if (input.version !== before.version) {
        throw new AppError(409, 'CONCURRENT_UPDATE', 'The payroll settings were changed by someone else. Reload them and try again.');
      }
      const tdsSystem = await accountService.bySystemKey(tx, ctx.organisationId, 'tds_payable').catch(() => null);
      const accounts: StatutoryAccountIds = {
        pfPayableAccountId: input.pfPayableAccountId,
        esiPayableAccountId: input.esiPayableAccountId,
        ptPayableAccountId: input.ptPayableAccountId,
        tdsPayableAccountId: input.tdsPayableAccountId ?? tdsSystem?.id ?? null,
        employerContributionAccountId: input.employerContributionAccountId,
      };
      const missing = (field: string, message: string) => businessRule('statutory_incomplete', message, { field });
      if (input.pfEnabled) {
        if (input.pfEmployeeRate === null) throw missing('pfEmployeeRate', 'Enter the employee PF rate, or switch PF off.');
        if (input.pfEmployerRate === null) throw missing('pfEmployerRate', 'Enter the employer PF rate, or switch PF off.');
        if (!accounts.pfPayableAccountId) throw missing('pfPayableAccountId', 'Choose the PF payable account, or switch PF off.');
        if (!accounts.employerContributionAccountId) throw missing('employerContributionAccountId', 'Choose the expense account for the employer PF and ESI contributions.');
      }
      if (input.esiEnabled) {
        if (input.esiEmployeeRate === null) throw missing('esiEmployeeRate', 'Enter the employee ESI rate, or switch ESI off.');
        if (input.esiEmployerRate === null) throw missing('esiEmployerRate', 'Enter the employer ESI rate, or switch ESI off.');
        if (!accounts.esiPayableAccountId) throw missing('esiPayableAccountId', 'Choose the ESI payable account, or switch ESI off.');
        if (!accounts.employerContributionAccountId) throw missing('employerContributionAccountId', 'Choose the expense account for the employer PF and ESI contributions.');
      }
      if (input.ptEnabled) {
        if (!accounts.ptPayableAccountId) throw missing('ptPayableAccountId', 'Choose the professional tax payable account, or switch professional tax off.');
        if (input.ptSlabs.length === 0) throw businessRule('pt_slabs_required', 'Enter at least one professional tax slab, or switch professional tax off.', { field: 'ptSlabs' });
      }
      if (input.tdsEnabled && !accounts.tdsPayableAccountId) throw missing('tdsPayableAccountId', 'Choose the TDS payable account, or switch TDS off.');

      const slabs: ProfessionalTaxSlabInput[] = input.ptSlabs.map((x) => ({
        stateCode: x.stateCode,
        minMonthlyGross: x.minMonthlyGross,
        maxMonthlyGross: x.maxMonthlyGross ?? null,
        monthlyAmount: x.monthlyAmount,
        specialMonth: x.specialMonth ?? null,
        specialAmount: x.specialAmount ?? null,
      }));
      const problem = slabProblem(slabs);
      if (problem) throw businessRule('pt_slabs_invalid', problem.message, { field: `ptSlabs.${String(problem.index)}` });

      // Every account given is checked, switched on or not.
      const checks: [keyof StatutoryAccountIds, 'statutory_liability' | 'expense', string][] = [
        ['pfPayableAccountId', 'statutory_liability', 'PF payable account'],
        ['esiPayableAccountId', 'statutory_liability', 'ESI payable account'],
        ['ptPayableAccountId', 'statutory_liability', 'Professional tax payable account'],
        ['tdsPayableAccountId', 'statutory_liability', 'TDS payable account'],
        ['employerContributionAccountId', 'expense', 'Employer contribution account'],
      ];
      for (const [key, kind, label] of checks) {
        const id = accounts[key];
        if (id) await requirePayrollAccount(txc, id, kind, label, key);
      }

      const enabled = input.pfEnabled || input.esiEnabled || input.ptEnabled || input.tdsEnabled;
      if (enabled && input.confirm !== true) {
        throw businessRule(
          'statutory_confirmation_required',
          "Confirm that these rates, ceilings and slabs are your organisation's own and have been checked by you or your tax adviser. CORREM BOOKS does not verify them.",
          { field: 'confirm' },
        );
      }
      const confirmed = input.confirm === true;
      const data: StatutorySettingsData = {
        pfEnabled: input.pfEnabled,
        pfEmployeeRate: input.pfEmployeeRate,
        pfEmployerRate: input.pfEmployerRate,
        pfWageCeiling: input.pfWageCeiling,
        esiEnabled: input.esiEnabled,
        esiEmployeeRate: input.esiEmployeeRate,
        esiEmployerRate: input.esiEmployerRate,
        esiWageLimit: input.esiWageLimit,
        ptEnabled: input.ptEnabled,
        tdsEnabled: input.tdsEnabled,
        ...accounts,
        confirmedBy: confirmed ? (ctx.actor.name ?? ctx.actor.userId ?? 'user') : null,
        confirmedAt: confirmed ? new Date() : null,
      };
      if (before.version === 0) {
        if (!(await this.repo.insert(tx, ctx.organisationId, data))) throw new AppError(409, 'CONCURRENT_UPDATE', 'The payroll settings were changed by someone else. Reload them and try again.');
      } else if ((await this.repo.update(tx, ctx.organisationId, input.version, data)) !== 1) {
        throw new AppError(409, 'CONCURRENT_UPDATE', 'The payroll settings were changed by someone else. Reload them and try again.');
      }
      const positions = new Map<string, number>();
      const rows: SlabRow[] = slabs.map((x) => {
        const position = positions.get(x.stateCode) ?? 0;
        positions.set(x.stateCode, position + 1);
        return { ...x, position };
      });
      await this.repo.replaceSlabs(tx, ctx.organisationId, rows);

      const after = await this.state(tx, ctx.organisationId);
      const view = (s: StatutoryState) => ({
        pfEnabled: s.config.pf.enabled, pfEmployeeRate: s.config.pf.employeeRate, pfEmployerRate: s.config.pf.employerRate, pfWageCeiling: s.config.pf.wageCeiling,
        esiEnabled: s.config.esi.enabled, esiEmployeeRate: s.config.esi.employeeRate, esiEmployerRate: s.config.esi.employerRate, esiWageLimit: s.config.esi.wageLimit,
        ptEnabled: s.config.pt.enabled, tdsEnabled: s.config.tds.enabled, ...s.accounts, ptSlabs: s.config.pt.slabs,
      });
      const b = view(before);
      const a = view(after);
      const changes = Object.fromEntries(
        (Object.keys(a) as (keyof typeof a)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => [k, { from: b[k], to: a[k] }]),
      );
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'payroll_statutory_settings.updated',
        entityType: 'payroll_statutory_settings',
        entityId: ctx.organisationId,
        changes,
        metadata: { version: after.version, confirmed, confirmedBy: data.confirmedBy, anyEnabled: enabled, slabs: rows.length },
      });
    });
    return this.view(ctx);
  }

  /**
   * Creates any missing default accounts for statutory payroll: "PF Payable",
   * "ESI Payable", "Professional Tax Payable" (other current liability) and
   * "Employer PF & ESI Contribution" (expense), as plain ledger accounts. An
   * existing account with the name is reused when it fits.
   */
  async createDefaultAccounts(ctx: ServiceContext) {
    const created: string[] = [];
    const ids: Partial<Record<keyof StatutoryAccountIds, string>> = {};
    for (const def of DEFAULT_ACCOUNTS) {
      const fits = (a: Account) => a.isActive && (def.subtype === 'expense' ? isPayrollExpenseAccount(a) : isStatutoryPayableAccount(a));
      const find = async () => (await accountService.list(ctx, {})).find((a) => nameKey(a.name) === nameKey(def.name)) ?? null;
      let account = await find();
      if (!account) {
        try {
          account = await accountService.create(ctx, { name: def.name, subtype: def.subtype, description: def.description });
          created.push(account.name);
        } catch (err) {
          // Someone created it at the same moment: use theirs.
          if (!(err instanceof AppError && err.status === 409)) throw err;
          account = await find();
          if (!account) throw err;
        }
      }
      if (!fits(account)) {
        throw businessRule(
          'default_account_conflict',
          `An account named "${account.name}" already exists but ${account.isActive ? `is not ${def.subtype === 'expense' ? 'an expense' : 'an other current liability'} account` : 'is inactive'}. Rename or reactivate it in the Chart of accounts, or choose accounts yourself.`,
          { accountId: account.id },
        );
      }
      ids[def.key] = account.id;
    }
    if (created.length > 0) {
      await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'payroll_statutory_settings.default_accounts_created', entityType: 'payroll_statutory_settings', entityId: ctx.organisationId, metadata: { created } });
    }
    const tds = await accountService.bySystemKey(ctx.db, ctx.organisationId, 'tds_payable').catch(() => null);
    return {
      pfPayableAccountId: ids.pfPayableAccountId ?? null,
      esiPayableAccountId: ids.esiPayableAccountId ?? null,
      ptPayableAccountId: ids.ptPayableAccountId ?? null,
      employerContributionAccountId: ids.employerContributionAccountId ?? null,
      tdsPayableAccountId: tds?.id ?? null,
      created,
    };
  }

  /**
   * Statutory deductions of the approved and paid runs whose period ends in
   * [from, to], per employee, from what the runs recorded (never recalculated).
   */
  async summary(ctx: ServiceContext, from: string, to: string) {
    if (to < from) throw businessRule('invalid_period', 'The period cannot end before it starts.', { field: 'to' });
    const runs = await this.runs.statutoryOfPeriod(ctx.db, ctx.organisationId, toDbDate(from), toDbDate(to), SUMMARY_MAX_RUNS);
    const zero = () => ({ pfWages: ZERO as Decimal, pfEmployee: ZERO as Decimal, pfEmployer: ZERO as Decimal, esiWages: ZERO as Decimal, esiEmployee: ZERO as Decimal, esiEmployer: ZERO as Decimal, professionalTax: ZERO as Decimal, tds: ZERO as Decimal });
    type Sums = ReturnType<typeof zero>;
    const byEmployee = new Map<string, { employee: { id: string; employeeNumber: string; displayName: string; uan: string | null; esiNumber: string | null }; runs: number; sums: Sums }>();
    const totals = zero();
    const codeKey: Record<StatutoryCode, keyof Sums> = { pf_employee: 'pfEmployee', esi_employee: 'esiEmployee', professional_tax: 'professionalTax', tds: 'tds' };
    for (const r of runs) {
      const snapshot = parseSnapshot(r.statutorySnapshot);
      const detail = new Map((snapshot?.lines ?? []).map((l) => [l.employeeId, l]));
      for (const l of r.lines) {
        const entry = byEmployee.get(l.employeeId) ?? {
          employee: { id: l.employee.id, employeeNumber: l.employee.employeeNumber, displayName: employeeDisplayName(l.employee), uan: l.employee.uan, esiNumber: l.employee.esiNumber },
          runs: 0,
          sums: zero(),
        };
        byEmployee.set(l.employeeId, entry);
        entry.runs += 1;
        const add = (k: keyof Sums, v: Decimal) => {
          entry.sums[k] = entry.sums[k].plus(v);
          totals[k] = totals[k].plus(v);
        };
        const d = detail.get(l.employeeId);
        if (d?.pfWagesCounted) add('pfWages', dec(d.pfWagesCounted));
        if (d?.esiWages) add('esiWages', dec(d.esiWages));
        add('pfEmployer', dec(money(l.employerPf)));
        add('esiEmployer', dec(money(l.employerEsi)));
        for (const c of l.components) if (c.statutoryCode) add(codeKey[c.statutoryCode], dec(money(c.amount)));
      }
    }
    const out = (s: Sums) => {
      const o = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, toAmountString(v)])) as Record<keyof Sums, string>;
      return { ...o, total: toAmountString(s.pfEmployee.plus(s.pfEmployer).plus(s.esiEmployee).plus(s.esiEmployer).plus(s.professionalTax).plus(s.tds)) };
    };
    return {
      from,
      to,
      notice: STATUTORY_NOTICE,
      runs: runs.map((r) => ({ id: r.id, payrollNumber: r.payrollNumber, periodStart: fromDbDate(r.periodStart), periodEnd: fromDbDate(r.periodEnd), status: r.status === 'paid' ? ('paid' as const) : ('approved' as const) })),
      truncated: runs.length >= SUMMARY_MAX_RUNS,
      employees: [...byEmployee.values()]
        .sort((a, b) => a.employee.employeeNumber.localeCompare(b.employee.employeeNumber))
        .map((e) => ({ employee: e.employee, runs: e.runs, ...out(e.sums) })),
      totals: out(totals),
    };
  }
}

export const statutoryService = new StatutoryService();
