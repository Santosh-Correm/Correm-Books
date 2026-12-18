# Frontend module implementation matrix

Date: 2026-12-17. **Complete** = everything the backend offers for the module has a working UI.
**Partial** = some of the module exists in the backend. **Not available** = no backend support; an honest
page explains this. Gap numbers refer to `FRONTEND_BACKEND_API_GAPS.md`.

Verification levels used below:

- **E2E**: an automated Playwright test drives the workflow in Chrome against the real backend (test org 9001).
- **Axe**: the page is loaded and checked with axe-core (WCAG 2.2 A/AA) in light and dark themes.
- **Unit**: Vitest unit or component tests.
- **Build check**: exercised by hand in a browser during the build (scratch scripts against test
  organisations 9001/9002, since removed); not kept as an automated test.
- All modules pass the type check and the type-aware lint.

| # | Module | State | Implemented | Verification | Missing (gap) |
|---|---|---|---|---|---|
| — | Shell | Complete | HRMS sidebar (expanded, rail, mobile drawer), header, Ctrl+K palette with live record search, profile menu, light/dark/system theme saved to the account, route guards, error/no-access/410 pages, sign-out to the suite | E2E (session, keyboard, mobile), Axe | Notifications (G-01) |
| — | Dashboard | Complete for available data | Greeting, receivables/payables, cash flow and P&L tiles and charts, bank balances, recent activity, quick actions | Axe; Build check | Comparisons (G-04), one summary endpoint (G-03) |
| M01 | Customers | Complete | List, search, filters, create/edit with GST rules, details (overview, transactions, statement, contacts, addresses, attachments, history), CSV import/export, delete/deactivate | E2E (contacts: full form, edit, search, deactivate, delete rules, GST rules, CSV import/export, viewer and staff limits), Axe, Unit (form rules) | Per-contact activity feed (G-18) |
| M02 | Vendors | Complete | Same as customers; bank details masked | E2E (bank account masked, edit, statement, two-primary rule), Axe | — |
| M03 | Sales | Partial | Estimates (send, accept, decline, convert), sales orders (confirm, invoice the remainder, close, reopen, void, progress panel), invoices (live tax preview, approve, mark sent, void, credit note, record payment, print, journal), payments received (allocations, apply later, void), credit notes (approve, apply, refund, void) | E2E: invoice → approve → payment → paid → journal; part payment → reports → ledger check → void reverses it (cross-module); place-of-supply and empty-form checks. Unit: payment form (idempotency, allocation), invoice list. E2E (sales-documents): estimates sent/accepted/converted/declined, sales order invoiced in part and in full, draft invoice edit/delete, approve/send/void, print, credit note applied and refunded, advance payment applied later and voided, viewer limits. Axe: invoices, estimates, new invoice, new payment | Recurring invoices, delivery challans, returns (G-06); PDF and e-mail (G-05); reference on lists (G-20, G-21) |
| M04 | Purchases | Partial | Purchase orders (issue, bill the remainder, close, reopen, void), bills (approve, void, record payment, journal), payments made, vendor credits (approve, apply, refund, void) | E2E: vendor → bill → approve → payment → paid → journal; bill-number check. E2E (purchase-documents): purchase order billed in part and in full, bill paid in part and in full, payment void reopens the bill, vendor credit applied, viewer limits. Axe: bills, new bill | Recurring bills, returns (G-07) |
| M05 | Accounting | Partial | Chart of accounts (add, edit, deactivate, delete), journals (all sources, manual journal, reverse), general ledger per account, trial balance, ledger check | E2E (accounting: accounts, balanced/unbalanced journal, reversal, trial balance, ledger check, viewer), Axe | Budgets, recurring journals (G-08); journal idempotency (G-23); reversal link (G-24) |
| M06 | Banking | Partial | Bank accounts, statement CSV import, match/categorise/exclude, reconciliation (start, complete, undo), transfers (create, void) | E2E (banking: accounts, transfer and void, CSV import, match/categorise/exclude, reconcile and undo, staff refused), Axe | Bank rules, bulk actions, other formats (G-30); live bank feeds are **not** claimed |
| M07 | Inventory | Partial | Items (goods and services): create, edit, activate/deactivate, delete | E2E (items: create, edit, deactivate, delete rules, used on an invoice line, viewer and staff), Axe | Stock, warehouses, adjustments (G-09); usage (G-32) |
| M08 | GST | Partial | GST summary, tax rates (add, edit, deactivate), GSTIN format check, GST rules in every document form | E2E (gst: summary, GSTIN checker, tax rates), Unit (tax preview against backend vectors), Axe | Filing, IRN, e-way bill (G-10; never simulated); totals (G-26) |
| M09 | Reports | Complete for available reports | Report centre (five groups), 12 reports with period pickers, CSV export, print | E2E (reports: all 12 run, periods, CSV downloads, trial balance → ledger), Axe | — |
| M10 | Expenses | Complete | Expenses: create/edit, submit, approve, reject, reimburse, void, receipts | E2E (expenses: approve and void with journal, reimburse with receipt, reject and resubmit, GST refused without business state), Axe | Categories list (G-16), journal id (G-31); staff cannot complete an expense (G-22, confirmed by test) |
| M11 | Employees & payroll | Not available | Page explaining that payroll stays disabled until statutory rules are verified | E2E (shown as switched off, never as compliant; no dead links) | Whole module (G-11) |
| M12 | Projects | Not available | Honest page | E2E (explains the gap, no dead links) | Whole module (G-12) |
| M13 | Automation & approvals | Not available (partial) | Explains the one real approval flow (expenses) and lists items awaiting action from real lists | E2E (queues list real documents; a role without approval rights is told so) | Policies, queue, schedules (G-13) |
| M14 | Security | Partial | My role and permissions, my sessions with remote sign-out, audit log with filters | E2E (sign-out; my sessions with remote sign-out; audit log filters; role matrix for all four roles), Axe (audit log) | User and role management stay in Correm Suite (G-14); G-39, G-40 |
| M15 | Integrations | Partial | API reference link when the server publishes it, CSV import/export entry points | E2E (API link only when published; CSV entry points produce real files) | Connectors, API keys, webhooks (G-15, G-36) |
| M16 | Settings | Complete for available settings | Organisation profile, number series, payment terms, lock date, my preferences | E2E (settings: profile, conflict, numbering, payment terms, lock date, preferences), Axe | Currencies, templates (G-35); G-38, G-41 |
| — | Documents | Complete | Attachments panel on every record: upload (type checked by the backend), download, remove | E2E (document-attachments: PNG and PDF, byte-for-byte download, type read from bytes, viewer limits) | — |
