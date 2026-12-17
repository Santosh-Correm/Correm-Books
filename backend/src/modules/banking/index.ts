/**
 * Module 6 — Banking (public interface): bank, credit card and cash accounts,
 * statement import (CSV), matching and categorisation, transfers and
 * reconciliation. No live bank feed is connected (see DECISION_LOG B-06).
 *
 * Depends on Accounting (postings, accounts), Sales and Purchases (payments
 * created from statement lines) through their public services. Accounting
 * calls back into banking only through the reversal hook registered here, so
 * voiding any document keeps statement lines and reconciliations consistent.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { FieldEncryptor } from '../../common/security/crypto.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { postingService } from '../accounting/index.js';
import { BankingController } from './controllers/banking.controller.js';
import { registerBankingRoutes } from './routes/banking.routes.js';
import { bankAccountService } from './services/bank-account.service.js';
import { reconciliationService } from './services/reconciliation.service.js';
import { statementService } from './services/statement.service.js';
import { transferService } from './services/transfer.service.js';

export { bankAccountService, BankAccountService } from './services/bank-account.service.js';
export { transferService, TransferService } from './services/transfer.service.js';
export { statementService, StatementService } from './services/statement.service.js';
export { reconciliationService, ReconciliationService } from './services/reconciliation.service.js';
export { BankingEvents } from './events/banking.events.js';

export function registerBankingModule(api: ApiRouter, deps: { events: SecurityEventService; encryptor: FieldEncryptor }): void {
  bankAccountService.useEncryptor(deps.encryptor);
  // Before any entry is reversed: refuse if reconciled, then release statement lines it explained.
  postingService.onReverse('banking', async (ctx, entry) => {
    await reconciliationService.guardReversal(ctx, entry.id);
    await statementService.releaseOnReversal(ctx, entry.id);
  });
  registerBankingRoutes(api, new BankingController(bankAccountService, statementService, transferService, reconciliationService), deps.events);
}
