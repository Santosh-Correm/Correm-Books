import { businessRule, notFound } from '../../../common/errors/app-error.js';
import type { ServiceContext, TxContext } from '../../../common/http/context.js';
import { dec, formatInr, sum, toAmountString } from '../../../common/money/money.js';
import { fromDbDate, money, moneyOrNull, plain, plainOrNull } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { invoiceService } from '../../sales/index.js';
import { auditService } from '../../security/index.js';
import {
  budgetUsage,
  groupKeyOf,
  groupTimeForInvoice,
  MissingRateError,
  remainingFixedAmount,
  unbilledValue,
  type BudgetLineInput,
  type BudgetUsage,
  type RateBook,
  type TimeBillingMethod,
  type TimeLineGroup,
  defaultLineLayout,
  LINE_LAYOUTS,
  type LineLayout,
} from '../domain/time-billing.js';
import { ProjectEvents } from '../events/project.events.js';
import { ProjectRepository, type ProjectFull, type ProjectInvoiceRow } from '../repositories/project.repository.js';
import { TimeEntryRepository } from '../repositories/time-entry.repository.js';
import type { ProjectInvoiceInput } from '../validators/project.schema.js';
import { emitProjectEvent } from './project.service.js';
import { staffDirectory } from './staff-directory.js';

const LAYOUT_LABELS: Record<LineLayout, string> = { project: 'one line for the project', task: 'one line per task', staff: 'one line per staff member', entry: 'one line per time entry' };
const METHOD_LABELS: Record<TimeBillingMethod, string> = { project_hours: 'project hours', task_hours: 'task hours', staff_hours: 'staff hours' };

type InvoiceLine = Parameters<typeof invoiceService.createIn>[1]['lines'][number];
type CreatedInvoice = Awaited<ReturnType<typeof invoiceService.createIn>>;

interface Breakdown {
  loggedMinutes: number;
  billableMinutes: number;
  billedMinutes: number;
  unbilledMinutes: number;
}

export interface ProjectSummary extends Breakdown {
  project: ProjectFull;
  unbilledValue: string;
  unbilledValueComplete: boolean;
  invoicedAmount: string;
  fixedCostAmount: string | null;
  remainingFixedAmount: string | null;
  budget: BudgetUsage | null;
  invoices: ProjectInvoiceRow[];
  tasks: (Breakdown & { taskId: string; name: string })[];
  staff: (Breakdown & { employeeId: string; name: string })[];
}

export interface ProjectInvoiceResult {
  invoice: CreatedInvoice;
  kind: 'time' | 'fixed';
  amount: string;
  entriesBilled: number;
  minutesBilled: number;
}

const empty = (): Breakdown => ({ loggedMinutes: 0, billableMinutes: 0, billedMinutes: 0, unbilledMinutes: 0 });

function add(b: Breakdown, r: { logged: number; billable: number; billed: number }): void {
  b.loggedMinutes += r.logged;
  b.billableMinutes += r.billable;
  b.billedMinutes += r.billed;
  b.unbilledMinutes += r.billable - r.billed;
}

/**
 * Module 12 — what a project has logged, billed and left to bill, and turning
 * that into ONE draft invoice through the Sales module (in the same
 * transaction). Nothing is posted here: the ledger moves when the draft is
 * approved in Sales. Time counts as billed only while its invoice is not void.
 */
export class ProjectBillingService {
  constructor(
    private readonly projects = new ProjectRepository(),
    private readonly entries = new TimeEntryRepository(),
  ) {}

  async summary(ctx: ServiceContext, id: string): Promise<ProjectSummary> {
    const project = await this.projects.find(ctx.db, ctx.organisationId, id);
    if (!project) throw notFound('Project');
    const rows = await this.projects.minutesByTaskAndEmployee(ctx.db, ctx.organisationId, id);
    const employeeIds = [...new Set([...project.staff.map((s) => s.employeeId), ...rows.map((r) => r.employeeId)])];
    const names = await staffDirectory.names(ctx.db, ctx.organisationId, employeeIds);
    const book = this.rateBook(project, names);

    const total = empty();
    const byTask = new Map<string, Breakdown>();
    const byStaff = new Map<string, Breakdown>();
    const unbilledByGroup = new Map<string, number>();
    for (const r of rows) {
      add(total, r);
      const t = byTask.get(r.taskId) ?? empty();
      add(t, r);
      byTask.set(r.taskId, t);
      const s = byStaff.get(r.employeeId) ?? empty();
      add(s, r);
      byStaff.set(r.employeeId, s);
      if (project.billingMethod !== 'fixed_cost') {
        const key = groupKeyOf(project.billingMethod, r);
        unbilledByGroup.set(key, (unbilledByGroup.get(key) ?? 0) + r.billable - r.billed);
      }
    }
    const estimate = unbilledValue(project.billingMethod, unbilledByGroup, book);
    const invoicedAmount = await this.projects.invoicedAmount(ctx.db, ctx.organisationId, id);
    const fixedCostAmount = moneyOrNull(project.fixedCostAmount);
    const remaining =
      project.billingMethod === 'fixed_cost' && fixedCostAmount
        ? toAmountString(remainingFixedAmount(fixedCostAmount, await this.projects.invoicedAmount(ctx.db, ctx.organisationId, id, 'fixed')))
        : null;

    return {
      project,
      ...total,
      unbilledValue: estimate.value,
      unbilledValueComplete: estimate.complete,
      invoicedAmount,
      fixedCostAmount,
      remainingFixedAmount: remaining,
      budget: budgetUsage(
        { type: project.budgetType, minutes: project.budgetMinutes, amount: moneyOrNull(project.budgetAmount) },
        { loggedMinutes: total.loggedMinutes, invoicedAmount, unbilledValue: estimate.value },
        this.budgetLines(project, byTask, byStaff, names),
      ),
      invoices: await this.projects.invoices(ctx.db, ctx.organisationId, id),
      tasks: [...byTask].map(([taskId, b]) => ({ taskId, name: book.tasks.get(taskId)?.name ?? 'Task', ...b })).sort((a, b) => a.name.localeCompare(b.name)),
      staff: [...byStaff].map(([employeeId, b]) => ({ employeeId, name: names.get(employeeId) ?? 'Employee', ...b })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /**
   * Creates one draft invoice for the project's customer: unbilled billable
   * time in the period (time-based projects), or an amount of what is left of
   * the price (fixed cost). The project row is locked and the entries are
   * re-read and locked inside the transaction, so two concurrent calls never
   * bill the same time twice.
   */
  async invoice(ctx: ServiceContext, projectId: string, input: ProjectInvoiceInput): Promise<ProjectInvoiceResult> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      if (!(await this.projects.lock(tx, ctx.organisationId, projectId))) throw notFound('Project');
      const project = await this.projects.find(tx, ctx.organisationId, projectId);
      if (!project) throw notFound('Project');
      const result = project.billingMethod === 'fixed_cost' ? await this.invoiceFixed(txc, project, input) : await this.invoiceTime(txc, project, project.billingMethod, input);
      await this.projects.addInvoice(tx, { organisationId: ctx.organisationId, projectId, invoiceId: result.invoice.id, kind: result.kind, amount: result.amount });
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'project.invoiced',
        entityType: 'project',
        entityId: projectId,
        metadata: {
          invoiceId: result.invoice.id,
          invoiceNumber: result.invoice.invoiceNumber,
          kind: result.kind,
          amount: result.amount,
          entriesBilled: result.entriesBilled,
          minutesBilled: result.minutesBilled,
          ...(input.from ? { from: input.from } : {}),
          ...(input.to ? { to: input.to } : {}),
        },
      });
      await emitProjectEvent(txc, ProjectEvents.invoiced.eventType, project, `project:${projectId}:invoiced:${result.invoice.id}`, {
        invoiceId: result.invoice.id,
        invoiceNumber: result.invoice.invoiceNumber,
        kind: result.kind,
        amount: result.amount,
        minutesBilled: result.minutesBilled,
        entriesBilled: result.entriesBilled,
      });
      return result;
    });
  }

  // ---- internals ----------------------------------------------------------------

  /**
   * Hours per task / per staff budgets: every task (or staff member) of the
   * project with its budget and the minutes logged on it — plus anyone with
   * time who is no longer listed — ordered by name.
   */
  private budgetLines(project: ProjectFull, byTask: ReadonlyMap<string, Breakdown>, byStaff: ReadonlyMap<string, Breakdown>, names: ReadonlyMap<string, string>): BudgetLineInput[] {
    const byName = (a: BudgetLineInput, b: BudgetLineInput) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    if (project.budgetType === 'hours_per_task') {
      const lines = project.tasks.map((t) => ({ id: t.id, name: t.name, budgetMinutes: t.budgetMinutes, usedMinutes: byTask.get(t.id)?.loggedMinutes ?? 0 }));
      const listed = new Set(lines.map((l) => l.id));
      for (const [taskId, b] of byTask) if (!listed.has(taskId)) lines.push({ id: taskId, name: 'Task', budgetMinutes: null, usedMinutes: b.loggedMinutes });
      return lines.sort(byName);
    }
    if (project.budgetType === 'hours_per_staff') {
      const lines = project.staff.map((s) => ({ id: s.employeeId, name: names.get(s.employeeId) ?? 'Employee', budgetMinutes: s.budgetMinutes, usedMinutes: byStaff.get(s.employeeId)?.loggedMinutes ?? 0 }));
      const listed = new Set(lines.map((l) => l.id));
      for (const [employeeId, b] of byStaff) if (!listed.has(employeeId)) lines.push({ id: employeeId, name: names.get(employeeId) ?? 'Employee', budgetMinutes: null, usedMinutes: b.loggedMinutes });
      return lines.sort(byName);
    }
    return [];
  }

  private rateBook(project: ProjectFull, names: ReadonlyMap<string, string>): RateBook {
    return {
      projectName: project.projectName,
      projectRate: plainOrNull(project.hourlyRate),
      tasks: new Map(project.tasks.map((t) => [t.id, { name: t.name, rate: plainOrNull(t.ratePerHour) }])),
      staff: new Map(project.staff.map((s) => [s.employeeId, { name: names.get(s.employeeId) ?? 'Employee', rate: plainOrNull(s.ratePerHour) }])),
    };
  }

  /** Invoice defaults of the project; without an income account the invoice uses the organisation's Sales account. */
  private lineDefaults(project: ProjectFull): Pick<InvoiceLine, 'hsnSac' | 'taxRateId' | 'accountId'> {
    return { hsnSac: project.sacCode, taxRateId: project.taxRateId, accountId: project.incomeAccountId };
  }

  private createInvoice(ctx: TxContext, project: ProjectFull, invoiceDate: string | undefined, lines: InvoiceLine[]): Promise<CreatedInvoice> {
    return invoiceService.createIn(ctx, {
      customerId: project.customerId,
      invoiceDate,
      orderNumber: project.projectCode ?? project.projectName,
      // Project rates and prices are before tax.
      taxInclusive: false,
      lines,
    });
  }

  private async invoiceTime(ctx: TxContext, project: ProjectFull, method: TimeBillingMethod, input: ProjectInvoiceInput): Promise<ProjectInvoiceResult> {
    if (input.amount !== undefined) throw businessRule('amount_not_applicable', 'An amount is entered only for fixed-cost projects; this project bills its unbilled hours.');
    const layout = input.lineLayout ?? defaultLineLayout(method);
    if (!LINE_LAYOUTS[method].includes(layout)) {
      const allowed = LINE_LAYOUTS[method].map((l) => LAYOUT_LABELS[l]).join(' or ');
      throw businessRule('line_layout_not_allowed', `A project billed on ${METHOD_LABELS[method]} shows its time as ${allowed}: each invoice line has one rate.`, { field: 'lineLayout' });
    }
    const ids = await this.entries.lockUnbilled(ctx.db, ctx.organisationId, project.id, { from: input.from, to: input.to });
    if (ids.length === 0) {
      throw businessRule('nothing_to_invoice', input.from || input.to ? 'There is no unbilled billable time in this period.' : `Project "${project.projectName}" has no unbilled billable time.`);
    }
    const rows = await this.entries.byIds(ctx.db, ctx.organisationId, ids);
    const names = await staffDirectory.names(ctx.db, ctx.organisationId, project.staff.map((s) => s.employeeId));
    let groups: TimeLineGroup[];
    try {
      groups = groupTimeForInvoice(
        method,
        rows.map((r) => ({ id: r.id, taskId: r.taskId, employeeId: r.employeeId, minutes: r.minutes, workDate: fromDbDate(r.workDate) })),
        this.rateBook(project, names),
        { from: input.from, to: input.to },
        layout,
      );
    } catch (err) {
      if (err instanceof MissingRateError) {
        const what = err.kind === 'task' ? 'task' : err.kind === 'staff' ? 'staff member' : 'project';
        const plural = err.names.length > 1 ? 's' : '';
        throw businessRule('rate_missing', `Set an hourly rate for the ${what}${plural} ${err.names.map((n) => `"${n}"`).join(', ')} before invoicing this time.`, { names: err.names });
      }
      throw err;
    }
    const defaults = this.lineDefaults(project);
    const invoice = await this.createInvoice(
      ctx,
      project,
      input.invoiceDate,
      groups.map((g) => ({ ...defaults, description: g.description, quantity: g.hours, unit: 'hrs', rate: g.rate })),
    );
    for (const g of groups) await this.entries.markBilled(ctx.db, ctx.organisationId, g.entryIds, invoice.id, g.rate);
    return {
      invoice,
      kind: 'time',
      amount: toAmountString(sum(invoice.lines.map((l) => money(l.taxableAmount)))),
      entriesBilled: rows.length,
      minutesBilled: groups.reduce((n, g) => n + g.minutes, 0),
    };
  }

  private async invoiceFixed(ctx: TxContext, project: ProjectFull, input: ProjectInvoiceInput): Promise<ProjectInvoiceResult> {
    if (input.from || input.to) throw businessRule('period_not_applicable', 'A fixed-cost project is invoiced by amount, not by period.');
    if (input.lineLayout) throw businessRule('line_layout_not_applicable', 'A fixed-cost project is invoiced as one amount, not by time.', { field: 'lineLayout' });
    const price = moneyOrNull(project.fixedCostAmount) ?? '0.00';
    const invoiced = await this.projects.invoicedAmount(ctx.db, ctx.organisationId, project.id, 'fixed');
    const remaining = remainingFixedAmount(price, invoiced);
    if (remaining.lte(0)) throw businessRule('fully_invoiced', `The full cost of project "${project.projectName}" (${formatInr(price)}) is already invoiced.`);
    const amount = input.amount === undefined ? remaining : dec(input.amount);
    if (amount.gt(remaining)) {
      throw businessRule('amount_above_remaining', `Only ${formatInr(remaining)} of the project cost is left to invoice.`, { remaining: toAmountString(remaining) });
    }
    const invoice = await this.createInvoice(ctx, project, input.invoiceDate, [{ ...this.lineDefaults(project), description: project.projectName, quantity: '1', rate: plain(amount) }]);
    return { invoice, kind: 'fixed', amount: toAmountString(sum(invoice.lines.map((l) => money(l.taxableAmount)))), entriesBilled: 0, minutesBilled: 0 };
  }
}

export const projectBillingService = new ProjectBillingService();
