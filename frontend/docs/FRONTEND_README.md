# CORREM BOOKS — frontend

The browser application for CORREM BOOKS, the accounting app inside Correm Suite. It looks like Correm
HRMS and follows Zoho Books' workflows. It talks only to the CORREM BOOKS backend in `../backend`.

Status on 2026-12-18: built and tested against the local backend in development mode. Seven features that
were "Not available yet" were built that day: recurring invoices, delivery challans, recurring bills,
purchase returns, budgets, employees with manual payroll, and projects with timesheets. **Not deployed.** The work
up to 13:20 that day is in commit `da35d13` on `main`; later changes are not committed yet. Pushing to the
repository and going live both need the owner's approval.

## What it does

| Area | Pages |
|---|---|
| Contacts | Customers, vendors: list, create/edit, details with transactions, statement, contacts, addresses, attachments, history, CSV import/export |
| Sales | Estimates, sales orders, delivery challans (convert to a draft invoice), invoices, recurring invoices, payments received, credit notes |
| Purchases | Purchase orders, bills, recurring bills, purchase returns (credited through a vendor credit), payments made, vendor credits |
| Accounting | Chart of accounts, journals (manual and system), general ledger, trial balance, ledger check, budgets with Budget vs Actuals |
| Banking | Bank accounts, statement import, match/categorise/exclude, reconciliation, transfers |
| Inventory | Items (goods and services); stock and warehouses: opening stock, stock by warehouse, inventory adjustments, transfer orders, stock reports (FIFO, never below zero) |
| Expenses | Expenses with submit → approve → reimburse, receipts |
| GST | GST summary, tax rates, GSTIN check (structural); GSTR-1 and GSTR-3B prepared from the books (filed by the user on the GST portal, then recorded with "Mark as filed"); e-invoice JSON and a manually recorded IRN |
| Reports | Profit and loss, balance sheet, cash flow, trial balance, general ledger, ageing, balances, sales/purchases by party, GST summary, CSV export |
| Employees & payroll | Employees; manual payroll runs (approve posts the journal, record payment, void reverses it), pay statements and payroll summary. Amounts are entered by hand: no PF, ESI, professional tax or TDS is calculated, and payroll is never presented as compliant. Admins and accountants only |
| Projects | Projects with tasks and staff, timesheets (list, weekly view, timer), invoicing unbilled time or a fixed cost to a draft invoice, with a choice of how time is shown on the invoice |
| Security, settings | My permissions and sessions, audit log; organisation profile, numbering, payment terms, lock date, my preferences |
| Not available yet | GST portal filing, IRN generation and e-way bills (no government connection), recurring journals, approvals beyond expenses, connectors. Each has an honest page or is simply not offered; see `FRONTEND_BACKEND_API_GAPS.md` |

## Stack

React 19, TypeScript (strict), Vite 8, Tailwind CSS 4, Radix UI primitives (shadcn-style components in
`src/components/ui`), Lucide icons, React Router 8, TanStack Query 5 and Table 8, React Hook Form + Zod,
decimal.js for money, date-fns, Recharts, cmdk (command palette), Sonner (toasts), openapi-fetch.
Tests: Vitest + Testing Library + MSW, Playwright + axe-core.

## Run it locally

Prerequisites: Node 22.12 or later, the backend running locally (see `../backend`), Chrome for the browser tests.

```bash
cd frontend
npm ci
cp .env.example .env.local      # optional; only VITE_ values reach the browser
npm run dev                     # http://localhost:5173, proxies /api to BACKEND_URL
```

Easier: `npm run dev` in the repository root starts the database and Redis if needed, the backend, its
worker and this app together (on port 5180), waits for each and checks they can reach each other. See
`../README.md`.

To run this app on its own when port 5173 is taken: `npx vite --port 5180 --strictPort`, and start the
backend with `APP_BASE_URL=http://localhost:5180` so its redirects come back to the right address.

Signing in: in production the session comes from Correm Suite single sign-on; the app has **no login,
password or sign-up screen of its own**. When the backend runs with `AUTH_MODE=dev`, `/dev/sign-in` offers
fixture users for the **test organisations 9001 and 9002 only**; in any other mode the backend refuses the
fixture endpoints and the page offers only "Continue with Correm Suite". The sign-in pages (since
2026-12-18) have a split layout like the Correm HRMS sign-in: a dark brand panel on the left, the form or
message on the right, and a light/dark switch.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server with the `/api` proxy |
| `npm run build` | Type-check, then production build into `dist/` |
| `npm run typecheck` | `tsc` for app, test and tooling configs |
| `npm run lint` | ESLint (type-aware); bans `parseFloat`/`toFixed` on money, `dangerouslySetInnerHTML`, `href="#"` |
| `npm test` | Vitest unit and component tests |
| `npm run test:e2e` | Playwright against a running backend and dev server (`E2E_BASE_URL`, default `http://localhost:5173`) |
| `npm run api:types` | Regenerate `src/api/schema.d.ts` from `../backend/docs/api/openapi.json` |

On Windows, run `npm test` from a path with an upper-case drive letter (`C:\…`). From `c:\…` Vitest loads
itself twice and every file fails with "Vitest failed to find the runner". Browser tests sign in once per
role (`e2e/auth.setup.ts`) and keep the sessions in the git-ignored `e2e/.auth/`; they use test
organisations 9001 and 9002 only.

## How it is put together

```text
src/
  api/          typed client (openapi-fetch), error mapping, 401 → suite sign-in redirect, generated schema
  app/          providers (query, session, theme, preferences), router and its error page, route guards, navigation, system pages
  components/   ui/ primitives · layout/ shell · data-display/ · forms/ · feedback/ · common/ (lines, journal, attachments, audit)
                party/ (customers and vendors) · trade/ (all sales and purchase documents and payments)
  layouts/      AppLayout (sidebar, header, skip link), AuthLayout
  modules/<m>/  pages and routes.tsx per module; sales and purchases are configurations of components/trade
  styles/       tokens.css, themes.css (dark), globals.css, utilities.css
  utils/        money (decimal.js), tax-preview, dates (IST, Indian FY), permissions, csv, ids
```

Rules every page follows are in `FRONTEND_CONVENTIONS.md`. In short:

- **The backend is the source of truth.** Amounts are decimal strings from the API. Form totals are a
  labelled preview, calculated with decimal.js using the same rules as the backend, and are replaced by the
  backend's figures once saved.
- **Security.** The session is the backend's `__Host-` HttpOnly cookie; no token or secret is stored in the
  browser. Only UI state is kept there: the theme, the sidebar state, hidden table columns, a running
  timesheet timer's start time (`cb.timer.<userId>`) and a `sessionStorage` flag that limits automatic
  reloads. Every mutation sends `X-App-Request: 1`. A 401 sends the browser to the suite sign-in, and a user
  without a seat to "No access". Pages and actions are hidden by permission, and the backend checks again.
- **Money-moving requests** (payments, refunds, transfers, categorisation) send an `Idempotency-Key`,
  reuse it if the user retries after a failure, and are **never retried automatically**.
- **Nothing is faked.** A missing capability shows "Not available yet" and is listed in the gap register.
  Filing, IRN and e-way bills are never shown as successful. Payroll is manual and never presented as
  statutorily compliant.
- **A page that cannot open** (its code could not load, for example after a new version was deployed)
  reloads once, then says "This page could not be opened" and offers Reload page and Go to dashboard; the
  header and sidebar keep working. The router's developer error screen is never shown.

## Documents

| Document | Content |
|---|---|
| `FRONTEND_IMPLEMENTATION_PLAN.md` | Ground rules, architecture, phases |
| `REFERENCE_UI_AUDIT.md` | What was inspected in HRMS and Zoho, and the limits of that inspection |
| `FRONTEND_DESIGN_SYSTEM.md` | Tokens, themes, components, page patterns |
| `FRONTEND_CONVENTIONS.md` | Rules for module code |
| `FRONTEND_MODULE_ROUTE_MATRIX.md` | Every route, its permission and its state |
| `FRONTEND_MODULE_IMPLEMENTATION_MATRIX.md` | What each module does, how it was verified, what is missing |
| `FRONTEND_API_INTEGRATION_MATRIX.md` | Which backend endpoints each module calls |
| `FRONTEND_BACKEND_API_GAPS.md` | Everything the backend does not offer yet, and what the UI does instead |
| `FRONTEND_ACCESSIBILITY_REPORT.md` | WCAG 2.2 AA work and results |
| `FRONTEND_TEST_REPORT.md` | Test suites and their latest results |
| `FRONTEND_KNOWN_LIMITATIONS.md` | Open issues and owner decisions |

## Deployment

Serve `dist/` and the backend under **one origin** (the gateway routes `/api` to the backend), so the
`__Host-` cookie and the same-origin rule work unchanged. `dist/` holds no secrets. Nothing is to be
deployed without the owner's approval.
