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
| `customers.customer.created` | 1 | customer | A customer was created. |
| `customers.customer.deleted` | 1 | customer | An unused customer was deleted. |
| `customers.customer.updated` | 1 | customer | A customer was changed (including status). |
| `inventory.item.created` | 1 | item | An item was created. |
| `inventory.item.updated` | 1 | item | An item was changed (including status). |
| `purchases.bill.approved` | 1 | bill | A bill was approved (opened) and posted to the ledger. |
| `purchases.bill.payment_applied` | 1 | bill | A vendor payment was applied to (or released from) a bill. |
| `purchases.bill.voided` | 1 | bill | A bill was voided and its posting reversed. |
| `purchases.payment.recorded` | 1 | vendor_payment | A payment to a vendor was recorded and posted. |
| `purchases.payment.voided` | 1 | vendor_payment | A vendor payment was voided; allocations were removed and the posting reversed. |
| `sales.invoice.approved` | 1 | invoice | An invoice was approved and posted to the ledger. |
| `sales.invoice.payment_applied` | 1 | invoice | A payment was applied to an invoice (status may now be partially paid or paid). |
| `sales.invoice.sent` | 1 | invoice | An invoice was marked as sent to the customer. |
| `sales.invoice.voided` | 1 | invoice | An invoice was voided and its posting reversed. |
| `sales.payment.recorded` | 1 | customer_payment | A customer payment was recorded and posted. |
| `sales.payment.voided` | 1 | customer_payment | A customer payment was voided; allocations were removed and the posting reversed. |
| `settings.updated` | 1 | settings | Organisation settings changed (business profile, tax or document preferences). |
| `vendors.vendor.created` | 1 | vendor | A vendor was created. |
| `vendors.vendor.deleted` | 1 | vendor | An unused vendor was deleted. |
| `vendors.vendor.updated` | 1 | vendor | A vendor was changed (including status). |

Payload schemas are the Zod contracts in each module's `events/*.events.ts`; a payload that does not match
its contract is refused when emitted and when delivered.
