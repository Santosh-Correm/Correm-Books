# Frontend module and route matrix

Permission = the backend `resource:action` checked for the page (the backend enforces it again on every call).
**Real** = backed by backend APIs. **N/A** = "Not available yet" page (see API gaps). **Redirect** = no page of its own.
Checked against the route files in `src/modules/*/routes.tsx` on 2026-12-17.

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
| | `/sales/recurring-invoices`, `/sales/delivery-challans` | — | none | sales:view | N/A |
| M04 Purchases | `/purchases` | Redirects to `/purchases/bills` (no separate overview page) | — | purchases:view | Redirect |
| | `/purchases/orders[...]` | Purchase orders: issue, bill the rest, close, reopen, void | purchase-orders/* | purchases:* | Real |
| | `/purchases/bills[...]` | Bills: approve, void, payments, attachments | bills/* | purchases:* | Real |
| | `/purchases/payments[/new\|/:id]` | Payments made | vendor-payments/* | purchases:* | Real |
| | `/purchases/vendor-credits[...]` | Vendor credits: approve, apply, refund, void | vendor-credits/* | purchases:* | Real |
| | `/purchases/recurring-bills`, `/purchases/returns` | — | none | purchases:view | N/A |
| M05 Accounting | `/accounting` | Redirects to `/accounting/chart-of-accounts`; the ledger check card is on the chart of accounts and trial balance | accounting/integrity | accounting:view | Redirect |
| | `/accounting/chart-of-accounts[/:id]` | Accounts list, add/edit/delete | accounts/* | accounting:* | Real |
| | `/accounting/journals[/new\|/:id]` | Journals (all sources), manual journal, reverse | journals/* | accounting:* | Real |
| | `/accounting/general-ledger`, `/accounting/trial-balance` | Reports (the general ledger needs an account to be chosen: G-37) | reports/general-ledger, trial-balance | reports:view | Real |
| | `/accounting/budgets` | — (there is no recurring-journals route; see G-08) | none | accounting:view | N/A |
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
| M11 Employees & payroll | `/employees` | Explains that payroll is disabled until statutory rules are verified | none | signed in (no backend permission exists) | N/A |
| M12 Projects | `/projects/*` | — | none | signed in | N/A |
| M13 Automation | `/automation` | Explains the one real approval flow (expenses) | none for policies | approvals:view | N/A (partial) |
| M14 Security | `/security` | My permissions, my sessions (remote sign-out) | me, sessions | signed in | Real |
| | `/security/audit-log` | Audit log with filters (exact match only: G-39) | audit-logs | audit:view | Real |
| M15 Integrations | `/integrations` | API documentation link, CSV import/export entry points | /api/docs/openapi.json | integrations:view | Partial |
| M16 Settings | `/settings` | Settings index | — | settings:view | Real |
| | `/settings/organisation`, `/settings/numbering`, `/settings/payment-terms`, `/settings/lock-date` | Organisation profile, number series, payment terms, lock date | settings/* | settings:view to open; edits need settings:edit (lock date: accounting:approve) | Real |
| | `/settings/preferences` | My preferences: theme and report defaults | settings/preferences/me | signed in | Real |
| Documents | (inside every record) | Attachments panel: upload, download, remove | attachments/* | documents:* + record permission | Real |
| System | `/dev/sign-in` | Development-only fixture sign-in (backend refuses it outside dev mode) | auth/dev/* | — | Dev only |
| | `/auth/error`, `/no-access`, `/organisation-deleted`, `*` | Error, no access, deleted organisation (410), not found | — | — | Real |
