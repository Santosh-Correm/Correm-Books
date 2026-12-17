# Decision Log — CORREM BOOKS backend

Every architecture, accounting and compliance decision that the requirements did not settle. Each entry
says who must confirm it. **"Owner approval required"** entries are engineering defaults chosen so the
work could continue; they are reversible and must be confirmed (or changed) by the owner before production.

Status values: `Adopted` (engineering decision within the brief) · `Owner approval required` · `Blocked`
(cannot proceed without external input).

---

## Architecture (ADR)

| ID | Decision | Why | Status |
|---|---|---|---|
| ADR-001 | **Modular monolith**: one Node/Express/TypeScript service; modules under `src/modules/<module>/` with routes → controllers → services → repositories → Prisma. A module is used by others **only** through its `index.ts`. | Brief: modular monolith, strict stack. | Adopted |
| ADR-002 | **Database per organisation** (control DB + one tenant DB per organisation, created on first sign-in). Every tenant table also carries `organisation_id` (FK to a single pinned `org_identity` row) as a second guard. | Suite rule "per-organisation data folder"; strongest isolation; 410 delete = drop DB. | **Owner approval required (D-01)** |
| ADR-003 | Prisma 7.10.1 (`prisma-client` generator, `@prisma/adapter-pg`), two schemas (control, tenant); tenant schema split per module under `prisma/tenant/schema/`. | Locked stack; per-module files keep ownership visible. | Adopted |
| ADR-004 | Migrations are Prisma migration folders with a mandatory `down.sql`, wrapped in one transaction, applied by `npm run migrate` which stops on production until `--approve`. | Suite migration rule. | Adopted |
| ADR-005 | **Single ledger writer**: only `postingService` (accounting module) inserts journal entries; documents post through it with an idempotency key `<document>:<id>:<action>`. | One place enforces double entry, lock date, sub-ledgers, idempotency. | Adopted |
| ADR-006 | **Database guards** in addition to service rules: append-only journals (CB001), lock-date trigger (CB002), deferred balanced-entry constraint trigger (CB003), line/entry consistency (CB004), CHECK constraints on every document total. | Defence in depth: holds even if application code is bypassed. | Adopted |
| ADR-007 | Transactional **outbox** (`outbox_events` written in the business transaction) dispatched by BullMQ; consumers de-duplicate with `processed_events`. | No lost or duplicated events; no financial side effect relies on a job alone. | Adopted |
| ADR-008 | Optimistic concurrency with a `version` column on editable records (`409 CONCURRENT_UPDATE`); row locks (`SELECT … FOR UPDATE`, sorted id order) for money movements between documents. | Lost-update and over-allocation protection; deadlock-free. | Adopted |
| ADR-009 | App roles `admin`, `accountant`, `staff`, `viewer` mapped from the suite role; unknown roles get `viewer`. Permission matrix in `src/platform/permissions/permissions.ts`, enforced in the backend per resource and action. | Suite sends a role; the app must check in the backend. | **Owner approval required** (mapping and matrix) |
| ADR-010 | Money: decimal strings in the API, `NUMERIC(20,4)` holding 2-decimal values, `decimal.js` (ROUND_HALF_UP) in code. `Number#toFixed` is banned by lint; Prisma's Decimal is converted through its string form. | Never float arithmetic for money. | Adopted |
| ADR-011 | Financial creates (payments) require an `Idempotency-Key` header; key claim, work and stored response share one transaction; a retry returns the original response with `Idempotent-Replayed: true`. | No double payment on retries. | Adopted |
| ADR-012 | Partial-update bodies are built by `updateBodyOf()`, which refuses top-level `.default()` fields (Zod 4 applies defaults inside `.optional()`, which would overwrite stored values on every edit). | Found during this audit; prevents a silent data-overwrite class of bug. | Adopted |

## Accounting and compliance (D)

| ID | Decision | Status |
|---|---|---|
| D-01 | Database per organisation (see ADR-002). | Owner approval required |
| D-02 | **Period locking** is a single organisation **lock date** (books closed up to and including it), changed only with `accounting:approve`, audited (`books.locked` / `books.unlocked`), and enforced by the posting service *and* a database trigger. A period table can be added later without changing postings. | Owner approval required |
| D-03 | Accounts Receivable and Accounts Payable are **system-only** control accounts: users cannot create another AR/AP account; every AR line needs a customer and every AP line a vendor; party ids are allowed only on AR/AP lines. | Adopted |
| D-04 | A journal created by a document can be reversed only by **voiding the document** (manual reversal refused with `document_journal`). | Adopted |
| D-05 | Voiding reverses the posting **on the original document date** (so the document never existed in any period); refused if that date is locked — use a credit note instead (credit notes are not yet implemented). | Owner approval required |
| D-06 | An **approved invoice/bill cannot be edited**; correct by void (if unpaid) or credit/debit note. | Adopted (Zoho-like) |
| D-07 | Invoices post on **approval**, not on creation; drafts have no ledger effect. Zero-value documents post nothing. | Adopted |
| D-08 | **Credit limit** is enforced at invoice approval (ledger receivable + new invoice > limit → 422). No override flow yet. | Owner approval required (block vs warn) |
| D-09 | GST may be charged on sales only when the organisation is GST-registered and **not** under the composition scheme. | Adopted (CGST Act s.10(4)) |
| D-10 | A vendor may charge GST only if its treatment is registered business, SEZ or deemed export; composition, unregistered, consumer and overseas vendors cannot (bill refused with `gst_not_applicable`). | Owner approval required (SEZ/deemed-export purchase cases) |
| D-11 | **Input tax credit** is booked as claimable (Input CGST/SGST/IGST) whenever the organisation is registered and not on composition; otherwise the tax is added to the expense line's cost. **Blocked credits (s.17(5)) are not modelled per line** — such tax is currently booked as claimable. | Owner approval required |
| D-12 | **Reverse charge** bills require a GST registration; the bill total excludes the tax; tax is credited to *GST Payable under Reverse Charge* per component and debited to input tax (or cost, under composition). No rupee round-off on RCM bills. | Owner approval required |
| D-13 | Supply type: intra-state when the supplier's state equals the place of supply, otherwise inter-state; exports/SEZ/overseas (state 96/97) are inter-state (IGST). Tax per line rounded to paise; intra-state CGST = SGST = round(taxable × rate / 200); inclusive prices absorb rounding in the taxable value; optional rupee round-off of the total. | Adopted |
| D-14 | Place of supply defaults to the customer's state (or the organisation's state); bills use the vendor's source of supply against the organisation's state. GST on a bill needs the organisation's state to be set. | Adopted |
| D-15 | **Default GST rate list** (0, 0.25, 3, 5, 12, 18, 28, 40 %, Exempt, Nil, Non-GST, Zero-rated) is seed data, fully editable; a rate's percentage is locked once used on a document. The owner must confirm the active set against current notifications. | Owner approval required |
| D-16 | Inventory **stock tracking is refused** (`inventory_tracking_unavailable`) until the stock ledger, valuation method and COGS posting exist. Items post to sales/expense accounts only. | Blocked on costing-method decision (FIFO vs weighted average) |
| D-17 | Customer transaction history = ledger statement + invoice/payment filters (no Customers → Sales dependency, avoiding a module cycle). | Adopted |
| D-18 | Organisation defaults (settings, payment terms, number series, chart of accounts, GST rates) are created **once at provisioning**, in one transaction; organisations provisioned before this release must be re-provisioned (pre-production only; no backfill job). | Adopted |
| D-19 | Unapplied customer payments stay on AR as a credit (negative balance) and can be allocated later; vendor advances likewise on AP. | Adopted (Zoho-like) |
| D-20 | Ageing buckets default to Current / 1-15 / 16-30 / 31-45 / > 45 days (configurable interval and count); ageing is by due date as of a date, using allocations from payments dated on or before it. | Adopted |
| D-21 | Balance sheet shows profit not yet transferred to equity as two computed lines (*earnings of prior years*, *current year earnings*); no automatic year-end closing entry. | Owner approval required |
| D-22 | Cash flow uses the indirect method; cash = accounts of subtype cash or bank; credit cards are treated as current liabilities (operating). The statement is checked against the actual change in cash (`reconciled`). | Adopted |
| D-23 | Credit notes and vendor credits post as the exact mirror of an invoice / bill (same GST, accounts and round-off rules, debit and credit swapped). They can be applied to open documents of the same party (application date on or after both document dates, default today) or refunded; a credit note with an application or refund cannot be voided until those are removed or voided. | Adopted |
| D-24 | `amount_paid` on invoices and bills is everything settled (payments **plus** credits applied); `credits_applied` is the credit part. The API shows `amountPaid` as payments only and `creditsApplied` separately. A database CHECK keeps `0 <= credits_applied <= amount_paid`. | Adopted |
| D-25 | A credit note needs an *active* customer (a vendor credit an active vendor); a referenced invoice / bill must be approved, of the same party and dated on or before the credit. | Adopted |
| D-26 | Expenses have an approval step: draft → submitted → approved (posted) → reimbursed (employee-paid only); a rejected expense is corrected and resubmitted. Whoever holds `expenses:approve` may approve, including a draft directly; there is **no** default rule that the submitter cannot approve their own expense (segregation of duties and multi-level approval belong to Module 13 approval policies). | Owner approval required |
| D-27 | Expense posting uses the purchase rules shared with bills: Dr expense account(s) and claimable Input GST, Cr the paid-through account (company-paid) or *Employee Reimbursements* (employee-paid); reimbursement posts Dr Employee Reimbursements / Cr bank or cash, exactly once per approval (row lock + Idempotency-Key + versioned posting key). An expense without a vendor may carry GST (receipt from a registered supplier not set up as a vendor); a vendor who cannot charge GST (unregistered, composition, overseas, consumer) is refused GST lines. Expenses have no reverse charge — use a bill for RCM purchases. | Adopted |
| D-28 | Input GST accounts cannot be chosen as a purchase or expense line's account, and input GST, TDS receivable and inventory accounts cannot be used to pay or receive money, although their subtype would otherwise allow it. | Adopted |
| D-29 | Banking works from the bank's statement, imported as CSV with a column mapping (no live feed, B-06). A file is imported all-or-nothing; rows already imported (same date, direction, amount, description, reference and occurrence within the file) are skipped, so re-importing a statement or an overlapping one is safe. Rows with no amount (balance rows) are skipped. | Adopted |
| D-30 | A statement line is explained either by *matching* an existing ledger entry on that account (same direction and amount) or by *categorising* it, which creates the entry, a transfer, or a customer / vendor payment through Sales / Purchases. An entry explains at most one line per account. Receivable/payable and GST accounts cannot be chosen directly (use payments, bills or expenses). | Adopted |
| D-31 | Reconciliation: opening balance = previous completed reconciliation's ending balance (0 for the first); it completes only at zero difference; only the latest completed reconciliation can be undone. A ledger entry with a line cleared in a completed reconciliation cannot be reversed (so the document cannot be voided) until that reconciliation is undone. | Adopted |
| D-32 | Accounting exposes `postingService.onReverse(name, hook)`: modules that depend on accounting (banking today) are told, inside the reversing transaction, before a reversal is posted, and may refuse it or update their own records. Accounting never imports them. | Adopted |
| D-33 | Banking (bank details, statements, reconciliations) is not granted to the *staff* role (ADR-009 matrix: admin and accountant full, viewer read-only). | Owner approval required |
| D-34 | Estimates, sales orders and purchase orders are non-posting documents: GST and totals are computed exactly as for invoices / bills, but nothing reaches the ledger until an invoice or bill made from them is approved. | Adopted |
| D-35 | Invoice lines may link to lines of one confirmed sales order of the same customer (bill lines: one issued purchase order of the same vendor). A line is never billed beyond its ordered quantity, counting every document that is not void — drafts included — and the order row is locked during the check. The order closes itself when every line is billed on approved documents and reopens itself when such a document is voided; an order closed by hand stays closed. | Adopted |
| D-36 | Converting an estimate creates a *draft* invoice or sales order (tax recomputed). The estimate becomes *converted*; deleting the draft makes it *accepted* again; voiding the converted document does not. An estimate past its expiry date converts only if it was accepted. | Adopted |
| D-37 | When part of an order line is copied into an invoice or bill, a fixed-amount discount is prorated to that part (rounded to the paisa); percentage discounts copy as they are. | Adopted |
| D-38 | Attachments: the file is sent as the raw request body (`application/octet-stream`, no multipart or base64), at most `ATTACHMENT_MAX_BYTES` (default 10 MB) and 10 files per record; the type comes from the bytes (PDF, PNG, JPEG, WebP, OOXML xlsx/docx, UTF-8 text/CSV — never HTML, SVG or executables); stored as `<DATA_DIR>/orgs/<organisation id>/attachments/<32 random hex>` with no extension; downloads are always `Content-Disposition: attachment` with `nosniff` and a sandboxing CSP. Access needs `documents:<action>` **and** the same action on the record's own module (a bill's files need purchases). | Adopted |
| D-39 | Attachment write order: file first (new random name, never overwriting), then the metadata row in a transaction; the file is deleted if the transaction fails, and after the row is deleted. A crash in between can leave an orphan file but never a row without its file. Orphan cleanup is a future maintenance job. | Adopted |

## Blockers and owner questions (B)

| ID | Item | Needed from |
|---|---|---|
| B-01 | Correm Suite SSO assertion contract (issuer, JWKS URL, claims) — implemented to the documented shape and tested with fixtures only. | Suite team |
| B-02 | Signed app-to-platform request contract (headers, canonical string) — implemented and tested locally; not verified against the live platform. | Suite team |
| B-03 | Payroll statutory rules (PF, ESI, PT per state, TDS on salary) — Module 11 is **not** implemented and must not be presented as compliant. | Owner / payroll consultant |
| B-04 | E-invoice (IRN), e-way bill, GSTR filing — require GSP/ASP credentials; **never** to be simulated as successful. | Owner (provider choice, credentials) |
| B-05 | E-mail, PDF, file storage, payment-gateway providers. Payments must stay in test mode and respect `TEST_PAYMENTS_BLOCKED_ORGS`. | Owner |
| B-06 | Bank feeds — no live bank connectivity may be claimed; CSV import is the planned first step. | Owner |
| B-07 | Inventory costing method (FIFO / weighted average) — see D-16. | Owner |
| B-08 | The requirements Excel workbook referenced by the master prompt was not accessible; nothing from it was assumed. | Owner |
| B-09 | Repository: work is currently committed directly to `main` on `Santosh-Correm/Correm-Books`, while the suite rules ask for the company account `corremcode-byte` and feature branches. | Owner |

## Known issues (K)

| # | Issue | Status |
|---|-------|--------|
| K-03 | One integration run failed in `resetDatabases` with "permission denied to terminate process" from `DROP DATABASE … WITH (FORCE)`: a session the test role may not terminate (e.g. an autovacuum worker) was connected at that moment. The file passed when re-run alone. `runDatabaseDdl` now retries a DROP DATABASE a few times on exactly that error and on "database is being accessed by other users" (55006); other errors fail at once. | Mitigated |
| K-02 | The local test PostgreSQL cluster (`.local/pgdata`, developer machine only) runs with `fsync`, `synchronous_commit` and `full_page_writes` off: on this disk a checkpoint after the tests drop their databases took 8 minutes and timed out unrelated suites. Never use these settings for a real database. | Local only |
| K-01 | Node prints `DeprecationWarning: Calling client.query() when the client is already executing a query` during tests. Traced with `--trace-deprecation` to Prisma 7's query interpreter, which issues parallel queries on one interactive-transaction connection (`interpretNode` → `PgTransaction.queryRaw`), not to our code. Harmless while `pg` stays below 9 (pinned `^8.23.1`); re-check before upgrading `pg` or Prisma. | Open (upstream) |
