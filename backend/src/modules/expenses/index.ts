/**
 * Module 10 — Expenses (public interface): company- and employee-paid expenses
 * with submit / approve / reject, posting at approval and reimbursement.
 * Depends on Accounting, GST, Settings, Customers and Vendors through their
 * public services; no other module writes expense tables.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { ExpenseController } from './controllers/expense.controller.js';
import { ExpenseEvents } from './events/expense.events.js';
import { registerExpenseRoutes } from './routes/expense.routes.js';
import { expenseService } from './services/expense.service.js';

export { expenseService, ExpenseService } from './services/expense.service.js';
export { ExpenseEvents };

export function registerExpensesModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerExpenseRoutes(api, new ExpenseController(expenseService), deps.events);
}
