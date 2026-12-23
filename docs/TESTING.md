# CORREM BOOKS — Testing strategy and coverage

> Last verified 2026-12-23. Detailed backend strategy: `backend/docs/testing/TEST_STRATEGY.md`. Frontend results
> history: `frontend/docs/FRONTEND_TEST_REPORT.md`. Which tests cover each module: section 15 of each
> [module document](modules/).

## 1. Principles

- A feature is done when a test proves the **business result** through the public API: ledger lines, balances,
  statuses, events and refusals. A route or model merely existing proves nothing.
- Backend tests run against **real PostgreSQL databases** (a control database plus one per organisation), never a
  mocked database. Money is compared as exact strings (`'10148.00'`).
- Only the dedicated test organisations **9001 and 9002** are used. `assertTestDatabase` refuses any database that
  does not look like a test database, and `PROTECTED_ORG_IDS` (15 and 2, the company's own) are refused everywhere.
- A failing test is fixed or reported. It is never skipped or rewritten just to pass. When an expectation was wrong
  rather than the code, the reason goes in the commit.

## 2. Test layers

```mermaid
flowchart LR
  U[Backend unit: 25 files, pure rules] --> I[Backend integration: 12 files, one area through HTTP]
  I --> X[Backend cross-module: 20 files, business workflows]
  FU[Frontend unit and component: 22 files] --> E[Browser end-to-end: 34 Playwright specs, desktop and mobile]
  X --> E
```

| Layer | Folder | Tool | Covers | Database |
|---|---|---|---|---|
| Backend unit | `backend/tests/unit` (25) | Vitest | money and rounding, GST maths and GSTIN, posting construction, statement CSV parsing, file-type sniffing, permission matrix, signing, config rules, migration loader, recurrence, challans, recurring bills, purchase returns, budgets, payroll maths and statutory rules, project billing, stock FIFO, GST returns, report rules | none |
| Backend integration | `backend/tests/integration` (12) | Vitest + supertest | SSO and sessions, CSRF, CORS and headers, rate limits, access control, tenant isolation, idempotency, outbox, accounting engine, master data, organisation lifecycle, database guards and migration round-trip, OpenAPI drift | real |
| Backend cross-module | `backend/tests/cross-module` (20) | Vitest + supertest | order to cash, procure to pay, credits, expenses, banking, orders, attachments, delivery challans, recurring invoices and bills, recurring sweep, purchase returns, budgets, employees and payroll, payroll statutory, projects and timesheets, GST returns, stock and warehouses, combined operations, deleting a party still in use | real |
| Frontend unit / component | `frontend/src/**/__tests__` (22) | Vitest + Testing Library + MSW | money, tax preview, dates and permissions, CSV, route errors, table search, server-error mapping, party form, document lists, payments, budgets grid, payroll model, run form and settings, project form, time maths, recurring and return models, delivery challans, colour-contrast of the theme tokens (56 checks) | none |
| Browser end-to-end | `frontend/e2e` (34 specs + `auth.setup.ts`) | Playwright (Chrome) + axe-core | every module's main flows against the real backend and dev server; accessibility in light and dark; keyboard; layout; mobile (Pixel 7); roles; sessions; route errors; unavailable features | real (dev mode) |

### What each workflow test checks

1. The happy path with exact amounts and the resulting journal lines.
2. Each business-rule refusal, by status and rule code (for example `422 order_quantity_exceeded`).
3. State-machine refusals (`409 INVALID_STATE_TRANSITION`) and optimistic concurrency (`409 CONCURRENT_UPDATE`).
4. Reversal paths (void, delete draft, undo) restore the earlier state, including dependent documents.
5. Permissions: staff and viewer get 403. Isolation: the other organisation gets 404.
6. Outbox events in order, where a consumer depends on them.
7. Concurrency where something is consumed or made once: simultaneous requests give one result, never two.

### Drift checks

- `foundation.test.ts` compares the served OpenAPI document with `backend/docs/api/openapi.json`, and checks that
  every route declares a permission. Run `npm run docs:api` after route changes.
- `database.test.ts` checks that the migrations reproduce `schema.prisma` exactly and that every migration can be
  undone and re-applied. It also checks that an edited migration or a database ahead of the code stops the run,
  and that production migrations wait for `--approve`.
- `backend/docs/audit/COMPLETE_API_ROUTE_REGISTER.md` (generated) lists all **330** routes. **315** are called by at
  least one backend test.

## 3. Running the tests

```bash
# backend
cd backend
npm run test:unit          # seconds, no database
npm run test:integration   # needs PostgreSQL and Redis from .env.test; creates and drops test databases
npm test                   # both
npm run check              # generate, typecheck, lint, verify migrations, all tests, build

# frontend
cd frontend
npm test                   # unit and component
npm run test:e2e           # needs the app running: E2E_BASE_URL=http://localhost:5180 npm run test:e2e
npx playwright test --project=setup   # refresh the stored sign-ins (sessions expire after 30 idle minutes)
```

- Run **one backend integration run at a time** against a cluster; each file resets the test databases.
- Do not change Prisma schema files or add migrations during a run, because the drift test reads the schema live.
- Browser tests sign in once per role (admin, accountant, staff and viewer of 9001, plus admin of 9002) and keep the
  sessions in the git-ignored `frontend/e2e/.auth/`.
- On Windows, run frontend `npm test` from a path with an upper-case drive letter (`C:\…`).
- The full Playwright suite runs serially (`workers: 1`) and takes more than an hour on the development machine.

## 4. Latest recorded results

| Suite | Result | When |
|---|---|---|
| Backend (unit + integration + cross-module) | 57 of 57 files passed | 2026-12-21 (commit `8e8a230`); only the backend Dockerfile changed since |
| Frontend lint, typecheck, build | clean | 2026-12-23 (commit `c837457`) |
| Frontend unit and component | 22 files, 215 tests passed | 2026-12-23 |
| Browser tests touched by the UI pass (accessibility, layout, settings, session, contacts, reports, recurring invoices, roles) | all passed after fixes | 2026-12-23 |
| Browser test `payroll-statutory.spec.ts` | **fails at the approval step**: known database rule issue, see [TROUBLESHOOTING.md](TROUBLESHOOTING.md#payroll-approval-fails-with-a-value-is-outside-what-this-record-allows) | 2026-12-23 |
| Full browser suite | **not re-run** after the 2026-12-23 UI pass | — |

## 5. Known gaps

- 15 routes have no backend test call (see the route register).
- No load or soak tests, and no tests against the live Correm Suite (decision log B-01, B-02).
- The Docker images and compose files have not been built or run (no Docker on the development machine).
