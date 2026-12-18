# Backend completeness audit

Status of the CORREM BOOKS backend against the 16 modules (M01–M16), as of 2026-12-18. Added on
2026-12-18: recurring invoices, delivery challans, recurring bills, purchase returns, budgets with Budget vs
Actuals, employees with manual payroll (M11), and projects with timesheets (M12) — DECISION_LOG D-44 … D-52.
Per-feature detail is in [MODULE_IMPLEMENTATION_MATRIX.md](MODULE_IMPLEMENTATION_MATRIX.md), workflows in
[CROSS_MODULE_COMMUNICATION_AUDIT.md](CROSS_MODULE_COMMUNICATION_AUDIT.md), every route in
[COMPLETE_API_ROUTE_REGISTER.md](COMPLETE_API_ROUTE_REGISTER.md).

**Verdict: the backend is not complete.** The core accounting, sales, purchase, expense, banking, GST
calculation, reporting, document and security flows are implemented and verified end to end, and so are
projects and timesheets (M12) and employee records with **manual** payroll (M11). Payroll calculates nothing
statutory — no PF, ESI, professional tax or TDS — files nothing, and must never be presented as compliant
(**B-03**). Automation (M13) has the outbox, the job queue and recurring invoices and bills, but no approval
policies, recurring journals or reminders. Integrations (M15) are blocked on provider decisions. Several
modules lack secondary features (listed below).

## How "verified" is decided

A feature counts as verified only when an automated test drives it through the HTTP API into a real
PostgreSQL database and checks the business result: ledger lines, balances, statuses, events, and the
refusals. A route, a model or a service on its own does not count. Tests use only the dedicated test
organisations 9001 and 9002. The route register marks which routes the tests call.

## Module summary

| Module | Status | Verified | Missing / blocked |
|---|---|---|---|
| M01 Customers | PARTIAL | CRUD, GST identity checks, addresses and contacts, credit limit, opening balances through the ledger, duplicate detection, CSV import and export, statements, audit history, attachments; deletion refused (409, "deactivate it instead") while any document, recurring profile or project refers to the customer | Notes untested; customer portal and multi-currency not implemented |
| M02 Vendors | PARTIAL | CRUD, encrypted bank details, opening balances, CSV, attachments; deletion refused while any document, recurring bill or purchase return refers to the vendor | Vendor portal, TDS deduction on payments |
| M03 Sales | PARTIAL | Estimates, sales orders (line-linked partial invoicing, auto close / reopen), delivery challans (non-posting; one draft invoice each, freed when it is voided or deleted), invoices, recurring invoices (worker sweep, once per occurrence, optional automatic approval), invoices that show where they came from (`origins`), payments (idempotent, concurrency-safe), credit notes and refunds, attachments | Retainers, payment reminders, customer advance refunds; e-way bills for challans (**blocked B-04**, never generated) |
| M04 Purchases | PARTIAL | Purchase orders (line-linked partial billing), bills (incl. reverse charge), recurring bills (numbered `<profile>/<YYYYMMDD>`, D-45), purchase returns (line quantities limited by the bill, → draft vendor credit), bills that show their recurring profile (`origins`), vendor payments, vendor credits and refunds, attachments | Stock movement on purchase returns (**blocked B-07**), multi-level bill approval |
| M05 Accounting | PARTIAL | Chart of accounts, posting engine (balanced, append-only, lock date, idempotent, reversal hooks), manual journals, ledger, budgets (monthly / quarterly / half-yearly / yearly) with Budget vs Actuals from posted ledger lines and prefill from last year's actuals | Recurring journals, currency revaluation |
| M06 Banking | PARTIAL | Bank, card and cash accounts; transfers; CSV statements; matching and categorising; reconciliation with reversal guard | Bank rules, OFX/MT940, live feeds (**blocked B-06**) |
| M07 Inventory | PARTIAL | Items (goods and services), SKU, HSN/SAC, prices, default accounts and tax, used as defaults on documents | Categories, warehouses, stock movements and valuation, COGS (**blocked B-07**: costing method) |
| M08 GST | PARTIAL | GSTIN/PAN validation, place of supply, CGST/SGST/IGST, reverse charge, composition, GST summary from the ledger | GSTR-1/3B returns and filing, e-invoice IRN, e-way bill (**blocked B-04**, never simulated) |
| M09 Reports | PARTIAL | Trial balance, P&L, balance sheet, cash flow (reconciled), general ledger with drill-down, journal report, AR/AP ageing reconciled to the ledger, sales by customer, purchases by vendor, GST summary, CSV export | Expense, inventory and HSN/GSTR reports; PDF/Excel export; scheduled reports |
| M10 Expenses | PARTIAL | Submit, approve or reject, posting, employee reimbursement and its void, attachments (receipts) | Mileage, billable expense → invoice, per-employee records |
| M11 Employees & payroll | PARTIAL (manual only) | Employee records (encrypted salary account, last four digits shown; CSV directory without PAN or bank numbers); manual payroll runs: typed earnings and deductions summed in Decimal, approve (posts), pay (posts), void (reverses what was posted); admin and accountant only (D-49) | **Blocked B-03**: no PF, ESI, professional tax or TDS calculation, no statutory filing; never presented as compliant. Payslips not implemented |
| M12 Projects | PARTIAL | Projects for customers with four billing methods, tasks, staff (active employees, id / number / name only), budgets in hours or amount, timesheets in whole minutes (≤ 24 h per employee per day), project summary, "Invoice project" → one draft invoice (line layout per project, task, staff member or entry); time billed while the invoice is not void | Project expenses and billable expenses, project profitability report, timesheet approval |
| M13 Automation | PARTIAL | Transactional outbox, dispatcher with retry, dead letters and re-queue; job queue; recurring invoices and bills (`recurring.sweep` every 15 minutes, system actor, idempotent per occurrence) | Recurring journals, approval policies, reminders, workflow rules |
| M14 Security | PARTIAL | Suite SSO, `__Host-` session cookie, CSRF, CORS, seat check, role permissions (incl. the `employees` and `payroll` resources, admin and accountant only), tenant isolation, audit log, security events, rate limits, signed suite requests, organisation export and deletion | Custom roles; suite contracts unverified against the live platform (**B-01, B-02**); role matrix awaits owner approval (ADR-009, D-49) |
| M15 Integrations | NOT IMPLEMENTED | CSV import and export only | Webhooks, e-mail, PDF, payment gateway (**blocked B-05**; test mode only) |
| M16 Settings / Documents | PARTIAL | Organisation profile, number series (incl. DC-, PRT-, RB-, EMP-, PAY-, created on first use), payment terms, lock date, preferences; attachments (byte-type check, per-organisation folder, limits, safe download) | Document templates and PDFs, e-mail settings, orphan-file cleanup job; attachments on the records added 2026-12-18 (challans, recurring profiles, purchase returns, budgets, employees, payroll runs, projects) |

## Cross-cutting guarantees (verified)

- **Money:** decimal arithmetic only (`decimal.js`, NUMERIC(20,4)). A lint rule refuses `Number#toFixed`
  for amounts. Totals are always computed on the server, and client totals are never accepted.
- **Ledger integrity:** database triggers enforce balanced entries (CB003), append-only journals (CB001),
  the lock date (CB002) and line/entry consistency (CB004). Postings are idempotent per document action.
- **Tenant isolation:** one database per organisation, organisation taken from the session only. Another
  organisation's id gives 404 (or 422 `*_unknown` when it is a reference inside a request body).
- **Concurrency:** optimistic `version` on edits and row locks (`FOR UPDATE`) where balances or
  quantities are consumed: invoices, bills, credit notes, order lines (checked and when the order's status
  is re-evaluated), number series, the bill of a purchase return (returned quantities), recurring profiles
  (one occurrence at a time), projects (two invoice calls never bill one time entry twice) and payroll runs
  (approved and paid once). Advisory locks guard "one per" rules and each record's attachments.
- **Effects outside the database** (deleting attachment files) run only after the transaction commits
  (`afterCommit`), never for a rolled-back change.
- **Exactly-once effects:** `Idempotency-Key` on payments, refunds, transfers, categorisation and
  reimbursement. Outbox events are deduplicated per organisation by idempotency key. A recurring occurrence
  is made at most once (run row unique per profile and occurrence date, D-44); payroll postings use the keys
  `payroll_run:<id>:post` and `payroll_run:<id>:pay`.
- **Scheduled work:** the worker's `recurring.sweep` runs as the system actor (`SYSTEM_ACTOR`, recorded as
  such in the audit log); one organisation failing is logged and skipped, never stopping the others.
- **Statutory boundaries:** payroll is manual (D-50) and calculates no PF, ESI, professional tax or TDS;
  delivery challans generate no e-way bill; nothing is filed or simulated (B-03, B-04).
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
| *Found on 18 Dec 2026:* | | |
| Deleting a customer or vendor referred to only by a non-posting record (estimate, order, challan, recurring profile, project, purchase return) | Generic database conflict instead of a clear message | Every referring record is counted first; 409 "deactivate it instead" (D-52; `tests/cross-module/party-in-use.test.ts`) |

## Highest-value remaining work

1. M13 recurring journals and approval policies (the recurring sweep and idempotent posting are in place).
2. M10 billable expenses → invoice, including expenses on projects (M12).
3. M03 customer advance refunds; M16 attachments on the records added 2026-12-18.
4. M06 bank rules; M09 expense and HSN reports.
5. M15 webhooks with signatures (no provider needed); providers once the owner chooses them (B-05).
6. Deployment artefacts (Dockerfile, compose, `setup-env.sh`). Docker is not installed on the development
   machine, so they cannot be verified here.
7. M11 statutory payroll only once the owner supplies verified rules (B-03); until then payroll stays manual.
