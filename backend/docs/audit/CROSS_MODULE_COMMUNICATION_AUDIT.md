# Cross-Module Communication Audit

Audit date: 2026-12-17, updated 2026-12-18 for recurring invoices and bills, delivery challans, purchase
returns, budgets, employees and payroll, and projects (workflows G, H and K–O). Scope: how modules talk to
each other, and whether each business workflow (A–O) works end to end with correct ledger effects. A
workflow is marked **VERIFIED** only when an automated test drives it through the HTTP API and checks the
ledger and reports.

## 1. Communication mechanisms

| Mechanism | Where | Rule |
|---|---|---|
| **Synchronous public API** | A module imports another only through `src/modules/<m>/index.ts` (services, types). | The *owning* module writes its own tables. Sales never writes `journal_entries`; it calls `postingService.post()` inside its own transaction, so the document and its journal commit or fail together. |
| **Shared transaction** | `inTransaction(db, tx => …)`; services take `tx` from the caller. | A document change and its ledger effect and outbox event are one atomic unit. |
| **Transactional outbox** | `emitEvent(tx, …)` in the same transaction → `outbox_events` → BullMQ `outbox.dispatch` → `EventBus` → handlers (de-duplicated in `processed_events`). | Used for side effects that may run later (notifications, webhooks, search, automation). **No financial posting depends on an event.** |
| **Shared helpers** | `src/modules/shared/` (`document-lines`, `settlement`, `document-posting`, `purchase-posting`). | Pure calculation plus item look-up; no writes. Bills, vendor credits and expenses share one purchase posting rule; invoices and credit notes one sales rule (a credit is the exact mirror). |
| **Reversal hook (dependency inversion)** | `postingService.onReverse(name, hook)`; registered by banking. | Called inside the reversing transaction before the reversal is posted. Banking refuses reversal of reconciled entries and releases statement lines the entry explained, so voiding a payment, expense or transfer in any module keeps banking consistent without accounting importing banking. |
| **Scheduled job** | Worker job `recurring.sweep` (BullMQ `maintenance` queue, every 15 minutes; `runRecurringSweep` in `src/jobs/processors/job-processors.ts`) → for each active organisation, as `SYSTEM_ACTOR`: `recurringInvoiceService.generateAllDue`, then `recurringBillService.generateAllDue`. | The recurring services create documents only through `invoiceService` / `billService`. Idempotent per (profile, occurrence date); one failing organisation is logged and skipped. |
| **Read-only lookup** | `employeeLookup` exported by `src/modules/employees/index.ts`, used by projects through `staffDirectory`. | `requireActive` (an active employee for a staff assignment or time entry), `activeOptions`, `briefs`, `displayNames`: projects see id, number, name and active status only — never pay, bank, PAN or contact details. Only the employees module writes employee tables. |
| **Derived link status** | A source record keeps a nullable link to the document it made (`delivery_challans.invoice_id`, `purchase_returns.vendor_credit_id`, `time_entries.invoice_id`), `ON DELETE SET NULL`. | *Invoiced*, *credited* and *billed* are read from the linked document's status (not void), never stored, so voiding it in its own module, or deleting the draft, frees the source without a call back. Recurring run rows also lose their `invoice_id` / `bill_id` when a generated draft is deleted, but the run row stays, so that occurrence is never made again (D-44). The same links are read back, read-only through Prisma relations (sales does not import projects), as `origins` on one-invoice and one-bill responses: recurring profile, delivery challan, project; recurring bill profile. |

### Calls added on 2026-12-18 (verified in code)

No feature writes another module's tables; each goes through the owning service.

| Caller | Calls | Transaction | Result |
|---|---|---|---|
| `deliveryChallanService.createInvoice` (sales) | `invoiceService.createIn` | Same as the challan link | Draft invoice; challan *invoiced* while it is not void |
| `recurringInvoiceService` (sales) | `invoiceService.createIn`, then `invoiceService.approve` when the profile approves automatically | Create: with the run row and schedule; approve: its own | Draft, or approved and posted, invoice per occurrence |
| `recurringBillService` (purchases) | `billService.createIn`, then `billService.approve` when the profile approves automatically | Same pattern | Draft, or approved and posted, bill per occurrence |
| `purchaseReturnService.createVendorCredit` (purchases) | `vendorCreditService.createIn` | Same as the return link | Draft vendor credit; return *credited* while it is not void |
| `payrollService` (employees) | `postingService.post` (approve, pay), `postingService.reverse` (void), `accountService.requireUsable` | Same as the status change | Journal entries with keys `payroll_run:<id>:post` / `:pay` |
| `budgetService` (accounting) | `LedgerRepository.accountMonthlyTotals` | Read only | Actuals from posted ledger lines |
| `projectBillingService.invoice` (projects) | `invoiceService.createIn` (sales `index.ts`) | Same as marking the time billed | One draft invoice per call |
| `projectService`, `timeEntryService` (projects) | `employeeLookup.requireActive`, `activeOptions`, `briefs`, `displayNames` (employees `index.ts`) | Read only | Id, number, name, active status only |
| `runRecurringSweep` (worker) | `recurringInvoiceService.generateAllDue`, `recurringBillService.generateAllDue` | One per occurrence | As the system actor, every active organisation |

### Module dependency graph (verified from imports, no cycles)

```
settings ─▶ security
accounting ─▶ settings, security
gst ─▶ security
customers ─▶ accounting, gst, security
vendors ─▶ accounting, gst, security
inventory ─▶ accounting, gst, security
shared/document-lines ─▶ inventory
sales ─▶ customers, accounting, gst, settings, security, shared
purchases ─▶ vendors, accounting, gst, settings, security, shared
  (inside sales: estimate ─▶ sales-order ─▶ invoice ─▶ order-links; delivery-challan ─▶ invoice; recurring-invoice ─▶ invoice;
   inside purchases: purchase-order ─▶ bill ─▶ order-links; purchase-return ─▶ bill, vendor-credit; recurring-bill ─▶ bill)
shared/recurrence, shared/stored-lines   pure helpers (schedule dates, stored line → line input), no module imports
expenses ─▶ accounting, customers, vendors, gst, settings, security, shared
employees ─▶ accounting, gst, settings, security
projects ─▶ customers, employees (employeeLookup only), sales (invoiceService), accounting, gst, security
worker jobs ─▶ sales, purchases   (recurring.sweep calls recurringInvoiceService / recurringBillService)
documents ─▶ security, shared   (reads other modules' records only to check an attachment target exists)
customers, vendors, inventory, sales, purchases, expenses ─hook─▶ documents at run time
  (shared/record-lifecycle: a deleted record's attachments are removed in the same transaction, files after commit)
banking ─▶ accounting, sales, purchases, security          (accounting ─hook─▶ banking at run time)
reports ─▶ accounting, settings
```

Customers do **not** depend on Sales (customer history is read from the ledger), which keeps the graph acyclic.
Sales, purchases and employees do not import projects, so the new edges add no cycle. To refuse deleting a
party that is still referred to, the customer and vendor repositories (`hasActivity`) check, read-only and
without importing those modules, whether any ledger line, document (invoice or bill, payment, credit note or
vendor credit, estimate, order, challan, purchase return, expense), recurring profile or project refers to
it; the user then gets 409 "deactivate it instead" (D-52).

### Event subscribers

Events emitted today (the generated catalogue is in `docs/api/API_SPECIFICATION.md` §5): settings updated,
journal posted, customer/vendor created/updated/deleted, item created/updated, invoice
approved/sent/voided/payment applied (payment or credit), customer payment recorded/voided, credit note
approved/applied/refunded/voided, bill approved/voided/payment applied, vendor payment recorded/voided, vendor
credit approved/applied/refunded/voided, expense submitted/approved/rejected/reimbursed/reimbursement
voided/voided, bank transfer recorded/voided, statement imported, statement line explained/released,
reconciliation completed/undone. Added 2026-12-18: delivery challan issued/delivered/returned/reopened/
voided/invoiced, recurring invoice invoice created/stopped/resumed/expired, recurring bill bill created,
purchase return returned/credited/voided, payroll run approved/paid/voided (run totals only — per-employee pay
never leaves the module in an event), project created/invoiced. Lock-date changes and tax-rate changes are
recorded in the audit log only, as are budgets, employee records, recurring bill stop/resume and time entries.

**Finding:** no production handler is subscribed yet. Delivery, retry, dead-lettering, re-queue and
at-most-once handling are proven by `tests/integration/outbox.test.ts` using test handlers. Consumers
(notifications, automation rules, webhooks) arrive with modules M13/M15.

## 2. Workflow results

### A. Order to cash — **VERIFIED (invoice and payment scope)**

Customer → Invoice (draft → approve → sent) → Payment → Allocation → Journal → Ledger → Reports.
Test: `tests/cross-module/order-to-cash.test.ts`.

| Step | Ledger effect (verified) |
|---|---|
| Invoice approved (₹50,000 + 18% intra-state) | Dr Accounts Receivable (customer) 59,000 · Cr Sales 50,000 · Cr Output CGST 4,500 · Cr Output SGST 4,500 |
| Inter-state invoice | Cr Output IGST instead of CGST/SGST |
| Payment received ₹20,000, allocated | Dr Undeposited Funds (or the chosen bank) 20,000 · Cr AR (customer) 20,000; invoice `partially_paid`, balance 39,000 |
| Payment voided | Reversal entry; allocations released; invoice back to `approved`/`sent` |
| Invoice voided (no payments) | Reversal dated on the invoice date |
| Reports | Trial balance balanced; P&L income = 50,000; balance-sheet `balanced`; AR ageing documents = AR ledger (difference 0); GST summary output = posted output tax; customer statement closing = ledger |

Also verified: drafts have no ledger effect; approved invoices cannot be edited; credit limit; lock date;
idempotent payment retries (one payment, one journal); concurrent payments cannot over-pay an invoice
(one succeeds, the rest get 422); concurrent invoice numbering is unique and gap-free; another
organisation's customer id is refused like an unknown id.

**Estimates and sales orders — VERIFIED** (`tests/cross-module/orders.test.ts`):
Estimate (draft → sent → accepted) → convert → draft invoice *or* sales order (confirmed) → invoices whose
lines link to the order's lines → order closes itself when fully invoiced → reopens when an invoice is voided.

| Step | Effect (verified) |
|---|---|
| Estimate / sales order saved, sent, accepted, confirmed | No journal entry (D-34); GST and totals identical to an invoice of the same lines |
| Convert estimate | Draft invoice or order with `estimateId`; estimate `converted`; deleting the draft → estimate `accepted` again (D-36); an expired, unaccepted estimate is refused (`estimate_expired`) |
| Invoice 6 of 10 widgets + 1 of 4 installations against the order | Invoice posts as usual; order `partially_invoiced`, per-line billed / remaining quantities |
| Invoice 5 more widgets (only 4 left) | 422 `order_quantity_exceeded` — drafts count, the order row is locked during the check (D-35) |
| `POST /sales-orders/:id/invoice` | Draft for exactly what is left; the fixed ₹400 discount, ₹100 of which the first invoice used, carries over as ₹300 (D-42) |
| Last invoice approved | Order `closed` (automatic), outbox `sales.sales_order.closed {automatic:true}`. The order row is locked before its status is re-evaluated, so two invoices approved or voided at once cannot leave it in the wrong state |
| That invoice voided | Order `confirmed` again, outbox `sales.sales_order.reopened {automatic:true}`; invoicing the rest again gives back the voided invoice's quantity and its ₹300 discount |
| Quantity 0 on a linked line | 422 `line_invalid` ("Quantity must be greater than zero") |
| Other customer / unknown line / another organisation's line | 422 `sales_order_other_customer` / `sales_order_line_unknown` (both for another org's line) |

Credit notes and refunds: see the credits workflow (`tests/cross-module/credits.test.ts`). Delivery challans:
workflow K. Recurring invoices: workflow H.

### B. Procure to pay — **VERIFIED (bill and payment scope)**

Vendor → Bill → Vendor payment → Allocation → Journal → Reports. Test: `tests/cross-module/procure-to-pay.test.ts`.

| Step | Ledger effect (verified) |
|---|---|
| Bill approved (registered vendor, intra-state, ₹13,000 + 18%) | Dr Expense 13,000 · Dr Input CGST 1,170 · Dr Input SGST 1,170 · Cr Accounts Payable (vendor) 15,340 |
| Reverse-charge bill (₹5,000 @ 18%) | Dr Expense 5,000 · Dr Input CGST/SGST 450 + 450 · Cr GST Payable (RCM) 450 + 450 · Cr AP 5,000 |
| Vendor payment | Dr AP (vendor) · Cr paid-through bank/cash account |
| Reports | AP ageing reconciles to the AP ledger; GST summary shows RCM liability and input credit; vendor balances match the ledger |

Also verified: vendor bank account encrypted at rest and masked; a duplicate vendor bill number is refused;
an unregistered vendor cannot charge GST; payment from a non-cash/bank account is refused.

**Purchase orders — VERIFIED** (`tests/cross-module/orders.test.ts`): draft → issued → `POST /purchase-orders/:id/bill`
(draft bill with the vendor's number, lines linked) → bill approved and posted → order `closed` automatically →
bill voided → order `issued` again; over-billing refused (`order_quantity_exceeded`); an order with bills that are
not void cannot be voided (`order_billed`); drafts are deleted, not voided; edit / delete / close / reopen by
hand and list filters (vendor, status, search) are covered. Vendor credits (debit notes): see `tests/cross-module/credits.test.ts`.
Purchase returns: workflow L. Recurring bills: workflow H.

### C. Inventory — **NOT IMPLEMENTED**

Items flow into invoices and bills (description, rate, HSN, tax, account defaults). Stock quantities,
purchase receipts, stock valuation and COGS are not implemented; stock tracking is refused explicitly
(`inventory_tracking_unavailable`) rather than silently ignored. Blocked on the costing-method decision (B-07).

### D. GST — **VERIFIED (calculation and books-level liability)**

Organisation registration → place of supply → intra/inter-state split → output tax on invoices → input tax
and RCM on bills → GST summary report. Unit tests cover the calculator (inclusive/exclusive, rounding,
exempt/nil/non-GST, IGST, CGST = SGST). Composition and unregistered organisations cannot charge GST.
**Not covered:** GSTR-1/3B preparation, e-invoice, e-way bill (blocked, never simulated), blocked credits, TDS/TCS.

### E. Expenses — **VERIFIED** (`tests/cross-module/expenses.test.ts`)

Expense (draft) → GST computed with the bill rules (intra/inter-state; supplier who cannot charge GST refused) →
submit → approve (posts Dr expense + claimable Input GST / Cr paid-through account or Employee
Reimbursements; staff cannot approve) or reject → corrected and resubmitted → reimbursement (idempotent,
once per approval under concurrency; Dr Employee Reimbursements / Cr bank or cash) → void reimbursement →
reimburse again → void expense (reversal; refused while reimbursed). Trial balance balanced; GST summary
includes expense input tax and excludes the voided expense.

### F. Banking — **VERIFIED** (`tests/cross-module/banking.test.ts`)

Bank account (ledger account + encrypted number) → transfer (idempotent) → CSV statement import (invalid file
refused whole; re-import skips duplicates) → a payment already recorded in **Sales** is suggested and matched →
lines categorised as owner capital (posting), bank charges, transfer, a **Purchases** vendor payment that
pays a bill, and a **Sales** customer payment that pays an invoice → voiding that customer payment in Sales
releases the statement line and reopens the invoice (reversal hook) → concurrent categorisation of one line
creates one transfer → reconciliation completes only at zero difference → reconciled vendor payment,
transfer and categorisations cannot be reversed from any module → undo → a voided transfer leaves the
reconciliation in progress → trial balance balanced and the bank balance equals the ledger. Organisation
9002 gets 404 for 9001's lines and accounts.

### F2. Documents / attachments — **VERIFIED** (`tests/cross-module/attachments.test.ts`)

Bill / expense / journal / any listed record → `POST /attachments` (raw bytes) → type detected from the
bytes → file written under a random name in the organisation's folder → metadata row, audit entry and
`documents.attachment.added` in one transaction → list / download (record permission re-checked, safe
headers; the file is streamed with `pipeline`, so a cancelled download releases the file) → remove (row, audit,
event; the file is deleted after commit). Another organisation's attachment or record is a 404; staff cannot
attach to a manual journal (no accounting edit); viewers can download but not upload; removing needs `delete`,
so staff can attach but not remove (D-40). Deleting a draft bill or an unused customer removes its files, rows
and stored bytes, with an audit entry and event per file (D-41); a later upload to that record is a 404. A row
whose file is missing from disk is a 404 (and a logged warning), not a 500.

### G. Projects and timesheets → invoice — **VERIFIED** (`tests/cross-module/projects-timesheets.test.ts`, `operations-cross-module.test.ts`)

Customer (Customers) → project with tasks and staff (active employees, read through `employeeLookup`) → time
entries in whole minutes (staff of an active project only; at most 24 hours per employee per day across
projects, held by an advisory lock per employee and day) → `POST /projects/:id/invoice` (needs
`projects:create` **and** `sales:create`) → `invoiceService.createIn` makes **one draft invoice** in the same
transaction, the time entries are linked to it and the project's invoice is recorded in `project_invoices`.

| Step | Effect (verified) |
|---|---|
| Time logged, project invoiced | No journal entry until the draft invoice is approved in Sales; the invoice then posts like any invoice (D-07) |
| Project hours / task hours / staff hours | Hours × the project / task / staff rate (hours rounded half-up to 2 decimals); default one line per task (per staff member for staff hours); `lineLayout` may ask for one line for the project, per task, per staff member or per entry where the billing method allows it (`line_layout_not_allowed` otherwise) |
| Fixed cost | Invoiced in parts, never beyond what is left of the price; time is tracked but never invoiced |
| Invoice voided, or draft deleted | The time is unbilled again (derived: billed only while the invoice is not void) and can be invoiced again |
| Two invoice calls at once | The project row is locked; each time entry is billed once |
| Deletion | Projects, tasks and staff with time are refused (409 `project_in_use`, `task_in_use`, `staff_in_use`) |

Permissions (viewers read only; staff log time; invoicing also needs `sales:create`), organisation
isolation, and the `projects.project.created` / `projects.project.invoiced` events and audit entries are covered.
**Not covered:** project expenses, profitability report, timesheet approval (not implemented).

### H. Automation / recurring — **PARTIAL**: outbox and job infrastructure verified; recurring invoices and bills **VERIFIED**; no recurring journals, approval rules, reminders or notifications.

Recurring invoice / bill profile (Sales / Purchases) → the worker's `recurring.sweep` every 15 minutes, or
"Create due now", or a profile that starts today → per occurrence, in one transaction: lock the profile, claim
the run row (unique per profile and occurrence date), `invoiceService.createIn` / `billService.createIn`
(draft), move the schedule on → if the profile approves automatically, `invoiceService.approve` /
`billService.approve` in its own transaction (a failed approval leaves the draft and records why on the
profile). Tests: `tests/cross-module/recurring-invoices.test.ts`, `recurring-bills.test.ts`,
`recurring-sweep.test.ts`, unit `recurrence.test.ts`.

| Step | Effect (verified) |
|---|---|
| Draft made | No journal entry (D-07) |
| Made with automatic approval | The invoice / bill is approved and posted to the ledger like a hand-made one |
| Repeated, overlapping or concurrent passes; "Create due now" clicked twice | One document per occurrence; a deleted generated draft is not made again |
| Missed occurrences | Made once each, oldest first, at most 24 per profile per pass |
| Stop / resume / end date | Nothing is made while stopped; resuming skips the missed dates; the profile expires after its last occurrence |
| Sweep over all organisations | Runs as `SYSTEM_ACTOR`; an organisation whose database cannot be reached is logged and skipped, the others still run |
| Generated bill number | `<profile number>/<YYYYMMDD>` (D-45); a duplicate vendor bill number fails that occurrence, which is recorded and retried |

Approval permission: a profile that approves automatically can be set, changed or resumed only by someone
with the approve permission; bills that such a profile makes when a user without `purchases:approve` clicks
"Create due now" stay drafts and the profile says why.

### I. Settings → numbering → documents → tax defaults — **VERIFIED**

Settings provide numbering (row-locked series; a changed series is picked up by the next document, e.g.
`JV/26-27/0500`), default payment terms → due dates, prices-include-tax, rounding, organisation state →
supply type, GST registration → whether tax may be charged, and the lock date → posting refusal (service
and database). Defaults (settings, terms, series, chart of accounts, tax rates) are created atomically at
organisation provisioning.

### J. Security — **VERIFIED**

Suite SSO assertion → `__Host-` session cookie → organisation resolved from the session (never from the
client) → seat check → role → permission per route (`x-permission` in the OpenAPI) → tenant database.
Tests: `sso`, `session`, `access-control`, `tenant-isolation`, `foundation` (CSRF, CORS, headers),
`rate-limit`, plus permission refusals inside OTC/P2P (staff cannot approve, viewer cannot create, CSV
export needs the export permission). Contracts B-01/B-02 remain unverified against the live suite.

### K. Delivery challan → invoice — **VERIFIED** (`tests/cross-module/delivery-challans.test.ts`, `operations-cross-module.test.ts`)

Challan (draft → open → delivered / returned; void with a reason; "Convert to open") → `POST
/delivery-challans/:id/invoice` → `invoiceService.createIn` makes one **draft** invoice with the challan's
customer, lines and prices in the same transaction and links it (`delivery_challans.invoice_id`).

| Step | Effect (verified) |
|---|---|
| Challan saved, opened, delivered, returned | No journal entry ever (D-46); GST computed as on a sales document, for the printed challan only; no e-way bill (B-04) |
| Converted to invoice | Draft invoice; the challan lists as *invoiced* (derived) and cannot be edited, returned, voided, reopened or invoiced again |
| Invoice refused while being made | Nothing changes: invoice and link are one transaction |
| Invoice approved, then voided | The invoice posts and reverses as usual; the challan is free again and can be invoiced again |

Inactive customer, state machine, list filters, outbox events and audit, permissions (viewer reads; staff
work but cannot void or delete) and organisation isolation are covered.

### L. Purchase return → vendor credit — **VERIFIED** (`tests/cross-module/purchase-returns.test.ts`, `operations-cross-module.test.ts`)

Approved bill → return line by line (`GET /bills/:id/returnable-quantities`: billed less what not-void returns
already took; the bill row is locked during the check) → draft → returned (`purchases:approve`; nothing is
posted) → `POST /purchase-returns/:id/vendor-credit` → `vendorCreditService.createIn` makes one **draft**
vendor credit in the same transaction (dated the later of today and the return date) and links it.

| Step | Effect (verified) |
|---|---|
| Return valued | As billed (rate, GST, a fixed bill discount shared by quantity; reverse charge excludes the tax from the total); no journal entry (D-47) |
| Vendor credit approved | Posts the debit note like any vendor credit (mirror of the bill); applied to the bill, the bill owes less |
| Vendor credit voided or deleted | The return is no longer *credited* (derived) and may be credited again |
| Concurrent returns of one bill line | Never exceed the billed quantity |

Refusals (draft or void bill, another bill's line, repeated lines, zero quantity, date before the bill, a bill
voided since the draft), permissions (viewer reads; staff draft but cannot mark returned) and organisation
isolation are covered. **Not covered:** stock movement (not implemented, B-07).

### M. Ledger → Budget vs Actuals — **VERIFIED** (`tests/cross-module/budgets.test.ts`, `operations-cross-module.test.ts`)

Budget (income and expense accounts, monthly / quarterly / half-yearly / yearly) → `GET
/budgets/:id/vs-actuals` → `accountMonthlyTotals` (ledger repository) sums posted journal lines per account
and month in SQL; income = credits − debits, expense = debits − credits. Nothing is posted by a budget.

| Step | Effect (verified) |
|---|---|
| Approved invoice / approved expense / manual journal | Appear as actuals in their month |
| Reversal or void | Reduces the actual in the period the reversal is dated (a voided invoice is reversed on its own date) |
| Payroll run approved, then voided | Its salary expense is the actual, and disappears again after the void |
| Prefill from the previous year's actuals | Per account and period, adjusted by a percentage in Decimal (half-up, 2 decimals), never below zero |

A January financial year (organisation 9002), tenant isolation and permissions (staff no access; viewer
read-only) are covered.

### N. Employees → manual payroll → ledger — **VERIFIED** (`tests/cross-module/employees-payroll.test.ts`, `operations-cross-module.test.ts`)

Employee (salary account number encrypted, last four digits returned) → draft payroll run from typed earnings
and deductions (the server only adds them up, in Decimal) → approve → `postingService.post` (key
`payroll_run:<id>:post`): Dr salary expense (gross) / Cr net pay payable (net) / Cr payroll deductions payable
(deductions) → pay → `postingService.post` (key `payroll_run:<id>:pay`): Dr net pay payable / Cr the bank or
cash account → void → `postingService.reverse` of the payment, then of the approval.

| Step | Effect (verified) |
|---|---|
| Draft | No journal entry |
| Approve, also when sent twice at once | One journal entry; refused in a locked period |
| Pay | One payment entry |
| Void a paid run | Both entries reversed |
| Overlapping periods, inactive employees | Refused at create and again at approval |
| Defaults | Accounts are suggested only when they already exist in the chart; none are created |

**Manual only:** no PF, ESI, professional tax or TDS is calculated and nothing is filed (D-50, B-03). Staff
and viewers get 403 on every employees and payroll endpoint (D-49); organisation isolation is covered; the
CSV export leaves out PAN and bank details.

### O. Modules working together — **VERIFIED** (`tests/cross-module/operations-cross-module.test.ts`, `party-in-use.test.ts`)

In one organisation, against the ledger: a recurring invoice makes an approved invoice that a payment settles;
a challan becomes an invoice, is freed when that invoice is voided and is invoiced again; a purchase return
becomes a vendor credit that lowers what the bill owes; a payroll posting is the actual in Budget vs Actuals
until the run is voided; project time becomes a draft invoice and is unbilled again when it is voided. The
trial balance stays balanced throughout and organisation 9002 sees none of it. A customer or vendor referred
to only by a project, challan, recurring profile, estimate or order is refused deletion with 409
"deactivate it instead"; an unused one is still deleted.

## 3. Invariants checked by automated tests

| Invariant | How |
|---|---|
| Every journal balances | CB003 deferred trigger (an unbalanced commit is rejected) + posting validation + trial balance in tests |
| Posted journals are immutable | CB001 trigger (update/delete refused) |
| Nothing posts on or before the lock date | Posting service + CB002 trigger |
| AR = open invoices − unapplied payments; AP likewise | Ageing reconciliation (`difference = 0`) |
| Customer/vendor statements tie to the ledger | Statement opening/closing filtered by party (bug found and fixed in this audit) |
| A document is posted at most once; a payment is recorded at most once | Idempotency keys on postings and on payment requests |
| Amount paid never exceeds the document total | Row locks + `settle()` + database CHECK constraints |
| Organisation A never sees organisation B's data | Database per organisation + 404/422 tests |
| Credits applied never exceed what was settled; a credit's balance = total − applied − refunded ≥ 0 | Row locks + CHECK constraints (`invoices_credits_applied`, `credit_notes_amounts`, …) |
| An expense is reimbursed at most once per approval | Row lock + Idempotency-Key + versioned posting key + CHECK `expenses_reimbursement` |
| A statement line never points at a reversed entry; an entry explains at most one line per bank account | Reversal hook (same transaction) + trigger `bank_statement_lines_one_per_entry` |
| A reconciled transaction cannot change | Reversal hook refuses (`reconciled_transaction`); one reconciliation in progress per account (trigger) |
| No order line is invoiced / billed beyond its ordered quantity | Order row lock + quantity check over every non-void document (drafts included), re-checked at approval; CHECKs on quantities > 0 |
| An order's status follows its documents | Auto close on approval of the last document, auto reopen on void (same transaction), outbox events |
| Re-importing a statement never duplicates lines | Unique `(bank_account_id, dedupe_hash)` + skip-duplicates insert |
| A recurring occurrence makes at most one invoice or bill | Profile row lock + run row unique per (profile, occurrence date), kept when the generated draft is deleted; concurrent-pass tests |
| A bill line is never returned beyond what was billed | Bill row lock + check over every return that is not void; concurrent-return test |
| A time entry is billed on at most one live invoice | Project row lock + unbilled entries locked and re-read in the invoicing transaction; concurrent-invoice test |
| One employee logs at most 24 hours per day across projects | Advisory lock per (employee, day) + check; CHECK `time_entries_minutes` (1–1,440) |
| A payroll run posts once on approval and once on payment | Row lock + state check + posting keys `payroll_run:<id>:post` / `:pay`; CHECKs tie `approved_at`, `paid_at`, `voided_at` to the status |
| Challans, returns and project time are free again when their document is voided | Status derived from the linked document (not void), never stored; links `ON DELETE SET NULL` |
