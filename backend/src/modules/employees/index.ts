/**
 * Module 11 — Employees and payroll (public interface).
 * Employee records (with an encrypted salary bank account) and payroll runs:
 * earnings and other deductions are entered by the user; PF, ESI, professional
 * tax and TDS on salary are added only when the organisation switches them on,
 * from the rates, ceilings and slabs it entered itself (none are built in), and
 * are never presented as compliant. Other modules read employees only through
 * employeeLookup.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { FieldEncryptor } from '../../common/security/crypto.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { EmployeeController } from './controllers/employee.controller.js';
import { PayrollController } from './controllers/payroll.controller.js';
import { StatutoryController } from './controllers/statutory.controller.js';
import { PayrollEvents } from './events/payroll.events.js';
import { registerEmployeeRoutes } from './routes/employee.routes.js';
import { registerPayrollRoutes } from './routes/payroll.routes.js';
import { registerStatutoryRoutes } from './routes/statutory.routes.js';
import { employeeService } from './services/employee.service.js';
import { payrollService } from './services/payroll.service.js';
import { statutoryService } from './services/statutory.service.js';

export { employeeLookup, employeeDisplayName, type EmployeeBrief, type EmployeeOption } from './services/employee-lookup.js';
export { PayrollEvents };

export function registerEmployeesModule(api: ApiRouter, deps: { events: SecurityEventService; encryptor: FieldEncryptor }): void {
  employeeService.useEncryptor(deps.encryptor);
  registerEmployeeRoutes(api, new EmployeeController(employeeService, payrollService), deps.events);
  registerPayrollRoutes(api, new PayrollController(payrollService), deps.events);
  registerStatutoryRoutes(api, new StatutoryController(statutoryService), deps.events);
}
