# Frontend ↔ backend API gaps

> **Update 2026-12-23 (documentation audit):** several gaps below are closed in the code. Stock and warehouses (G-09) and GST returns and e-invoice records (G-10) are implemented. What remains is GST portal filing, IRN generation, e-way bills and TDS/TCS. G-19 is also out of date: voiding an invoice or bill is refused while credits are applied, because applied credits count in `amount_paid`. The current status of every feature is in [`docs/FEATURE-INVENTORY.md`](../../docs/FEATURE-INVENTORY.md).


Date: 2026-12-18. The backend contract is `backend/docs/api/openapi.json` (281 routes); the frontend's typed
client is generated from it (`npm run api:types`), so the frontend cannot call an endpoint that does not exist.

Where the frontend needs something the backend does not offer, the page shows an honest
**"Not available yet"** state. It never fakes data or success. The table below lists every such gap.

| # | Needed by | Missing backend capability | What the frontend does now |
|---|---|---|---|
| G-01 | Header, notifications | Notifications API (list, unread count, mark read) | Bell opens a panel saying in-app notifications are not available yet; no badge count is shown |
| G-02 | Global search | One cross-entity search endpoint | Command palette searches pages, plus the existing per-entity list searches in parallel (customers, vendors, items, invoices, bills, estimates, expenses), each permission-checked. Results are real. |
| G-03 | Dashboard | Single dashboard summary endpoint | Composed from real reports: receivables/payables ageing, profit and loss, cash flow, bank accounts, invoices, bills |
| G-04 | Dashboard comparisons | Period-over-period figures | No trend percentages are shown (none are invented) |
| G-05 | Invoices, bills, estimates, orders | PDF rendering, e-mail sending | "Print" uses a print-styled view of backend data (browser print / save as PDF). No "send" action. |
| G-06 | Sales | ~~Recurring invoices, delivery challans~~ **Resolved 2026-12-18** (backend D-44, D-46). Still missing: sales returns as their own document | Credit notes cover returns from customers |
| G-07 | Purchases | ~~Recurring bills, purchase returns~~ **Resolved 2026-12-18** (backend D-44, D-45, D-47). Still missing: debit notes beyond vendor credits | A purchase return's money side is a vendor credit made from it |
| G-08 | Accounting | ~~Budgets~~ **Resolved 2026-12-18** (backend D-48). Still missing: recurring journals, accounting periods (only the lock date exists), opening-balance import | Lock date is managed in Settings; the others are not offered |
| G-09 | Inventory | Stock quantities, warehouses, adjustments, transfers, valuation, categories, units | Items (goods and services) are fully managed; stock pages show "Not available yet" (backend refuses stock tracking explicitly) |
| G-10 | GST | GSTR-1/3B preparation, e-invoicing (IRN), e-way bills, TDS/TCS | GST summary report and tax rates are real; filing pages say "Not available — never simulated" |
| G-11 | Employees & payroll (M11) | ~~Whole module~~ **Resolved 2026-12-18 as manual payroll** (backend D-49, D-50). Still missing by design: PF, ESI, professional tax and TDS calculation, payslip e-mail, statutory returns (B-03) | Payroll pages say plainly that amounts are entered by hand and that no statutory deduction is calculated |
| G-12 | Projects (M12) | ~~Whole module~~ **Resolved 2026-12-18** (backend D-51). Still missing: project expenses and project-level profitability report | Projects, tasks, staff, timesheets (list, weekly view, timer) and invoicing to a draft invoice are real; the invoice dialog offers how time is shown (one line for the project, per task, per staff member or per time entry, only where each line has one rate: backend D-53) |
| G-13 | Automation & approvals (M13) | Approval policies, queue, recurring schedules, reminders | Expense approval (the one existing approval flow) is reachable from Expenses; the module page says the rest is not available |
| G-14 | Security (M14) | User directory, roles management, security-event list | "My sessions" (list, sign out remotely), audit log and the user's own permissions are real; user and role management stay in Correm Suite |
| G-15 | Integrations (M15) | Connections, API keys, webhooks, connector logs | API documentation (served OpenAPI) and CSV import/export are real; the rest is "Not available yet" |
| G-16 | Expenses | Expense categories as their own list | Categories are expense accounts from the chart of accounts |
| G-17 | Settings | ~~Currency, date format, financial-year start~~ **Corrected:** the organisation-settings API does expose `baseCurrency`, `fiscalYearStartMonth`, `dateFormat`, `numberLocale` and `timezone`. The earlier entry was wrong. | Settings edits every field the API exposes; nothing is missing here |
| G-18 | Customers / vendors | Per-contact activity feed | Audit log filtered by the record (real audit entries) |
| G-19 | Invoices, bills | Voiding an invoice or bill is refused when payments are applied, but **not** when credits (credit notes / vendor credits) are applied. A void would leave the credit application pointing at a void document. **Backend issue for the owner to decide.** | The Void action is hidden while any payment or credit is applied; the user removes the credit application first |
| G-20 | Lists of invoices, bills, credit notes, vendor credits | List responses have no reference / order number | The reference column is shown only for estimates, sales orders and purchase orders, whose lists return it |
| G-21 | Invoice / bill detail | `estimateId`, `salesOrderId`, `purchaseOrderId` come without the source document's number. (Documents made from a recurring profile, a delivery challan or a project now come with their name or number in `origins`, backend D-54.) | The estimate / order link reads "From estimate · Open" instead of the number; recurring, challan and project links show the name or number |
| G-22 | Staff role | `GET /accounts` needs `accounting:view` and `GET /tax-rates` needs `gst:view`, but staff may create expenses, items and documents that need both | Staff cannot pick an expense category or paid-through account (the expense form warns). In sales/purchase forms the GST column shows "Rate from item" for rates staff cannot list, with a note that the preview leaves that GST out. Owner decision: grant read access or add role-neutral lookup endpoints |
| G-23 | Payments, journals | `POST /journals` does not accept an `Idempotency-Key` (payments, refunds, transfers and categorisation do) | After a network failure the journal form says "check the Journals list before posting again"; it never retries on its own |
| G-24 | Journals | `JournalEntry` has no "reversed by" field or status | The journal page looks up the reversal by source; the backend still refuses a second reversal |
| G-25 | Chart of accounts | `POST`/`PUT /accounts` responses omit `balance`; `Account` has no "has transactions / can delete" flag | Balance shown is the one already loaded; retype/delete limits are learned from the backend's refusal |
| G-26 | GST summary | No overall totals; "other tagged lines" have no date or journal id | Totals are summed from the component rows and labelled as such; those lines cannot link to a journal |
| G-27 | Tax rates | No `version`, no "in use" flag, no delete | Rates can be deactivated, not deleted |
| G-28 | Banking | Every account-scoped GET returns 422 `account_inactive` for an inactive account | The history of an inactive account cannot be viewed; the page says so and links to the chart of accounts |
| G-29 | Banking | `BankTransfer` and `BankStatementLine` have no account or document names; `StatementImport` has no skipped count | Names are looked up from accounts; skipped = total − imported − duplicates |
| G-30 | Banking | No bank rules, bulk actions, split / multi-match, statement-import undo, or non-CSV formats | Not offered; no buttons are shown for them |
| G-31 | Expenses | `Expense` has no journal id; `submittedBy` / `approvedBy` are bare user ids | Journal found via `GET /journals?sourceType=expense…`; the timeline points to History for names |
| G-32 | Items | No "used in documents" query (no `itemId` filter on invoices / bills) | No usage list on the item page |
| G-33 | Payments | No edit or delete of a payment (only allocate and void) | Payment detail offers Apply and Void only |
| G-34 | Test data | Neither test organisation has a business state or a GST registration, so a GST amount on a saved document could not be compared with the preview in the browser | The preview is unit-tested against the backend's own tax-calculator vectors (`src/utils/__tests__/tax-preview.test.ts`); a browser check needs a GST-registered test organisation (owner action, test org only) |
| G-35 | Settings, documents | No currency list or exchange rates; no document template (PDF layout) settings | Amounts are in the organisation's base currency; printing uses the app's own print layout |
| G-36 | Integrations | The backend publishes `/api/docs/openapi.json` outside production only | The Integrations page checks whether the document is served and only then shows the link; otherwise it says the API reference is not published on this server |
| G-37 | Reports | `GET /reports/general-ledger` requires `accountId` (there is no all-accounts ledger) | The general-ledger page asks for an account first; the account page links to its ledger |
| G-38 | Settings, viewer role | `GET /settings/organisation` needs `settings:view`, which the viewer role does not have | For viewers, the document print header shows no business name, and period pickers assume an April financial-year start (the Indian default) instead of the organisation's setting. Settings is hidden from their navigation. Owner decision: give viewers read access to the organisation profile, or add a small public profile endpoint |
| G-39 | Audit log | Audit-log filters are exact match only (no text search, no partial user or record match) | Filters are dropdowns and exact ids; the page says so |
| G-40 | Security | `GET /sessions` has no paging and there is no "sign out all other sessions" endpoint | All sessions are listed in one table; each one can be signed out on its own |
| G-41 | Payment terms | Named payment terms in Settings are not stored on contacts or documents; both keep only a number of days | Forms show the matching term name when one has the same number of days; due dates are worked out from the days |
| G-42 | Sign-in | `/api/auth` is limited per **IP address** (`RATE_LIMIT_AUTH_PER_MINUTE`, default 30). An office where many people share one internet address can reach it at the start of the day. **Fixed on 2026-12-17:** a limited sign-in page load used to show raw JSON; the backend now redirects it to the app's `/auth/error?reason=rate_limited` page (API calls still get the JSON 429), with a backend test | The sign-in error page says to wait a minute and offers "Try signing in again". Owner decision: the production value of the limit |

Every gap above is also visible in `FRONTEND_MODULE_ROUTE_MATRIX.md`.
