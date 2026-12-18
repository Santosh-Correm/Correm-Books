import type { TenantDb } from '../../../database/prisma-client.js';
import { employeeLookup, type EmployeeBrief as LookupBrief, type EmployeeOption } from '../../employees/index.js';

export type StaffOption = EmployeeOption;
export type EmployeeBrief = LookupBrief;

/**
 * How Projects reads employees: only through the employees module's
 * read-only lookup, and only their non-confidential identity (id, number,
 * name, active) for staff pickers and staff lists. Nothing is written.
 */
export const staffDirectory = {
  /** Active employees, by name (staff pickers). */
  activeOptions(db: TenantDb, organisationId: number): Promise<StaffOption[]> {
    return employeeLookup.activeOptions(db, organisationId);
  },

  /** Number, name and status of the given employees (staff of a project). */
  briefs(db: TenantDb, organisationId: number, ids: readonly string[]): Promise<Map<string, EmployeeBrief>> {
    return employeeLookup.briefs(db, organisationId, ids);
  },

  /** Display names (time entry lists). */
  names(db: TenantDb, organisationId: number, ids: readonly string[]): Promise<Map<string, string>> {
    return employeeLookup.displayNames(db, organisationId, ids);
  },
};
