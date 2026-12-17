import type { TenantDb } from '../../../database/prisma-client.js';
import type { Expense, ExpenseLine, ExpensePaidBy, ExpenseStatus, Prisma } from '../../../generated/tenant/client.js';

export type ExpenseFull = Expense & {
  lines: ExpenseLine[];
  vendor: { id: string; displayName: string } | null;
  customer: { id: string; displayName: string } | null;
};

export interface ExpenseFilter {
  status?: ExpenseStatus | undefined;
  paidBy?: ExpensePaidBy | undefined;
  vendorId?: string | undefined;
  customerId?: string | undefined;
  billable?: boolean | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

const PARTY = { select: { id: true, displayName: true } };
const FULL = { lines: { orderBy: { lineNumber: 'asc' as const } }, vendor: PARTY, customer: PARTY };

export class ExpenseRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<ExpenseFull | null> {
    return db.expense.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the expense row until the transaction ends (approval, reimbursement and void serialise on it). */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM expenses WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: ExpenseFilter, sort: { field: 'expenseDate' | 'expenseNumber' | 'total'; direction: 'asc' | 'desc' }, skip: number, take: number) {
    const where: Prisma.ExpenseWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.paidBy ? { paidBy: f.paidBy } : {}),
      ...(f.vendorId ? { vendorId: f.vendorId } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.billable === undefined ? {} : { billable: f.billable }),
      ...(f.from || f.to ? { expenseDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search
        ? { OR: [{ expenseNumber: { contains: f.search, mode: 'insensitive' } }, { reference: { contains: f.search, mode: 'insensitive' } }, { employeeName: { contains: f.search, mode: 'insensitive' } }] }
        : {}),
    };
    const rows = await db.expense.findMany({ where, include: { vendor: PARTY, customer: PARTY }, orderBy: [{ [sort.field]: sort.direction }, { id: 'desc' }], skip, take });
    const total = await db.expense.count({ where });
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.ExpenseUncheckedCreateInput, 'lines'>, lines: Omit<Prisma.ExpenseLineCreateManyInput, 'expenseId'>[]): Promise<ExpenseFull> {
    return db.expense.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.ExpenseUncheckedUpdateManyInput): Promise<number> {
    return (await db.expense.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, expenseId: string, lines: Omit<Prisma.ExpenseLineCreateManyInput, 'expenseId'>[]): Promise<void> {
    await db.expenseLine.deleteMany({ where: { organisationId, expenseId } });
    await db.expenseLine.createMany({ data: lines.map((l) => ({ ...l, expenseId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.expense.deleteMany({ where: { id, organisationId, status: { in: ['draft', 'rejected'] } } })).count;
  }
}
