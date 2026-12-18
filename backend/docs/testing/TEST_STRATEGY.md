# Test strategy

## Principles

- A feature is done when a test proves the **business result** through the public API: ledger lines,
  balances, statuses, events, refusals. A route, model or service existing proves nothing.
- Tests run against real PostgreSQL databases (a control database plus one per organisation), never mocks of
  the database. Money is compared as exact strings (`'10148.00'`).
- Only the dedicated test organisations **9001** and **9002** are used. `assertTestDatabase` refuses any
  database that does not look like a test database, and `PROTECTED_ORG_IDS` (15 and 2) are refused
  everywhere.
- A failing test is fixed or reported. It is never skipped or rewritten to pass. When a test's expectation
  was wrong (not the code), the change and the reason are written in the commit or audit.

## Layers

| Layer | Folder | What it covers | Database |
|---|---|---|---|
| Unit | `tests/unit` | Pure rules: money and rounding, GST maths and identifiers, posting construction, statement parsing, file-type detection, permissions matrix, signing, config validation, migration loader; recurrence schedules (month-end anchoring), challan and recurring-invoice rules, recurring-bill numbering, purchase-return quantities, budget periods, payroll sums, project time billing (hours rounding, line layouts, daily cap, budget usage) | none |
| Integration | `tests/integration` | One area through HTTP: SSO and sessions, CSRF/CORS/headers, rate limits, access control, tenant isolation, idempotency, outbox, accounting engine, master data, organisation lifecycle, database guards, OpenAPI drift | real |
| Cross-module | `tests/cross-module` | Business workflows across modules: order to cash, procure to pay, credits, expenses, banking, orders (estimate → order → invoices, PO → bills), attachments; delivery challans → invoice, recurring invoices and bills, the recurring sweep job, purchase returns → vendor credit, budgets vs ledger actuals, employees and manual payroll postings, projects and timesheets → invoice, the 2026-12-18 modules together (`operations-cross-module`), customer / vendor deletion while referred to (`party-in-use`) | real |

## What every workflow test checks

1. The happy path with exact amounts and the resulting journal lines.
2. Each business rule refusal, by status and rule code (`422 order_quantity_exceeded`, …).
3. State-machine refusals (`409 INVALID_STATE_TRANSITION`) and optimistic concurrency (`409 CONCURRENT_UPDATE`).
4. Reversal paths (void, delete draft, undo) restore the previous state, including dependent documents
   (an order reopens when its invoice is voided).
5. Permissions: staff and viewer refusals (403). Isolation: the other organisation gets 404.
6. Events: the outbox records the expected events in order, where a consumer depends on them.
7. Concurrency where something is consumed or made once: simultaneous requests (recurring generation, project
   invoicing, purchase returns of one bill line, payroll approval, time on one employee's day) produce one
   result, never two.

## Scheduled work

The recurring sweep is tested through its entry points rather than by waiting for the worker:
`recurringInvoiceService.generateAllDue` / `recurringBillService.generateAllDue` with `SYSTEM_ACTOR`
(`recurring-invoices`, `recurring-bills`), and `runRecurringSweep(deps, now)` with a clock moved forward
(`recurring-sweep`), which also checks that an organisation whose database cannot be reached is skipped and
the others still run.

## Payroll

The payroll tests assert that the server only adds up the figures typed in and posts them. No test, and no
code, calculates PF, ESI, professional tax or TDS; payroll must not be described as statutorily compliant
(B-03).

## Running

```bash
npm run test:unit          # seconds, no database
npm run test:integration   # needs PostgreSQL and Redis from .env (test databases are created and dropped)
npm test                   # both
```

Integration files run one at a time (each resets the test databases). Never run two integration runs at once
against the same cluster. Do not change Prisma schema files or add migrations during a run: the drift test
reads the schema live.

## Drift checks inside the suite

- `foundation.test.ts` compares the served OpenAPI document with `docs/api/openapi.json`. Run
  `npm run docs:api` after changing routes.
- `database.test.ts` checks that the migrations reproduce `schema.prisma` exactly, that every migration can be
  undone and re-applied with its `down.sql`, that an edited applied migration or a database ahead of the
  code stops the run, and that production migrations wait for the owner's approval (`--approve`).
  The hand-written triggers and CHECK constraints are exercised by the workflow tests that hit them.
- `docs/audit/COMPLETE_API_ROUTE_REGISTER.md` (generated) lists every route and whether a test calls it.

## Known gaps

Routes not yet called by any test are marked in the route register. Load and soak testing, and tests against
the live Correm Suite (B-01, B-02), are not part of this suite.
