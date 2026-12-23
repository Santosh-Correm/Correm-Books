# CORREM BOOKS — Database design

> Last verified against the code on 2026-12-23 (commit `c837457`). Sources: `backend/prisma/control/schema.prisma`,
> `backend/prisma/tenant/schema/*.prisma`, `backend/prisma/*/migrations/*/migration.sql`. Supersedes and extends
> `backend/docs/database/DATABASE_DESIGN.md`, which is kept as the earlier detailed note.
> Field-level tables for each module are in its [module document](modules/).

## 1. Layout

| Database | Holds | Schema | Size |
|---|---|---|---|
| Control (`DATABASE_URL`) | Organisations (platform id ↔ local id, status, schema version), users, memberships (seat, role), sessions, SSO state, used assertions, signed-request nonces, security events, organisation deletions | `backend/prisma/control/schema.prisma` | 9 models, 4 enums |
| One per organisation (`<TENANT_DB_PREFIX><id>`, default `cb_t_<id>`) | All business data of that organisation | `backend/prisma/tenant/schema/*.prisma`, one file per module | 84 models, 52 enums in 23 files |

A request reaches only its organisation's database, chosen from the session. Every business row also carries
`organisation_id`, which references the single-row `org_identity` table: a second guard against a misrouted
connection.

```mermaid
flowchart LR
  subgraph Control database
    O[organisations] --- M[memberships] --- U[users]
    U --- S[sessions]
    O --- SE[security_events]
    O --- OD[organisation_deletions]
    SS[sso_states]
    UA[used_assertions]
    N[signed_request_nonces]
  end
  O -->|one database per organisation| T[(cb_t_id)]
  subgraph Organisation database
    T --- OI[org_identity]
    OI --- BUS[business tables, each with organisation_id]
    OI --- AL[audit_log append-only]
    OI --- OB[outbox_events and processed_events]
    OI --- IK[idempotency_keys]
  end
```

## 2. Organisation schema by module

| Schema file | Tables | Module |
|---|---|---|
| `platform.prisma` | `org_identity`, `audit_log`, `outbox_events`, `processed_events`, `idempotency_keys` | Platform |
| `settings.prisma` | `org_settings`, `number_series` (row-locked), `payment_terms`, `user_preferences` | [M16](modules/M16-settings.md) |
| `documents.prisma` | `attachments` (metadata; bytes are on disk) | [M16](modules/M16-settings.md) |
| `shared.prisma` | enums only: `record_status`, `gst_treatment`, `address_kind`, `supply_type`, `payment_mode`, `discount_type` | shared |
| `customers.prisma` | `customers`, `customer_addresses`, `customer_contact_persons` | [M01](modules/M01-customers.md) |
| `vendors.prisma` | `vendors`, `vendor_addresses`, `vendor_contact_persons`, `vendor_bank_accounts` (account number encrypted) | [M02](modules/M02-vendors.md) |
| `sales-orders.prisma` | `estimates`, `estimate_lines`, `sales_orders`, `sales_order_lines` | [M03](modules/M03-sales.md) |
| `sales.prisma` | `invoices`, `invoice_lines`, `customer_payments`, `customer_payment_allocations`, `credit_notes`, `credit_note_lines`, `credit_note_applications`, `credit_note_refunds` | [M03](modules/M03-sales.md) |
| `delivery-challans.prisma` | `delivery_challans`, `delivery_challan_lines` | [M03](modules/M03-sales.md) |
| `recurring.prisma` | `recurring_invoices`, `recurring_invoice_lines`, `recurring_invoice_runs`, `recurring_bills`, `recurring_bill_lines`, `recurring_bill_runs` | [M03](modules/M03-sales.md), [M04](modules/M04-purchases.md) |
| `purchase-orders.prisma` | `purchase_orders`, `purchase_order_lines` | [M04](modules/M04-purchases.md) |
| `purchases.prisma` | `bills`, `bill_lines`, `vendor_payments`, `vendor_payment_allocations`, `vendor_credits`, `vendor_credit_lines`, `vendor_credit_applications`, `vendor_credit_refunds` | [M04](modules/M04-purchases.md) |
| `purchase-returns.prisma` | `purchase_returns`, `purchase_return_lines` | [M04](modules/M04-purchases.md) |
| `accounting.prisma` | `accounts`, `journal_entries`, `journal_lines` | [M05](modules/M05-accounting.md) |
| `budgets.prisma` | `budgets`, `budget_lines` | [M05](modules/M05-accounting.md) |
| `banking.prisma` | `bank_accounts`, `bank_statement_imports`, `bank_statement_lines`, `bank_transfers`, `bank_reconciliations`, `bank_reconciliation_lines` | [M06](modules/M06-banking.md) |
| `inventory.prisma` | `items` | [M07](modules/M07-inventory.md) |
| `stock.prisma` | `warehouses`, `stock_movements`, `inventory_adjustments`, `inventory_adjustment_lines`, `transfer_orders`, `transfer_order_lines` | [M07](modules/M07-inventory.md) |
| `gst.prisma` | `tax_rates` | [M08](modules/M08-gst.md) |
| `gst-returns.prisma` | `gst_return_filings` (a user-recorded filing: period, ARN, filed-on date, summary snapshot), `e_invoice_records` (a user-recorded IRN, acknowledgement number and date, optional signed QR, cancellation) | [M08](modules/M08-gst.md) |
| `expenses.prisma` | `expenses`, `expense_lines` | [M10](modules/M10-expenses.md) |
| `employees.prisma` | `employees` (salary account encrypted), `employee_salary_components`, `payroll_runs`, `payroll_run_lines`, `payroll_run_components`, `payroll_statutory_settings`, `professional_tax_slabs` | [M11](modules/M11-employees-payroll.md) |
| `projects.prisma` | `projects`, `project_tasks`, `project_staff`, `time_entries`, `project_invoices` | [M12](modules/M12-projects.md) |

## 3. Core entity relationships

```mermaid
erDiagram
  CUSTOMERS ||--o{ ESTIMATES : quotes
  CUSTOMERS ||--o{ SALES_ORDERS : orders
  CUSTOMERS ||--o{ INVOICES : billed
  CUSTOMERS ||--o{ CUSTOMER_PAYMENTS : pays
  CUSTOMERS ||--o{ CREDIT_NOTES : credited
  INVOICES ||--o{ INVOICE_LINES : has
  ITEMS ||--o{ INVOICE_LINES : sold
  CUSTOMER_PAYMENTS ||--o{ CUSTOMER_PAYMENT_ALLOCATIONS : allocates
  INVOICES ||--o{ CUSTOMER_PAYMENT_ALLOCATIONS : settled_by
  VENDORS ||--o{ PURCHASE_ORDERS : orders
  VENDORS ||--o{ BILLS : bills
  VENDORS ||--o{ VENDOR_PAYMENTS : paid
  BILLS ||--o{ BILL_LINES : has
  BILLS ||--o{ PURCHASE_RETURNS : returned
  ITEMS ||--o{ STOCK_MOVEMENTS : moves
  WAREHOUSES ||--o{ STOCK_MOVEMENTS : holds
  ACCOUNTS ||--o{ JOURNAL_LINES : posted_to
  JOURNAL_ENTRIES ||--o{ JOURNAL_LINES : contains
  BANK_ACCOUNTS ||--o{ BANK_STATEMENT_LINES : imports
  BANK_STATEMENT_LINES }o--o| JOURNAL_ENTRIES : matched_to
  EMPLOYEES ||--o{ PAYROLL_RUN_LINES : paid_in
  PAYROLL_RUNS ||--o{ PAYROLL_RUN_LINES : contains
  PROJECTS ||--o{ TIME_ENTRIES : logs
  EMPLOYEES ||--o{ TIME_ENTRIES : works
  TIME_ENTRIES }o--o| INVOICES : billed_on
  INVOICES ||--o{ E_INVOICE_RECORDS : irn_recorded
```

Document lines (`*_lines`) share one structure built by `backend/src/modules/shared/document-lines.ts`: item or
account, quantity, rate, discount, tax rate, HSN/SAC, taxable amount and CGST/SGST/IGST split. A posted document
links to its journal entry through `journal_entry_id`. Conversions are recorded as nullable links (for example an
invoice line's sales-order line, or a delivery challan's `invoice_id`).

## 4. Conventions

- Primary keys are UUID v7 (`uuid(7)`). Amounts are `NUMERIC(20,4)`, quantities `NUMERIC(18,6)`, unit costs and rates
  up to 6 decimals, dates without time `DATE`, timestamps `TIMESTAMPTZ(6)`. No floating point anywhere.
- Every editable business row has `version` for optimistic concurrency. A stale `version` is answered with
  `409 CONCURRENT_UPDATE`.
- Documents keep status timestamps (`approved_at`, `voided_at`, …). CHECK constraints tie them to the status.
- Unique constraints have stable names (`invoices_number_key`, …). The API maps them to `DUPLICATE_RECORD` messages.
- Links between documents are foreign keys with `ON DELETE RESTRICT`, so no history is deleted by a cascade.
  A link from a source record to the draft it made (`delivery_challans.invoice_id`, `purchase_returns.vendor_credit_id`,
  `time_entries.invoice_id`, `recurring_*_runs.*_id`) is `ON DELETE SET NULL`, so deleting that draft frees the source.
- Sensitive numbers (vendor bank accounts, employee salary accounts) are stored AES-256-GCM encrypted beside the
  last four digits, which are the only part ever returned.
- `stock_movements` is the stock ledger: a signed quantity per item and warehouse, with a value set from the unit
  cost for stock coming in and by the FIFO replay for stock going out.

## 5. Rules enforced by the database

| Guard | Rule |
|---|---|
| CB001 | Posted journal entries and lines, and the audit log, are append-only (triggers refuse UPDATE, DELETE, TRUNCATE). |
| CB002 | Nothing is posted on or before the transaction lock date. |
| CB003 | Deferred constraint trigger: every journal entry balances (debits = credits) at commit. |
| CB004 | A journal line belongs to its entry's organisation and date. |
| CHECK constraints | Totals add up (tax = CGST + SGST + IGST; total = taxable + tax + round-off), `amount_paid ≤ total`, status ↔ timestamp consistency, positive quantities, state codes, PAN / IFSC / GSTIN formats, recurrence intervals 1–99, budget period index 0–11, time entries 1–1,440 minutes, project billing fields per billing method. |
| CHECK constraints (stock, GST, statutory payroll; migration `20261218120722`) | Warehouse name and state code, a primary warehouse must be active; stock movement direction and unit cost; zero value on transfers; adjustment reason and status timestamps; transfer order warehouses different, status timestamps; GST return period; e-invoice IRN is 64 lowercase hex characters and the record points to exactly one document, cancellation fields; statutory settings rates, and any enabled PF/ESI/PT/TDS setting must carry who confirmed it and when (`payroll_statutory_confirmed`); professional-tax slab ranges, amounts, state and special month; employee monthly TDS; payroll employer contributions. |
| `payroll_runs_deductions_account` | Requires a deductions account on an approved run that has deductions. **Known issue:** it also fires when every deduction is statutory (which have their own payable accounts), so such a run cannot be approved unless a deductions account is chosen. A fix (dropping this CHECK) needs the owner's approval because it is not additive. See [TROUBLESHOOTING.md](TROUBLESHOOTING.md). |
| Triggers with advisory locks | One statement line per journal entry per bank account; one reconciliation in progress per bank account. |
| Unique indexes | One run per (profile, occurrence date) for recurring invoices and bills; document numbers per organisation; names per organisation (budgets, recurring profiles, projects); one payroll line per employee per run; one staff row per employee per project; one filing per (return type, period start); one IRN per organisation. |

## 6. Migrations

| Rule | How it is enforced |
|---|---|
| One folder per target | `backend/prisma/control/migrations`, `backend/prisma/tenant/migrations`; each migration is `migration.sql` + `down.sql`. |
| Generated, then hand-finished | `npm run migrate -- new <name> --target tenant|control` diffs against `SHADOW_DATABASE_URL`; CHECKs and triggers are appended before `COMMIT`. |
| Additive only | `backend/src/database/migrations/sql-guard.ts` refuses DROP, `ALTER TABLE … DROP`, TRUNCATE, `DELETE FROM`, `UPDATE … SET`, `ALTER COLUMN … TYPE` and RENAME unless the file contains `-- migrate:destructive-approved-by: <name, date>` written by the owner. |
| Undo file and one transaction | A migration without `down.sql`, or not wrapped in `BEGIN; … COMMIT;` (unless it declares `-- migrate:no-transaction`), is refused. |
| Never edited after applying | Checksums are stored; a changed applied migration stops the run. |
| Schema matches migrations | `npm run migrate -- verify`; the integration suite applies, undoes and re-applies all migrations. |
| Owner approval in production | In production the runner stops before changing anything until `--approve` is given. An organisation database at an unexpected schema version is not served. |

### Migration history

| Target | Migration | Adds |
|---|---|---|
| control | `20261217000000_control_foundation` | organisations, users, memberships, sessions, SSO state, used assertions, nonces, security events, deletions |
| tenant | `20261217000000_tenant_foundation` | organisation identity, append-only audit log, outbox, processed events, idempotency keys |
| tenant | `20261217074702_business_core` | settings and number series, chart of accounts, journals with guards CB001–CB004, tax rates, customers, vendors, items, invoices, bills, payments |
| tenant | `20261217085121_credit_notes_vendor_credits` | credit notes, vendor credits, applications, refunds |
| tenant | `20261217090722_expenses` | expenses |
| tenant | `20261217093440_banking` | bank accounts, statements, transfers, reconciliations, banking triggers |
| tenant | `20261217094424_order_documents` | estimates, sales orders, purchase orders; nullable links on invoices, bills and their lines |
| tenant | `20261217101031_documents` | attachments |
| tenant | `20261218054824_operations_and_recurring` | delivery challans, recurring invoices and bills with run rows, purchase returns, budgets, employees and salary components, payroll runs, projects, tasks, staff, time entries, project invoices |
| tenant | `20261218060902_budget_half_yearly` | enum value `half_yearly` on `budget_period` |
| tenant | `20261218120722_stock_gst_payroll_and_budgets` | warehouses, stock movements, inventory adjustments, transfer orders; GST return filings and e-invoice records; payroll statutory settings and professional-tax slabs; new enum values (stock sources, project billing `hours_per_task` / `hours_per_staff`) |
| tenant | `20261218121120_payroll_pf_wage_components` | column `payroll_run_components.pf_wage` (whether a component counts towards PF wages) |

All migrations only add. Applying them in production waits for the owner.

## 7. Files outside the database

`<DATA_DIR>/orgs/<organisation id>/attachments/<32 hex>`: attachment bytes with random names and no extensions.
The folder is deleted with the organisation. In production `DATA_DIR` is on the backed-up volume
`/var/data/correm-books/files` (see [DEPLOYMENT.md](DEPLOYMENT.md)).
