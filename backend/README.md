# Correm Books — backend

The accounting service of Correm Books, an Indian (GST) accounting app inside the Correm Suite. It has no
login screen of its own: people arrive signed in through the suite (SSO), and every API call is checked
for session, organisation, seat and role on the server.

- **Stack:** Node 24, TypeScript (ESM, strict), Express 5, Zod 4 (validation and OpenAPI), Prisma 7 with
  PostgreSQL (one database per organisation), BullMQ on Redis (outbox delivery and jobs), pino, Vitest.
- **Money** is never a JavaScript `number`: amounts are decimal strings in the API and `numeric` in the
  database, calculated with decimal.js.
- **API reference:** `docs/api/API_SPECIFICATION.md` (conventions, errors, business rules, permissions,
  events) and the generated `docs/api/openapi.json`; every route is listed in
  `docs/audit/COMPLETE_API_ROUTE_REGISTER.md`.
- **What is built, and how completely:** `docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` and
  `docs/audit/CROSS_MODULE_COMMUNICATION_AUDIT.md`. Decisions, assumptions, blockers and owner questions:
  `docs/decisions/DECISION_LOG.md`.

## Layout

```
src/
  app.ts, server.ts, worker.ts   HTTP app, API process, background worker process
  jobs/                          BullMQ queues, repeating schedules and processors (outbox, housekeeping, recurring sweep)
  config/                        environment (validated at start-up; unsafe combinations refused)
  platform/                      suite SSO, sessions, organisations, seats, permissions, signing, security events
  database/                      Prisma clients, per-organisation pools, transactions, migration runner
  events/                        transactional outbox, event bus, dispatcher
  common/                        errors, HTTP endpoint helper, money, pagination, idempotency, validation
  modules/<module>/              one folder per business module; other modules use only its index.ts
    routes · controllers · services · repositories · validators · dto · domain · events
  routes/index.ts                registers the business modules under /api/v1
prisma/control                   control database (organisations, users, sessions) — schema and migrations
prisma/tenant                    organisation database — schema split per module, migrations
tests/unit · tests/integration · tests/cross-module
docs/                            API, audit, decisions, security
```

Modules today: settings (M16), accounting and ledger — including budgets and Budget vs Actuals (M05), GST
(M08), customers (M01), vendors (M02), items (M07, inventory tracking blocked), sales — estimates, sales
orders, delivery challans, invoices, recurring invoices, payments, credit notes (M03), purchases — purchase
orders, bills, recurring bills, purchase returns, payments, vendor credits (M04), expenses (M10), banking —
accounts, transfers, statements, reconciliation (M06), employees and **manual** payroll (M11; no PF, ESI,
professional tax or TDS is calculated, B-03), projects and timesheets (M12), reports (M09), documents —
attachments (M16), security and audit (M14). See the matrix for what each still lacks.

## Running it locally

Requirements: Node 24, PostgreSQL 16+ (18 used in development), Redis 7 (or a compatible server).

```bash
cd backend
npm install                 # also generates the Prisma clients
cp .env.example .env        # then fill in values; see below
npm run migrate -- up       # control database, then every organisation database
npm run dev                 # API on HOST:PORT
npm run dev:worker          # outbox delivery and background jobs, incl. the recurring invoice/bill sweep (separate process)
```

Or start everything at once from the repository root with `npm run dev`: database and Redis if they are
stopped, then this API, the worker and the web app, each waited for (see `../README.md`).

Configuration lives only in environment files on the machine (never in the repository). The variables
are documented in `.env.example` and validated by `src/config/env.ts`, which refuses to start with an
unsafe combination — for example `AUTH_MODE=dev` with `NODE_ENV=production`, or on a non-loopback host.

- `AUTH_MODE=sso` (default) is the only mode for any shared or production environment.
  `AUTH_MODE=dev` enables a development sign-in for local work and tests only.
- `DATA_ENCRYPTION_KEY` encrypts bank account numbers, including employees' salary account numbers
  (`k1:<32 bytes, base64>`); rotate by moving the old key to `DATA_ENCRYPTION_PREVIOUS_KEYS`.
- `PROTECTED_ORG_IDS` (the company organisations, 15 and 2) can never be used by tests or test tooling.
- `TEST_PAYMENTS_BLOCKED_ORGS`: no real payment gateway is connected; payments are recorded, not collected.
- `DATA_DIR` holds one folder per organisation (`orgs/<id>/`, attachments inside); it is deleted with the
  organisation and must be on the backed-up volume (`/var/data/correm-books/` in production, owned 1000:1000).
- `ATTACHMENT_MAX_BYTES` (default 10 MB) caps one uploaded file; at most 10 files per record.

## Checks

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run test:integration    # needs PostgreSQL and Redis from .env.test; uses organisations 9001/9002 only
npm run migrate -- verify   # schema.prisma matches the migrations
npm run docs:api            # regenerate openapi.json and the route register after route changes
npm run check               # all of the above, then the build
```

Integration tests create and drop their own databases (prefix from `.env.test`) and refuse to run against
a database that is not a test database. Run one integration run at a time.

## Database changes

Only through migration files (`npm run migrate -- new <name> --target tenant|control`, generated against a
shadow database). Migrations are additive; anything destructive needs the owner's written approval marker
and is refused otherwise. Every migration has a `down.sql`. Hand-written integrity rules (CHECK constraints,
guard triggers such as append-only journals and the lock date) are appended to the generated SQL.

The tenant migrations of 2026-12-18 (`20261218054824_operations_and_recurring`,
`20261218060902_budget_half_yearly`) only add tables, enums, an enum value and constraints. They are applied
to the test organisations 9001/9002 only; applying them in production waits for the owner (DECISION_LOG D-52).

## Things this backend deliberately does not do

It does not file GST returns, generate IRNs or e-way bills (delivery challans carry none), connect to banks,
calculate statutory payroll, send e-mail or take payments. Payroll runs are **manual**: the user types every
earning and deduction, the backend adds them up and posts them, and it calculates no PF, ESI, professional
tax or TDS on salary, files nothing and never presents a run as compliant (D-50, B-03). Those things need
external providers, verified rules and the owner's decisions (DECISION_LOG B-03…B-06), and the API never
reports them as done.
