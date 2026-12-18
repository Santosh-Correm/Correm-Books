import type { TenantDb } from '../../../database/prisma-client.js';
import { Prisma, type AccountSubtype, type AccountType, type Budget, type BudgetLine } from '../../../generated/tenant/client.js';

export interface BudgetAccountRef {
  id: string;
  code: string | null;
  name: string;
  type: AccountType;
  subtype: AccountSubtype;
  isActive: boolean;
}

export type BudgetFull = Budget & { lines: (BudgetLine & { account: BudgetAccountRef })[] };

export interface BudgetFilter {
  /** Budgets whose financial year starts in this calendar year. */
  startYear?: number | undefined;
}

export interface BudgetSummaryRow {
  budgetId: string;
  type: AccountType;
  accounts: bigint;
  total: Prisma.Decimal;
}

type LineRow = Omit<Prisma.BudgetLineCreateManyInput, 'budgetId'>;

const ACCOUNT = { select: { id: true, code: true, name: true, type: true, subtype: true, isActive: true } };
const FULL = { lines: { include: { account: ACCOUNT }, orderBy: [{ accountId: 'asc' as const }, { periodIndex: 'asc' as const }] } };

/** Database access for budgets (Module 5). Every query is scoped by organisation. */
export class BudgetRepository {
  list(db: TenantDb, organisationId: number, f: BudgetFilter = {}): Promise<Budget[]> {
    return db.budget.findMany({
      where: {
        organisationId,
        ...(f.startYear !== undefined
          ? { fiscalYearStart: { gte: new Date(Date.UTC(f.startYear, 0, 1)), lt: new Date(Date.UTC(f.startYear + 1, 0, 1)) } }
          : {}),
      },
      orderBy: [{ fiscalYearStart: 'desc' }, { nameKey: 'asc' }],
    });
  }

  /** Per budget and account type: how many accounts and the total budgeted (list totals). */
  summaries(db: TenantDb, organisationId: number, budgetIds: readonly string[]): Promise<BudgetSummaryRow[]> {
    if (budgetIds.length === 0) return Promise.resolve([]);
    return db.$queryRaw<BudgetSummaryRow[]>`
      SELECT bl.budget_id AS "budgetId", a.type, count(DISTINCT bl.account_id) AS accounts, coalesce(sum(bl.amount), 0) AS total
        FROM budget_lines bl JOIN accounts a ON a.id = bl.account_id AND a.organisation_id = bl.organisation_id
       WHERE bl.organisation_id = ${organisationId}
         AND bl.budget_id IN (${Prisma.join(budgetIds.map((id) => Prisma.sql`${id}::uuid`))})
       GROUP BY bl.budget_id, a.type`;
  }

  find(db: TenantDb, organisationId: number, id: string): Promise<BudgetFull | null> {
    return db.budget.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    return (await db.$queryRaw<{ id: string }[]>`SELECT id FROM budgets WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`).length === 1;
  }

  async create(db: TenantDb, data: Omit<Prisma.BudgetUncheckedCreateInput, 'lines'>, lines: LineRow[]): Promise<string> {
    const b = await db.budget.create({ data, select: { id: true } });
    await this.insertLines(db, b.id, lines);
    return b.id;
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.BudgetUncheckedUpdateManyInput): Promise<number> {
    return (await db.budget.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, budgetId: string, lines: LineRow[]): Promise<void> {
    await db.budgetLine.deleteMany({ where: { organisationId, budgetId } });
    await this.insertLines(db, budgetId, lines);
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.budget.deleteMany({ where: { id, organisationId } })).count;
  }

  private async insertLines(db: TenantDb, budgetId: string, lines: LineRow[]): Promise<void> {
    if (lines.length > 0) await db.budgetLine.createMany({ data: lines.map((l) => ({ ...l, budgetId })) });
  }
}
