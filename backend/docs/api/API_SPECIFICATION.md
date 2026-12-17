# CORREM BOOKS API — conventions

The machine-readable contract is `docs/api/openapi.json` (OpenAPI 3.1), generated from the same Zod
definitions that validate requests (`npm run docs:api`). The server also serves it at
`GET /api/docs/openapi.json`. An integration test fails if the committed file differs from what the server
serves. A per-route table (permission, errors, tests) is in `docs/audit/COMPLETE_API_ROUTE_REGISTER.md`.

## 1. Base paths and authentication

| Prefix | Who calls it | Authentication |
|---|---|---|
| `/api/v1/…` | The CORREM BOOKS web app | Session cookie `__Host-cb_session` (from Correm Suite SSO). The organisation comes from the session, never from the request. |
| `/api/auth/sso/*`, `/api/auth/logout` | Browser during sign-in/out | SSO assertion from the suite |
| `/api/auth/dev/*` | Local development only | Exists only with `AUTH_MODE=dev`, which the configuration refuses in production and on non-loopback hosts |
| `/api/public/suite/orgs/{id}/…` | Correm Suite platform | Signed request (`X-Suite-*` headers, HMAC-SHA256 with the app secret, single-use nonce) |
| `/health`, `/health/ready` | Monitoring | None; no internal details |

State-changing requests (POST/PUT/PATCH/DELETE) must be same-origin or carry `X-App-Request: 1`, otherwise
`403 CSRF_REJECTED`.

## 2. Response envelope

Success: `{ "success": true, "data": …, "meta"?: { "page", "pageSize", "total", "totalPages" } }`
Error: `{ "success": false, "error": { "code", "message", "details" | null, "requestId" } }`

Every response carries `X-Request-Id`. Stack traces and SQL are never returned.

**Money** is a decimal string with two places (`"59000.00"`); quantities and rates allow more places.
**Dates** are `YYYY-MM-DD` (business dates, Asia/Kolkata); timestamps are ISO-8601 UTC.
**Lists** take `page` (from 1) and `pageSize` (1–200, default 50); `sort` takes a field name, `-` for descending.
**Editable records** carry `version`; updates must send it back (`409 CONCURRENT_UPDATE` if it changed).
**Payments** (`POST /customer-payments`, `POST /vendor-payments`) require an `Idempotency-Key` header
(8–128 characters of `A-Z a-z 0-9 _ -`). A retry with the same key and body returns the first response with `Idempotent-Replayed: true`;
the same key with a different body is `422 IDEMPOTENCY_KEY_REUSED`.
**CSV export**: list and report endpoints that support it take `?format=csv` and need the `export`
permission; cells that could be read as spreadsheet formulas are neutralised.

## 3. Error codes

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `BAD_REQUEST` | Malformed request (e.g. invalid JSON) |
| 400 | `VALIDATION_FAILED` | Field errors; `details` = `[{ path, message, code }]` (e.g. `body.lines.0.rate`) |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | Payment create without `Idempotency-Key` |
| 401 | `UNAUTHENTICATED` | No valid session — never data |
| 403 | `FORBIDDEN` | Role lacks the permission (`details.permission`) |
| 403 | `NO_ACCESS` | No seat / subscription; `details.noAccessUrl` is the suite *No access* page |
| 403 | `CSRF_REJECTED` | Cross-site state-changing request |
| 401 | `SIGNATURE_INVALID` | Bad, stale or replayed suite signature |
| 404 | `RESOURCE_NOT_FOUND` | Not found **or belongs to another organisation** (indistinguishable) |
| 409 | `DUPLICATE_RECORD` | Unique value already used (`details[0].path` names the field) |
| 409 | `CONFLICT` | Change not allowed by the record's relationships, or a permanent record |
| 409 | `CONCURRENT_UPDATE` | `version` is stale |
| 409 | `INVALID_STATE_TRANSITION` | e.g. approving a paid invoice (`details.from`, `details.to`) |
| 410 | `ORGANISATION_DELETED` | The organisation was deleted in the suite |
| 413 | `PAYLOAD_TOO_LARGE` | Body above the limit |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Not JSON |
| 422 | `BUSINESS_RULE_VIOLATION` | An accounting/tax rule refused the request; `details.rule` names it (table below) |
| 422 | `IDEMPOTENCY_KEY_REUSED` | Same key, different request |
| 429 | `RATE_LIMITED` | `Retry-After` header |
| 502 | `INTEGRATION_FAILED` | An external service answered with an error |
| 503 | `SERVICE_UNAVAILABLE` | Database, Redis or the suite is unreachable |
| 500 | `INTERNAL_ERROR` | Logged with the request id; no details returned |

### Business rules (`details.rule`) returned by the implemented modules

| Rule | Where |
|---|---|
| `unbalanced`, `too_few_lines`, `two_sided_line`, `invalid_amount`, `account_unknown`, `account_inactive`, `account_not_allowed`, `customer_required`, `vendor_required`, `customer_not_allowed`, `vendor_not_allowed`, `period_locked`, `journal_unbalanced` (database guard), `document_journal`, `reversal_before_original`, `invalid_date` | Posting service and manual journals |
| `system_account`, `system_subtype`, `account_has_postings`, `parent_unknown`, `parent_type`, `parent_cycle` | Chart of accounts |
| `customer_unknown`, `customer_inactive`, `credit_limit_exceeded`, `gst_not_applicable`, `place_of_supply_required`, `organisation_state_required`, `line_invalid`, `description_required`, `discount_incomplete`, `due_before_date`, `payment_term_unknown`, `item_unknown`, `item_inactive`, `item_unusable`, `item_not_sellable`, `item_not_purchasable`, `tax_rate_unknown`, `tax_rate_inactive`, `rate_required`, `rate_not_allowed` | Invoices and bills |
| `vendor_unknown`, `vendor_inactive`, `source_of_supply_required`, `reverse_charge_requires_registration`, `reverse_charge_tax_inclusive` | Bills |
| `allocation_amount`, `over_allocation`, `duplicate_allocation`, `invoice_not_open`, `bill_not_open`, `invoice_other_customer`, `bill_other_vendor`, `bank_account_unknown`, `payment_void` | Payments and allocations |
| `gstin_invalid`, `pan_mismatch`, `state_mismatch`, `gst_details_inconsistent`, `gst_registration_incomplete`, `composition_requires_registration`, `contact_details_inconsistent`, `bank_details_inconsistent`, `opening_balance_date_required` | Customers, vendors and settings |
| `item_type_locked`, `sac_invalid`, `inventory_tracking_unavailable` | Items |
| `credit_note_not_open`, `credit_note_in_use`, `invoice_unknown`, `vendor_credit_not_open`, `vendor_credit_in_use`, `bill_unknown` (plus `invoice_other_customer`, `bill_other_vendor`, `over_allocation`, `invalid_date`) | Credit notes and vendor credits |
| `paid_through_required`, `paid_through_not_allowed`, `employee_required`, `employee_not_allowed`, `not_reimbursable`, `already_reimbursed`, `expense_reimbursed` (plus `customer_required`, `gst_not_applicable`, `organisation_state_required`, `invalid_date`) | Expenses |
| `same_account`, `use_payment`, `direction_mismatch`, `match_mismatch`, `void_payment_first`, `not_a_bank_account`, `version_required`, `statement_date_order`, `reconciliation_in_progress`, `reconciliation_difference`, `reconciliation_not_latest`, `reconciliation_lines_conflict`, `ledger_line_unknown`, `ledger_line_other_account`, `ledger_line_after_statement`, `ledger_line_cleared`, `reconciled_transaction` (the last also from any module voiding a reconciled transaction) | Banking |
| `estimate_expired`, `estimate_has_documents`, `sales_order_line_unknown`, `sales_order_mixed`, `sales_order_other_customer`, `sales_order_not_open`, `order_quantity_exceeded`, `order_invoiced`, `order_fully_invoiced`, `order_has_draft_invoices` (plus `invalid_date`) | Estimates, sales orders, invoices that bill an order |
| `purchase_order_line_unknown`, `purchase_order_mixed`, `purchase_order_other_vendor`, `purchase_order_not_open`, `order_quantity_exceeded`, `order_billed`, `order_fully_billed`, `order_has_draft_bills` | Purchase orders, bills that bill an order |
| `file_empty`, `file_too_large`, `file_type_not_allowed`, `attachment_limit`, `attachment_duplicate` (an oversized body is refused earlier with 413 `PAYLOAD_TOO_LARGE`). Uploading needs `edit`, removing needs `delete`, each on documents and on the record's own module (D-38, D-40) | Attachments |

The authoritative list is in the services (`businessRule('<rule>', …)`); new rules are added there.

## 4. Permissions

Roles `admin`, `accountant`, `staff`, `viewer` (mapped from the suite role, DECISION_LOG ADR-009). Each
`/api/v1` operation declares `x-permission` (`resource:action`) in the OpenAPI document; only these are
member-level (any signed-in member with a seat): `GET /me`, `GET /sessions`, `DELETE /sessions/{id}`,
`GET|PUT /settings/preferences/me`, `GET /gst/states`, `POST /gst/gstin-check`. A test enforces this list.

## 5. Event catalogue

Events are written to the transactional outbox in the same database transaction as the change and delivered
at least once to handlers, which run at most once per event (`processed_events`). Envelope:
`{ eventId, eventType, eventVersion, organisationId, aggregateType, aggregateId, occurredAt, actor, payload }`.

| Event | Version | Aggregate | Description |
|---|---|---|---|
| `accounting.journal.posted` | 1 | journal_entry | A journal entry was posted to the general ledger (including reversals, which carry reversalOfId). |
| `banking.reconciliation.completed` | 1 | bank_reconciliation | A bank reconciliation was completed: the cleared ledger lines agree with the statement balance. |
| `banking.reconciliation.undone` | 1 | bank_reconciliation | The latest completed reconciliation of an account was reopened. |
| `banking.statement_line.explained` | 1 | bank_statement_line | A statement line was matched to a ledger entry or categorised (an entry or document was created for it). |
| `banking.statement_line.released` | 1 | bank_statement_line | A statement line was unmatched or uncategorised (or its entry was reversed elsewhere) and is open again. |
| `banking.statement.imported` | 1 | bank_statement_import | A bank statement file was imported (duplicates of earlier imports skipped). |
| `banking.transfer.recorded` | 1 | bank_transfer | Money was transferred between two of the organisation's accounts and posted. |
| `banking.transfer.voided` | 1 | bank_transfer | A transfer was voided and its posting reversed. |
| `customers.customer.created` | 1 | customer | A customer was created. |
| `customers.customer.deleted` | 1 | customer | An unused customer was deleted. |
| `customers.customer.updated` | 1 | customer | A customer was changed (including status). |
| `documents.attachment.added` | 1 | attachment | A file was attached to a record. |
| `documents.attachment.removed` | 1 | attachment | An attached file was removed (the file is deleted from disk). |
| `expenses.expense.approved` | 1 | expense | An expense was approved and posted to the ledger. |
| `expenses.expense.reimbursed` | 1 | expense | An employee-paid expense was reimbursed and the payment posted. |
| `expenses.expense.reimbursement_voided` | 1 | expense | The reimbursement of an expense was voided (its posting reversed); the employee is owed again. |
| `expenses.expense.rejected` | 1 | expense | A submitted expense was rejected; it can be corrected and resubmitted. |
| `expenses.expense.submitted` | 1 | expense | An expense was submitted for approval. |
| `expenses.expense.voided` | 1 | expense | An approved expense was voided and its posting reversed. |
| `inventory.item.created` | 1 | item | An item was created. |
| `inventory.item.updated` | 1 | item | An item was changed (including status). |
| `purchases.bill.approved` | 1 | bill | A bill was approved (opened) and posted to the ledger. |
| `purchases.bill.payment_applied` | 1 | bill | A vendor payment or vendor credit was applied to (or released from) a bill. |
| `purchases.bill.voided` | 1 | bill | A bill was voided and its posting reversed. |
| `purchases.payment.recorded` | 1 | vendor_payment | A payment to a vendor was recorded and posted. |
| `purchases.payment.voided` | 1 | vendor_payment | A vendor payment was voided; allocations were removed and the posting reversed. |
| `purchases.purchase_order.closed` | 1 | purchase_order | A purchase order was closed: fully billed (automatic) or closed by hand. |
| `purchases.purchase_order.issued` | 1 | purchase_order | A purchase order was issued to the vendor and can be billed. |
| `purchases.purchase_order.reopened` | 1 | purchase_order | A closed purchase order is open again (reopened by hand, or a bill against it was voided). |
| `purchases.purchase_order.voided` | 1 | purchase_order | A purchase order was cancelled (voided). |
| `purchases.vendor_credit.applied` | 1 | vendor_credit | Vendor credit balance was applied to (or released from) bills. |
| `purchases.vendor_credit.approved` | 1 | vendor_credit | A vendor credit was approved and posted (reduces the payable and input tax). |
| `purchases.vendor_credit.refunded` | 1 | vendor_credit | A refund was received from the vendor against a vendor credit and posted. |
| `purchases.vendor_credit.voided` | 1 | vendor_credit | A vendor credit was voided and its posting reversed. |
| `sales.credit_note.applied` | 1 | credit_note | Credit note balance was applied to (or released from) invoices. |
| `sales.credit_note.approved` | 1 | credit_note | A credit note was approved and posted (reduces the customer receivable and output tax). |
| `sales.credit_note.refunded` | 1 | credit_note | Part of a credit note was refunded to the customer and posted. |
| `sales.credit_note.voided` | 1 | credit_note | A credit note was voided and its posting reversed. |
| `sales.estimate.accepted` | 1 | estimate | The customer accepted an estimate. |
| `sales.estimate.converted` | 1 | estimate | An estimate was converted into a draft invoice or sales order. |
| `sales.estimate.declined` | 1 | estimate | The customer declined an estimate. |
| `sales.invoice.approved` | 1 | invoice | An invoice was approved and posted to the ledger. |
| `sales.invoice.payment_applied` | 1 | invoice | A payment or credit note was applied to (or released from) an invoice; status may now be partially paid or paid. |
| `sales.invoice.sent` | 1 | invoice | An invoice was marked as sent to the customer. |
| `sales.invoice.voided` | 1 | invoice | An invoice was voided and its posting reversed. |
| `sales.payment.recorded` | 1 | customer_payment | A customer payment was recorded and posted. |
| `sales.payment.voided` | 1 | customer_payment | A customer payment was voided; allocations were removed and the posting reversed. |
| `sales.sales_order.closed` | 1 | sales_order | A sales order was closed: fully invoiced (automatic) or closed by hand. |
| `sales.sales_order.confirmed` | 1 | sales_order | A sales order was confirmed and can be invoiced. |
| `sales.sales_order.reopened` | 1 | sales_order | A closed sales order is open again (reopened by hand, or an invoice against it was voided). |
| `sales.sales_order.voided` | 1 | sales_order | A sales order was voided. |
| `settings.updated` | 1 | settings | Organisation settings changed (business profile, tax or document preferences). |
| `vendors.vendor.created` | 1 | vendor | A vendor was created. |
| `vendors.vendor.deleted` | 1 | vendor | An unused vendor was deleted. |
| `vendors.vendor.updated` | 1 | vendor | A vendor was changed (including status). |

Payload schemas are the Zod contracts in each module's `events/*.events.ts`; a payload that does not match
its contract is refused when emitted and when delivered.
