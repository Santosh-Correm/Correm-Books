# CORREM BOOKS — System architecture

> Last verified against the code on 2026-12-23 (commit `c837457`). Related: [DATABASE-DESIGN.md](DATABASE-DESIGN.md) ·
> [SECURITY.md](SECURITY.md) · [API-REFERENCE.md](API-REFERENCE.md) · [ACCOUNTING-WORKFLOWS.md](ACCOUNTING-WORKFLOWS.md) ·
> [DEPLOYMENT.md](DEPLOYMENT.md)

## 1. Place in Correm Suite

CORREM BOOKS is the accounting app of Correm Suite. The suite platform owns identity (single sign-on),
organisations, seats and subscriptions, the app registry and the operator console. CORREM BOOKS owns the books
of each organisation.

- The app has **no login, password or sign-up screen** of its own. A user arrives signed in to the suite. The
  backend verifies the suite's signed assertion and then keeps its own server-side session in a `__Host-`
  cookie.
- Calls between the platform and the app are HMAC-signed with the app secret, in both directions. A request is
  never trusted just because it comes from inside the server network.

```mermaid
flowchart LR
  U[Browser] -->|HTTPS books subdomain| NX[Host Nginx and TLS]
  NX --> FE[frontend container: Nginx, built React app]
  FE -->|/api and /health| GW[backend gateway: Express API]
  GW --> CDB[(PostgreSQL control database)]
  GW --> TDB[(PostgreSQL: one database per organisation)]
  GW --> R[(Redis: rate limits and BullMQ queues)]
  GW --> FS[/Disk: DATA_DIR/orgs/id/attachments/]
  W[worker: BullMQ jobs] --> TDB
  W --> CDB
  W --> R
  SP[Correm Suite platform] -->|signed lifecycle calls /api/public/suite| GW
  GW -->|SSO redirect, seat checks, signed calls| SP
```

## 2. Technology stack (verified from `package.json` files)

| Layer | Technology |
|---|---|
| Backend runtime | Node.js 24 (engines `>=22.12`), TypeScript 6 (ESM, strict) |
| HTTP | Express 5, Helmet, express-rate-limit (Redis-backed), pino / pino-http logging |
| Validation and OpenAPI | Zod 4 with `@asteasolutions/zod-to-openapi` (each route definition generates its OpenAPI entry) |
| Database | PostgreSQL (16+; 17 in the production compose file, 18 in development), Prisma 7 with `@prisma/adapter-pg` |
| Background jobs | BullMQ 6 on Redis 7 (ioredis) |
| Money | decimal.js (precision 40, ROUND_HALF_UP), `NUMERIC(20,4)` in the database |
| Auth crypto | jose (assertion verification), Node crypto (HMAC signing, AES-256-GCM field encryption) |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, Radix UI primitives, React Router 8, TanStack Query 5 and Table 8, React Hook Form + Zod, openapi-fetch, decimal.js, date-fns, Recharts, cmdk, Sonner, Lucide icons |
| Tests | Vitest (backend unit/integration/cross-module; frontend unit and component, with Testing Library and MSW), Playwright + axe-core (browser) |
| Packaging | Docker (backend image for gateway and worker; frontend image on nginx-unprivileged), docker compose |

## 3. Processes

| Process | Entry point | Responsibility |
|---|---|---|
| Gateway (API) | `backend/src/server.ts` → `createRuntime` → `createApp` (`backend/src/app.ts`) | HTTP API: `/api/auth/*` (SSO, logout, dev sign-in in dev mode only), `/api/public/suite/*` (signed platform calls), `/api/v1/*` (business API), `/health` and `/health/live`. Reports pending control migrations at start-up but **never applies them**. |
| Worker | `backend/src/worker.ts` → `startJobWorkers` (`backend/src/jobs/job-workers.ts`) | Dispatches transactional-outbox events (no handlers are subscribed yet, see section 5); runs the repeating jobs below. Same image as the gateway, started with `node dist/worker.js`. |
| Migrator | `npm run migrate` / `npm run migrate:dist` (`backend/src/database/migrations/cli.ts`) | `verify`, `status`, `up`, `down`, `new`. In production it stops until `--approve` is given. |
| Web app | `frontend/` built by Vite into `dist/`, served by Nginx (`frontend/deploy/nginx.conf.template`) | Static single-page app. Nginx forwards `/api/` and `/health` to the gateway, so browser and API share one origin. |
| Local runner | `npm run dev` at the repository root (`scripts/dev.mjs`) | Development only: starts PostgreSQL/Redis if needed, then API, worker and web app, with one masked log. Refuses `NODE_ENV=production`. |

### Repeating jobs (`backend/src/jobs/schedulers/schedules.ts`)

| Scheduler id | Job | Interval | What it does |
|---|---|---|---|
| `outbox-sweep` | `outbox.sweep` | 30 s | Safety net: queues delivery for organisations with undelivered outbox events. |
| `housekeeping` | `housekeeping` | 10 min | `purgeExpiredSecurityState` (`backend/src/platform/housekeeping.ts`): deletes expired SSO states, used assertions, signed-request nonces and sessions ended more than 30 days ago. |
| `recurring-sweep` | `recurring.sweep` | 15 min | `runRecurringSweep` (`backend/src/jobs/processors/job-processors.ts`): for every **active** organisation, creates the recurring invoices and bills due on or before today (IST), as `SYSTEM_ACTOR`. Idempotent per profile and occurrence date. A failing organisation is logged and skipped. |
| (on demand) | `outbox.dispatch` | after each successful `/api/v1` mutation | `onTenantWrite` in `createApp` queues delivery for that organisation, so events are handled promptly. |

Every job payload is validated with Zod before it runs (`JobPayloads` in `backend/src/jobs/queues/queue-names.ts`).
Organisation jobs re-check that the organisation is still active and are discarded otherwise.

## 4. Request pipeline

```mermaid
sequenceDiagram
  participant B as Browser
  participant G as Gateway
  participant C as Control DB
  participant T as Organisation DB
  B->>G: request with __Host-cb_session cookie and X-App-Request 1
  G->>G: request id, pino log with masking, security headers, no-store
  G->>G: CORS allow-list, CSRF guard for POST PUT PATCH DELETE
  G->>G: JSON body limit 1 MB, rate limit per session or IP
  G->>C: requireSession: look up session token hash, idle and absolute expiry
  alt no or expired session
    G-->>B: 401 never data
  end
  G->>C: requireOrganisationAccess: organisation status and seat
  alt organisation deleted
    G-->>B: 410
  else no seat or subscription
    G-->>B: 403 NO_ACCESS with suite No access URL
  end
  G->>G: requirePermission resource and action for the route role
  G->>G: Zod validation of params, query and body, unknown fields refused
  G->>T: controller, service, repository on the caller's own organisation database
  T-->>G: result
  G-->>B: envelope success data meta, or success false error code message details requestId
```

Code: `backend/src/app.ts`, `backend/src/common/middleware/*`, `backend/src/common/security/{cors,csrf,headers,rate-limit}.ts`,
`backend/src/platform/permissions/access.middleware.ts`, `backend/src/common/http/endpoint.ts`.

## 5. Backend structure

```text
backend/
  src/
    server.ts, worker.ts, runtime.ts   gateway process, worker process, shared wiring (DB, Redis, queues, dispatcher)
    app.ts                             Express app: middleware order, /api/auth, /api/public/suite, /api/v1
    config/                            env.ts (Zod-validated environment, unsafe combinations refused), redis.ts
    platform/                          suite integration and access control
      sso/ auth/ session/              sign-in through the suite, dev sign-in (dev mode only), __Host- sessions
      seat-access/ permissions/        seat and subscription checks, role → permission matrix
      organisation/                    provisioning, suite lifecycle routes (export, delete), lifecycle service
      signed-requests/ security-events/ HMAC signing and verification, security event log
    database/                          Prisma clients, per-organisation database manager, transactions, migration runner and SQL guard
    events/                            transactional outbox, event bus, dispatcher, event types
    jobs/                              queues, schedules, processors
    common/                            errors, HTTP endpoint helper, money, pagination, idempotency, validation, storage, crypto
    modules/<module>/                  business modules (below); others use a module only through its index.ts
    modules/shared/                    document lines, posting helpers, settlement, recurrence, order quantities
    openapi/                           registry, generator (openapi.json) and route-register generator
    routes/index.ts                    registers the business modules under /api/v1
  prisma/control/                      control database schema and migrations
  prisma/tenant/                       organisation database schema (one file per module) and migrations
  tests/unit · tests/integration · tests/cross-module · tests/helpers
  docs/                                detailed backend references (API spec, audits, decisions, security, testing)
```

Each module folder follows `routes → controllers → services → repositories`, with `validators` (Zod), `dto`
(response mapping), `domain` (pure rules) and `events`. Modules are registered in `backend/src/routes/index.ts`:

| Code | Module folder | Documentation |
|---|---|---|
| M01 | `customers` | [M01-customers.md](modules/M01-customers.md) |
| M02 | `vendors` | [M02-vendors.md](modules/M02-vendors.md) |
| M03 | `sales` | [M03-sales.md](modules/M03-sales.md) |
| M04 | `purchases` | [M04-purchases.md](modules/M04-purchases.md) |
| M05 | `accounting` (incl. budgets) | [M05-accounting.md](modules/M05-accounting.md) |
| M06 | `banking` | [M06-banking.md](modules/M06-banking.md) |
| M07 | `inventory` (items, warehouses, stock) | [M07-inventory.md](modules/M07-inventory.md) |
| M08 | `gst` (tax rates, returns, e-invoice records) | [M08-gst.md](modules/M08-gst.md) |
| M09 | `reports` | [M09-reports.md](modules/M09-reports.md) |
| M10 | `expenses` | [M10-expenses.md](modules/M10-expenses.md) |
| M11 | `employees` (incl. payroll) | [M11-employees-payroll.md](modules/M11-employees-payroll.md) |
| M12 | `projects` | [M12-projects.md](modules/M12-projects.md) |
| M13 | no backend module; expense approvals and recurring automation live in M10/M03/M04 | [M13-automation-approvals.md](modules/M13-automation-approvals.md) |
| M14 | `security` + `src/platform` | [M14-security-users.md](modules/M14-security-users.md) |
| M15 | `src/platform/organisation`, `src/events`, `src/openapi` | [M15-integrations-apis.md](modules/M15-integrations-apis.md) |
| M16 | `settings`, `documents`, `organisation-setup.ts` | [M16-settings.md](modules/M16-settings.md) |

### How modules communicate

| Mechanism | Used for |
|---|---|
| Direct call through another module's `index.ts`, inside the caller's transaction | Anything that must be atomic: posting a document, applying a payment, converting an order into an invoice, categorising a bank line as a payment, making a draft invoice from a project, moving stock for a document. |
| Read-only lookups | e.g. projects read employees only through `employeeLookup` (id, number, name, active). |
| Posting service (the single ledger writer) | Every journal entry from every module. See [ACCOUNTING-WORKFLOWS.md](ACCOUNTING-WORKFLOWS.md). |
| Reversal hooks (`postingService.onReverse`) | Accounting lets banking refuse reversing a reconciled entry without depending on banking. |
| Transactional outbox (`emitEvent`) | Facts such as `sales.invoice.approved`, written in the same transaction as the change. The worker delivers them at least once to subscribed handlers and records them in `processed_events`, so each is handled at most once. **Today no handler is subscribed** (`eventBus.subscribe` is never called): the events are a recorded history and a hook for future integrations, and they trigger no notifications. |
| Scheduled job | `recurring.sweep` calls the sales and purchases recurring services. |

The dependency graph between modules is acyclic (see `backend/docs/audit/CROSS_MODULE_COMMUNICATION_AUDIT.md`).

## 6. Frontend structure

```text
frontend/src/
  main.tsx                 bootstrap
  api/                     openapi-fetch client, error mapping, 401 → suite sign-in redirect, generated schema.d.ts
  app/                     App.tsx, providers (query client, session, theme, preferences), router, route guards,
                           navigation.ts (sidebar: the 16 modules in groups), system pages (dev sign-in, status pages)
  components/
    ui/                    Radix-based primitives (button, input, dialog, tabs, table, badge, checkbox…)
    layout/                sidebar, header, account (profile) menu, page header, logo
    data-display/ forms/ feedback/ common/   tables, form fields, empty/error states, lines, journals, attachments, audit
    party/                 shared customer and vendor screens
    trade/                 shared sales and purchase document screens and payments
  layouts/                 AppLayout (sidebar, header, skip link), AuthLayout
  modules/<module>/        routes.tsx + pages (+ api.ts, components) per module
  styles/                  tokens.css (light), themes.css (dark), globals.css, utilities.css
  utils/                   money (decimal.js), tax preview, dates (IST, Indian financial year), permissions, CSV, ids
```

Key rules (from `frontend/docs/FRONTEND_CONVENTIONS.md`, verified in code):

- The backend is the source of truth. Form totals are a labelled preview computed with decimal.js and are
  replaced by the backend's figures after saving.
- No token or secret is stored in the browser. Only UI preferences live in `localStorage` (theme `cb-theme`,
  sidebar state, hidden table columns, a running timer start time).
- Every mutation sends `X-App-Request: 1`. Money-moving requests send an `Idempotency-Key` and are never
  retried automatically.
- Pages and actions are hidden by permission, and the backend checks again.
- The sidebar shows the 16 modules in groups (Overview, Contacts, Sales & Purchases, Finance, Products &
  Compliance, Insights, Operations, Administration). Settings, My preferences and Help & Tutorial are opened from
  the account menu at the bottom of the sidebar.

## 7. Multi-tenancy

- One **control database** holds organisations, users, memberships, sessions, SSO state, used assertions,
  signed-request nonces, security events and organisation deletions (`backend/prisma/control/schema.prisma`).
- Each organisation has its **own PostgreSQL database** named `<TENANT_DB_PREFIX><id>` (default prefix `cb_t_`).
  `TenantDatabaseManager` (`backend/src/database/tenant-databases.ts`) gives one small connection pool per
  organisation, with limits `TENANT_POOL_SIZE`, `TENANT_POOL_MAX_ACTIVE` and `TENANT_POOL_IDLE_MS`.
- The organisation is always taken from the session, never from the client. Each organisation database stores
  its organisation id once (`org_identity`) and every business row carries `organisation_id` referencing it,
  as a second guard against a misrouted connection.
- An id that belongs to another organisation is answered with 404. A deleted organisation is answered with 410,
  and its database and file folder are removed.

## 8. Money, dates and numbering

- Money is never a JavaScript `number`. The API carries decimal strings. The database uses `NUMERIC(20,4)` and the
  backend uses decimal.js (`backend/src/common/money`: precision 40, ROUND_HALF_UP; money input up to 2 decimals).
  Amounts are shown with 2 decimals in Indian grouping (₹1,00,000.00).
- Dates without time are `DATE`. "Today" is computed in Indian Standard Time (`todayIst`). The financial year
  runs April–March. The UI shows dates like `5 Jan 2026`.
- Document numbers come from row-locked number series per document type (`number_series`, M16 Settings).

## 9. Observability

- Structured JSON logs (pino) with a request id on every line. Passwords, secrets, tokens, cookies,
  authorisation headers and account numbers are redacted.
- `GET /health` returns 200 only when the app, the control database migrations, PostgreSQL and Redis are ready.
  The result is cached briefly. `GET /health/live` is a liveness probe.
- Security-relevant events (CSRF rejections, permission denials, sign-ins, signature failures) are stored in
  the control database (`security_events`).
- The business audit log (`audit_log`, append-only) records actor, action, entity, changed fields and request id
  in each organisation database.

## 10. Architecture constraints (what the system deliberately does not do)

| Capability | State in code |
|---|---|
| GST return filing on the GST portal | Not connected. Returns are prepared from the books; the user files on the portal and records the filing (ARN) in the app. |
| IRN / e-invoice generation, e-way bills | Not connected. The app produces e-invoice JSON and lets the user record an IRN obtained from the IRP. No e-way bill is generated. |
| Live bank feeds | Not connected. Bank statements are imported from CSV. |
| Payment gateway | Not connected. Payments are recorded, not collected. |
| Statutory payroll | Calculated only from rates the organisation enters in Payroll settings (off by default), labelled as not verified for statutory compliance. |
| E-mail sending | Not implemented (the worker comment lists e-mails as a future job). |

Details and evidence per module are in [FEATURE-INVENTORY.md](FEATURE-INVENTORY.md).
