import type { TenantDb } from '../../../database/prisma-client.js';
import type { PayComponentKind, PayrollRun, PayrollRunComponent, PayrollRunLine, PayrollRunStatus, PayrollStatutoryCode, Prisma } from '../../../generated/tenant/client.js';

const ACCOUNT = { select: { id: true, name: true, code: true } };
const EMPLOYEE = { select: { id: true, employeeNumber: true, firstName: true, lastName: true, department: true, designation: true, status: true } };

export type AccountRef = { id: string; name: string; code: string | null };
export type EmployeeRef = { id: string; employeeNumber: string; firstName: string; lastName: string | null; department: string | null; designation: string | null; status: string };

export type PayrollRunFull = PayrollRun & {
  expenseAccount: AccountRef;
  payableAccount: AccountRef;
  deductionsAccount: AccountRef | null;
  paidThrough: AccountRef | null;
  lines: (PayrollRunLine & { employee: EmployeeRef; components: PayrollRunComponent[] })[];
};

export type PayrollRunListRow = PayrollRun & { _count: { lines: number } };

export interface PayrollFilter {
  status?: PayrollRunStatus | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

export type PayrollSort = { field: 'payDate' | 'payrollNumber' | 'periodStart' | 'netTotal'; direction: 'asc' | 'desc' };

/** A line to store, with its components (organisation and ids are added here). */
export interface PayrollLineRow {
  employeeId: string;
  lineNumber: number;
  grossAmount: string;
  deductions: string;
  netAmount: string;
  /** Employer PF and ESI contributions (calculated from the statutory settings; "0.00" otherwise). */
  employerPf: string;
  employerEsi: string;
  components: { kind: PayComponentKind; name: string; amount: string; position: number; pfWage: boolean; statutoryCode: PayrollStatutoryCode | null }[];
}

const FULL = {
  expenseAccount: ACCOUNT,
  payableAccount: ACCOUNT,
  deductionsAccount: ACCOUNT,
  paidThrough: ACCOUNT,
  lines: { orderBy: { lineNumber: 'asc' as const }, include: { employee: EMPLOYEE, components: { orderBy: { position: 'asc' as const } } } },
};

/** Database access for payroll runs (Module 11). Every query is scoped by organisation. */
export class PayrollRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<PayrollRunFull | null> {
    return db.payrollRun.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the run row until the transaction ends (edits, approval, payment and void serialise on it). */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM payroll_runs WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  /**
   * Serialises every payroll change of an organisation that could put an
   * employee on two overlapping runs (transaction-scoped advisory lock).
   */
  async lockOrganisationPayroll(db: TenantDb, organisationId: number): Promise<void> {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll:${String(organisationId)}`}))`;
  }

  private where(organisationId: number, f: PayrollFilter): Prisma.PayrollRunWhereInput {
    return {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.from || f.to ? { payDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search ? { payrollNumber: { contains: f.search, mode: 'insensitive' } } : {}),
    };
  }

  async list(db: TenantDb, organisationId: number, f: PayrollFilter, sort: PayrollSort, skip: number, take: number) {
    const where = this.where(organisationId, f);
    const [rows, total, sums] = await Promise.all([
      db.payrollRun.findMany({ where, include: { _count: { select: { lines: true } } }, orderBy: [{ [sort.field]: sort.direction }, { id: 'desc' }], skip, take }),
      db.payrollRun.count({ where }),
      // Totals of the filtered runs, void ones left out (they moved no money).
      db.payrollRun.aggregate({ where: { AND: [where, { status: { not: 'void' } }] }, _sum: { grossTotal: true, deductionsTotal: true, netTotal: true } }),
    ]);
    return { rows, total, sums: sums._sum };
  }

  async create(db: TenantDb, header: Prisma.PayrollRunUncheckedCreateInput, lines: PayrollLineRow[]): Promise<string> {
    const run = await db.payrollRun.create({ data: header, select: { id: true } });
    await this.insertLines(db, header.organisationId, run.id, lines);
    return run.id;
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.PayrollRunUncheckedUpdateManyInput): Promise<number> {
    return (await db.payrollRun.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, runId: string, lines: PayrollLineRow[]): Promise<void> {
    await db.payrollRunLine.deleteMany({ where: { organisationId, payrollRunId: runId } });
    await this.insertLines(db, organisationId, runId, lines);
  }

  /** Two statements whatever the size of the run: the lines, then every component. */
  private async insertLines(db: TenantDb, organisationId: number, runId: string, lines: PayrollLineRow[]): Promise<void> {
    if (lines.length === 0) return;
    const created = await db.payrollRunLine.createManyAndReturn({
      data: lines.map((l) => ({
        organisationId, payrollRunId: runId, employeeId: l.employeeId, lineNumber: l.lineNumber, grossAmount: l.grossAmount, deductions: l.deductions, netAmount: l.netAmount,
        employerPf: l.employerPf, employerEsi: l.employerEsi,
      })),
      select: { id: true, lineNumber: true },
    });
    const idOf = new Map(created.map((c) => [c.lineNumber, c.id]));
    const components = lines.flatMap((l) =>
      l.components.map((c) => ({
        organisationId, payrollRunLineId: idOf.get(l.lineNumber) ?? '', kind: c.kind, name: c.name, amount: c.amount, position: c.position, pfWage: c.pfWage, statutoryCode: c.statutoryCode,
      })),
    );
    if (components.length > 0) await db.payrollRunComponent.createMany({ data: components });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.payrollRun.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }

  /** Lines of other non-void runs whose period overlaps [start, end] for any of these employees. */
  overlapping(db: TenantDb, organisationId: number, employeeIds: readonly string[], start: Date, end: Date, excludeRunId: string | null) {
    return db.payrollRunLine.findMany({
      where: {
        organisationId,
        employeeId: { in: [...new Set(employeeIds)] },
        payrollRun: { status: { not: 'void' }, periodStart: { lte: end }, periodEnd: { gte: start }, ...(excludeRunId ? { id: { not: excludeRunId } } : {}) },
      },
      select: { employeeId: true, payrollRun: { select: { id: true, payrollNumber: true, periodStart: true, periodEnd: true } } },
      take: 20,
    });
  }

  /**
   * Approved and paid runs whose period ends in [from, to] (oldest first), with
   * each line's employer contributions, statutory components and the
   * employee's PF/ESI numbers: the statutory deductions summary.
   */
  statutoryOfPeriod(db: TenantDb, organisationId: number, from: Date, to: Date, take: number) {
    return db.payrollRun.findMany({
      where: { organisationId, status: { in: ['approved', 'paid'] }, periodEnd: { gte: from, lte: to } },
      select: {
        id: true, payrollNumber: true, periodStart: true, periodEnd: true, status: true, statutorySnapshot: true,
        lines: {
          orderBy: { lineNumber: 'asc' },
          select: {
            employeeId: true, employerPf: true, employerEsi: true,
            employee: { select: { id: true, employeeNumber: true, firstName: true, lastName: true, uan: true, esiNumber: true } },
            components: { where: { statutoryCode: { not: null } }, select: { statutoryCode: true, amount: true } },
          },
        },
      },
      orderBy: [{ periodEnd: 'asc' }, { payrollNumber: 'asc' }],
      take,
    });
  }

  /** The runs one employee is on, newest pay date first, with that employee's own figures. */
  async historyOf(db: TenantDb, organisationId: number, employeeId: string, skip: number, take: number) {
    const where: Prisma.PayrollRunLineWhereInput = { organisationId, employeeId };
    const [rows, total] = await Promise.all([
      db.payrollRunLine.findMany({
        where,
        select: {
          grossAmount: true,
          deductions: true,
          netAmount: true,
          payrollRun: { select: { id: true, payrollNumber: true, periodStart: true, periodEnd: true, payDate: true, status: true, paymentDate: true } },
        },
        orderBy: [{ payrollRun: { payDate: 'desc' } }, { id: 'desc' }],
        skip,
        take,
      }),
      db.payrollRunLine.count({ where }),
    ]);
    return { rows, total };
  }
}
