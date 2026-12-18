# Frontend test report

Date: 2026-12-18. All results below are from runs on this date against the code as it is now. Nothing
was skipped or marked as expected-to-fail.

## Environment

- Windows Server 2022, Node 24.16, Chrome (Playwright `chrome` channel).
- Backend: `../backend` in development mode (`AUTH_MODE=dev`) on `127.0.0.1:4100`, PostgreSQL and Redis
  local; frontend: Vite dev server on `localhost:5180` proxying `/api`.
- Browser tests sign in as fixture users of **test organisations 9001 and 9002** only (the helper refuses any
  other organisation). Company organisations are never used. Each role signs in once per run
  (`e2e/auth.setup.ts`); the stored sessions in `e2e/.auth/` are git-ignored.
- On Windows, start the unit tests from a path with an upper-case drive letter (`C:\…`). Started from
  `c:\…`, Vitest loads itself twice and every file fails with "Vitest failed to find the runner"; this
  is a tooling quirk, not a test failure.

## Results

| Suite | Command | Result |
|---|---|---|
| Type check (app, tests, tooling) | `npm run typecheck` | Pass |
| Lint (type-aware, whole project) | `npm run lint` | Pass, 0 warnings |
| Unit and component tests | `npm test` | **187 / 187 pass** (21 files) |
| Production build | `npm run build` | Pass; no chunk over 500 kB |
| Browser tests (Playwright) | `npm run test:e2e` | **134 / 134 pass** in one run, no retries (131 desktop Chrome 1440×900, 2 Pixel 7, 1 sign-in setup), 18.8 min |
| Backend test suite (after the backend changes below) | `cd ../backend && npx vitest run` | **601 / 601 pass** (51 files: 239 unit, 362 integration and cross-module) |

### Unit and component tests (Vitest, jsdom, MSW)

| File | What it proves |
|---|---|
| `utils/__tests__/tax-preview.test.ts` | The form preview matches the backend's own GST vectors: CGST/SGST vs IGST, supply type, discounts, tax-inclusive prices, rounding, lines the backend would refuse |
| `utils/__tests__/money.test.ts` | Indian grouping from decimal strings, no negative zero, exact sums (no floating point), input normalisation |
| `utils/__tests__/dates-permissions.test.ts` | Dates without time-zone shift, Indian financial year, permission checks |
| `utils/__tests__/csv.test.ts` | RFC 4180 parsing, malformed input refused with line number, row limit, formula-protection quote |
| `components/party/__tests__/party-form-model.test.ts` | Customer/vendor GST rules mirror the backend (GSTIN, PAN/state match, PAN holder type, overseas = 96, opening balance date, one primary contact) |
| `components/forms/__tests__/server-errors.test.ts` | Backend field errors land on the right form fields |
| `components/forms/__tests__/list-error.test.ts` | A rule about a whole list (one primary contact, at least one line) is found wherever the form library files it |
| `components/trade/__tests__/doc-list.test.tsx` | Invoice list shows backend amounts exactly, overdue status, URL filters reach the API, no create action for a viewer |
| `components/trade/__tests__/payments.test.tsx` | Record payment: starts from the chosen invoice, lists open invoices only, **one Idempotency-Key reused on a manual retry after a 503, no automatic retry**, over-allocation refused |
| `styles/__tests__/contrast.test.ts` | 24 colour pairs × light and dark meet WCAG AA contrast (48 tests): 18 text and control pairs, the Budget vs Actuals bar colours (3:1 on surface and background) and the sign-in panel text |
| `app/router/__tests__/route-error.test.tsx` | Page-code load failures of every major browser are recognised; at most one automatic reload per address in 30 s (never a loop, none without session storage); the error page shows plain words, Reload and Dashboard, never file paths |
| `components/data-display/__tests__/table-search.test.tsx` | The list search applies after typing stops, and never cancels opening a row clicked before it settled |
| `modules/sales/recurring/__tests__/recurring-model.test.ts`, `modules/sales/__tests__/delivery-challans.test.tsx` | Repeat-every presets and custom schedules, clone, request bodies; challan list, statuses and actions |
| `modules/purchases/returns/__tests__/return-model.test.ts`, `modules/purchases/recurring/__tests__/recurring-bill-model.test.ts` | Returnable quantities, return bodies; recurring bill schedules and clone |
| `modules/accounting/__tests__/budget-grid.test.ts` | Budget grid: section order, fill all periods, period changes, 2-decimal amounts, totals as Decimal strings |
| `modules/employees/__tests__/payroll-model.test.ts`, `payroll-run-form.test.tsx` | Pay components, copy from the last run (next period, inactive employees left out), run form validation |
| `modules/projects/__tests__/time-maths.test.ts`, `project-form.test.ts` | Durations in whole minutes (h:mm, decimal, "1h 30m"), timer rounding and cap, Monday weeks, project form rules mirroring the backend |

### Browser tests (Playwright against the real backend)

| Spec | Tests |
|---|---|
| `session.spec.ts` | API answers 401 without a session; a visitor is sent to sign in and back; a user without a seat lands on "No access"; a viewer gets no create actions and is refused a create page; sign-out ends the session (cookie rejected afterwards) and hands over to the suite |
| `invoice-flow.spec.ts` | Customer → invoice (3 × 1,250.50) → approve → payment → **Paid**, journal shows Accounts Receivable and total 3,751.50; place-of-supply rule stops the save; empty form refused |
| `purchase-flow.spec.ts` | Vendor → bill (4 × 2,499.75) → approve → payment made → **Paid**, journal shows Accounts Payable and total 9,999.00; bill number required |
| `cross-module.spec.ts` | One sale across modules: invoice 10,000 → part payment 4,000 → invoice "Partially paid", customer balance and statement, customer-balances and ageing reports all show 6,000 → trial balance "Balanced" and ledger check 0 unbalanced → **void the payment** → invoice, customer and report back to 10,000, ledger still balanced |
| `accessibility.spec.ts` | axe WCAG 2.2 A/AA on 58 routes + 7 record pages, light and dark, and on the 4 signed-out pages (sign-in, no access, sign-in error, organisation deleted) in both themes: 0 violations |
| `keyboard.spec.ts` | Focus on the heading after navigation, skip link, Ctrl+K palette, unsaved-changes prompt |
| `layout.spec.ts` | Sidebar never scrolls sideways (expanded or collapsed); collapsed rail buttons are 44 × 44 px and centred; active module marked; tooltips; account menu only at the bottom of the sidebar, none in the header |
| `contacts.spec.ts` | Customer with every tab filled (GST, terms, credit limit, opening balance, both addresses, 2 contact persons) shown on its record, edited, searched, deactivated, activated; delete refused once it has an invoice or opening balance; GST rules (GSTIN required, state must match, overseas = 96); invalid PAN and two primaries explained in the right tab; CSV import (a bad file imports nothing) and export; vendor bank account stored masked; viewer and staff limits checked in the page **and** at the API (403) |
| `items.spec.ts` | Service and goods items with HSN/SAC, accounts and prices; edit, deactivate, activate; an item fills an invoice line, after which it cannot be deleted; viewer and staff limits |
| `sales-documents.spec.ts` | Estimate sent → accepted → converted; estimate declined; sales order confirmed, invoiced in part, closed, reopened, invoiced in full (closes itself); order voided with a reason; draft invoice edited and deleted; invoice approved, sent, voided; print view; credit note applied and refunded; advance payment applied later and voided; viewer sees no actions; More menu offers exactly the next steps |
| `purchase-documents.spec.ts` | Purchase order billed in part and in full; bill paid in part then in full, voiding a payment reopens it; bill voided with a reason; vendor credit applied to a bill; viewer sees no actions |
| `document-attachments.spec.ts` | A PNG and a PDF attach, download byte for byte and are removed; duplicates refused; the file type is read from the bytes (GIF or markup named `.png` refused); viewer can download but not attach |
| `accounting.spec.ts` | Chart of accounts create/rename/deactivate/delete, system accounts protected; balanced journal posts to the ledger and is reversed once; unbalanced journal refused; trial balance and ledger check; viewer read-only |
| `banking.spec.ts` | Bank accounts and balances; transfer moves both balances and its void restores them; CSV statement import, match, categorise, exclude, restore; reconcile and undo; staff have no banking (page and API) |
| `expenses.spec.ts` | Company-paid expense approved (journal posted) and voided (reversed); employee-paid expense reimbursed with a receipt; rejected expense corrected and resubmitted; GST rate refused while the organisation has no business state |
| `gst.spec.ts` | GST summary with every component and the "not a GST return" note; GSTIN checker; tax rate created, edited, deactivated |
| `reports.spec.ts` | All 12 reports run; presets, custom dates and as-of dates send the right request; CSV downloads match the screen; trial balance links to the general ledger |
| `dashboard-search.spec.ts` | Dashboard tiles show backend figures and open the right pages; Refresh reloads them; Ctrl+K finds a new customer and pages; viewer sees no create actions |
| `settings.spec.ts` | Organisation profile saved and restored; invalid values and a wrong GSTIN check character refused; a stale save is refused as a conflict; numbering; payment terms; transaction lock refuses earlier journals; preferences (theme, default report period) |
| `security.spec.ts` | My account, role and sessions; signing out another session ends it; audit log filters and entry details |
| `roles.spec.ts` | Admin, accountant, staff and viewer each see exactly the modules and actions the backend permission matrix allows, including the `employees` and `payroll` resources; staff and viewers are refused Employees and Payroll in the page and at the API (403) |
| `unavailable-and-integrations.spec.ts` | The two remaining "not available yet" areas (stock and warehouses, GST returns and e-invoicing) explain themselves with no dead links; the nine sections built on 2026-12-18 open as real pages with no "soon" tag, failed API call or console error; API reference link only when published; CSV entry points lead to real files; approval queues list real documents |
| `mobile.spec.ts` (Pixel 7) | Navigation drawer; no horizontal page scrolling on lists |
| `delivery-challans.spec.ts` | Challan drafted, issued, delivered, returned, reopened, voided with a reason; converted to a draft invoice and freed when that invoice is voided; print view; clone |
| `recurring-invoices.spec.ts` | Profile with repeat presets made, first invoice created when it starts today, stopped and resumed, cloned; staff limits |
| `purchase-returns.spec.ts` | Return made from a bill within returnable quantities, marked returned, vendor credit made from it; the bill lists its returns; print view |
| `recurring-bills.spec.ts` | Recurring bill profile made, bill generated with its stand-in number, stopped, resumed, cloned |
| `budgets.spec.ts` | Budget form rules, Zoho section order, fill and prefill (+10 %), half-yearly switch, Budget vs Actuals equal to the ledger, chart, edit and delete; viewer read-only (page and API) |
| `employees-payroll.spec.ts` | Employee with masked bank account; manual payroll run approved (journal), paid and voided (reversed); copy from the last run; pay statement and summary say no statutory deduction is calculated; CSV without PAN or bank numbers; staff and viewer refused |
| `projects-timesheets.spec.ts` | Project with tasks and staff, time logged, timer, weekly view, invoiced to a draft invoice (time billed) and freed when the invoice is voided; the invoice dialog offers only the line layouts the billing method allows; the invoice links back to its project; axe on every page |
| `route-errors.spec.ts` | A page whose code cannot load reloads once, then explains and offers Reload with the shell still working (and the error page passes axe); a dropped connection recovers by itself |

## Problems the tests found, and what was done

| Found | Where | Fix |
|---|---|---|
| A rate-limited sign-in page load showed raw JSON to the person | Backend `/api/auth` limiter | **Backend change:** browser page loads are redirected to `/auth/error?reason=rate_limited`; API calls keep the JSON 429. Covered by a new backend integration test; recorded as D-43 in the backend decision log and G-42 here |
| The test suite itself hit the sign-in rate limit (30 requests per minute per address) | Test helper | The sign-in helper waits out the window and retries (at most twice); the limit was not raised |
| Overdue badge missing on approved invoices | Status badge | Fixed |
| "Leave without saving?" shown after a successful save | Forms | Fixed (navigation after save is marked) |
| Unformatted amount "₹50000.00" in the print header | Document page | Fixed |
| axe: focusable chart inside `aria-hidden`; label-in-name mismatches | Dashboard, header, sidebar | Fixed (see accessibility report) |
| axe: link inside a sentence marked by colour only (appeared once a voided payment was the newest record) | Payment page, Automation, Payment terms | Links in sentences are always underlined |
| Saving a GST line for a non-registered organisation was refused by the backend (422) | Document forms | The form now explains that no GST applies and leaves the GST column out |
| `npm run lint` failed on the ESLint config file | Tooling | Fixed (type-aware rules off for that JavaScript file) |
| Sidebar: a "soon" tag pushed one row 3 px wider than the sidebar (horizontal scrollbar, worse when zoomed); collapsed rail links had no styling because their class names were lost inside the tooltip wrapper | Shell | Rows truncate and tags never shrink; rail links get plain class names, 44 px targets with spacing; covered by `layout.spec.ts` |
| Tests clicked the first combobox option before search results arrived; read headings before the page changed; expected an external sign-out address | Tests | Tests now wait for the right result |
| A credit note or vendor credit started from an invoice/bill showed "Selected" instead of that document's number under "Against invoice/bill" | Document form | The form looks up the linked document's number |
| An order that closed itself (fully invoiced/billed) showed "—" as its closed date | Sales and purchase order pages | Date and time shown, with "(fully invoiced)" / "(fully billed)" |
| A report opened from a bookmark or reload showed the last-month dates in its filter bar while the figures used the saved default period | Reports | The filter bar is rebuilt when the applied period changes |
| Two primary contact persons or bank accounts: "Some details need attention" but nothing marked | Customer/vendor form (and the same pattern in document and expense lines) | The list-level message is shown in its tab (`listErrorMessage`) |
| A PAN with an invalid 4th letter passed the form and was refused by the server on a hidden tab | Customer/vendor form | The form applies the backend's PAN rule, and a server-refused field opens its tab |
| A user who may edit but not approve purchases could resume a recurring bill that approves automatically, so later bills were approved on their behalf (2026-12-18) | Backend and recurring bill page | **Backend change (D-55):** 403 for such a resume; the page hides Resume |
| "Create due invoices now" approved an auto-approving profile's invoices for a user without `sales:approve` (2026-12-18) | Backend | **Backend change (D-55):** the invoices stay drafts and the profile says why, as recurring bills already did |
| The Budget vs Actuals "Actual" bar colour was 2.88:1 on white, under the 3:1 needed for chart bars, and its colours were written into the component (2026-12-18) | Budget chart | Theme tokens `--chart-budget` / `--chart-actual`; the light "Actual" colour darkened to 3.44:1; both added to the contrast test |

## Findings confirmed by the tests (not bugs in the frontend)

- **G-22:** staff can open the expense form but cannot complete it, because the backend does not let the
  staff role list accounts or tax rates. Owner decision needed (see `FRONTEND_BACKEND_API_GAPS.md`).
- CSV import errors from the backend carry no row number, so a refused file says what is wrong but not on
  which row.

## Not covered by automated tests

GST amounts on **saved** documents could not be checked in the browser because no test organisation is
GST-registered (G-34). Production single sign-on was not exercised. Only Chrome (desktop and Pixel 7
emulation) was used. Every module listed in `FRONTEND_MODULE_IMPLEMENTATION_MATRIX.md` now has at least one
browser test of its main workflow. See `FRONTEND_KNOWN_LIMITATIONS.md`.
