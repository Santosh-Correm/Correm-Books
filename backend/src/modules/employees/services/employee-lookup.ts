import { businessRule, notFound } from '../../../common/errors/app-error.js';
import type { TxContext } from '../../../common/http/context.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import type { Employee } from '../../../generated/tenant/client.js';

/** "First Last" as shown everywhere an employee is named. */
export function employeeDisplayName(e: Pick<Employee, 'firstName' | 'lastName'>): string {
  return e.lastName ? `${e.firstName} ${e.lastName}` : e.firstName;
}

/** An employee's non-confidential identity, for staff pickers in other modules. */
export interface EmployeeOption {
  id: string;
  employeeNumber: string;
  name: string;
}

export interface EmployeeBrief extends EmployeeOption {
  active: boolean;
}

/**
 * Read-only access to employees for other modules (Projects staff and time
 * entries). Only this module writes the employee tables.
 */
export const employeeLookup = {
  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<Employee> {
    const e = await ctx.db.employee.findFirst({ where: { id, organisationId: ctx.organisationId } });
    if (!e) throw notFound('Employee');
    return e;
  },

  /** The employee, refused unless active (new staff assignments, new time entries). */
  async requireActive(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<Employee> {
    const e = await this.get(ctx, id);
    if (e.status !== 'active') throw businessRule('employee_inactive', `${employeeDisplayName(e)} is inactive; reactivate the employee first.`, { employeeId: id });
    return e;
  },

  /** Active employees by name: id, number and name only (never pay, bank, PAN or contact details). */
  async activeOptions(db: TenantDb, organisationId: number): Promise<EmployeeOption[]> {
    const rows = await db.employee.findMany({
      where: { organisationId, status: 'active' },
      select: { id: true, employeeNumber: true, firstName: true, lastName: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { employeeNumber: 'asc' }],
      take: 2000,
    });
    return rows.map((r) => ({ id: r.id, employeeNumber: r.employeeNumber, name: employeeDisplayName(r) }));
  },

  /** Number, name and whether active, by id (missing ids are left out). */
  async briefs(db: TenantDb, organisationId: number, ids: readonly string[]): Promise<Map<string, EmployeeBrief>> {
    if (ids.length === 0) return new Map();
    const rows = await db.employee.findMany({
      where: { organisationId, id: { in: [...new Set(ids)] } },
      select: { id: true, employeeNumber: true, firstName: true, lastName: true, status: true },
    });
    return new Map(rows.map((r) => [r.id, { id: r.id, employeeNumber: r.employeeNumber, name: employeeDisplayName(r), active: r.status === 'active' }]));
  },

  /** Display names by id (missing ids are left out). */
  async displayNames(db: TenantDb, organisationId: number, ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await db.employee.findMany({ where: { organisationId, id: { in: [...new Set(ids)] } }, select: { id: true, firstName: true, lastName: true } });
    return new Map(rows.map((r) => [r.id, employeeDisplayName(r)]));
  },
};
