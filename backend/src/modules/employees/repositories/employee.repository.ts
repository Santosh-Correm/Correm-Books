import type { TenantDb } from '../../../database/prisma-client.js';
import { Prisma, type Employee, type EmployeeSalaryComponent, type EmployeeStatus } from '../../../generated/tenant/client.js';

export type EmployeeFull = Employee & { salaryComponents: EmployeeSalaryComponent[] };

export interface EmployeeFilter {
  status?: EmployeeStatus | undefined;
  department?: string | undefined;
  search?: string | undefined;
}

export type EmployeeSort = { field: 'employeeNumber' | 'firstName' | 'dateOfJoining' | 'createdAt'; direction: 'asc' | 'desc' };

export type SalaryComponentRow = Omit<Prisma.EmployeeSalaryComponentCreateManyInput, 'employeeId'>;

/** What a payroll run needs of an employee: identity, status and the statutory flags (TDS as text, exact). */
export interface PayrollEmployee {
  id: string;
  status: EmployeeStatus;
  firstName: string;
  lastName: string | null;
  employeeNumber: string;
  pfApplicable: boolean;
  esiApplicable: boolean;
  ptApplicable: boolean;
  workState: string | null;
  monthlyTds: string | null;
}

const FULL = { salaryComponents: { orderBy: { position: 'asc' as const } } };

/** Database access for employees (Module 11). Every query is scoped by organisation. */
export class EmployeeRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<EmployeeFull | null> {
    return db.employee.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the employee row until the transaction ends (edits, status changes and deletion serialise on it). */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM employees WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  /**
   * Share-locks employees placed on a payroll run, so none of them can be
   * deactivated or deleted until the run's transaction ends. Returns what was found.
   */
  async lockForPayroll(db: TenantDb, organisationId: number, ids: readonly string[]): Promise<PayrollEmployee[]> {
    if (ids.length === 0) return [];
    return db.$queryRaw<PayrollEmployee[]>`
      SELECT id, status, first_name AS "firstName", last_name AS "lastName", employee_number AS "employeeNumber",
             pf_applicable AS "pfApplicable", esi_applicable AS "esiApplicable", pt_applicable AS "ptApplicable",
             work_state AS "workState", monthly_tds::text AS "monthlyTds"
        FROM employees
       WHERE organisation_id = ${organisationId} AND id IN (${Prisma.join([...new Set(ids)].map((id) => Prisma.sql`${id}::uuid`))})
       ORDER BY id
         FOR SHARE`;
  }

  private where(organisationId: number, f: EmployeeFilter): Prisma.EmployeeWhereInput {
    const words = f.search ? f.search.split(/\s+/).filter(Boolean).slice(0, 4) : [];
    return {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.department ? { department: { equals: f.department, mode: 'insensitive' } } : {}),
      ...(words.length > 0
        ? {
            AND: words.map((w) => ({
              OR: [
                { firstName: { contains: w, mode: 'insensitive' as const } },
                { lastName: { contains: w, mode: 'insensitive' as const } },
                { employeeNumber: { contains: w, mode: 'insensitive' as const } },
                { email: { contains: w, mode: 'insensitive' as const } },
                { designation: { contains: w, mode: 'insensitive' as const } },
              ],
            })),
          }
        : {}),
    };
  }

  async list(db: TenantDb, organisationId: number, f: EmployeeFilter, sort: EmployeeSort, skip: number, take: number) {
    const where = this.where(organisationId, f);
    const orderBy: Prisma.EmployeeOrderByWithRelationInput[] =
      sort.field === 'firstName'
        ? [{ firstName: sort.direction }, { lastName: sort.direction }, { id: 'asc' }]
        : sort.field === 'dateOfJoining'
          ? [{ dateOfJoining: { sort: sort.direction, nulls: 'last' } }, { id: 'asc' }]
          : [{ [sort.field]: sort.direction }, { id: 'asc' }];
    const [rows, total] = await Promise.all([db.employee.findMany({ where, orderBy, skip, take }), db.employee.count({ where })]);
    return { rows, total };
  }

  /** Distinct department names in use (for the list filter). */
  async departments(db: TenantDb, organisationId: number): Promise<string[]> {
    const rows = await db.employee.findMany({ where: { organisationId, department: { not: null } }, select: { department: true }, distinct: ['department'], orderBy: { department: 'asc' }, take: 500 });
    return rows.map((r) => r.department).filter((d): d is string => !!d);
  }

  /** Every employee for the directory export (no bank details are read). */
  all(db: TenantDb, organisationId: number, take: number): Promise<Employee[]> {
    return db.employee.findMany({ where: { organisationId }, orderBy: [{ employeeNumber: 'asc' }, { id: 'asc' }], take });
  }

  /** Active employees with their standing pay (to fill a new payroll run), by employee number. */
  activeWithComponents(db: TenantDb, organisationId: number, take: number): Promise<EmployeeFull[]> {
    return db.employee.findMany({ where: { organisationId, status: 'active' }, include: FULL, orderBy: [{ employeeNumber: 'asc' }, { id: 'asc' }], take });
  }

  create(db: TenantDb, data: Prisma.EmployeeUncheckedCreateInput, components: SalaryComponentRow[]): Promise<EmployeeFull> {
    return db.employee.create({ data: { ...data, salaryComponents: { createMany: { data: components } } }, include: FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.EmployeeUncheckedUpdateManyInput): Promise<number> {
    return (await db.employee.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceComponents(db: TenantDb, organisationId: number, employeeId: string, components: SalaryComponentRow[]): Promise<void> {
    await db.employeeSalaryComponent.deleteMany({ where: { organisationId, employeeId } });
    if (components.length > 0) await db.employeeSalaryComponent.createMany({ data: components.map((c) => ({ ...c, employeeId })) });
  }

  /** Where the employee is used: payroll runs (any status), project staff, time entries. */
  async usage(db: TenantDb, organisationId: number, id: string): Promise<{ payrollRuns: number; projects: number; timeEntries: number }> {
    const e = await db.employee.findFirst({ where: { id, organisationId }, select: { _count: { select: { payrollLines: true, projectStaff: true, timeEntries: true } } } });
    return { payrollRuns: e?._count.payrollLines ?? 0, projects: e?._count.projectStaff ?? 0, timeEntries: e?._count.timeEntries ?? 0 };
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.employee.deleteMany({ where: { id, organisationId } })).count;
  }
}
