# Frontend module and route matrix

> **Update 2026-12-23 (documentation audit):** this matrix predates the stock and GST-returns screens. `/inventory/stock` (with its adjustments, transfers, warehouses and three reports), `/gst/returns`, `/gst/returns/gstr1`, `/gst/returns/gstr3b`, `/gst/e-invoices` and the payroll statutory pages are real. `/gst/filing` redirects to `/gst/returns`. Current routes per module: section 3 of each document in [`docs/modules/`](../../docs/modules/).


Permission = the backend `resource:action` checked for the page (the backend enforces it again on every call).
**Real** = backed by backend APIs. **N/A** = "Not available yet" page (see API gaps). **Redirect** = no page of its own.
Checked against the route files in `src/modules/*/routes.tsx` and `src/app/router/index.tsx` on 2026-12-18.

| Module | Route | Page | Backend APIs | Permission | State |
|---|---|---|---|---|---|
| Dashboard | `/dashboard` | Greeting, summary tiles, charts, recent documents, quick actions | reports (ageing, P&L, cash flow), bank-accounts, invoices, bills | reports:view (tiles degrade per permission) | Real |
| M01 Customers | `/customers`, `/customers/new`, `/customers/:id`, `/customers/:id/edit` | List, form, details (overview, transactions, statement, contacts, addresses, attachments, activity) | customers/*, invoices, customer-payments, credit-notes, attachments, audit-logs | customers:* | Real |
| M02 Vendors | `/vendors`, `/vendors/new`, `/vendors/:id`, `/vendors/:id/edit` | Same pattern; bank details masked | vendors/*, bills, vendor-payments, vendor-credits, purchase-orders | vendors:* | Real |
| M03 Sales | `/sales` | Redirects to `/sales/invoices` (no separate overview page) | — | sales:view | Redirect |
| | `/sales/estimates[/new\|/:id\|/:id/edit]` | Estimates: send, accept, decline, convert | estimates/* | sales:* | Real |
| | `/sales/orders[...]` | Sales orders: confirm, invoice the rest, close, reopen, void | sales-orders/* | sales:* | Real |
| | `/sales/invoices[...]` | Invoices: line editor with live preview, approve, mark sent, void, journal, payments, print | invoices/* | sales:* | Real |
| | `/sales/payments[/new\|/:id]` | Payments received, allocations, void | customer-payments/* | sales:* | Real |
| | `/sales/credit-notes[...]` | Credit notes: approve, apply, refund, void | credit-notes/* | sales:* | Real |
| | `/sales/recurring-invoices[/new\|/:id\|/:id/edit]` | Recurring invoices: repeat presets or a custom schedule, stop, resume, create due now, clone. Generated invoices are drafts unless the profile approves them automatically | recurring-invoices/* | sales:* (setting, changing or resuming automatic approval: sales:approve) | Real |
| | `/sales/delivery-challans[/new\|/:id\|/:id/edit]` | Delivery challans: mark open, delivered, returned, convert to open, void with a reason, convert to a draft invoice, print, clone. Nothing is posted; no e-way bill | delivery-challans/* | sales:* | Real |
| M04 Purchases | `/purchases` | Redirects to `/purchases/bills` (no separate overview page) | — | purchases:view | Redirect |
| | `/purchases/orders[...]` | Purchase orders: issue, bill the rest, close, reopen, void | purchase-orders/* | purchases:* | Real |
| | `/purchases/bills[...]` | Bills: approve, void, payments, attachments | bills/* | purchases:* | Real |
| | `/purchases/payments[/new\|/:id]` | Payments made | vendor-payments/* | purchases:* | Real |
| | `/purchases/vendor-credits[...]` | Vendor credits: approve, apply, refund, void | vendor-credits/* | purchases:* | Real |
| | `/purchases/recurring-bills[/new\|/:id\|/:id/edit]` | Recurring bills: repeat presets or a custom schedule, stop, resume, create due now, clone. A generated bill is numbered `<profile number>/<YYYYMMDD>` until the vendor's own number is entered | recurring-bills/* | purchases:* (setting or changing automatic approval: purchases:approve) | Real |
| | `/purchases/returns[/new\|/:id\|/:id/edit]` | Purchase returns from an approved bill, within the returnable quantities: mark returned, void, vendor credit from a return, print. The bill page lists its returns | purchase-returns/*, bills/:id/returnable-quantities | purchases:* | Real |
| M05 Accounting | `/accounting` | Redirects to `/accounting/chart-of-accounts`; the ledger check card is on the chart of accounts and trial balance | accounting/integrity | accounting:view | Redirect |
| | `/accounting/chart-of-accounts[/:id]` | Accounts list, add/edit/delete | accounts/* | accounting:* | Real |
| | `/accounting/journals[/new\|/:id]` | Journals (all sources), manual journal, reverse | journals/* | accounting:* | Real |
| | `/accounting/general-ledger`, `/accounting/trial-balance` | Reports (the general ledger needs an account to be chosen: G-37) | reports/general-ledger, trial-balance | reports:view | Real |
| | `/accounting/budgets[/new\|/:id\|/:id/edit]` | Budgets (monthly, quarterly, half-yearly or yearly; prefill from last year's actuals with an adjustment) and Budget vs Actuals with a chart. There is no recurring-journals route (G-08) | budgets/* | accounting:* | Real |
| M06 Banking | `/banking` | Accounts with balances and open lines | bank-accounts | banking:view | Real |
| | `/banking/accounts/:accountId?tab=…` | Transactions, import statement, match / categorise / exclude, reconciliations (tab kept in the URL) | bank-accounts/*, bank-statement-lines/*, reconciliations | banking:* | Real |
| | `/banking/reconciliations/:id` | Reconcile, complete, undo | bank-reconciliations/* | banking:* | Real |
| | `/banking/transfers[/new\|/:id]` | Transfers, void | bank-transfers/* | banking:* | Real |
| M07 Inventory | `/inventory` | Redirects to `/inventory/items` | — | items:view | Redirect |
| | `/inventory/items[/new\|/:id\|/:id/edit]` | Items (goods and services) | items/* | items:* | Real |
| | `/inventory/stock` | Warehouses, adjustments, transfers, valuation | none | items:view | N/A |
| M08 GST | `/gst` | GST summary (output/input, CGST/SGST/IGST), GSTIN check | reports/gst-summary, gst/* | gst:view | Real |
| | `/gst/tax-rates` | Tax rates: add, edit, deactivate (no delete: G-27) | tax-rates/* | gst:* | Real |
| | `/gst/filing` | GSTR-1/3B, e-invoice, e-way bill | none (never simulated) | gst:view | N/A |
| M09 Reports | `/reports` and `/reports/:report` | Report centre; P&L, balance sheet, cash flow, trial balance, general ledger, AR/AP ageing, customer/vendor balances, sales by customer, purchases by vendor; CSV export | reports/* | reports:view / export | Real |
| | `/reports/gst-summary` | GST summary report | reports/gst-summary | gst:view | Real |
| M10 Expenses | `/expenses[/new\|/:id\|/:id/edit]` | Expenses: submit, approve, reject, reimburse, void, receipts | expenses/*, attachments | expenses:* | Real |
| M11 Employees & payroll | `/employees[/new\|/:id\|/:id/edit]` | Employees: add, edit, activate/deactivate, delete when unused, masked bank account, standing pay, payroll history (with payroll:view), CSV export without PAN or bank numbers | employees/* | employees:* (admin and accountant only) | Real |
| | `/employees/payroll[/new\|/:id\|/:id/edit]`, `/employees/payroll/:id/summary`, `/employees/payroll/:id/statements/:employeeId` | Manual payroll runs: draft, copy from the last run, approve (posts), record payment, void (reverses); printable payroll summary and pay statements. No PF, ESI, professional tax or TDS is calculated, and no run is presented as compliant | payroll-runs/* | payroll:* (admin and accountant only) | Real |
| M12 Projects | `/projects[/new\|/:id\|/:id/edit]` | Projects: four billing methods, budget, tasks, staff (from active employees), clone, activate/deactivate, logged time, invoice to a draft invoice | projects/*, time-entries | projects:* (invoicing also needs sales:create) | Real |
| | `/projects/timesheets` | Timesheets: list, weekly view, timer, log / edit / delete unbilled time | time-entries/*, projects | projects:view (logging time: projects:create) | Real |
| M13 Automation | `/automation` | Explains the one real approval flow (expenses) | none for policies | approvals:view | N/A (partial) |
| M14 Security | `/security` | My permissions, my sessions (remote sign-out) | me, sessions | signed in | Real |
| | `/security/audit-log` | Audit log with filters (exact match only: G-39) | audit-logs | audit:view | Real |
| M15 Integrations | `/integrations` | API documentation link, CSV import/export entry points | /api/docs/openapi.json | integrations:view | Partial |
| M16 Settings | `/settings` | Settings index | — | settings:view | Real |
| | `/settings/organisation`, `/settings/numbering`, `/settings/payment-terms`, `/settings/lock-date` | Organisation profile, number series, payment terms, lock date | settings/* | settings:view to open; edits need settings:edit (lock date: accounting:approve) | Real |
| | `/settings/preferences` | My preferences: theme and report defaults | settings/preferences/me | signed in | Real |
| Documents | (inside every record) | Attachments panel: upload, download, remove | attachments/* | documents:* + record permission | Real |
| System | `/dev/sign-in` | Development sign-in: choose a test user and organisation (9001/9002). Outside dev mode the backend refuses the fixture endpoints and the page offers only "Continue with Correm Suite" (no password form) | auth/dev/* | — | Dev only |
| | `/auth/error`, `/no-access`, `/organisation-deleted`, `*` | Error, no access, deleted organisation (410), not found. The first three use the sign-in layout | — | — | Real |
| | (a page that fails to open) | Route error page: a page whose code cannot load reloads once, then shows "This page could not be opened" with Reload page and Go to dashboard; other failures show "Something went wrong on this page". The header and sidebar keep working | — | — | Real |
