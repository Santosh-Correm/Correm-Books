# Backend acceptance report

Date: 2026-12-17 · Scope: `backend/` only (no frontend work) · Organisations used for testing: 9001, 9002.

## Decision

**Not accepted as complete.** All implemented features pass their tests, and no critical financial,
security, tenant-isolation or cross-module test fails. Required modules are still missing or partial:
M11 Payroll and M12 Projects are not implemented, M13 Automation and M15 Integrations are incomplete,
and several modules lack secondary features. See
[BACKEND_COMPLETENESS_AUDIT.md](BACKEND_COMPLETENESS_AUDIT.md). The backend can be used for the verified
flows below. It must not be described as feature-complete.

## Evidence

| Check | Result |
|---|---|
| Unit + integration + cross-module tests (`npx vitest run`) | **34 files, 386 tests: all pass** (17 Dec 2026, after the review fixes below) (unit 15 files; integration and cross-module 19 files against real PostgreSQL) |
| Type check / build (`npm run build`) | Pass |
| Lint (`npm run lint`) | Pass, no warnings |
| Migrations (`npm run migrate -- verify`) | Control 1, tenant 7: migrations reproduce `schema.prisma` exactly; all have `down.sql` |
| OpenAPI drift | Served document equals `docs/api/openapi.json` |
| Route coverage | 197 routes; 181 called by tests (see the route register for the rest) |
| Business rules documented | Every `businessRule(...)` code in the services is listed in the API specification |
| Events documented | 55 event types in the catalogue, generated from code |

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
| Migrations: one folder, additive, down files, deploy waits for owner approval | Met |
| Sensitive fields encrypted (bank account numbers); no secrets in code or logs | Met |
| No fabricated GST filing / IRN / e-way bill; no claimed bank connectivity; no real payment gateway | Met (none of these is implemented or simulated) |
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
| B-03 | Payroll statutory rules (PF, ESI, PT by state, TDS) to implement M11 |
| B-04 / B-05 / B-06 | GSP provider for e-invoice / e-way bill / returns; e-mail, PDF, payment (test mode) providers; bank-feed provider |
| B-07 | Inventory costing method (FIFO or weighted average) |
| B-09 | Repository account and branch policy |
