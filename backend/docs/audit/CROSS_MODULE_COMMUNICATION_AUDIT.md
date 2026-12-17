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
| **Shared helpers** | `src/modules/shared/` (`document-lines`, `settlement`). | Pure calculation plus item look-up; no writes. |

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
reports ─▶ accounting, settings
```

Customers do **not** depend on Sales (customer history is read from the ledger), which keeps the graph acyclic.

### Event subscribers

Events emitted today (21 contracts; catalogue in `docs/api/API_SPECIFICATION.md` §5): settings updated,
journal posted, customer/vendor created/updated/deleted, item created/updated, invoice
approved/sent/voided/payment applied, customer payment recorded/voided, bill approved/voided/payment applied,
vendor payment recorded/voided. Lock-date changes and tax-rate changes are recorded in the audit log only.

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

**Not covered (not implemented):** estimates, sales orders, delivery challans, credit notes, refunds.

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

**Not covered:** purchase orders, vendor credits, debit notes.

### C. Inventory — **NOT IMPLEMENTED**

Items flow into invoices and bills (description, rate, HSN, tax, account defaults). Stock quantities,
purchase receipts, stock valuation and COGS are not implemented; stock tracking is refused explicitly
(`inventory_tracking_unavailable`) rather than silently ignored. Blocked on the costing-method decision (B-07).

### D. GST — **VERIFIED (calculation and books-level liability)**

Organisation registration → place of supply → intra/inter-state split → output tax on invoices → input tax
and RCM on bills → GST summary report. Unit tests cover the calculator (inclusive/exclusive, rounding,
exempt/nil/non-GST, IGST, CGST = SGST). Composition and unregistered organisations cannot charge GST.
**Not covered:** GSTR-1/3B preparation, e-invoice, e-way bill (blocked, never simulated), blocked credits, TDS/TCS.

### E. Expenses — **NOT IMPLEMENTED** (can only be recorded as bills or manual journals today).

### F. Banking — **NOT IMPLEMENTED** (payments post to bank/cash accounts; no statements or reconciliation).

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
