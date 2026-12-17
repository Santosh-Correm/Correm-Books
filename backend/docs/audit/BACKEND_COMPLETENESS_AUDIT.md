# Backend completeness audit

Status of the CORREM BOOKS backend against the 16 modules (M01–M16), as of 2026-12-17.
Per-feature detail is in [MODULE_IMPLEMENTATION_MATRIX.md](MODULE_IMPLEMENTATION_MATRIX.md), workflows in
[CROSS_MODULE_COMMUNICATION_AUDIT.md](CROSS_MODULE_COMMUNICATION_AUDIT.md), every route in
[COMPLETE_API_ROUTE_REGISTER.md](COMPLETE_API_ROUTE_REGISTER.md).

**Verdict: the backend is not complete.** The core accounting, sales, purchase, expense, banking, GST
calculation, reporting, document and security flows are implemented and verified end to end. Payroll
(M11) and projects (M12) are not implemented. Automation (M13) is infrastructure only. Integrations
(M15) are blocked on provider decisions. Several modules lack secondary features (listed below).

## How "verified" is decided

A feature counts as verified only when an automated test drives it through the HTTP API into a real
PostgreSQL database and checks the business result: ledger lines, balances, statuses, events, and the
refusals. A route, a model or a service on its own does not count. Tests use only the dedicated test
organisations 9001 and 9002. The route register marks which routes the tests call.

## Module summary

| Module | Status | Verified | Missing / blocked |
|---|---|---|---|
| M01 Customers | PARTIAL | CRUD, GST identity checks, addresses and contacts, credit limit, opening balances through the ledger, duplicate detection, CSV import and export, statements, audit history, attachments | Notes untested; customer portal and multi-currency not implemented |
| M02 Vendors | PARTIAL | CRUD, encrypted bank details, opening balances, CSV, attachments | Vendor portal, TDS deduction on payments |
| M03 Sales | PARTIAL | Estimates, sales orders (line-linked partial invoicing, auto close / reopen), invoices, payments (idempotent, concurrency-safe), credit notes and refunds, attachments | Delivery challans, recurring invoices, retainers, payment reminders, customer advance refunds |
| M04 Purchases | PARTIAL | Purchase orders (line-linked partial billing), bills (incl. reverse charge), vendor payments, vendor credits and refunds, attachments | Purchase returns with stock, recurring bills, multi-level bill approval |
| M05 Accounting | PARTIAL | Chart of accounts, posting engine (balanced, append-only, lock date, idempotent, reversal hooks), manual journals, ledger | Recurring journals, budgets, currency revaluation |
| M06 Banking | PARTIAL | Bank, card and cash accounts; transfers; CSV statements; matching and categorising; reconciliation with reversal guard | Bank rules, OFX/MT940, live feeds (**blocked B-06**) |
| M07 Inventory | PARTIAL | Items (goods and services), SKU, HSN/SAC, prices, default accounts and tax, used as defaults on documents | Categories, warehouses, stock movements and valuation, COGS (**blocked B-07**: costing method) |
| M08 GST | PARTIAL | GSTIN/PAN validation, place of supply, CGST/SGST/IGST, reverse charge, composition, GST summary from the ledger | GSTR-1/3B returns and filing, e-invoice IRN, e-way bill (**blocked B-04**, never simulated) |
| M09 Reports | PARTIAL | Trial balance, P&L, balance sheet, cash flow (reconciled), general ledger with drill-down, journal report, AR/AP ageing reconciled to the ledger, sales by customer, purchases by vendor, GST summary, CSV export | Expense, inventory and HSN/GSTR reports; PDF/Excel export; scheduled reports |
| M10 Expenses | PARTIAL | Submit, approve or reject, posting, employee reimbursement and its void, attachments (receipts) | Mileage, billable expense → invoice, per-employee records |
| M11 Payroll | NOT IMPLEMENTED | — | **Blocked B-03**: statutory rules must be supplied and verified first |
| M12 Projects | NOT IMPLEMENTED | — | Projects, timesheets, project billing |
| M13 Automation | PARTIAL | Transactional outbox, dispatcher with retry, dead letters and re-queue; job queue | Recurring documents, approval policies, reminders, workflow rules |
| M14 Security | PARTIAL | Suite SSO, `__Host-` session cookie, CSRF, CORS, seat check, role permissions, tenant isolation, audit log, security events, rate limits, signed suite requests, organisation export and deletion | Custom roles; suite contracts unverified against the live platform (**B-01, B-02**) |
| M15 Integrations | NOT IMPLEMENTED | CSV import and export only | Webhooks, e-mail, PDF, payment gateway (**blocked B-05**; test mode only) |
| M16 Settings / Documents | PARTIAL | Organisation profile, number series, payment terms, lock date, preferences; attachments (byte-type check, per-organisation folder, limits, safe download) | Document templates and PDFs, e-mail settings, orphan-file cleanup job |

## Cross-cutting guarantees (verified)

- **Money:** decimal arithmetic only (`decimal.js`, NUMERIC(20,4)). A lint rule refuses `Number#toFixed`
  for amounts. Totals are always computed on the server, and client totals are never accepted.
- **Ledger integrity:** database triggers enforce balanced entries (CB003), append-only journals (CB001),
  the lock date (CB002) and line/entry consistency (CB004). Postings are idempotent per document action.
- **Tenant isolation:** one database per organisation, organisation taken from the session only. Another
  organisation's id gives 404 (or 422 `*_unknown` when it is a reference inside a request body).
- **Concurrency:** optimistic `version` on edits and row locks (`FOR UPDATE`) where balances or
  quantities are consumed: invoices, bills, credit notes, order lines (checked and when the order's status
  is re-evaluated), number series. Advisory locks guard "one per" rules and each record's attachments.
- **Effects outside the database** (deleting attachment files) run only after the transaction commits
  (`afterCommit`), never for a rolled-back change.
- **Exactly-once effects:** `Idempotency-Key` on payments, refunds, transfers, categorisation and
  reimbursement. Outbox events are deduplicated per organisation by idempotency key.
- **Communication:** modules call each other only through their `index.ts`. Accounting is extended by
  reversal hooks rather than importing its dependants. The dependency graph is acyclic.

## Defects found and fixed during the audit

| Defect | Effect | Fix |
|---|---|---|
| Expense reimbursement event key not versioned | Reimbursing again after a void failed (duplicate outbox key) | Key includes the version |
| Voiding a draft sales or purchase order | Database CHECK violation (500-class business error) | Drafts are deleted. Only confirmed or issued orders are voided |
| Deleting an estimate still referenced by a void document | Generic foreign-key conflict | Clear rule `estimate_has_documents` |
| `DROP DATABASE … WITH (FORCE)` in test resets | Intermittent "permission denied to terminate process" | Bounded retry on exactly that error (K-03) |
| Input-tax and stock accounts selectable as payment or expense accounts | Wrong postings possible | Account usage rules (D-28) |
| *Found by the independent review of 17 Dec 2026:* | | |
| Order status re-evaluated without locking the order | Two invoices (or bills) of one order approved or voided at once could leave a fully billed order open | The order row is locked first (lock order: document, then order) |
| Download used `stream.pipe` | A client that disconnected mid-download left the file handle open | `stream/promises` `pipeline`; headers set before streaming; connection cut if an error comes after the headers |
| Attachment row whose file is missing on disk | 500 | 404 and a logged warning |
| Deleting a draft document or unused customer/vendor/item | Its attachments' rows and files stayed behind, unreachable | Record-deletion hook removes them in the same transaction, files after commit (D-41) |
| Attachment removal needed only `edit` | Staff could remove evidence from approved documents | Removal needs `delete` (D-40) |
| Fixed discount prorated separately for each part of an order line | Parts could total a paisa more than the order's discount, and hand-entered discounts were ignored | The rest of the order carries what is left of the discount (D-42) |

## Highest-value remaining work

1. M13 recurring invoices, bills and journals, plus approval policies (BullMQ jobs; uses the existing
   outbox and idempotent posting).
2. M12 projects and timesheets with billing to invoices; M10 billable expenses → invoice.
3. M03 delivery challans, customer advance refunds; M04 purchase returns.
4. M06 bank rules; M09 expense and HSN reports.
5. M15 webhooks with signatures (no provider needed); providers once the owner chooses them (B-05).
6. Deployment artefacts (Dockerfile, compose, `setup-env.sh`). Docker is not installed on the development
   machine, so they cannot be verified here.
