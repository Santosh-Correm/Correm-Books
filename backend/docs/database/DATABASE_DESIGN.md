# Database design

## Layout

| Database | Holds | Schema |
|---|---|---|
| Control (`correm_books_control`) | Organisations (platform id ↔ local id, status, schema version), users, memberships, sessions, security events | `prisma/control/schema.prisma` (9 models) |
| One per organisation (`<prefix><id>`) | All business data of that organisation | `prisma/tenant/schema/*.prisma`, one file per module |

A request reaches only its organisation's database. The organisation comes from the session, never from
the client. Every tenant row also carries `organisation_id`, which references the single-row
`org_identity` table. This is a second guard: a row can never belong to another organisation even if a
connection were misrouted.

## Tenant schema by module

| File | Main tables |
|---|---|
| `platform.prisma` | `org_identity`, `audit_log` (append-only), `outbox_events`, `processed_events`, `idempotency_keys` |
| `settings.prisma` | `org_settings`, `number_series` (row-locked), `payment_terms`, `user_preferences` |
| `accounting.prisma` | `accounts` (chart, system keys), `journal_entries`, `journal_lines` |
| `gst.prisma` | `tax_rates` |
| `customers.prisma`, `vendors.prisma` | parties, addresses, contact people; `vendor_bank_accounts` (account number encrypted) |
| `inventory.prisma` | `items` |
| `sales.prisma` | `invoices`, `invoice_lines`, `customer_payments`, allocations, `credit_notes`, applications, refunds |
| `sales-orders.prisma` | `estimates`, `estimate_lines`, `sales_orders`, `sales_order_lines` |
| `purchases.prisma` | `bills`, `bill_lines`, `vendor_payments`, allocations, `vendor_credits`, applications, refunds |
| `purchase-orders.prisma` | `purchase_orders`, `purchase_order_lines` |
| `expenses.prisma` | `expenses`, `expense_lines` |
| `banking.prisma` | `bank_accounts`, statement imports and lines, `bank_transfers`, reconciliations and their lines |
| `documents.prisma` | `attachments` (metadata; files are on disk) |
| `delivery-challans.prisma` | `delivery_challans` (nullable `invoice_id`), `delivery_challan_lines` |
| `recurring.prisma` | `recurring_invoices`, `recurring_invoice_lines`, `recurring_invoice_runs`; `recurring_bills`, `recurring_bill_lines`, `recurring_bill_runs` (one run row per profile and occurrence date) |
| `purchase-returns.prisma` | `purchase_returns` (bill, nullable `vendor_credit_id`), `purchase_return_lines` (bill line) |
| `budgets.prisma` | `budgets`, `budget_lines` (one amount per account and period index 0–11) |
| `employees.prisma` | `employees` (salary account number encrypted), `employee_salary_components` (standing pay), `payroll_runs`, `payroll_run_lines` (one per employee), `payroll_run_components` (typed earnings and deductions) |
| `projects.prisma` | `projects`, `project_tasks`, `project_staff` (employee), `time_entries` (whole minutes, nullable `invoice_id`), `project_invoices` (invoices made from a project) |

## Conventions

- Primary keys are UUID v7. Amounts are `NUMERIC(20,4)`, rates `NUMERIC(…,6)`, and dates without time are
  `DATE`. No floating point anywhere.
- Every mutable business row has `version` for optimistic concurrency. Documents keep status timestamps
  (`approved_at`, `voided_at`, …) that CHECK constraints tie to the status.
- Unique constraints have stable names (`invoices_number_key`, …), which the API maps to friendly
  `DUPLICATE_RECORD` messages.
- Links between documents are foreign keys with `ON DELETE RESTRICT`. History is never deleted by a cascade.
- A link from a source record to the draft it made — `delivery_challans.invoice_id`,
  `purchase_returns.vendor_credit_id`, `time_entries.invoice_id`, `recurring_invoice_runs.invoice_id`,
  `recurring_bill_runs.bill_id` — is `ON DELETE SET NULL`, so deleting that draft frees the source (a
  recurring run row stays, so its occurrence is not made again). A `project_invoices` row is removed with its
  invoice (`ON DELETE CASCADE`); only drafts can be deleted. Whether a challan is *invoiced*, a return
  *credited* or time *billed* is derived from the linked document's status (not void), never stored.
- Employee salary account numbers are stored encrypted (`account_number_encrypted`, AES-256-GCM through the
  field encryptor, key from `DATA_ENCRYPTION_KEY`) beside `account_number_last4`, the only part ever shown;
  a CHECK keeps the two both set or both empty.

## Rules enforced by the database (not only the services)

| Guard | Rule |
|---|---|
| CB001 | Posted journal entries/lines and the audit log are append-only |
| CB002 | Nothing is posted on or before the lock date |
| CB003 | Deferred check: every journal entry balances at commit |
| CB004 | A journal line belongs to its entry's organisation and date |
| CHECKs | Totals add up (tax = CGST + SGST + IGST; total = taxable + tax + round-off), `amount_paid ≤ total`, status ↔ timestamp consistency, positive quantities, state codes, attachment names and sizes, … |
| CHECKs added 2026-12-18 | Challan, recurring-profile and purchase-return amounts and status timestamps; recurrence interval 1–99, end date ≥ start date, next run within the profile, `expired` ⇔ no next run; budget amounts ≥ 0 and period index 0–11; employee PAN, IFSC and work-state formats, encrypted number ⇔ last four, exit ≥ joining; payroll period end ≥ start, amounts, deductions account required when there are deductions, approved / paid / void timestamps; time entries 1–1,440 minutes, an invoiced entry must be billable; project fixed cost and hourly rate per billing method, budget per budget type, SAC format |
| Unique indexes added 2026-12-18 | One run per (profile, occurrence date) for recurring invoices and bills; numbers per organisation (challans, purchase returns, recurring bill profiles, employees, payroll runs, project codes); names per organisation (budgets, recurring profiles, projects; case-insensitive key); one payroll line per employee per run; one staff row per employee per project; one `project_invoices` row per invoice |
| Triggers with advisory locks | One statement line per journal entry per bank account; one reconciliation in progress per account. These use triggers rather than partial unique indexes, which Prisma's drift check cannot represent |

## Migrations

- One folder per target (`prisma/control/migrations`, `prisma/tenant/migrations`). Each migration is
  `migration.sql` plus `down.sql`.
- New migrations are generated against a shadow database with `npm run migrate -- new <name> --target tenant`.
  Hand-written CHECKs and triggers go at the end, before `COMMIT`.
- **Additive only** (new tables, new nullable columns, new constraints on new tables) unless the owner
  agrees otherwise. An applied migration is never edited: the runner stores checksums and refuses to run
  when one changed.
- `npm run migrate -- verify` proves the migrations reproduce `schema.prisma` exactly. The test suite
  applies, undoes and re-applies all of them.
- In production the runner stops before changing anything until the owner approves (`--approve`). A
  failed migration blocks further deploys until resolved. An organisation database at an unexpected
  schema version is not served.

| Tenant migration | Adds |
|---|---|
| `20261217000000_tenant_foundation` | organisation identity, append-only audit log, outbox, processed events, idempotency keys |
| `20261217074702_business_core` | settings and number series, chart of accounts, journals with ledger guards CB001–CB004, tax rates, customers, vendors, items, invoices, bills, payments |
| `20261217085121_credit_notes_vendor_credits` | credit notes, vendor credits, applications, refunds |
| `20261217090722_expenses` | expenses |
| `20261217093440_banking` | bank accounts, statements, transfers, reconciliations, banking triggers |
| `20261217094424_order_documents` | estimates, sales orders, purchase orders; nullable links on invoices, bills and their lines |
| `20261217101031_documents` | attachments |
| `20261218054824_operations_and_recurring` | 22 new tables and 13 enums: delivery challans, recurring invoices and bills with their run rows, purchase returns, budgets, employees and salary components, payroll runs, lines and components, projects, tasks, staff, time entries, project invoices; CHECK constraints on amounts, dates, statuses, PAN / IFSC / state codes. Adds only; existing tables are not altered |
| `20261218060902_budget_half_yearly` | adds the enum value `half_yearly` to `budget_period`. Its `down.sql` recreates the type without the value and fails (changing nothing) while a budget still uses it |

The two migrations of 2026-12-18 are applied to the test organisations 9001/9002 only. Applying them in
production waits for the owner (DECISION_LOG D-52). The number series they need (DC-, PRT-, RB-, EMP-, PAY-)
are created with their defaults on first use in organisations provisioned before them.

## Files outside the database

`<DATA_DIR>/orgs/<organisation id>/attachments/<32 hex>`: attachment bytes, random names, no extensions.
The folder is deleted with the organisation and must sit on the backed-up volume.
