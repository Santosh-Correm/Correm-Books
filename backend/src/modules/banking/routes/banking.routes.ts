import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { BankingController } from '../controllers/banking.controller.js';
import {
  BankAccountDto,
  LedgerLineDto,
  ReconciliationDto,
  ReconciliationSummaryDto,
  StatementImportDto,
  StatementImportSummaryDto,
  StatementLineDto,
  TransferDto,
} from '../dto/banking.dto.js';
import {
  AccountIdParam,
  AsOfQuery,
  BankAccountCreateBody,
  BankDetailsUpdateBody,
  CategorizeBody,
  LineVersionBody,
  MatchBody,
  ReasonBody,
  ReconciliationLinesBody,
  ReconciliationStartBody,
  ReconciliationUpdateBody,
  ReconciliationVersionBody,
  StatementImportBody,
  StatementLineQuery,
  SuggestionQuery,
  TransferCreateBody,
  TransferListQuery,
} from '../validators/banking.schema.js';

const tags = ['Banking'];

/** Banking routes (Module 6, mounted under /api/v1). */
export function registerBankingRoutes(api: ApiRouter, c: BankingController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'banking', action)];

  // ---- bank accounts ----
  api.endpoint({
    method: 'get', path: '/bank-accounts', summary: 'Bank, credit card and cash accounts with balances and open statement lines', tags, auth: 'session',
    query: AsOfQuery, middleware: can('view'),
    success: { status: 200, description: 'Accounts', schema: z.array(BankAccountDto) },
    errors: [400, 401, 403], handler: (req, { query }) => c.listAccounts(req, query.asOf),
  });
  api.endpoint({
    method: 'post', path: '/bank-accounts', summary: 'Add a bank or credit card account (ledger account and bank details)', tags, auth: 'session',
    description: 'Creates the account in the chart of accounts with its bank details. The account number is stored encrypted and only its last four digits are returned. No live bank connection is made.',
    body: BankAccountCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Bank account', schema: BankAccountDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createAccount(req, body),
  });
  api.endpoint({
    method: 'get', path: '/bank-accounts/:accountId', summary: 'One bank, card or cash account', tags, auth: 'session',
    params: AccountIdParam, query: AsOfQuery, middleware: can('view'),
    success: { status: 200, description: 'Bank account', schema: BankAccountDto },
    errors: [400, 401, 403, 404], handler: (req, { params, query }) => c.getAccount(req, params.accountId, query.asOf),
  });
  api.endpoint({
    method: 'put', path: '/bank-accounts/:accountId/details', summary: 'Change bank details (bank, holder, number, IFSC, branch, primary)', tags, auth: 'session',
    params: AccountIdParam, body: BankDetailsUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Bank account', schema: BankAccountDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateDetails(req, params.accountId, body),
  });

  // ---- statements ----
  api.endpoint({
    method: 'post', path: '/bank-accounts/:accountId/statements', summary: 'Import a bank statement (CSV)', tags, auth: 'session',
    description: 'Maps the CSV columns, reads every row (nothing is imported if any row is invalid), and skips rows already imported from an earlier or overlapping statement.',
    params: AccountIdParam, body: StatementImportBody, middleware: can('create'),
    success: { status: 201, description: 'Import result', schema: StatementImportDto },
    errors: [400, 401, 403, 404, 422], handler: (req, { params, body }) => c.importStatement(req, params.accountId, body),
  });
  api.endpoint({
    method: 'get', path: '/bank-accounts/:accountId/statements', summary: 'Statement imports of an account (latest 50)', tags, auth: 'session',
    params: AccountIdParam, middleware: can('view'),
    success: { status: 200, description: 'Imports', schema: z.array(StatementImportSummaryDto) },
    errors: [401, 403, 404], handler: (req, { params }) => c.imports(req, params.accountId),
  });
  api.endpoint({
    method: 'get', path: '/bank-accounts/:accountId/transactions', summary: 'Statement lines of an account (filter by status, direction, dates; search; paginate)', tags, auth: 'session',
    params: AccountIdParam, query: StatementLineQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of statement lines', schema: z.array(StatementLineDto), meta: PageMetaSchema },
    errors: [400, 401, 403, 404], handler: (req, { params, query }) => c.lines(req, params.accountId, query),
  });
  api.endpoint({
    method: 'get', path: '/bank-statement-lines/:id', summary: 'One statement line', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Statement line', schema: StatementLineDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.line(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/bank-statement-lines/:id/suggestions', summary: 'Ledger entries that could match a statement line', tags, auth: 'session',
    description: 'Same account, direction and amount, within windowDays of the statement date, not reversed and not matched to another line; nearest date first.',
    params: IdParam, query: SuggestionQuery, middleware: can('view'),
    success: { status: 200, description: 'Candidate ledger lines', schema: z.array(LedgerLineDto) },
    errors: [400, 401, 403, 404], handler: (req, { params, query }) => c.suggestions(req, params.id, query.windowDays),
  });
  api.endpoint({
    method: 'post', path: '/bank-statement-lines/:id/match', summary: 'Match a statement line to an existing ledger entry', tags, auth: 'session',
    params: IdParam, body: MatchBody, middleware: can('edit'),
    success: { status: 200, description: 'Matched line', schema: StatementLineDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.match(req, params.id, body.version, body.journalEntryId),
  });
  api.endpoint({
    method: 'post', path: '/bank-statement-lines/:id/categorize', summary: 'Categorise a statement line (posting, transfer, or customer / vendor payment)', tags, auth: 'session',
    description: 'account: posts against the chosen account. transfer: records a transfer with another own account. customer_payment / vendor_payment: records the payment in Sales / Purchases (optionally applied to invoices / bills). Requires an Idempotency-Key header.',
    params: IdParam, body: CategorizeBody, middleware: can('create'),
    success: { status: 201, description: 'Categorised line', schema: StatementLineDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }, res) => c.categorize(req, res, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/bank-statement-lines/:id/uncategorize', summary: 'Undo a match or categorisation (the line is open again)', tags, auth: 'session',
    description: 'A categorised posting or transfer is reversed. A line categorised as a payment is released by voiding that payment.',
    params: IdParam, body: LineVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Open line', schema: StatementLineDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.uncategorize(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/bank-statement-lines/:id/exclude', summary: 'Exclude a statement line that is not a real movement', tags, auth: 'session',
    params: IdParam, body: LineVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Excluded line', schema: StatementLineDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.setExcluded(req, params.id, body.version, true),
  });
  api.endpoint({
    method: 'post', path: '/bank-statement-lines/:id/restore', summary: 'Restore an excluded statement line', tags, auth: 'session',
    params: IdParam, body: LineVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Open line', schema: StatementLineDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.setExcluded(req, params.id, body.version, false),
  });
  api.endpoint({
    method: 'delete', path: '/bank-statement-lines/:id', summary: 'Delete an open or excluded statement line', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteLine(req, params.id),
  });

  // ---- transfers ----
  api.endpoint({
    method: 'get', path: '/bank-transfers', summary: 'Transfers between own accounts (filter by account and dates)', tags, auth: 'session',
    query: TransferListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of transfers', schema: z.array(TransferDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listTransfers(req, query),
  });
  api.endpoint({
    method: 'get', path: '/bank-transfers/:id', summary: 'One transfer', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Transfer', schema: TransferDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getTransfer(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/bank-transfers', summary: 'Transfer money between two own accounts', tags, auth: 'session',
    description: 'Posts Dr the receiving account / Cr the paying account. Requires an Idempotency-Key header.',
    body: TransferCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Transfer', schema: TransferDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }, res) => c.createTransfer(req, res, body),
  });
  api.endpoint({
    method: 'post', path: '/bank-transfers/:id/void', summary: 'Void a transfer (reverses its posting)', tags, auth: 'session',
    params: IdParam, body: ReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided transfer', schema: TransferDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidTransfer(req, params.id, body.reason),
  });

  // ---- reconciliations ----
  api.endpoint({
    method: 'get', path: '/bank-accounts/:accountId/reconciliations', summary: 'Reconciliations of an account (latest first)', tags, auth: 'session',
    params: AccountIdParam, middleware: can('view'),
    success: { status: 200, description: 'Reconciliations', schema: z.array(ReconciliationSummaryDto) },
    errors: [401, 403, 404], handler: (req, { params }) => c.listReconciliations(req, params.accountId),
  });
  api.endpoint({
    method: 'post', path: '/bank-accounts/:accountId/reconciliations', summary: 'Start reconciling an account against a statement', tags, auth: 'session',
    params: AccountIdParam, body: ReconciliationStartBody, middleware: can('create'),
    success: { status: 201, description: 'Reconciliation in progress', schema: ReconciliationDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.startReconciliation(req, params.accountId, body),
  });
  api.endpoint({
    method: 'get', path: '/bank-reconciliations/:id', summary: 'A reconciliation with cleared and uncleared lines and the difference', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Reconciliation', schema: ReconciliationDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getReconciliation(req, params.id),
  });
  api.endpoint({
    method: 'put', path: '/bank-reconciliations/:id', summary: 'Change the statement date or ending balance', tags, auth: 'session',
    params: IdParam, body: ReconciliationUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Reconciliation', schema: ReconciliationDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateReconciliation(req, params.id, body),
  });
  api.endpoint({
    method: 'put', path: '/bank-reconciliations/:id/lines', summary: 'Clear or unclear ledger lines', tags, auth: 'session',
    params: IdParam, body: ReconciliationLinesBody, middleware: can('edit'),
    success: { status: 200, description: 'Reconciliation', schema: ReconciliationDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.setCleared(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/bank-reconciliations/:id/complete', summary: 'Complete a reconciliation (the difference must be zero)', tags, auth: 'session',
    params: IdParam, body: ReconciliationVersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Completed reconciliation', schema: ReconciliationDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.completeReconciliation(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/bank-reconciliations/:id/undo', summary: 'Reopen the latest completed reconciliation', tags, auth: 'session',
    params: IdParam, body: ReconciliationVersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Reconciliation in progress', schema: ReconciliationDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.undoReconciliation(req, params.id, body.version),
  });
  api.endpoint({
    method: 'delete', path: '/bank-reconciliations/:id', summary: 'Delete a reconciliation in progress', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteReconciliation(req, params.id),
  });
}
