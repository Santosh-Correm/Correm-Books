# Module Implementation Matrix

Audit date: 2026-12-17. Each feature is checked layer by layer in the code, not by the presence of files.

**Layers:** DB = table/columns/constraints in a migration · Rt = route · Ct = controller · Sv = service ·
Rp = repository · Vd = Zod validator · DTO = response mapping · Pm = backend permission check · Tn = tenant
scoping (organisation database + `organisation_id`) · Tx = transaction where money/state changes · Ev = domain
event/audit · Ts = automated test exercising it · Dc = documented (OpenAPI + docs).

**Marks:** ✓ present and verified in code · ✗ missing · n/a not applicable.

**Status:** `VERIFIED_COMPLETE` (all layers present and a passing automated test covers the behaviour) ·
`IMPLEMENTED_BUT_UNTESTED` · `PARTIALLY_IMPLEMENTED` · `NOT_IMPLEMENTED` · `BLOCKED` (needs an external
decision or credential; see DECISION_LOG B-xx).

Test files: `tests/cross-module/order-to-cash.test.ts` (OTC), `tests/cross-module/procure-to-pay.test.ts` (P2P),
`tests/integration/accounting.test.ts` (ACC), `tests/integration/master-data.test.ts` (MD), plus the foundation
suites (`access-control`, `session`, `sso`, `suite-lifecycle`, `tenant-isolation`, `idempotency`, `rate-limit`,
`foundation`, `database`) and unit suites.

---

## M01 Customers — `src/modules/customers`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Create / read / update / delete (delete only without activity) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD, ACC | ✓ | VERIFIED_COMPLETE |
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
| Attachments | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED (needs the upload service, M15) |

**Module status: PARTIALLY COMPLETE** (attachments missing).

## M02 Vendors — `src/modules/vendors`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| CRUD, contacts, addresses, GST details, source of supply, terms, status | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD, P2P | ✓ | VERIFIED_COMPLETE |
| Bank details: account number AES-GCM encrypted, masked in API/export, keep-on-edit | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | P2P, MD | ✓ | VERIFIED_COMPLETE |
| Opening payable posted to the ledger | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Search, pagination, duplicate detection, import/export | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Statement, outstanding payable, purchase history (bills filtered by vendor) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | n/a | MD, P2P | ✓ | VERIFIED_COMPLETE |
| Attachments | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE** (attachments missing).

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
| Estimates / quotations | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |
| Sales orders, delivery challans | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |
| Credit notes, sales returns, refunds | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |
| Recurring invoices | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED (needs M13 scheduler) |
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
| Purchase orders | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |
| Vendor credits, debit notes, purchase returns | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |
| Recurring bills, bill approvals (multi-level) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED (M13) |
| Attachments | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |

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
| Budgets | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE** (core engine verified; recurring journals and budgets missing).

## M06 Banking — not started

Bank and cash accounts exist only as chart-of-accounts accounts (payments post to them). Bank transactions,
CSV statement import, categorisation, matching, reconciliation, transfers and duplicate-import prevention:
**NOT_IMPLEMENTED**. Live bank feeds: **BLOCKED (B-06)** and must not be claimed.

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

## M10 Expenses · M11 Payroll · M12 Projects

**NOT_IMPLEMENTED.** Payroll is additionally **BLOCKED (B-03)**: it must not be represented as compliant.

## M13 Automation

| Feature | Status |
|---|---|
| Transactional outbox, BullMQ dispatcher, retries with backoff, dead-letter after max attempts, consumer de-duplication | VERIFIED_COMPLETE (foundation tests) |
| Domain events emitted by settings, accounting, customers, vendors, items, sales, purchases | VERIFIED_COMPLETE (rows written in the business transaction) |
| Approval policies (multi-level), recurring invoices/bills/journals, scheduled reminders, notifications | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE** (infrastructure only).

## M14 Security — `src/platform`, `src/modules/security`

| Feature | Status |
|---|---|
| Suite SSO (no local login), `__Host-` HttpOnly Secure cookie session, idle/absolute expiry, logout | VERIFIED_COMPLETE (sso, session tests) — contract B-01 unverified against the live suite |
| Organisation resolution from the session, seat check (no seat → suite *No access*), role → permission in backend | VERIFIED_COMPLETE (access-control) |
| CSRF guard (same origin or `X-App-Request: 1`), CORS allow-list, security headers, rate limits | VERIFIED_COMPLETE (foundation, rate-limit) |
| Tenant isolation (other organisation's ids → 404, database per organisation) | VERIFIED_COMPLETE (tenant-isolation, OTC) |
| Audit log (append-only), security events, session list/revoke | VERIFIED_COMPLETE |
| Signed suite lifecycle (summary, export, delete → 410) | VERIFIED_COMPLETE locally — contract B-02 unverified |
| Field encryption with key rotation | VERIFIED_COMPLETE (unit crypto, P2P) |
| Organisation-specific custom roles | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE** (custom roles missing; suite contracts unverified).

## M15 Integrations

Webhooks (signature, idempotency), e-mail / storage / PDF / payment adapters, integration logs:
**NOT_IMPLEMENTED**; providers **BLOCKED (B-05)**. CSV import/export exists per module (M01, M02).

## M16 Settings — `src/modules/settings`

| Feature | DB | Rt | Ct | Sv | Rp | Vd | DTO | Pm | Tn | Tx | Ev | Ts | Dc | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Organisation profile, GST registration, FY start, formats, rounding, prices-include-tax | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC, MD | ✓ | VERIFIED_COMPLETE |
| Number series (row-locked, gap-free under concurrency) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | OTC, ACC | ✓ | VERIFIED_COMPLETE |
| Payment terms CRUD (default protected) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | MD | ✓ | VERIFIED_COMPLETE |
| Lock date | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ACC | ✓ | VERIFIED_COMPLETE |
| Per-user preferences incl. theme | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | n/a | MD | ✓ | VERIFIED_COMPLETE |
| Configuration history | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | IMPLEMENTED_BUT_UNTESTED (audit log `settings.updated` with field diff) |
| Document templates, e-mail settings, currencies other than INR, user management (suite-owned) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | NOT_IMPLEMENTED |

**Module status: PARTIALLY COMPLETE.**
