# Module Implementation Matrix

> **Update 2026-12-23:** the current, code-verified documentation for the whole application is in
> [`docs/`](../../../docs/README.md) — in particular [`docs/FEATURE-INVENTORY.md`](../../../docs/FEATURE-INVENTORY.md)
> (status of every feature) and [`docs/modules/`](../../../docs/modules/). This matrix predates stock and warehouses,
> GST returns and e-invoice records, and statutory payroll settings (migration `20261218120722`); rows that call
> those BLOCKED or manual-only are superseded there.

Audit date: 2026-12-17, updated 2026-12-18 (recurring invoices, delivery challans, recurring bills, purchase
returns, budgets, M11 employees and manual payroll, M12 projects and timesheets). Each feature is checked
layer by layer in the code, not by the presence of files.

**Layers:** DB = table/columns/constraints in a migration · Rt = route · Ct = controller · Sv = service ·
Rp = repository · Vd = Zod validator · DTO = response mapping · Pm = backend permission check · Tn = tenant
scoping (organisation database + `organisation_id`) · Tx = transaction where money/state changes · Ev = domain
event/audit · Ts = automated test exercising it · Dc = documented (OpenAPI + docs).

**Marks:** ✓ present and verified in code · ✗ missing · n/a not applicable.

**Status:** `VERIFIED_COMPLETE` (all layers present and a passing automated test covers the behaviour) ·
`IMPLEMENTED_BUT_UNTESTED` · `PARTIALLY_IMPLEMENTED` · `NOT_IMPLEMENTED` · `BLOCKED` (needs an external
decision or credential; see DECISION_LOG B-xx).

Test files: `tests/cross-module/order-to-cash.test.ts` (OTC), `tests/cross-module/procure-to-pay.test.ts` (P2P),
`tests/cross-module/credits.test.ts` (CR), `tests/cross-module/expenses.test.ts` (EXP), `tests/cross-module/banking.test.ts` (BNK), `tests/cross-module/orders.test.ts` (ORD), `tests/cross-module/attachments.test.ts` (ATT),
`tests/integration/accounting.test.ts` (ACC), `tests/integration/master-data.test.ts` (MD), plus the foundation
suites (`access-control`, `session`, `sso`, `suite-lifecycle`, `tenant-isolation`, `idempotency`, `rate-limit`,
`foundation`, `database`) and unit suites.
Added 2026-12-18 (all in `tests/cross-module/`): `delivery-challans` (DC), `recurring-invoices` (RI),
`recurring-bills` (RB), `recurring-sweep` (RS), `purchase-returns` (PRT), `budgets` (BUD), `employees-payroll`
(PAY), `projects-timesheets` (PRJ), `operations-cross-module` (OPS), `party-in-use` (PIU); unit suites
`recurrence`, `sales-challans-recurring`, `recurring-bills-domain`, `purchase-returns-domain`,
`budgets-domain`, `payroll-math`, `projects-billing`.

---

## M01 Customers — `src/modules/customers`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Create / read / update / delete (delete only without activity; any referring document, recurring invoice or project → 409 "deactivate it instead") | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD, ACC, PIU | ✓ | VERIFIED_COMPLETE |
| Business / individual type, contacts, billing & shipping addresses | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| GST treatment, GSTIN (checksum), PAN, place of supply consistency | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | MD, unit gst | ✓ | VERIFIED_COMPLETE |
| Payment terms, credit limit (enforced at invoice approval) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | OTC | ✓ | VERIFIED_COMPLETE |
| Opening balance posted to the ledger (re-posted on change) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ACC | ✓ | VERIFIED_COMPLETE |
| Status (active/inactive; inactive cannot be invoiced) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Search, sort, pagination | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | MD | ✓ | VERIFIED_COMPLETE |
| Duplicate detection (name, GSTIN, PAN, e-mail) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | MD | ✓ | VERIFIED_COMPLETE |
| Import (all-or-nothing) / CSV export (formula-safe) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Statement (ledger, party-filtered opening/closing) and outstanding receivable | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | ACC, OTC | ✓ | VERIFIED_COMPLETE |
| Audit history (audit log filtered by entity) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | access-control | ✓ | VERIFIED_COMPLETE |
| Notes | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | IMPLEMENTED_BUT_UNTESTED |
| Attachments | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ATT | ✓ | VERIFIED_COMPLETE (Documents module) |

**Module status: PARTIALLY COMPLETE** (attachments now verified; see the rows above for what remains).

## M02 Vendors — `src/modules/vendors`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| CRUD, contacts, addresses, GST details, source of supply, terms, status; delete refused (409) while any document, recurring bill or purchase return refers to the vendor | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD, P2P, PIU | ✓ | VERIFIED_COMPLETE |
| Bank details: account number AES-GCM encrypted, masked in API/export, keep-on-edit | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | P2P, MD | ✓ | VERIFIED_COMPLETE |
| Opening payable posted to the ledger | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Search, pagination, duplicate detection, import/export | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Statement, outstanding payable, purchase history (bills filtered by vendor) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | MD, P2P | ✓ | VERIFIED_COMPLETE |
| Attachments | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ATT | ✓ | VERIFIED_COMPLETE (Documents module) |

**Module status: PARTIALLY COMPLETE** (attachments now verified; see the rows above for what remains).

## M03 Sales — `src/modules/sales`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Invoice drafts: create/edit/delete, server-side totals and GST, numbering | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC | ✓ | VERIFIED_COMPLETE |
| Approval → posting (AR / income / output GST / round-off), credit limit, lock date | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC | ✓ | VERIFIED_COMPLETE |
| Mark sent (delivery outside the app) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC | ✓ | VERIFIED_COMPLETE |
| Void (reverses posting; refused with payments or in a locked period) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC | ✓ | VERIFIED_COMPLETE |
| Payments received: idempotent record, Dr deposit / Cr AR, allocations, later allocation, void | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC | ✓ | VERIFIED_COMPLETE |
| Partial / full payment status, concurrency-safe allocation (no over-payment) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC | ✓ | VERIFIED_COMPLETE |
| Invoice → journal drill-down | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | OTC | ✓ | VERIFIED_COMPLETE |
| Estimates / quotations: draft → sent → accepted / declined, expiry, server-side GST, no posting | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ORD | ✓ | VERIFIED_COMPLETE |
| Estimate → draft invoice or sales order (lines copied, tax recomputed); deleting the draft releases the estimate | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ORD | ✓ | VERIFIED_COMPLETE |
| Sales orders: draft → confirmed → closed (auto when fully invoiced, or by hand) / void; edit while no invoices | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ORD | ✓ | VERIFIED_COMPLETE |
| Order → invoice, line-linked partial invoicing; never beyond ordered quantity (drafts count; order row locked); reopen on invoice void | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ORD | ✓ | VERIFIED_COMPLETE |
| Delivery challans (job work, supply on approval, liquid gas, others): draft → open → delivered / returned, "Convert to open", void with reason; server-side GST; nothing posted; no e-way bill (B-04) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | DC, unit | ✓ | VERIFIED_COMPLETE |
| Challan → one draft invoice in the same transaction; *invoiced* derived while that invoice is not void; freed on void or draft deletion | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | DC, OPS | ✓ | VERIFIED_COMPLETE |
| Invoice shows where it came from: `origins` (recurring invoice profile, delivery challan, project) on one-invoice responses | n/a | ✓ | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | n/a | n/a | OPS | ✓ | VERIFIED_COMPLETE |
| Credit notes: draft → approve (exact mirror posting of an invoice), apply to open invoices, remove application, refund (idempotent), void | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | CR | ✓ | VERIFIED_COMPLETE |
| Sales returns with stock movement; refunds of unapplied customer advances | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |
| Recurring invoices: every N weeks / months / years (month-end anchored), first invoice at once when starting today, worker sweep and "Create due now", once per occurrence, automatic approval only with `sales:approve` (set, change, resume), failures recorded on the profile, stop / resume / expiry, delete keeps invoices | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | RI, RS, OPS, unit | ✓ | VERIFIED_COMPLETE |
| Payment reminders, e-mail delivery, PDF | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | BLOCKED (B-05 providers) |

**Module status: PARTIALLY COMPLETE.**

## M04 Purchases — `src/modules/purchases`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Bills: draft CRUD, duplicate vendor bill number refused, server-side GST | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | P2P | ✓ | VERIFIED_COMPLETE |
| Approval → posting (expense, input tax or cost, AP) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | P2P | ✓ | VERIFIED_COMPLETE |
| Reverse charge (RCM payable, total excludes tax) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | P2P | ✓ | VERIFIED_COMPLETE |
| Void unpaid bill | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | P2P | ✓ | VERIFIED_COMPLETE |
| Vendor payments: idempotent record, allocation, later allocation, void | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | P2P | ✓ | VERIFIED_COMPLETE |
| Purchase orders: draft → issued → closed (auto when fully billed, or by hand) / void; edit while no bills | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ORD | ✓ | VERIFIED_COMPLETE |
| Order → bill, line-linked partial billing; never beyond ordered quantity; reopen on bill void | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ORD | ✓ | VERIFIED_COMPLETE |
| Vendor credits (debit notes): draft → approve (mirror of a bill, incl. reverse charge), apply to open bills, refund received (idempotent), void | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | CR | ✓ | VERIFIED_COMPLETE |
| Purchase returns: from an approved bill, line by line, never beyond billed less not-void returns (bill row locked; `GET /bills/:id/returnable-quantities`); draft → returned → void; nothing posted | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PRT, unit | ✓ | VERIFIED_COMPLETE |
| Purchase return → one draft vendor credit (same transaction); *credited* while it is not void | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PRT, OPS | ✓ | VERIFIED_COMPLETE |
| Stock movement on purchase returns | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | BLOCKED (B-07 costing method) |
| Recurring bills: schedule as recurring invoices, bill numbered `<profile number>/<YYYYMMDD>` (D-45), worker sweep and "Create due now", once per occurrence, automatic approval set, changed or resumed only with `purchases:approve` (bills made by "Create due now" for a user without it stay drafts), failures recorded and retried | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | RB, RS, unit | ✓ | VERIFIED_COMPLETE |
| Bill shows where it came from: `origins` (recurring bill profile number and name) on one-bill responses | n/a | ✓ | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | n/a | n/a | RS | ✓ | VERIFIED_COMPLETE |
| Bill approvals (multi-level) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED (M13) |
| Attachments | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ATT | ✓ | VERIFIED_COMPLETE (Documents module) |

**Module status: PARTIALLY COMPLETE.**

## M05 Accounting — `src/modules/accounting`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Chart of accounts (44 defaults, 25 system accounts, tree, CRUD, system protection) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD, OTC, unit | ✓ | VERIFIED_COMPLETE |
| Posting service (balanced, paise, valid/active accounts, sub-ledgers, idempotent, atomic) | ✓ | n/a | n/a | ✓ | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | ACC, OTC, P2P, unit | ✓ | VERIFIED_COMPLETE |
| Database guards CB001–CB004 | ✓ | n/a | n/a | n/a | n/a | n/a | n/a | n/a | ✓ | ✓ | n/a | ACC | ✓ | VERIFIED_COMPLETE |
| Manual journals, reversal (once; document journals refused) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ACC | ✓ | VERIFIED_COMPLETE |
| Lock date (period locking) with audit | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ACC, OTC | ✓ | VERIFIED_COMPLETE |
| General ledger, trial balance, integrity check | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | OTC, ACC | ✓ | VERIFIED_COMPLETE |
| Party opening balances | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ACC, MD | ✓ | VERIFIED_COMPLETE |
| Account opening balances (non-party) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ACC | ✓ | PARTIALLY_IMPLEMENTED (via manual journal against *Opening Balance Offset*; no dedicated screen/API) |
| Recurring journals | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED (M13) |
| Budgets: one per name, financial year, monthly / quarterly / half-yearly / yearly, income and expense accounts only, amounts ≥ 0 (2 decimals), version-checked edits, audit history | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | BUD, unit | ✓ | VERIFIED_COMPLETE |
| Budget vs Actuals from posted ledger lines (SQL aggregation, reversals included, `through` a period); prefill from last year's actuals with a percentage adjustment | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | BUD, OPS, unit | ✓ | VERIFIED_COMPLETE |

**Module status: PARTIALLY COMPLETE** (core engine and budgets verified; recurring journals missing).

## M06 Banking — `src/modules/banking`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Bank / card / cash accounts: create with ledger account, encrypted account number (last four only), details update, balances | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | BNK | ✓ | VERIFIED_COMPLETE |
| Transfers between own accounts (idempotent), void | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | BNK | ✓ | VERIFIED_COMPLETE |
| CSV statement import: column mapping, Indian date/amount formats, all-or-nothing validation, duplicate rows skipped on re-import | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | BNK + unit | ✓ | VERIFIED_COMPLETE |
| Match suggestions and matching to existing ledger entries (one line per entry, DB-enforced) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | BNK | ✓ | VERIFIED_COMPLETE |
| Categorise: posting to an account, transfer, customer payment (Sales), vendor payment (Purchases) with allocations; uncategorise; exclude/restore; delete | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | BNK | ✓ | VERIFIED_COMPLETE |
| Voiding a document anywhere releases its statement lines (ledger reversal hook) | ✓ | n/a | n/a | ✓ | ✓ | n/a | n/a | n/a | ✓ | ✓ | ✓ | BNK | ✓ | VERIFIED_COMPLETE |
| Reconciliation: start, clear/unclear, complete at zero difference, undo latest, delete; reconciled transactions cannot be reversed | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | BNK | ✓ | VERIFIED_COMPLETE |
| Bank rules (auto-categorisation), cheque register, OFX/MT940/PDF statements | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |
| Live bank feeds | — | — | — | — | — | — | — | — | — | — | — | — | — | BLOCKED (B-06); never claimed |

**Module status: PARTIALLY COMPLETE** (statement-based banking verified; bank rules and other formats missing; no live feeds).

## M07 Inventory — `src/modules/inventory`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Items: goods/services, SKU, HSN/SAC, unit, prices, default accounts, tax rate, status | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Items on invoices and bills (defaults for description, rate, account, tax) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | MD | ✓ | VERIFIED_COMPLETE |
| Categories, warehouses, opening stock, adjustments, movements, transfers, valuation, low stock, COGS | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | BLOCKED (B-07 costing method) / NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE.**

## M08 GST — `src/modules/gst`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Organisation GST settings (registration, composition, GSTIN, state) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC, P2P | ✓ | VERIFIED_COMPLETE |
| GSTIN / PAN structural validation (checksum), state list, GSTIN check (no GSTN claim) | n/a | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | n/a | n/a | n/a | unit, MD | ✓ | VERIFIED_COMPLETE |
| Place of supply, CGST/SGST/IGST, inclusive/exclusive, round-off, exempt/nil/non-GST | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | unit, OTC | ✓ | VERIFIED_COMPLETE |
| Tax rates (seeded, editable, used-rate percentage locked) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Reverse charge on purchases; input tax credit | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | P2P | ✓ | VERIFIED_COMPLETE |
| GST liability / ITC summary from the books | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | OTC, P2P | ✓ | VERIFIED_COMPLETE |
| Blocked credits (s.17(5)) per line | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED (D-11) |
| GSTR-1 / GSTR-3B preparation, HSN summary | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |
| E-invoice (IRN), e-way bill, filing | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | BLOCKED (B-04) — never simulated |
| TDS / TCS | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED (accounts exist) |

**Module status: PARTIALLY COMPLETE.**

## M09 Reports — `src/modules/reports`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Profit & loss, balance sheet, cash flow (reconciled), trial balance | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | OTC, P2P | ✓ | VERIFIED_COMPLETE |
| General ledger with drill-down, pagination | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | OTC | ✓ | VERIFIED_COMPLETE |
| AR / AP ageing with ledger reconciliation; customer / vendor balances | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | OTC, P2P | ✓ | VERIFIED_COMPLETE |
| Sales by customer, purchases by vendor, GST summary | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | OTC, P2P | ✓ | VERIFIED_COMPLETE |
| Financial-year defaults, date filters, CSV export (export permission) | n/a | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | ✓ | n/a | n/a | OTC, unit | ✓ | VERIFIED_COMPLETE |
| Journal report | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | ACC | ✓ | VERIFIED_COMPLETE (`GET /journals` with date/source/account filters) |
| Expense, inventory, detailed tax (HSN, GSTR) reports; PDF/Excel export | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE.**

## M10 Expenses — `src/modules/expenses`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Company- and employee-paid expenses, server-side GST (intra/inter-state), categories per line, vendor/customer, billable | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | EXP | ✓ | VERIFIED_COMPLETE |
| Approval workflow: submit, approve (posts), reject with reason, edit and resubmit; staff cannot approve | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | EXP | ✓ | VERIFIED_COMPLETE |
| Employee reimbursement: idempotent, once per approval (concurrency-safe), void and reimburse again | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | EXP | ✓ | VERIFIED_COMPLETE |
| Void (reversal on the expense date; refused while reimbursed) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | EXP | ✓ | VERIFIED_COMPLETE |
| Receipts attached to expenses (through Documents, M16) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ATT | ✓ | VERIFIED_COMPLETE |
| Mileage, per-diem, multi-level approval policies, converting billable expenses into invoices | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE** (core verified; receipts, mileage and billable-to-invoice missing).

## M11 Employees and payroll — `src/modules/employees`

Payroll is **manual**: the user types every earning and deduction; nothing statutory is calculated, filed or
simulated, and a run is never presented as compliant (D-50, **B-03**).

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Employees: CRUD, EMP- numbering, PAN / IFSC / work-state checks, standing pay (earnings and deductions), activate / deactivate, departments; delete only when never used (409 `employee_in_use`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PAY | ✓ | VERIFIED_COMPLETE |
| Salary bank account: number AES-256-GCM encrypted, only the last four digits returned, kept on edit unless a new one is sent; PAN, bank details and pay recorded in the audit log only as "changed" | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PAY, unit crypto | ✓ | VERIFIED_COMPLETE |
| Directory CSV export (number, name, department, designation, e-mail, phone, joining date, status — no PAN, bank details or pay); the export is audited | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | ✓ | PAY | ✓ | VERIFIED_COMPLETE |
| Payroll runs: draft from typed figures, server sums in Decimal (gross, deductions, net), active employees only, no employee on two runs with overlapping periods; edit and delete drafts; defaults suggest only accounts that already exist | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PAY, unit payroll-math | ✓ | VERIFIED_COMPLETE |
| Approve → one journal (Dr salary expense / Cr net pay payable / Cr deductions payable; lock date; once under concurrency); pay → Dr payable / Cr bank or cash, once; void → reverses payment, then approval | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PAY, OPS | ✓ | VERIFIED_COMPLETE |
| Payroll history per employee (`payroll:view`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | PAY | ✓ | VERIFIED_COMPLETE |
| Access: resources `employees` and `payroll`, admin and accountant only; staff and viewer 403 on every endpoint (D-49) | n/a | ✓ | n/a | n/a | n/a | n/a | n/a | ✓ | ✓ | n/a | ✓ | PAY | ✓ | VERIFIED_COMPLETE |
| Statutory payroll: PF, ESI, professional tax, TDS on salary, statutory returns and filings | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | BLOCKED (B-03) — never calculated, simulated or presented as compliant |
| Payslips (PDF, e-mail) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED (PDF and e-mail providers, B-05) |

**Module status: PARTIALLY COMPLETE** (employees and manual payroll verified; statutory payroll blocked, B-03).

## M12 Projects and timesheets — `src/modules/projects`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Projects for a customer: billing method (fixed cost, project hours, task hours, staff hours), rates, budget (hours or amount), SAC, income account, tax rate; unique name and code; activate / deactivate; customer and billing method fixed once invoiced; delete only without time or invoices | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PRJ | ✓ | VERIFIED_COMPLETE |
| Tasks and staff: staff are active employees, read through `employeeLookup` (id, number, name only); task and staff rates; tasks and staff with time cannot be removed | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PRJ | ✓ | VERIFIED_COMPLETE |
| Time entries: whole minutes 1–1,440, staff of an active project on an active task, no future days, at most 24 hours per employee per day across projects (advisory lock), edit / delete only while unbilled (version-checked), filters with minute totals | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PRJ, unit | ✓ | VERIFIED_COMPLETE |
| Project summary: logged, billed and unbilled time, invoices, budget usage, per task and staff member | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | PRJ, unit | ✓ | VERIFIED_COMPLETE |
| Invoice project → one draft invoice (`projects:create` **and** `sales:create`); hours × rate (hours half-up to 2 decimals); fixed cost in parts, never beyond the price; time billed while the invoice is not void; concurrent calls bill each entry once | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | PRJ, OPS, unit | ✓ | VERIFIED_COMPLETE |
| Invoice line layout (`lineLayout`: one line for the project, per task, per staff member or per entry, limited by the billing method) | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | ✓ | OPS, unit | ✓ | VERIFIED_COMPLETE |
| Project expenses and billable expenses, project profitability report, timesheet approval | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE** (projects, timesheets and project invoicing verified).

## M13 Automation

| Feature | Status |
|---|---|
| Transactional outbox, BullMQ dispatcher, retries with backoff, dead-letter after max attempts, consumer de-duplication | VERIFIED_COMPLETE (foundation tests) |
| Domain events emitted by settings, accounting, customers, vendors, items, sales, purchases, employees (payroll runs), projects | VERIFIED_COMPLETE (rows written in the business transaction) |
| Recurring invoices and bills: worker job `recurring.sweep` (maintenance queue, every 15 minutes) over every active organisation as `SYSTEM_ACTOR`; idempotent per (profile, occurrence date); a failing organisation is logged and skipped | VERIFIED_COMPLETE (RS, RI, RB) |
| Approval policies (multi-level), recurring journals, scheduled reminders, notifications | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE** (infrastructure, recurring invoices and recurring bills).

## M14 Security — `src/platform`, `src/modules/security`

| Feature | Status |
|---|---|
| Suite SSO (no local login), `__Host-` HttpOnly Secure cookie session, idle/absolute expiry, logout | VERIFIED_COMPLETE (sso, session tests) — contract B-01 unverified against the live suite |
| Organisation resolution from the session, seat check (no seat → suite *No access*), role → permission in backend | VERIFIED_COMPLETE (access-control) |
| CSRF guard (same origin or `X-App-Request: 1`), CORS allow-list, security headers, rate limits | VERIFIED_COMPLETE (foundation, rate-limit) |
| Tenant isolation (other organisation's ids → 404, database per organisation) | VERIFIED_COMPLETE (tenant-isolation, OTC) |
| Audit log (append-only), security events, session list/revoke | VERIFIED_COMPLETE |
| Signed suite lifecycle (summary, export, delete → 410) | VERIFIED_COMPLETE locally — contract B-02 unverified |
| Field encryption with key rotation (vendor and bank account numbers, employees' salary account numbers) | VERIFIED_COMPLETE (unit crypto, P2P, PAY) |
| Confidential resources `employees` and `payroll`: admin and accountant only (D-49, owner approval required) | VERIFIED_COMPLETE (PAY) |
| System actor for scheduled work (`recurring.sweep` runs as `SYSTEM_ACTOR`: run rows record `createdByType: system`, audit entries the system actor) | VERIFIED_COMPLETE (RS, RI, RB) |
| Organisation-specific custom roles | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE** (custom roles missing; suite contracts unverified).

## M15 Integrations

Webhooks (signature, idempotency), e-mail / storage / PDF / payment adapters, integration logs:
**NOT_IMPLEMENTED**; providers **BLOCKED (B-05)**. CSV import/export exists per module (M01, M02).

## M16 Documents — `src/modules/documents`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Attach files to customers, vendors, items, estimates, orders, invoices, credit notes, payments, bills, vendor credits, expenses, manual journals | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ATT | ✓ | VERIFIED_COMPLETE |
| Type from bytes (PDF, PNG, JPEG, WebP, xlsx, docx, text/CSV; never HTML/SVG/executables), size limit (413), 10 per record, duplicate refused | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | ATT + unit | ✓ | VERIFIED_COMPLETE |
| Per-organisation folder, random stored names, file removed after the row's removal commits, and with the organisation | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | ✓ | ✓ | ✓ | ✓ | ATT | ✓ | VERIFIED_COMPLETE |
| Deleting a record removes its attachments (rows, audit, events; files after commit); no upload to a record being deleted (D-41) | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | ✓ | ✓ | ✓ | ✓ | ATT | ✓ | VERIFIED_COMPLETE |
| Removing a file needs `delete` on documents and on the record's module (D-40); a missing file is 404, not 500 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | ✓ | ATT | ✓ | VERIFIED_COMPLETE |
| Download only after sign-in, record-level permission, `attachment` disposition, `nosniff`, sandbox CSP; other organisations get 404 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | n/a | n/a | ATT | ✓ | VERIFIED_COMPLETE |
| Orphan-file cleanup job, virus scanning, PDF generation of documents | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |
| Attachments on the records added 2026-12-18 (delivery challans, recurring profiles, purchase returns, budgets, employees, payroll runs, projects, time entries) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED (not attachment targets yet) |

**Module status: PARTIALLY COMPLETE** (attachments complete; generated PDFs and cleanup job missing).

## M16 Settings — `src/modules/settings`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Organisation profile, GST registration, FY start, formats, rounding, prices-include-tax | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC, MD | ✓ | VERIFIED_COMPLETE |
| Number series (row-locked, gap-free under concurrency; DC-, PRT-, RB-, EMP-, PAY- series added 2026-12-18 and created with their defaults on first use in organisations provisioned earlier) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC, ACC | ✓ | VERIFIED_COMPLETE |
| Payment terms CRUD (default protected) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Lock date | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ACC | ✓ | VERIFIED_COMPLETE |
| Per-user preferences incl. theme | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | MD | ✓ | VERIFIED_COMPLETE |
| Configuration history | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | IMPLEMENTED_BUT_UNTESTED (audit log `settings.updated` with field diff) |
| Document templates, e-mail settings, currencies other than INR, user management (suite-owned) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE.**
