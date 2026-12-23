# M13 Automation & Approvals

> Status: Partially Implemented · Backend: no dedicated module. Automation is in `backend/src/jobs`, `backend/src/events`, and the approve actions of the business modules. · Frontend: `frontend/src/modules/automation` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

CORREM BOOKS has **no workflow engine, approval-policy engine or reminder service**. What exists today:

| Area | What is real | Where |
|---|---|---|
| **Approvals queue screen** | `/automation` lists the documents waiting for a person: submitted expenses, draft invoices and draft bills. It reads the real list endpoints. | [`AutomationPage.tsx`](../../frontend/src/modules/automation/pages/AutomationPage.tsx) |
| **Built-in single-step approvals** | Each document type has its own approve (and for expenses, reject) action, guarded by `<module>:approve`. Approval posts the document to the ledger. | Business modules (M03, M04, M10, M11, M07, M06, M05, M08) |
| **Scheduled automation** | The BullMQ worker runs `recurring.sweep` every 15 minutes. It creates the invoices and bills that recurring profiles have due, and approves them when the profile says so. | [`job-processors.ts`](../../backend/src/jobs/processors/job-processors.ts), [`schedules.ts`](../../backend/src/jobs/schedulers/schedules.ts) |
| **Background infrastructure** | Outbox dispatch (`outbox.dispatch`), outbox safety sweep (`outbox.sweep`, every 30 s), security housekeeping (`housekeeping`, every 10 min) | `backend/src/jobs/*`, `backend/src/events/*`, [`housekeeping.ts`](../../backend/src/platform/housekeeping.ts) |

The permission resource `approvals` exists in the role map ([`permissions.ts`](../../backend/src/platform/permissions/permissions.ts)). **No backend endpoint checks it.** It only guards the `/automation` route and its sidebar entry in the frontend.

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Approvals queue | Counts and newest-5 lists of submitted expenses, draft invoices and draft bills, each behind its own view permission; links to the documents and to the filtered lists | Implemented | `frontend/src/modules/automation/pages/AutomationPage.tsx`, `frontend/e2e/unavailable-and-integrations.spec.ts` |
| Approvals queue | Per-role hint that says whether the user may approve each kind | Implemented | `AutomationPage.tsx` (`can('expenses','approve')`, `can('sales','approve')`, `can('purchases','approve')`) |
| Expense approval | Submit → approve (posts) or reject with a reason → edit and resubmit | Implemented | `backend/src/modules/expenses/routes/expense.routes.ts`, `backend/tests/cross-module/expenses.test.ts`, `frontend/e2e/expenses.spec.ts` (detail in [M10-expenses.md](M10-expenses.md)) |
| Document approval | Approve draft invoices, credit notes, bills, vendor credits, purchase returns, payroll runs, stock adjustments and opening stock; confirm sales orders and issue purchase orders | Implemented | `backend/src/modules/sales/routes/sales.routes.ts`, `credit-note.routes.ts`, `order.routes.ts`; `backend/src/modules/purchases/routes/purchases.routes.ts`, `vendor-credit.routes.ts`, `purchase-order.routes.ts`, `purchase-return.routes.ts`; `backend/src/modules/employees/routes/payroll.routes.ts`; `backend/src/modules/inventory/routes/stock.routes.ts` |
| Recurring automation | Recurring invoice profiles: every N weeks, months or years; worker sweep and "Create due now"; once per occurrence; optional automatic approval | Implemented | `backend/src/modules/sales/routes/recurring-invoice.routes.ts`, `backend/src/jobs/processors/job-processors.ts` (`runRecurringSweep`), `backend/tests/cross-module/recurring-invoices.test.ts`, `recurring-sweep.test.ts` (detail in [M03-sales.md](M03-sales.md)) |
| Recurring automation | Recurring bill profiles, same rules | Implemented | `backend/src/modules/purchases/routes/recurring-bill.routes.ts`, `backend/tests/cross-module/recurring-bills.test.ts` (detail in [M04-purchases.md](M04-purchases.md)) |
| Scheduler | BullMQ repeatable jobs: `housekeeping` 10 min, `outbox-sweep` 30 s, `recurring-sweep` 15 min | Implemented | `backend/src/jobs/schedulers/schedules.ts`, `backend/src/jobs/queues/queue-names.ts` |
| Domain events | 84 event contracts written to the transactional outbox and delivered at least once | Partially Implemented: events are written and dispatched, but **no handler subscribes to any event**, so delivery has no effect yet | `backend/src/events/*`, `backend/src/modules/*/events/*.events.ts`, `backend/tests/integration/outbox.test.ts`; no `bus.subscribe(` call outside `event-bus.ts` |
| Approval policies | Amount limits, named approvers, multi-level approval | Planned | Screen card "Workflow rules, approval policies and reminders" says not available; `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` M13 NOT_IMPLEMENTED |
| Workflow rules | Automatic field updates, e-mail alerts, webhooks on events | Planned | Same card; no code |
| Reminders | Payment reminders and overdue notices (needs e-mail, see M15) | Planned / External Dependency | No code; no mail sender in the backend |
| Recurring journals, recurring expenses | — | Planned | `MODULE_IMPLEMENTATION_MATRIX.md` ("Recurring journals NOT_IMPLEMENTED (M13)") |
| Timesheet approval | — | Planned | `MODULE_IMPLEMENTATION_MATRIX.md` M12 |
| In-app notifications | — | Planned | No code |

## 3. Screens

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/automation` | Automation & Approvals | See three tiles: **Expenses submitted**, **Draft invoices** and **Draft bills**. Each tile shows a count, or "No access", or "Unavailable" on error, and links to the filtered list. Below are three queue cards with the five newest documents (number, party, date, total) and a "View all" or "See all" link. Under each card a line says whether the role may approve. A last card, "Workflow rules, approval policies and reminders", is a *Not available* notice. | `approvals:view` for the page (all four roles). Each card also needs `expenses:view`, `sales:view` or `purchases:view`. |

The links go to `/expenses?status=submitted`, `/sales/invoices?status=draft` and `/purchases/bills?status=draft`, and to each document's detail page. Approving happens on the document page, not on `/automation`.

The *Not available* notice says the backend has no API for approval policies, workflow rules, payment reminders **or recurring schedules**. The last part is out of date: recurring invoices and bills do exist, under Sales and Purchases. See §16.

## 4. Workflows

### 4.1 Review a waiting document

1. The user opens `/automation`. The page sends:
   - `GET /api/v1/expenses?status=submitted&pageSize=5&sort=-expenseDate`
   - `GET /api/v1/invoices?status=draft&pageSize=5&sort=-invoiceDate`
   - `GET /api/v1/bills?status=draft&pageSize=5&sort=-billDate`

   A list is only requested when the role may view it.
2. The user opens a document from a queue.
3. On the document page, a user with `<module>:approve` approves it. The approval posts a journal and emits an outbox event. For an expense, the user may instead reject it with a reason.
4. The queue count drops the next time the page loads.

```mermaid
flowchart TD
  A[Open /automation] --> B{Role may view the list?}
  B -- no --> C[Card says your role cannot view it]
  B -- yes --> D[GET list with status filter, 5 newest]
  D --> E[Open a document]
  E --> F{Role has module approve?}
  F -- no --> G[Read only: approval needs the approve permission]
  F -- yes --> H[Approve: post to ledger and write outbox event]
  E --> I{Expense submitted?}
  I -- yes --> J[Reject with reason: expense back to rejected]
```

### 4.2 Recurring sweep (scheduled)

1. On start, the worker registers the repeatable job `recurring-sweep` (every 15 minutes) on the `maintenance` queue. `upsertJobScheduler` makes this idempotent.
2. Each run loops over every **active** organisation (`organisations.listActive()`). The work runs as `SYSTEM_ACTOR`, with "today" in India time.
3. For each organisation:
   - `recurringInvoiceService.generateAllDue(ctx, today)` makes each due occurrence of each active profile. Each occurrence is its own transaction, and a pass makes at most 24 occurrences per profile (`MAX_OCCURRENCES_PER_PASS`).
   - When `autoApprove` is set, the new document is then approved in a second transaction. The system may approve.
   - `recurringBillService.generateAllDue` does the same for bills.
4. Idempotency: the unique key (`recurring_invoice_id`, `occurrence_date`) on `recurring_invoice_runs` (and the same on the bill runs) means an occurrence is never made twice, even when passes overlap or repeat after a crash.
5. A failed occurrence is recorded on the profile (`last_error`, `last_error_at`) and generation stops for that profile. A failing organisation is logged and skipped; the others still run.
6. The run returns `{ organisations, invoices, bills, failed }`, which is logged.

```mermaid
sequenceDiagram
  participant S as BullMQ scheduler
  participant W as Worker maintenance queue
  participant C as Control DB
  participant T as Organisation DB
  S->>W: recurring.sweep every 15 min
  W->>W: validate empty payload
  W->>C: list active organisations
  loop each organisation
    W->>T: due recurring invoice profiles
    loop each due occurrence
      W->>T: insert run row and draft invoice, one transaction
      opt autoApprove
        W->>T: approve and post, own transaction
      end
    end
    W->>T: same for recurring bills
  end
  W-->>S: totals logged
```

### 4.3 Outbox delivery and housekeeping

1. A business change writes its outbox row in the same transaction (`emitEvent`).
2. After any successful POST, PUT, PATCH or DELETE on `/api/v1`, the gateway calls `onTenantWrite`. This enqueues one `outbox.dispatch` job per organisation, with job id `outbox-<orgId>` and 3 attempts.
3. The worker claims a batch with a lease, delivers it to the event bus, and marks each row processed. A failed row is retried with exponential backoff and becomes `dead` after `OUTBOX_MAX_ATTEMPTS` (default 10).
4. `outbox.sweep` (every 30 s) nudges every organisation that still has deliverable events.
5. `housekeeping` (every 10 min) deletes SSO states and used assertions that expired more than an hour ago, and expired signed-request nonces. It also deletes sessions that ended more than 30 days ago.

## 5. Forms, fields and validation

Not applicable — `/automation` has no form. The approve and reject bodies belong to their modules. For example, expense approve takes `{ version }` and reject takes `{ version, reason }` (see [M10-expenses.md](M10-expenses.md)).

Job payloads are validated by the worker before it runs anything ([`queue-names.ts`](../../backend/src/jobs/queues/queue-names.ts)):

| Job | Payload schema | Rule |
|---|---|---|
| `outbox.dispatch` | `{ organisationId: positive int }` strict | Unknown or invalid payload → discarded (`DiscardJobError` → BullMQ `UnrecoverableError`) |
| `outbox.sweep` | `{}` strict | — |
| `housekeeping` | `{}` strict | — |
| `recurring.sweep` | `{}` strict | — |

## 6. Business rules and calculations

1. **Who approves.** Approve, reject, void, confirm, close and reopen actions all check the document's own module permission with action `approve`. Examples: `sales:approve`, `purchases:approve`, `expenses:approve`, `payroll:approve`, `items:approve`, `accounting:approve`, `banking:approve`, `gst:approve`. `approvals:approve` is never checked.
2. **Expense submit** needs `expenses:create`. Approve and reject need `expenses:approve`. So staff can submit but not approve ([`expense.routes.ts`](../../backend/src/modules/expenses/routes/expense.routes.ts)).
3. **Invoices and bills** have no "submitted" state. A draft is approved directly by a user with the approve permission.
4. **Automatic approval of recurring documents** (route descriptions in `recurring-invoice.routes.ts` and `recurring-bill.routes.ts`):
   - When `autoApprove` is left out, it defaults to true for users with `sales:approve` (`purchases:approve`) and to false for everyone else.
   - Sending `true` without the permission → 403.
   - "Create due now" by a user who may not approve leaves the documents as drafts and records the reason on the profile.
5. **Missed occurrences** while a profile is stopped are not made up on resume.
6. **Organisation guard for jobs.** `outbox.dispatch` checks that the organisation is still `active` when it runs. If not, the job is discarded.
7. **Job retries.** The default job options are 5 attempts with exponential backoff from 2 s. Completed jobs are kept for 24 h (at most 1 000); failed jobs for 7 days (at most 5 000) ([`job-queues.ts`](../../backend/src/jobs/queues/job-queues.ts)).
8. **Outbox retry backoff** = min(2^attempts s, 1 h). An event becomes `dead` once `attempts` ≥ max attempts ([`outbox.repository.ts`](../../backend/src/events/outbox/outbox.repository.ts)).

## 7. Statuses and transitions

The approval states of the documents shown on `/automation`:

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> submitted: submit expenses create
  submitted --> approved: approve expenses approve
  submitted --> rejected: reject with reason
  rejected --> draft: edit
  rejected --> submitted: resubmit
  approved --> reimbursed: reimburse employee paid
  approved --> void: void
  reimbursed --> approved: void reimbursement
```

| Document | Waiting state shown | Action that clears it | Permission |
|---|---|---|---|
| Expense | `submitted` | approve → `approved`; reject → `rejected` | `expenses:approve` |
| Invoice | `draft` | approve → `approved` (or delete the draft) | `sales:approve` (`sales:delete`) |
| Bill | `draft` | approve → `open` (or delete the draft) | `purchases:approve` (`purchases:delete`) |

Recurring profile status (`recurring_profile_status`): `active`, `stopped` (stop / resume), `expired` (the end date has passed).

```mermaid
stateDiagram-v2
  [*] --> active
  active --> stopped: stop
  stopped --> active: resume from today
  active --> expired: end date passed
```

Outbox event status (`outbox_status`):

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> processing: claim with lease
  failed --> processing: retry when available
  processing --> processed: delivered
  processing --> failed: handler error
  processing --> dead: attempts reached max
  processing --> processing: lease expired, reclaimed
  dead --> pending: requeueDead, code only
```

## 8. Roles and permissions

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| Open `/automation` | `approvals:view` | ✓ | ✓ | ✓ | ✓ |
| "Approve" in the approvals resource (not checked by any endpoint) | `approvals:approve` | ✓ | ✓ | ✗ | ✗ |
| See the expenses queue | `expenses:view` | ✓ | ✓ | ✓ | ✓ |
| Submit an expense | `expenses:create` | ✓ | ✓ | ✓ | ✗ |
| Approve or reject an expense | `expenses:approve` | ✓ | ✓ | ✗ | ✗ |
| See draft invoices | `sales:view` | ✓ | ✓ | ✓ | ✓ |
| Approve an invoice | `sales:approve` | ✓ | ✓ | ✗ | ✗ |
| See draft bills | `purchases:view` | ✓ | ✓ | ✓ | ✓ |
| Approve a bill | `purchases:approve` | ✓ | ✓ | ✗ | ✗ |
| Create or edit a recurring profile | `sales:create`/`edit`, `purchases:create`/`edit` | ✓ | ✓ | ✓ (drafts only) | ✗ |
| Set `autoApprove: true` | `sales:approve` / `purchases:approve` | ✓ | ✓ | ✗ | ✗ |

Scheduled jobs run as `SYSTEM_ACTOR`: no user, and audit entries record the system actor.

## 9. API endpoints

No endpoint belongs to M13. The screen uses these endpoints of other modules (envelope `{ success, data, meta }`):

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/v1/expenses?status=submitted&pageSize=5&sort=-expenseDate` | `expenses:view` | Expense queue |
| GET | `/api/v1/invoices?status=draft&pageSize=5&sort=-invoiceDate` | `sales:view` | Draft invoice queue |
| GET | `/api/v1/bills?status=draft&pageSize=5&sort=-billDate` | `purchases:view` | Draft bill queue |
| POST | `/api/v1/expenses/:id/submit` | `expenses:create` | Submit for approval |
| POST | `/api/v1/expenses/:id/approve` | `expenses:approve` | Approve and post |
| POST | `/api/v1/expenses/:id/reject` | `expenses:approve` | Reject with a reason |
| POST | `/api/v1/invoices/:id/approve` | `sales:approve` | Approve and post |
| POST | `/api/v1/bills/:id/approve` | `purchases:approve` | Approve and post |
| POST | `/api/v1/recurring-invoices/:id/generate` | `sales:create` | "Create due now" |
| POST | `/api/v1/recurring-bills/:id/generate` | `purchases:create` | "Create due now" |
| POST | `/api/v1/recurring-invoices/:id/stop` · `/resume` | `sales:edit` | Stop or resume a profile |
| POST | `/api/v1/recurring-bills/:id/stop` · `/resume` | `purchases:edit` | Stop or resume a profile |

There is no HTTP endpoint for jobs, queues, the outbox or dead-letter re-queue. `OutboxRepository.requeueDead` is only called from code and tests.

## 10. Data model

| Table (database) | Purpose | Key rules |
|---|---|---|
| `outbox_events` (organisation) | Events written with the business change | Unique (`organisation_id`, `idempotency_key`); CHECK `attempts >= 0`, `event_version >= 1`; status `pending/processing/processed/failed/dead`; `available_at`, `locked_at`, `locked_by`, `last_error` |
| `processed_events` (organisation) | Inbox: (`handler`, `event_id`) primary key, so each handler runs once per event | Written in the handler's transaction |
| `recurring_invoices`, `recurring_invoice_lines`, `recurring_invoice_runs` (organisation) | Profiles, lines, occurrences | Run unique (`recurring_invoice_id`, `occurrence_date`); `created_by_type` `system` or `user`; profile `next_run_date`, `last_error`, `auto_approve` |
| `recurring_bills`, `recurring_bill_lines`, `recurring_bill_runs` (organisation) | Same for bills | Same |
| `sso_states`, `used_assertions`, `signed_request_nonces`, `sessions` (control) | Purged by `housekeeping` | — |
| Redis (BullMQ) | Queues `outbox`, `maintenance`, with key prefix `REDIS_KEY_PREFIX` | Not a system of record |

```mermaid
erDiagram
  recurring_invoices ||--o{ recurring_invoice_lines : has
  recurring_invoices ||--o{ recurring_invoice_runs : makes
  invoices ||--o{ recurring_invoice_runs : "invoice_id"
  recurring_bills ||--o{ recurring_bill_runs : makes
  bills ||--o{ recurring_bill_runs : "bill_id"
  outbox_events ||--o{ processed_events : "event_id"
```

## 11. Dependencies on other modules

- **The worker** ([`job-processors.ts`](../../backend/src/jobs/processors/job-processors.ts)) imports:
  - `recurringInvoiceService` from `modules/sales/index.ts`
  - `recurringBillService` from `modules/purchases/index.ts`
  - `purgeExpiredSecurityState` from `platform/housekeeping.ts`
  - `OutboxDispatcher` and `OutboxRepository` from `events/outbox`
- **The approval actions** belong to M03 Sales, M04 Purchases, M10 Expenses, M11 Payroll, M07 Inventory, M06 Banking, M05 Accounting and M08 GST. They post through M05's posting service.
- **The screen** calls the M10, M03 and M04 list endpoints.
- **Events emitted** relevant here:
  - `expenses.expense.submitted`, `.approved`, `.rejected`
  - `sales.invoice.approved`, `purchases.bill.approved`
  - `sales.recurring_invoice.invoice_created`, `.stopped`, `.resumed`, `.expired`
  - `purchases.recurring_bill.bill_created`
  - Nothing consumes them yet.

## 12. Notifications, jobs and integrations

| Job | Queue | Schedule | Does |
|---|---|---|---|
| `outbox.dispatch` | `outbox` | On demand after each successful write | Delivers an organisation's pending outbox events |
| `outbox.sweep` | `maintenance` | Every 30 s | Re-nudges organisations with deliverable events |
| `housekeeping` | `maintenance` | Every 10 min | Purges expired SSO state, used assertions, signed-request nonces, and sessions ended more than 30 days ago |
| `recurring.sweep` | `maintenance` | Every 15 min | Creates (and optionally approves) due recurring invoices and bills in every active organisation |

The worker process is `node dist/worker.js` ([`worker.ts`](../../backend/src/worker.ts)). It uses the same image as the API. On SIGTERM or SIGINT it finishes its active jobs, with a 30 s hard stop. Concurrency is set by `JOB_CONCURRENCY` (`config.jobs.concurrency`).

**Not connected:**

- No e-mail, SMS or push notification is sent for approvals, rejections, overdue invoices or anything else.
- No reminders are scheduled.
- No webhook is called.
- No event handler is subscribed, so outbox events are marked processed without any effect.

## 13. Errors and edge cases

| Case | Behaviour |
|---|---|
| Role cannot view a list | The tile shows "No access" and the card says "Your role cannot view …". No request is made. |
| A list request fails | The tile shows "Unavailable"; the card shows an error with Retry |
| More than 5 waiting | "Showing 5 of N. See all" |
| Approve on a document changed by someone else | 409 `CONCURRENT_UPDATE` or `INVALID_STATE_TRANSITION` from the module (optimistic `version`) |
| Approve without permission | 403 `FORBIDDEN` (security event `access.denied`) |
| Recurring occurrence cannot be made (for example a closed period, an inactive customer, insufficient stock) | Recorded on the profile (`last_error`); the pass stops for that profile and goes on with the others |
| Organisation database unreachable during the sweep | Logged `recurring sweep skipped organisation`; other organisations go on (`backend/tests/cross-module/recurring-sweep.test.ts`) |
| Job for a deleted or inactive organisation | Discarded, never retried |
| Lost outbox nudge (Redis down when enqueueing) | Logged; picked up by `outbox.sweep` |

## 14. Search, filters, exports and reports

The queue cards are fixed filters (`status=submitted` / `status=draft`, newest first, five rows). "View all" opens the module list with the same filter, where search and paging are available. There is no export and no approval-history report. The audit log (M14) records `expense.submitted`, `expense.approved`, `expense.rejected`, `invoice.approved`, `bill.approved` and so on.

## 15. Tests

- Frontend e2e:
  - `frontend/e2e/unavailable-and-integrations.spec.ts`: the queues list the real waiting documents and their links open them; a role without approval rights sees the queues but is told it cannot approve.
  - `frontend/e2e/roles.spec.ts`, `frontend/e2e/accessibility.spec.ts`
  - `frontend/e2e/expenses.spec.ts`, `recurring-invoices.spec.ts`, `recurring-bills.spec.ts`
- Backend:
  - `backend/tests/cross-module/recurring-sweep.test.ts`: makes what is due in every organisation as the system, once; skips an unreachable organisation.
  - `backend/tests/cross-module/recurring-invoices.test.ts`, `recurring-bills.test.ts`, `expenses.test.ts`
  - `backend/tests/integration/outbox.test.ts`: written with the business change, delivered once per consumer; rollback leaves no event; retry, dead-letter and re-queue.
  - `backend/tests/unit/recurrence.test.ts`, `recurring-bills-domain.test.ts`, `sales-challans-recurring.test.ts`

## 16. Known limitations and gaps

1. No approval policies, multi-level approval, approver assignment or delegation. Approval is a single step by anyone with the module's approve permission.
2. `approvals:view` only gates the screen, and `approvals:approve` is unused. These need a decision when real policies arrive (ADR-009 pending).
3. No reminders and no notifications. They need an e-mail provider (External Dependency, see [M15-integrations-apis.md](M15-integrations-apis.md)).
4. No subscriber on the event bus. The outbox infrastructure is tested, but no projection, notification or webhook consumes it.
5. The *Not available* notice on `/automation` says recurring schedules have no backend. That is out of date (recurring invoices and bills are implemented). It is UI text and was left unchanged.
6. `frontend/docs/FRONTEND_MODULE_ROUTE_MATRIX.md` still describes `/automation` as explaining "the one real approval flow (expenses)". The page now shows three queues.
7. There is no admin view of queues, failed jobs or dead outbox events, and no endpoint to re-queue them.
