# M15 Integrations & APIs

> Status: Partially Implemented. Implemented: the REST API with its OpenAPI document, the signed suite lifecycle API, CSV import and export, the transactional outbox and the Bubble loader. Not connected (external providers or owner decisions needed): GST portal, IRP, e-way bill, bank feeds, payment gateways, e-mail, webhooks and API keys. · Backend: `backend/src/openapi`, `backend/src/platform/organisation`, `backend/src/events` · Frontend: `frontend/src/modules/integrations`, `frontend/deploy` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

This module covers every way data enters or leaves CORREM BOOKS other than typing in the web app:

| Channel | Direction | Who uses it | Status |
|---|---|---|---|
| REST API `/api/v1` | both | The CORREM BOOKS web app, using the user's session cookie | Implemented |
| OpenAPI 3 document | out | Developers; the frontend type generator | Implemented (served only outside production) |
| Suite lifecycle API `/api/public/suite` | both | The Correm Suite platform, by signed request | Implemented. External Dependency: contract B-02 unverified. |
| Platform access check | out | The backend asks the platform about membership and seat | Implemented. External Dependency (B-02). |
| CSV import and export | both | Users: customers, vendors, bank statements, reports, GST returns, employees | Implemented in each module |
| Transactional outbox and domain events | internal | Background worker | Partially Implemented (no consumers) |
| Bubble (suite support assistant) | in (script) | Every page | Implemented (needs `SUITE_BUBBLE_ORIGIN`) |
| GST portal, IRP, e-way bill, bank feeds, payment gateways, e-mail, webhooks, API keys, OAuth apps | — | — | Not implemented. External Dependency. |

There are **no API keys, OAuth clients or webhooks**. Another system cannot call `/api/v1` on its own. Every `/api/v1` call needs a browser session from Correm Suite SSO ([`IntegrationsPage.tsx`](../../frontend/src/modules/integrations/pages/IntegrationsPage.tsx)).

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| REST API | Envelope `{ success, data, meta? }` / `{ success: false, error }`, Zod validation, permission per endpoint, pagination | Implemented | `backend/src/common/http/endpoint.ts`, `backend/src/openapi/registry.ts`, `backend/src/common/pagination/pagination.ts` |
| REST API | `Idempotency-Key` header on financial operations (stored response, replay-safe) | Implemented | `backend/src/common/idempotency/idempotency.ts`, `backend/src/common/http/idempotent.ts`, `backend/tests/integration/idempotency.test.ts` |
| OpenAPI | Generated from the route definitions (zod-to-openapi); `x-permission` on each operation; written to `backend/docs/api/openapi.json` | Implemented | `backend/src/openapi/generate.ts`, `registry.ts`, `backend/package.json` (`openapi:generate`) |
| OpenAPI | Served at `GET /api/docs/openapi.json` when not in production | Implemented | `backend/src/app.ts` |
| OpenAPI | Route register (Markdown) generated from `openapi.json` | Implemented | `backend/src/openapi/route-register.ts` → `backend/docs/audit/COMPLETE_API_ROUTE_REGISTER.md` (`npm run docs:routes`) |
| OpenAPI | Frontend TypeScript types generated from `openapi.json` (`openapi-typescript`), typed client `openapi-fetch` | Implemented | `frontend/package.json` (`api:types`), `frontend/src/api/schema.d.ts`, `frontend/src/api/client.ts` |
| Integrations screen | API reference card (badge only when the server publishes the document), import and export hub, connector status list | Implemented | `frontend/src/modules/integrations/pages/IntegrationsPage.tsx`, `frontend/e2e/unavailable-and-integrations.spec.ts` |
| Suite lifecycle | Organisation data summary (row counts per table, file count and bytes) | Implemented. External Dependency (B-02). | `backend/src/platform/organisation/suite-lifecycle.routes.ts`, `organisation-lifecycle.service.ts`, `backend/tests/integration/suite-lifecycle.test.ts` |
| Suite lifecycle | Full export as NDJSON from one REPEATABLE READ snapshot | Implemented. External Dependency (B-02). | same |
| Suite lifecycle | Delete: drop database and files, revoke sessions, 410 afterwards | Implemented. External Dependency (B-02). | same |
| Signed requests | HMAC-SHA256 inbound verification and outbound signing | Implemented. External Dependency (B-02). | `backend/src/platform/signed-requests/*`, `backend/tests/unit/signing.test.ts` |
| Platform access | `GET {SUITE_PLATFORM_URL}/api/apps/{APP_ID}/access` (signed) | Implemented. External Dependency (B-02). | `backend/src/platform/seat-access/platform-access.ts` |
| CSV | Customers and vendors: export, all-or-nothing import | Implemented | `backend/src/modules/customers/routes/customer.routes.ts`, `backend/src/modules/vendors/routes/vendor.routes.ts` (see [M01-customers.md](M01-customers.md), [M02-vendors.md](M02-vendors.md)) |
| CSV | Bank statement import | Implemented | `POST /api/v1/bank-accounts/:accountId/statements` (see [M06-banking.md](M06-banking.md)) |
| CSV | Report downloads (`?format=csv`) | Implemented | see [M09-reports.md](M09-reports.md) |
| Files | GSTR-1 / GSTR-3B export files; e-invoice JSON | Implemented (files to upload by hand) | `GET /api/v1/gst/returns/gstr1/export`, `/gstr3b/export`, `/gst/e-invoices/documents/:documentType/:id/json` (see [M08-gst.md](M08-gst.md)) |
| Outbox | 84 event contracts; written in the business transaction; claimed with a lease, retried, dead-lettered | Partially Implemented (no handler subscribes) | `backend/src/events/*`, `backend/tests/integration/outbox.test.ts` |
| Bubble | Nginx start-up hook writes `/suite-bubble.js` (loads `bubble-loader.js`) and the page CSP | Implemented | `frontend/deploy/40-suite-bubble.sh`, `frontend/index.html`, `frontend/Dockerfile` |
| Bubble | Help content for the assistant | Implemented (document only; not loaded by code) | `docs/BUBBLE_HELP.md`, mirrored in `frontend/src/modules/settings/pages/HelpPage.tsx` |
| Health | `GET /health` (database, migrations, Redis; 200 or 503), `GET /health/live` | Implemented | `backend/src/health/*` |
| GST Network | GSTR filing via a GSP | External Dependency (not implemented) | Route text `NOT_CONNECTED` in `backend/src/modules/gst/routes/gst-return.routes.ts` |
| IRP e-invoicing | IRN generation and cancellation at the IRP | External Dependency (not implemented). The IRN is entered by hand. | `backend/src/modules/gst/routes/*` (e-invoice records) |
| E-way bills | — | External Dependency (not implemented) | GST summary note in `backend/src/modules/reports/services/report.service.ts` |
| Bank feeds | Automatic transaction import | External Dependency (not implemented) | Integrations screen "Not available yet" |
| Payment gateways | Payment links, automatic receipts | External Dependency (not implemented) | Integrations screen |
| E-mail | Sending invoices, statements, reminders | External Dependency (not implemented) | No mail code in `backend/src`; `deploy/setup-env.sh` copies `SMTP_*` into the env file, but nothing reads them |
| Webhooks, API keys, OAuth apps | — | Planned | Integrations screen; `MODULE_IMPLEMENTATION_MATRIX.md` M15 (B-05) |
| Statutory payroll filing (PF, ESI, TDS returns) | — | External Dependency (not implemented) | See [M11-employees-payroll.md](M11-employees-payroll.md) |

## 3. Screens

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/integrations` | Integrations & APIs | See the three cards below. | `integrations:view` (admin, accountant) |

The three cards on `/integrations`:

- **API reference**
  - Sends `HEAD /api/docs/openapi.json`. When it answers OK, the card shows "Published on this server" and an "Open the OpenAPI document" link (opens in a new tab). Otherwise it shows "Not published on this server" and says the document is only served in development and test.
  - Explains that requests use the Correm Suite session and need `X-App-Request: 1` for changes, and that API keys, OAuth apps and webhooks are not available.
- **Import and export data**
  - Customers: "Import from CSV" (link to `/customers`, needs `customers:create`) and "Export as CSV" (`/api/v1/customers/export`, needs `customers:export`).
  - Vendors: the same, with the vendors permissions.
  - Bank statements: "Open Banking" (needs `banking:create`).
  - Reports: "Open Reports" (needs `reports:export`).
  - When a permission is missing, the reason is shown instead of the button.
- **Connectors**, each with a badge:

  | Connector | Badge |
  |---|---|
  | Correm Suite single sign-on | "Managed by Correm Suite" |
  | Bank feeds | "Not available yet" |
  | GST Network (GSP) | "Not available yet" |
  | Payment gateways | "Not available yet" |
  | Email delivery | "Not available yet" |

  Each "Not available yet" connector has a note on what to do instead.

No server-side screen exists for the suite lifecycle API (it is machine-to-machine).

## 4. Workflows

### 4.1 Regenerate the API contract (developer)

1. Change a route definition (`api.endpoint({...})` with Zod schemas).
2. `cd backend && npm run docs:api` runs `openapi:generate`, which boots the runtime, builds the document and writes `backend/docs/api/openapi.json`. It then runs `docs:routes`, which writes `backend/docs/audit/COMPLETE_API_ROUTE_REGISTER.md`.
3. `cd frontend && npm run api:types` regenerates `frontend/src/api/schema.d.ts`. The typed client then fails to compile wherever a contract changed.

At commit c837457, `openapi.json` has 237 paths (info title "CORREM BOOKS API", version 0.1.0).

```mermaid
flowchart LR
  R[Route definitions with Zod] --> G[npm run openapi:generate]
  G --> J[backend/docs/api/openapi.json]
  J --> RR[npm run docs:routes]
  RR --> M[COMPLETE_API_ROUTE_REGISTER.md]
  J --> T[npm run api:types in frontend]
  T --> S[frontend/src/api/schema.d.ts]
  S --> C[openapi-fetch client]
  R --> L[GET /api/docs/openapi.json outside production]
```

### 4.2 Suite lifecycle call (platform → CORREM BOOKS)

1. The platform signs the request:
   - `X-Suite-App` (must be in `SUITE_TRUSTED_CALLERS`, default `platform`)
   - `X-Suite-Timestamp` (within `SUITE_SIGNATURE_MAX_SKEW_SECONDS`, default 300)
   - `X-Suite-Nonce` (single use)
   - `X-Suite-Signature: v1=<HMAC-SHA256>` over the canonical string (see [M14-security-users.md](M14-security-users.md) §6)
2. Rate limit: 60 per minute per IP. The CSRF guard skips `/api/public/suite/`.
3. `requireSuiteSignature` verifies the request. A failure returns 401 `SIGNATURE_INVALID` and records the event `signature.rejected`.
4. `findLive(id)`: an unknown organisation → 404; a deleted one → 410.
5. **Summary** returns row counts per table (when the organisation is active) plus file totals.
6. **Export** streams NDJSON in this order:
   - a `manifest` line: `format: "correm-books-organisation-export"`, `formatVersion: 1`, app, appVersion, schemaVersion (last tenant migration), organisation, exportedAt, tables, files
   - one `row` line per row: `{"type":"row","table","data"}`, where `data` is PostgreSQL `row_to_json`, so NUMERIC values stay exact
   - an `end` line with `rowCounts`

   It records `organisation.exported`. A stream without the `end` line is incomplete.
7. **Delete**, in order:
   - write an `organisation_deletions` row with the summary
   - set the status to `deleting`
   - revoke all sessions and delete the memberships
   - close the pool, then `DROP DATABASE … WITH (FORCE)`
   - remove the files folder
   - mark the organisation `deleted` and complete the deletion record
   - record `organisation.deleted` (critical)

   From then on every request for the organisation gets 410.

```mermaid
sequenceDiagram
  participant P as Correm Suite platform
  participant G as Gateway /api/public/suite
  participant C as Control DB
  participant T as Organisation DB
  P->>G: signed DELETE /orgs/id/delete
  G->>G: verify HMAC, skew, caller
  G->>C: insert nonce, replay refused
  G->>C: find organisation, 404 or 410
  G->>T: count rows for the summary
  G->>C: organisation_deletions row, status deleting
  G->>C: revoke sessions, delete memberships
  G->>T: DROP DATABASE WITH FORCE
  G->>G: remove organisation files
  G->>C: status deleted, deletion completed, security event
  G-->>P: 200 deleted true with summary
```

### 4.3 Bubble loader (container start)

1. The frontend Nginx image runs `/docker-entrypoint.d/40-suite-bubble.sh` before Nginx starts.
2. The script takes the origins of `SUITE_BUBBLE_ORIGIN` and `SUITE_FRAME_ORIGINS` and builds `APP_CSP`:
   - `script-src`, `img-src` and `connect-src` allow the Bubble origin; `frame-src` is the Bubble origin or `'none'`.
   - `frame-ancestors` is `'self'` plus the frame origins.
   - Also `upgrade-insecure-requests`.

   It renders the Nginx config with `envsubst` (only `${BACKEND_UPSTREAM}` and `${APP_CSP}`).
3. The loader URL is `SUITE_BUBBLE_LOADER_URL`, or `<bubble origin>/bubble-loader.js`, and must be https. If there is one, the script writes `/usr/share/nginx/html/suite-bubble.js`, which injects that script with `async`. Otherwise it writes a no-op comment.
4. `frontend/index.html` loads `/suite-bubble.js` with `defer` on every page.
5. The backend keeps the same policy in `buildAppContentSecurityPolicy` ([`headers.ts`](../../backend/src/common/security/headers.ts)), so it is versioned and tested.
6. `docs/BUBBLE_HELP.md` is the help text meant for Bubble (main screens and common questions). No code loads it: it is given to the suite's assistant. The in-app Help page shows the same content.

## 5. Forms, fields and validation

**Suite lifecycle path parameter**: `id` (the platform organisation id) must match `^[A-Za-z0-9_-]{1,64}$`.

**Signed request headers**: see [M14-security-users.md](M14-security-users.md) §5.

**Idempotency-Key** (financial POSTs in sales, purchases, banking, expenses, accounting and settings controllers):

| Header | Required | Rules |
|---|---|---|
| `Idempotency-Key` | Yes, on the operations that read it | 8–128 chars `[A-Za-z0-9_-]`. Missing → 400 `IDEMPOTENCY_KEY_REQUIRED`. Same key with a different body → 422 `IDEMPOTENCY_KEY_REUSED`. |

**Request body**: JSON, at most 1 MB (`express.json({ limit: '1mb' })`, else 413 `PAYLOAD_TOO_LARGE`). Attachments use `application/octet-stream` up to `ATTACHMENT_MAX_BYTES` (default 10 MB).

The CSV import columns and rules are documented in the owning modules (M01, M02, M06).

## 6. Business rules and calculations

1. **Organisation scope**: `/api/v1` never takes an organisation id from the request. The organisation comes from the session ([`API_SPECIFICATION.md`](../../backend/docs/api/API_SPECIFICATION.md) §1).
2. **Mutations from the browser** need same origin or `X-App-Request: 1`. The frontend client adds this header to every POST, PUT, PATCH and DELETE ([`client.ts`](../../frontend/src/api/client.ts)).
3. **Amounts** are decimal strings (for example `"59000.00"`) and dates are `YYYY-MM-DD`. NUMERIC(20,4) is kept exact in the export.
4. **Outbox**:
   - Every event has an `idempotencyKey`, unique per organisation, so the same business fact is never emitted twice. Payloads are validated against the registered contract when emitted and again when delivered.
   - Delivery is at least once. Each handler runs at most once per event, because the `processed_events` row is written in the handler's transaction.
   - Retry backoff is min(2^attempts s, 1 h). An event becomes `dead` after `OUTBOX_MAX_ATTEMPTS` (default 10).
   - The claim lease is `OUTBOX_LEASE_SECONDS` (default 300) and the batch size is `OUTBOX_BATCH_SIZE` (default 50). One dispatch run handles at most 20 batches.
5. **Event envelope** ([`event-types.ts`](../../backend/src/events/event-types.ts)): `eventId`, `eventType`, `eventVersion`, `organisationId`, `aggregateType`, `aggregateId`, `occurredAt`, `correlationId`, `causationId`, `idempotencyKey`, `payload`.
6. **Export snapshot**: one `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` transaction, with each table read by a cursor 500 rows at a time. Encrypted columns are exported as stored (ciphertext). Attachment files are counted in the manifest but **not** included in the stream.
7. **OpenAPI exposure**: `GET /api/docs/openapi.json` is registered only when `NODE_ENV` is not production.

## 7. Statuses and transitions

Outbox event states: see [M13-automation-approvals.md](M13-automation-approvals.md) §7.

Organisation lifecycle (control `organisations.status`):

```mermaid
stateDiagram-v2
  [*] --> provisioning: first sign-in with a seat
  provisioning --> active: database created and migrated
  active --> deleting: signed delete request
  deleting --> deleted: database dropped, files removed
  deleted --> [*]
```

| State | `/api/v1` | Lifecycle API |
|---|---|---|
| `active` | Served | summary, export, delete |
| `deleting`, `deleted` | 410 | `deleted`: 410 |

## 8. Roles and permissions

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| Open `/integrations` | `integrations:view` | ✓ | ✓ | ✗ | ✗ |
| Other `integrations` actions (no endpoint uses them) | `integrations:create/edit/delete/approve/export` | ✓ | ✗ | ✗ | ✗ |
| Import customers or vendors | `customers:create` / `vendors:create` | ✓ | ✓ | ✓ | ✗ |
| Export customers or vendors | `customers:export` / `vendors:export` | ✓ | ✓ | ✗ | ✗ |
| Import a bank statement | `banking:create` | ✓ | ✓ | ✗ | ✗ |
| Download reports | `reports:export` | ✓ | ✓ | ✗ | ✗ |
| Suite lifecycle API | Signed request from a trusted caller (no user role) | — | — | — | — |

`integrations:view` only gates the frontend route. The page itself makes no backend call other than `HEAD /api/docs/openapi.json`.

## 9. API endpoints

**Platform-facing** ([`suite-lifecycle.routes.ts`](../../backend/src/platform/organisation/suite-lifecycle.routes.ts); `auth: suite-signature`, rate-limited at 60 per minute per IP):

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/public/suite/orgs/:id/summary` | Signed request | Row counts and file totals |
| GET | `/api/public/suite/orgs/:id/export` | Signed request | NDJSON stream; `Content-Disposition: attachment; filename="correm-books-org-<id>-<date>.ndjson"` |
| DELETE | `/api/public/suite/orgs/:id/delete` | Signed request | Delete all data; then 410 |

Responses:

- Summary: `{ success: true, data: { organisation: { id, name, status, createdAt, provisionedAt }, data: { tables: { <table>: n }, files: { count, bytes } } } }` (component `OrganisationSummary`).
- Delete: `{ success: true, data: { deleted: true, organisationId, summary } }`.
- Errors: 401 `SIGNATURE_INVALID`, 404, 410, 429, and 503 `SERVICE_UNAVAILABLE` ("Suite integration is not configured.") when `SUITE_APP_SECRET` is not set.

**Outbound to the platform**:

| Method | Path | Purpose |
|---|---|---|
| GET | `{SUITE_PLATFORM_URL}/api/apps/{APP_ID}/access?user=&org=` | Membership, role and seat. Signed; 3 s timeout. Expects `{ member, role, seat }`. |

**Developer and monitoring**:

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/docs/openapi.json` | none; not in production | OpenAPI 3 document |
| GET | `/health` | none | 200 `{ status: "ok", app, version }`, or 503 `{ status: "unavailable", checks: { database, migrations, redis } }` |
| GET | `/health/live` | none | 200 `{ status: "ok" }` |

**CSV and file endpoints used by the integrations hub** (owned by other modules):

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/customers/export` | `customers:export` |
| POST | `/api/v1/customers/import` | `customers:create` |
| GET | `/api/v1/vendors/export` | `vendors:export` |
| POST | `/api/v1/vendors/import` | `vendors:create` |
| POST | `/api/v1/bank-accounts/:accountId/statements` | `banking:create` |
| GET | `/api/v1/reports/*?format=csv` | `reports:export` (GST summary: `gst:export`) |
| GET | `/api/v1/gst/returns/gstr1/export`, `/gstr3b/export` | `gst:export` |
| GET | `/api/v1/employees/export` | `employees:export` |

Error envelope (`ErrorResponse`): `{ success: false, error: { code, message, details, requestId } }`. The codes are listed in `ERROR_DESCRIPTIONS` ([`registry.ts`](../../backend/src/openapi/registry.ts)):

- `VALIDATION_FAILED`, `BAD_REQUEST`, `IDEMPOTENCY_KEY_REQUIRED`, `UNAUTHENTICATED`, `SIGNATURE_INVALID`
- `FORBIDDEN`, `NO_ACCESS`, `CSRF_REJECTED`, `RESOURCE_NOT_FOUND`
- `CONFLICT`, `DUPLICATE_RECORD`, `CONCURRENT_UPDATE`, `INVALID_STATE_TRANSITION`
- `ORGANISATION_DELETED`, `PAYLOAD_TOO_LARGE`, `BUSINESS_RULE_VIOLATION`, `IDEMPOTENCY_KEY_REUSED`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`

## 10. Data model

| Table (database) | Purpose |
|---|---|
| `outbox_events` (organisation) | Events: status, attempts, `available_at`, lease columns, `last_error`; unique (`organisation_id`, `idempotency_key`) |
| `processed_events` (organisation) | (`handler`, `event_id`) inbox |
| `idempotency_keys` (organisation) | PK (`organisation_id`, `idem_key`); `user_id`, `operation`, `request_hash` (CHECK 64 hex), `response_status`, `response_body`, `expires_at` |
| `signed_request_nonces` (control) | Single-use nonces of signed calls |
| `organisation_deletions` (control) | Deletion record (counts only) |
| `organisations` (control) | Lifecycle status, `db_name` |

```mermaid
erDiagram
  org_identity ||--o{ outbox_events : "organisation_id"
  org_identity ||--o{ processed_events : "organisation_id"
  org_identity ||--o{ idempotency_keys : "organisation_id"
  organisations ||--o{ organisation_deletions : "organisation_id"
```

`organisation_deletions.organisation_id` has no declared foreign key in the Prisma schema. The diagram shows the logical link.

## 11. Dependencies on other modules

- **Lifecycle** uses `TenantDatabaseManager` (`backend/src/database`), `SessionService` and `SecurityEventService` (M14), and the organisation file storage (`DATA_DIR`, shared with Documents attachments).
- **Outbox**: every business module emits through `emitEvent` inside its own transaction. Event files are `backend/src/modules/*/events/*.events.ts`:

  | Module | Event contracts |
  |---|---|
  | accounting | 1 |
  | banking | 7 |
  | customers | 3 |
  | documents | 2 |
  | employees | 3 |
  | expenses | 6 |
  | inventory | 12 |
  | projects | 2 |
  | purchases | 17 |
  | sales | 27 |
  | settings | 1 |
  | vendors | 3 |

  The catalogue is in [`API_SPECIFICATION.md`](../../backend/docs/api/API_SPECIFICATION.md) §5.
- **Frontend**: every module's `api.ts` uses the generated `schema.d.ts` through `frontend/src/api/client.ts`.

## 12. Notifications, jobs and integrations

| Integration | Status | What exists instead |
|---|---|---|
| Correm Suite SSO and platform access | Implemented. External Dependency: contracts B-01 and B-02 are assumed. | — |
| Correm Suite lifecycle (summary, export, delete) | Implemented. External Dependency (B-02). | — |
| Bubble support assistant | Implemented. Needs `SUITE_BUBBLE_ORIGIN` or `SUITE_BUBBLE_LOADER_URL`. | — |
| GST portal (GSTR-1 / GSTR-3B filing) | **Not implemented.** External Dependency (GSP). | Returns are prepared and downloaded; the user files on the portal and records "Mark as filed" with the ARN (M08). |
| IRP e-invoicing (IRN, signed QR) | **Not implemented.** External Dependency. | E-invoice JSON download; the IRN obtained from the IRP is recorded by hand (M08). |
| E-way bills | **Not implemented.** External Dependency. | None |
| GSTIN verification | **Not implemented.** | Offline structural check only (Integrations screen note) |
| Bank feeds | **Not implemented.** External Dependency. | Statement CSV import and matching (M06) |
| Payment gateways | **Not implemented.** External Dependency. | Payments are recorded by hand (M03, M04) |
| E-mail (SMTP or provider) | **Not implemented.** External Dependency. | Print or download and send yourself. `SMTP_*` lines copied by `deploy/setup-env.sh` are not read by the backend. |
| Webhooks (outbound), API keys, OAuth apps | **Not implemented.** Planned (B-05). | — |
| PDF generation | **Not implemented.** | Browser print (G-05) |
| Statutory payroll filing (EPFO, ESIC, TRACES) | **Not implemented.** External Dependency. | Statutory figures from the rates the organisation enters, off by default and not verified as compliant (M11) |

Jobs: `outbox.dispatch` and `outbox.sweep` (see M13). Nothing consumes events today.

## 13. Errors and edge cases

| Case | Response |
|---|---|
| Lifecycle call without or with a bad signature, wrong caller, stale timestamp, replayed nonce | 401 `SIGNATURE_INVALID` + event `signature.rejected` |
| `SUITE_APP_SECRET` not configured | 503 `SERVICE_UNAVAILABLE` |
| Unknown organisation id | 404 |
| Organisation already deleted | 410 `ORGANISATION_DELETED` |
| Export fails mid-stream | Rolled back. The stream has no `end` line, so it is incomplete. |
| Summary fails before delete | Logged; the deletion goes on, with `summary: null` |
| OpenAPI document in production | Not registered → 404 from the API not-found handler; the Integrations screen shows "Not published on this server" |
| Body over 1 MB | 413 `PAYLOAD_TOO_LARGE` |
| Outbox handler throws | That handler's transaction rolls back; the event is retried later; handlers that already succeeded are not run again |
| Redis unavailable when nudging | Logged; `outbox.sweep` retries; the business write is already committed |

## 14. Search, filters, exports and reports

- **Exports**: CSV per module (customers, vendors, employees, reports); GST return files and e-invoice JSON; the full organisation NDJSON export (platform only).
- **Imports**: customers and vendors (CSV, all-or-nothing), and bank statements (CSV).
- There is no integration log screen, and no listing of outbox events or deliveries.

## 15. Tests

- Backend integration (under `backend/tests/integration/`):
  - `suite-lifecycle.test.ts`: summary, export, delete → 410; signatures.
  - `outbox.test.ts`, `idempotency.test.ts`, `foundation.test.ts` (envelope, CSRF, headers), `rate-limit.test.ts`, `master-data.test.ts` (customer and vendor import and export).
- Backend unit: `backend/tests/unit/signing.test.ts`, `security-helpers.test.ts`, `utils.test.ts` (CSV)
- Frontend e2e:
  - `frontend/e2e/unavailable-and-integrations.spec.ts`: the API reference link appears exactly when the server publishes the document; CSV entry points lead to real pages and real files; connectors are honest.
  - `frontend/e2e/contacts.spec.ts`, `banking.spec.ts`, `reports.spec.ts`
- Frontend unit: `frontend/src/utils/__tests__/csv.test.ts`

## 16. Known limitations and gaps

1. No external system can call `/api/v1`: no API keys, OAuth or service accounts.
2. No outbound webhooks, and no consumer of domain events.
3. Every government and financial connector (GSP, IRP, e-way bill, bank feeds, payment gateways) and e-mail is missing. These need providers, credentials and owner decisions (B-05).
4. The suite contracts (SSO assertion, signed requests, access API, lifecycle) are assumed and have not been verified against the live platform (B-01, B-02).
5. The NDJSON export has no attachment files, and its encrypted columns can only be read with the organisation's `DATA_ENCRYPTION_KEY`.
6. The OpenAPI document is not published in production. A copy is in the repository at `backend/docs/api/openapi.json`.
7. Expired `idempotency_keys` rows: no purge job was found in `backend/src` (housekeeping only cleans control-database security state). Unverified whether another mechanism removes them.
8. A comment in `organisation-lifecycle.service.ts` points to `jobs/job-guard.ts`, which does not exist. The guard is `activeOrganisation` in `backend/src/jobs/processors/job-processors.ts`.
