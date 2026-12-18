/**
 * Module 5 — Accounting and general ledger (public interface).
 *
 * postingService is the ONLY way any module writes to the ledger. ledgerService
 * answers balance questions for other modules and reports. accountService
 * validates accounts chosen on documents. Budgets (planned income and expenses
 * per account and period) are compared with the ledger; they never post.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { AccountingController } from './controllers/accounting.controller.js';
import { BudgetController } from './controllers/budget.controller.js';
import { registerAccountingRoutes } from './routes/accounting.routes.js';
import { registerBudgetRoutes } from './routes/budget.routes.js';
import { accountService } from './services/account.service.js';
import { budgetService } from './services/budget.service.js';
import { journalService } from './services/journal.service.js';
import { ledgerService } from './services/ledger.service.js';

export { postingService, JournalPostingService, type JournalPostingRequest, type PostingLineInput, type PostingResult, type ReversalHook } from './services/posting.service.js';
export { ledgerService, LedgerService, normalBalance, type AccountBalance } from './services/ledger.service.js';
export { accountService, AccountService } from './services/account.service.js';
export { journalService } from './services/journal.service.js';
export { DEBIT_NORMAL, type SystemAccountKey } from './constants/chart-of-accounts.js';

export function registerAccountingModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerAccountingRoutes(api, new AccountingController(accountService, journalService, ledgerService), deps.events);
  registerBudgetRoutes(api, new BudgetController(budgetService), deps.events);
}
