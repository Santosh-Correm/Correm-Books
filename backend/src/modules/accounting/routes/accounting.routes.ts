import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { AccountingController } from '../controllers/accounting.controller.js';
import { AccountDto, IntegrityDto, JournalDto } from '../dto/accounting.dto.js';
import { AccountCreateBody, AccountListQuery, AccountUpdateBody, JournalListQuery, ManualJournalBody, ReverseJournalBody } from '../validators/accounting.schema.js';

const tags = ['Accounting'];

/** Module 5 routes (mounted under /api/v1). */
export function registerAccountingRoutes(api: ApiRouter, c: AccountingController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'accounting', action)];

  api.endpoint({
    method: 'get', path: '/accounts', summary: 'Chart of accounts with current balances', tags, auth: 'session',
    query: AccountListQuery, middleware: can('view'),
    success: { status: 200, description: 'Accounts', schema: z.array(AccountDto) },
    errors: [400, 401, 403], handler: (req, { query }) => c.listAccounts(req, query),
  });
  api.endpoint({
    method: 'get', path: '/accounts/:id', summary: 'One account', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Account', schema: AccountDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getAccount(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/accounts', summary: 'Add an account', tags, auth: 'session',
    body: AccountCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Created', schema: AccountDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createAccount(req, body),
  });
  api.endpoint({
    method: 'put', path: '/accounts/:id', summary: 'Change an account', tags, auth: 'session',
    description: 'System accounts can be renamed but not deactivated or retyped. Accounts with transactions keep their type.',
    params: IdParam, body: AccountUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: AccountDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateAccount(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/accounts/:id', summary: 'Delete an unused account', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409, 422], handler: (req, { params }) => c.deleteAccount(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/journals', summary: 'Journal entries (all sources)', tags, auth: 'session',
    query: JournalListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of journal entries', schema: z.array(JournalDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listJournals(req, query),
  });
  api.endpoint({
    method: 'get', path: '/journals/:id', summary: 'One journal entry with its lines', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Journal entry', schema: JournalDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getJournal(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/journals', summary: 'Post a manual journal', tags, auth: 'session',
    description: 'Debits must equal credits. Receivable lines need a customer and payable lines a vendor. Refused on or before the lock date.',
    body: ManualJournalBody, middleware: can('create'),
    success: { status: 201, description: 'Posted', schema: JournalDto },
    errors: [400, 401, 403, 422], handler: (req, { body }) => c.createManualJournal(req, body),
  });
  api.endpoint({
    method: 'post', path: '/journals/:id/reverse', summary: 'Reverse a manual journal', tags, auth: 'session',
    description: 'Posts the mirror entry. Journals created by documents are reversed by voiding the document.',
    params: IdParam, body: ReverseJournalBody, middleware: can('approve'),
    success: { status: 201, description: 'Reversal entry', schema: JournalDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.reverseJournal(req, params.id, body),
  });
  api.endpoint({
    method: 'get', path: '/accounting/integrity', summary: 'Ledger integrity check', tags, auth: 'session',
    description: 'Confirms every journal entry balances and total debits equal total credits.',
    middleware: can('view'),
    success: { status: 200, description: 'Integrity result', schema: IntegrityDto },
    errors: [401, 403], handler: (req) => c.integrity(req),
  });
}
