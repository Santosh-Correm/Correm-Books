# Backend acceptance report

Date: 2026-12-17 · Scope: `backend/` only (no frontend work) · Organisations used for testing: 9001, 9002.

## Decision

**Not accepted as complete.** All implemented features pass their tests, and no critical financial,
security, tenant-isolation or cross-module test fails. Required modules are still missing or partial:
M11 payroll is **manual only** (no PF, ESI, professional tax or TDS; never presented as compliant, B-03),
M12 projects lack project expenses and timesheet approval, M13 Automation and M15 Integrations are
incomplete, and several modules lack secondary features. See
[BACKEND_COMPLETENESS_AUDIT.md](BACKEND_COMPLETENESS_AUDIT.md). The backend can be used for the verified
flows below. It must not be described as feature-complete.

**Update 2026-12-18.** Seven features were added end to end: recurring invoices, delivery challans,
recurring bills, purchase returns, budgets with Budget vs Actuals, employees with manual payroll (M11) and
projects with timesheets (M12) — DECISION_LOG D-44 … D-52. They add two tenant migrations
(`20261218054824_operations_and_recurring`, `20261218060902_budget_half_yearly`; add-only, each with a
`down.sql`), applied to the test organisations 9001/9002 only, and the worker job `recurring.sweep`. Nothing
is deployed; the production migration and deploy wait for the owner.

## Evidence

| Check | Result |
|---|---|
| Unit + integration + cross-module tests (`npx vitest run`) | **51 files, 601 tests: all pass** (18 Dec 2026, one run, 18 min) (unit 22 files, 239 tests; integration and cross-module 29 files, 362 tests, against real PostgreSQL) |
| Type check / build (`npm run build`) | Pass (18 Dec 2026) |
| Lint (`npm run lint`) | Pass, no warnings (18 Dec 2026) |
| Migrations (`npm run migrate -- verify`) | Control 1, tenant 9: migrations reproduce `schema.prisma` exactly; all have `down.sql` (18 Dec 2026) |
| OpenAPI drift | Served document equals `docs/api/openapi.json` (checked by `tests/integration/foundation.test.ts`) |
| Route coverage | 281 routes; 267 called by tests (see the route register for the rest) |
| Business rules documented | Every `businessRule(...)` code in the services is listed in the API specification |
| Events documented | 74 event types in the catalogue, generated from code |

## Verified workflows

| Workflow | Test |
|---|---|
| Order to cash: invoice → approval posting → payments (idempotent, no over-payment under concurrency) → reports reconcile | `order-to-cash` |
| Estimates → sales orders → line-linked partial invoices → automatic close and reopen; purchase orders → bills | `orders` |
| Procure to pay incl. reverse charge, vendor payments | `procure-to-pay` |
| Credit notes and vendor credits: mirror postings, applications, refunds, voids | `credits` |
| Expenses: submit, approve or reject, posting, employee reimbursement and void | `expenses` |
| Banking: accounts, transfers, CSV statements, matching and categorising, reconciliation, reversal guard | `banking` |
| Attachments: byte-type check, limits, per-organisation storage, record permissions, safe downloads, removal with the record, missing file → 404 | `attachments` |
| Security: SSO, session cookie, CSRF, CORS, seats, roles, tenant isolation, rate limits, signed suite calls, organisation export and deletion (410) | `sso`, `session`, `access-control`, `tenant-isolation`, `foundation`, `rate-limit`, `suite-lifecycle` |
| Ledger engine: balanced, append-only, lock date, idempotent postings, reversals | `accounting`, `database` |
| Outbox: same-transaction events, retries, dead letters, once-per-consumer handling | `outbox` |
| Delivery challans: non-posting lifecycle, one draft invoice, freed when the invoice is voided | `delivery-challans` |
| Recurring invoices and bills: once per occurrence (also concurrently), automatic approval with permission check, failures recorded, stop / resume / expiry; worker sweep as the system actor | `recurring-invoices`, `recurring-bills`, `recurring-sweep` |
| Purchase returns: quantities limited by the bill (concurrency-safe), draft vendor credit, credited while it is not void | `purchase-returns` |
| Budgets: periods, validation, Budget vs Actuals from posted ledger lines, prefill from last year | `budgets` |
| Employees and manual payroll: encrypted salary account, approve / pay / void postings once each, overlap and lock-date refusals, admin and accountant only | `employees-payroll` |
| Projects and timesheets: billing methods, 24-hour daily cap, one draft invoice per call, billed time freed by void or delete, concurrency | `projects-timesheets` |
| The new modules together against the ledger; customer / vendor deletion refused while referred to | `operations-cross-module`, `party-in-use` |

## Independent review (17 Dec 2026)

A separate read-only review of the order and attachment work found six defects. All are fixed and covered by
tests (details in [BACKEND_COMPLETENESS_AUDIT.md](BACKEND_COMPLETENESS_AUDIT.md#defects-found-and-fixed-during-the-audit)):
order status re-evaluated without a lock; a file handle left open by a cancelled download; a 500 for a
missing file; attachments left behind when their record was deleted (D-41); staff able to remove files
(D-40); a fixed discount that could be over-applied by a paisa across partial invoices (D-42). One further
suggestion (a zero quantity) turned out to be already handled (`line_invalid`) and was not changed.

## Compliance with the suite rules

| Rule | State |
|---|---|
| No login screen, suite SSO only, `__Host-` HttpOnly Secure cookie, no tokens in browser storage | Met (dev sign-in is refused in production and on non-loopback hosts) |
| Unknown user 401; no seat → No-access; backend-enforced permissions; CSRF; signed app calls | Met (live-suite contracts B-01/B-02 still to be confirmed) |
| Other organisation's id → 404; deleted organisation → 410 and data gone | Met |
| Uploads: per-organisation folder, type from bytes, random name, size limit, served only after login | Met |
| Migrations: one folder, additive, down files, deploy waits for owner approval | Met (the 2026-12-18 migrations are applied to test organisations 9001/9002 only) |
| Sensitive fields encrypted (bank account numbers, including employees' salary accounts); no secrets in code or logs | Met (employee CSV export carries no PAN or bank numbers) |
| No fabricated GST filing / IRN / e-way bill; no claimed bank connectivity; no real payment gateway | Met (none of these is implemented or simulated; delivery challans generate no e-way bill) |
| Payroll never presented as statutorily compliant | Met (manual only: no PF, ESI, professional tax or TDS calculated, nothing filed — D-50, B-03) |
| Money never in floating point | Met (decimal only; lint rule) |
| Organisations 15 and 2 never used in tests | Met (guarded in config and test harness) |
| Containers: non-root, limits, localhost-only ports, `/var/data/correm-books/` | **Not delivered**: Dockerfile, compose and `setup-env.sh` are not written yet (Docker unavailable here) |
| Company GitHub account `corremcode-byte`, branches, `main` = production-ready | **Not met (B-09)**: the existing history is on `main` of another account; owner decision needed |

## Known issues

K-01 (upstream Prisma deprecation warning, harmless), K-02 (local test cluster tuned for speed, never for
real data), K-03 (transient test-reset drop error, mitigated with a bounded retry). Details are in the
decision log.

## Owner decisions needed

| Item | Question |
|---|---|
| D-26 | Expense approval as adopted: anyone with `expenses:approve` may approve, including their own expense (no segregation of duties until M13 approval policies). Acceptable? |
| D-33 | Staff role without banking access? |
| D-45 | Generated recurring bills numbered `<profile number>/<YYYYMMDD>` until the vendor's own number is entered. Acceptable? |
| D-49 | Employees and payroll for admin and accountant only (staff and viewer 403)? |
| D-50 | Payroll as manual runs (typed figures, posted; nothing statutory calculated)? |
| D-52 | Apply the 2026-12-18 tenant migrations in production (applied to test organisations 9001/9002 only so far) |
| B-03 | Payroll statutory rules (PF, ESI, PT by state, TDS) — until supplied and verified, payroll stays manual and is never presented as compliant |
| B-04 / B-05 / B-06 | GSP provider for e-invoice / e-way bill / returns; e-mail, PDF, payment (test mode) providers; bank-feed provider |
| B-07 | Inventory costing method (FIFO or weighted average) |
| B-09 | Repository account and branch policy |
