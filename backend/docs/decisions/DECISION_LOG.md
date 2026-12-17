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
