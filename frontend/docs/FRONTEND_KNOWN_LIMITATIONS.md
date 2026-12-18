# Frontend known limitations

Date: 2026-12-17. Everything here is known and documented; none of it is hidden behind a working-looking
button. Backend gaps are listed in full in `FRONTEND_BACKEND_API_GAPS.md` (G-01 to G-41).

## Release status

- **Not deployed.** The work up to 2026-12-18 13:20 is in commit `da35d13` on `main`; changes made
  after that are not committed yet. Going live and pushing to the repository both need the owner's
  approval. The suite rules ask for the company GitHub account `corremcode-byte` and branch-based work;
  see B-09 in `backend/docs/decisions/DECISION_LOG.md`.
- **Only tested with the development sign-in.** All browser tests use `AUTH_MODE=dev` fixture users in the
  test organisations 9001 and 9002. The production Correm Suite single sign-on round trip (suite →
  `/api/auth/sso/callback` → app) has not been exercised, because no suite environment was available. The
  sign-out test stubs the suite's sign-out page.
- **Tested in Chrome only** (desktop 1440×900 and a Pixel 7 emulation). Firefox, Safari and Edge were not
  tested.

## Owner decisions that affect the frontend

| Item | Effect today | Decision needed |
|---|---|---|
| G-19 | Voiding an invoice or bill with an applied credit is allowed by the backend; the UI hides Void in that case | Should the backend refuse it, as it does for payments? |
| G-22 | Staff cannot list accounts or tax rates, so they cannot complete an expense (confirmed by browser test) and the GST column is limited for them | Grant read access, or add role-neutral lookup endpoints |
| G-34 | Neither test organisation is GST-registered or has a business state, so GST amounts on **saved** documents could not be checked in the browser (the preview is unit-tested against the backend's own vectors) | Make test organisation 9001 GST-registered with a state (test data only) |
| G-38 | Viewers cannot read the organisation profile: no business name on printed documents, April financial year assumed | Give viewers read access to the profile, or add a small profile endpoint |
| G-42 | Sign-in is limited to 30 requests per minute per IP address (about 10 sign-ins); offices sharing one address may hit it. A limited person now sees a clear "wait a minute" page | Set `RATE_LIMIT_AUTH_PER_MINUTE` for production |
| D-26 | Anyone with `expenses:approve` can approve their own expense | Segregation of duties, if wanted |
| D-33 | Staff have no banking access | Confirm |
| B-03 – B-07 | Payroll, GST filing/IRN/e-way bill, e-mail/PDF/storage/payment providers, bank feeds, inventory costing: all shown as "Not available yet", never simulated | Provider and compliance decisions |

## Functional limits

- **Not available yet** (honest pages, no dead buttons): stock and warehouses, GST returns, IRN and e-way
  bills, recurring journals, approval policies beyond expenses, connectors, API keys, webhooks,
  notifications, user and role management (stays in Correm Suite). Recurring invoices and bills, delivery
  challans, purchase returns, budgets, employees and payroll, projects and timesheets were built on
  2026-12-18.
- **Payroll is manual** (backend D-50, B-03): amounts are entered by hand; PF, ESI, professional tax and
  TDS are not calculated and nothing is filed. Pay statements and the payroll summary say so on the page
  and in print. Employees and payroll are visible to admins and accountants only (D-49).
- **Delivery challans have no attachments** (the attachment entity list has no challan type) and generate
  no e-way bill (B-04).
- **Recurring documents** are created by the worker every 15 minutes; a generated bill carries a stand-in
  number `<profile>/<YYYYMMDD>` until the vendor's own number is entered (D-45).
- **Projects:** the project's "Invoiced" figure keeps the pre-tax amount of the draft as it was created;
  editing that draft in Sales later does not update it (voiding or deleting it does). Time on fixed-cost
  projects is tracked but never invoiced.
- **Printing** uses the browser's print dialog on a print-styled page; there is no server PDF and no
  e-mail sending (G-05).
- **Single currency:** amounts are in the organisation's base currency (G-35).
- **Payments cannot be edited or deleted**, only applied and voided (G-33).
- **Journals have no idempotency key** (G-23). After a network failure the form tells the user to check
  the journal list before posting again; it never retries on its own.

## Verification limits

- Every module has automated browser tests of its main workflows (134 tests, see
  `FRONTEND_TEST_REPORT.md`), including role limits for admin, accountant, staff and viewer. They run in
  Chrome only (desktop and Pixel 7 emulation); other browsers were not tested.
- GST amounts on saved documents are not browser-tested, because no test organisation is GST-registered
  (G-34).
- Features the UI does not offer (by design or because the backend has no endpoint): CSV import/export
  for items; bulk actions and duplicate merging on lists; PDF/Excel export, comparison periods and
  scheduling for reports; PDF or e-mail for statements; more than 5 results per record type in Ctrl+K search.
- A refused CSV import does not name the row, because the backend's error carries no row number.
- Accessibility limits (no screen-reader pass, no 400 % zoom check) are in `FRONTEND_ACCESSIBILITY_REPORT.md`.

## Test data

Each browser test run adds records to test organisation 9001 (customers, vendors, invoices, bills and
payments named "E2E …"). Approved documents can only be voided, not deleted, so they accumulate. Earlier
build checks also left items "Laptop stand …", expenses EXP-000001 to EXP-000009, vendor "Metro Stationers
(test)", inactive tax rates "Scratch GST …" and bank accounts "E2E Bank …" in 9001. Reset the test
organisation from time to time (test data only; company organisations are never used).

Because the purchase test pays its bills from the first cash or bank account, "Petty Cash" in 9001 now has
a credit (overdrawn) balance. The backend allows a payment larger than an account's balance and the form
does not warn about it; whether it should is an owner decision.

## Technical notes

- The browser stores only UI state in `localStorage`: the theme choice (to avoid a flash before the
  account preference loads), the sidebar state, which table columns are hidden
  (`cb-table-<table>-hidden`) and, while a timesheet timer runs, its start time
  (`cb.timer.<user id>`). `sessionStorage` holds one flag that stops a page from reloading itself more
  than once. No token, session or business data is stored in the browser.
- **Page code that cannot load** (a new version was deployed while a tab was open, or the connection
  dropped) reloads the page once to fetch the current version; if that does not help, the page says so
  and offers Reload, while the header and sidebar keep working. The router never shows its developer
  error screen.
- First load downloads about 273 kB of gzip-compressed JavaScript (React, data, UI and app chunks); charts
  (about 120 kB compressed) load only with the dashboard.
- The development server proxies `/api` to the backend. In production both must be served from one
  origin, or the `__Host-` cookie and the same-origin check will refuse requests.
