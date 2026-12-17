# Cross-Module Communication Audit

Audit date: 2026-12-17. Scope: how modules talk to each other, and whether each business workflow (A–J)
works end to end with correct ledger effects. A workflow is marked **VERIFIED** only when an automated test
drives it through the HTTP API and checks the ledger and reports.

## 1. Communication mechanisms

| Mechanism | Where | Rule |
|---|---|---|
| **Synchronous public API** | A module imports another only through `src/modules/<m>/index.ts` (services, types). | The *owning* module writes its own tables. Sales never writes `journal_entries`; it calls `postingService.post()` inside its own transaction, so the document and its journal commit or fail together. |
| **Shared transaction** | `inTransaction(db, tx => …)`; services take `tx` from the caller. | A document change and its ledger effect and outbox event are one atomic unit. |
| **Transactional outbox** | `emitEvent(tx, …)` in the same transaction → `outbox_events` → BullMQ `outbox.dispatch` → `EventBus` → handlers (de-duplicated in `processed_events`). | Used for side effects that may run later (notifications, webhooks, search, automation). **No financial posting depends on an event.** |
| **Shared helpers** | `src/modules/shared/` (`document-lines`, `settlement`, `document-posting`, `purchase-posting`). | Pure calculation plus item look-up; no writes. Bills, vendor credits and expenses share one purchase posting rule; invoices and credit notes one sales rule (a credit is the exact mirror). |
| **Reversal hook (dependency inversion)** | `postingService.onReverse(name, hook)`; registered by banking. | Called inside the reversing transaction before the reversal is posted. Banking refuses reversal of reconciled entries and releases statement lines the entry explained, so voiding a payment, expense or transfer in any module keeps banking consistent without accounting importing banking. |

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
  (inside sales: estimate ─▶ sales-order ─▶ invoice ─▶ order-links; inside purchases: purchase-order ─▶ bill ─▶ order-links)
expenses ─▶ accounting, customers, vendors, gst, settings, security, shared
documents ─▶ security, shared   (reads other modules' records only to check an attachment target exists)
customers, vendors, inventory, sales, purchases, expenses ─hook─▶ documents at run time
  (shared/record-lifecycle: a deleted record's attachments are removed in the same transaction, files after commit)
banking ─▶ accounting, sales, purchases, security          (accounting ─hook─▶ banking at run time)
reports ─▶ accounting, settings
```

Customers do **not** depend on Sales (customer history is read from the ledger), which keeps the graph acyclic.

### Event subscribers

Events emitted today (the generated catalogue is in `docs/api/API_SPECIFICATION.md` §5): settings updated,
journal posted, customer/vendor created/updated/deleted, item created/updated, invoice
approved/sent/voided/payment applied (payment or credit), customer payment recorded/voided, credit note
approved/applied/refunded/voided, bill approved/voided/payment applied, vendor payment recorded/voided, vendor
credit approved/applied/refunded/voided, expense submitted/approved/rejected/reimbursed/reimbursement
voided/voided, bank transfer recorded/voided, statement imported, statement line explained/released,
reconciliation completed/undone. Lock-date changes and tax-rate changes are recorded in the audit log only.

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

Credit notes and refunds: see the credits workflow (`tests/cross-module/credits.test.ts`). **Not covered:** delivery challans.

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

### G. Projects — **NOT IMPLEMENTED**.

### H. Automation / recurring — **PARTIAL**: outbox and job infrastructure verified; no recurring documents,
approval rules, reminders or notifications.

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
