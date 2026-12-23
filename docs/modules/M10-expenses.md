# M10 Expenses

> Status: Partially Implemented (core expense, approval, posting and reimbursement implemented; billable-to-invoice, mileage, per-diem and project expenses not built; staff role cannot pick categories in the UI) · Backend: `backend/src/modules/expenses` · Frontend: `frontend/src/modules/expenses` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

Expenses records money spent without a vendor bill:

- **Company-paid**: paid from a bank, cash, credit card or other current asset account.
- **Employee-paid**: an employee paid personally and is reimbursed later.

An expense has one or more lines, one per category. A category is an expense or asset account from the chart of accounts. GST is computed on the server. Each expense goes through an approval step: draft → submitted → approved (posted to the ledger). An approved employee-paid expense is then reimbursed, which posts the payment.

An expense can name a vendor and a customer and can be marked **billable** to that customer. In this version billable is only a flag and a filter: no code turns billable expenses into an invoice (§16).

Source: [`backend/src/modules/expenses/index.ts`](../../backend/src/modules/expenses/index.ts), [`backend/src/modules/expenses/services/expense.service.ts`](../../backend/src/modules/expenses/services/expense.service.ts).

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Expenses | Draft create / edit / delete, number from series `EXP-` | Implemented | `backend/src/modules/expenses/services/expense.service.ts`, `frontend/src/modules/expenses/pages/ExpenseFormPage.tsx` |
| Expenses | Company-paid (paid-through account) or employee-paid (employee name) | Implemented | `expense.service.ts` `prepare()`, DB CHECK `expenses_paid_by` |
| Expenses | Multi-line categories (expense or asset accounts), 1–50 lines | Implemented | `backend/src/modules/expenses/validators/expense.schema.ts`, `frontend/src/modules/expenses/components/expense-lines-editor.tsx` |
| Expenses | Server-side GST: intra-state CGST + SGST or inter-state IGST, tax inclusive or exclusive | Implemented | `expense.service.ts` `prepare()` (shared `computeDocumentLines`) |
| Expenses | Input tax credit when GST-registered on the regular scheme; tax added to cost otherwise | Implemented | `expense.service.ts` `post()`, `backend/src/modules/shared/purchase-posting.ts` |
| Expenses | Optional vendor (decides source of supply, whether GST may be charged) | Implemented | `expense.service.ts` `prepare()` |
| Expenses | Optional customer and billable flag | Implemented | `expense.service.ts`, DB CHECK `expenses_billable_customer` |
| Expenses | Convert billable expenses into an invoice for the customer | Planned | No code references billable expenses outside this module; `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` (M10) |
| Expenses | Link an expense to a project | Planned | No `projectId` on `expenses`; `frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-12 |
| Expenses | Mileage and per-diem expenses | Planned | `MODULE_IMPLEMENTATION_MATRIX.md` (M10) |
| Approval | Submit (draft or rejected → submitted) | Implemented | `expense.service.ts` `submit()` |
| Approval | Approve and post (submitted, or a draft directly) | Implemented | `expense.service.ts` `approve()` |
| Approval | Reject with a reason; edit and resubmit | Implemented | `expense.service.ts` `reject()`, `update()` |
| Approval | Multi-level approval policies | Planned | Service comment: "multi-level approval policies belong to Module 13" (see [M13-automation-approvals.md](M13-automation-approvals.md)) |
| Reimbursement | Reimburse an approved employee-paid expense (idempotent, once) | Implemented | `expense.service.ts` `reimburseIn()`, `frontend/src/modules/expenses/components/workflow-dialogs.tsx` |
| Reimbursement | Void a reimbursement and reimburse again | Implemented | `expense.service.ts` `voidReimbursement()` |
| Reimbursement | Partial reimbursement, or one payment for several expenses | Planned | Reimbursement always pays the whole `total` of one expense |
| Void | Void an approved expense (posting reversed on the expense date) | Implemented | `expense.service.ts` `void()` |
| Receipts | Attach receipts (Documents module) | Implemented | `backend/src/modules/documents/services/attachment-targets.ts` (`expense`) |
| Journal | Journal tab showing the expense and reimbursement entries | Implemented | `frontend/src/modules/expenses/api.ts`, `pages/ExpenseDetailPage.tsx` (needs `accounting:view`) |
| Reporting | Expenses feed GSTR-3B input tax and the P&L through the ledger | Implemented | `backend/src/modules/gst/repositories/gst-return.repository.ts` `expenses()` |
| Reporting | Dedicated expense reports | Planned | `MODULE_IMPLEMENTATION_MATRIX.md` (M09 "Expense … reports NOT_IMPLEMENTED") |
| Banking | Paying the employee through a bank connection | External Dependency | Reimbursement is recorded only; no bank call |

## 3. Screens

Routes: [`frontend/src/modules/expenses/routes.tsx`](../../frontend/src/modules/expenses/routes.tsx). Sidebar item "Expenses" needs `expenses:view` (`frontend/src/app/navigation.ts`).

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/expenses` | Expense list | Search (expense number, reference, employee); filter by status, paid by, billable, date range; vendor / customer filter chips when opened from those pages; sort by date, number, amount | expenses:view |
| `/expenses/new` | Record expense | Date, reference, paid by (company / employee), paid-through account or employee name, vendor, source of supply, customer, billable, amounts include GST or not, lines (category, description, HSN/SAC, amount, GST rate), notes; "Save as draft" or "Save and submit". Opens with vendor or customer preset from `?vendorId=` / `?customerId=` (billable is pre-ticked with a customer) | expenses:create |
| `/expenses/:id/edit` | Edit expense | Same form, only for draft or rejected expenses; saving a rejected one returns it to draft | expenses:edit |
| `/expenses/:id` | Expense detail | Edit, Submit, Approve, Reject (reason), Record reimbursement, Void reimbursement, Void (reason), Delete; workflow timeline; lines with GST; journal tab (accounting:view); attachments; history | expenses:view (+ action permission) |

Buttons appear only when both the status and the permission allow them (`frontend/src/modules/expenses/api.ts`: `canSubmit`, `canApprove`, `canReject`, `canVoid`, `canDeleteExpense`; `pages/ExpenseDetailPage.tsx`).

## 4. Workflows

### 4.1 Record, approve, reimburse

1. Record the expense as a draft (or "Save and submit").
2. Submit it for approval (`POST /expenses/:id/submit`).
3. An approver approves it (`POST /expenses/:id/approve`). The expense is posted to the ledger in the same transaction. An approver may also approve a draft directly.
4. Or the approver rejects it with a reason. The submitter edits it (it returns to draft) and submits again.
5. For an employee-paid expense, record the reimbursement (`POST /expenses/:id/reimbursement` with an `Idempotency-Key`). The payment is posted and the expense becomes `reimbursed`.
6. To undo: void the reimbursement first (if any), then void the expense.

```mermaid
sequenceDiagram
  actor S as Submitter
  actor A as Approver
  participant E as ExpenseService
  participant GL as PostingService
  S->>E: POST /expenses draft
  S->>E: POST /expenses/:id/submit
  alt approved
    A->>E: POST /expenses/:id/approve
    E->>GL: Dr categories and input GST, Cr paid-through or Employee Reimbursements
  else rejected
    A->>E: POST /expenses/:id/reject with reason
    S->>E: PUT /expenses/:id back to draft, then submit again
  end
  A->>E: POST /expenses/:id/reimbursement with Idempotency-Key
  E->>GL: Dr Employee Reimbursements, Cr bank or cash
```

## 5. Forms, fields and validation

Validator: [`backend/src/modules/expenses/validators/expense.schema.ts`](../../backend/src/modules/expenses/validators/expense.schema.ts). Bodies are `.strict()`. The update body has the same fields, all optional, plus `version`. The UI form mirrors these rules in [`frontend/src/modules/expenses/components/expense-form-model.ts`](../../frontend/src/modules/expenses/components/expense-form-model.ts) (it also strips `,`, spaces and `₹` from typed amounts).

### 5.1 Expense (`ExpenseCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| expenseDate | date | No | Default today (India time) |
| paidBy | enum | Yes | `company` or `employee` |
| paidThroughAccountId | uuid | Company-paid: yes | Payment account (cash, bank, credit card, other current asset; not input tax, TDS receivable, inventory asset). Refused for employee-paid (`paid_through_not_allowed`) |
| employeeName | text | Employee-paid: yes | ≤ 200 (DB: 1–200 after trim). Refused for company-paid (`employee_not_allowed`) |
| vendorId | uuid | No | Active vendor |
| customerId | uuid | No | Active customer |
| billable | boolean | No | Default false; `true` needs a customer (`customer_required`) |
| reference | text | No | ≤ 100 |
| sourceOfSupply | 2-digit state code | No | Default the vendor's, then the organisation's state |
| taxInclusive | boolean | No | Default false |
| notes | text | No | ≤ 2000 |
| lines | ExpenseLine[] | Yes | 1–50 |

### 5.2 Expense line (`ExpenseLineBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| accountId | uuid | Yes | Expense or asset account (not input tax, not system-only subtypes) |
| description | text | No | ≤ 500; default the account's name |
| hsnSac | string | No | 4, 6 or 8 digits |
| amount | money string | Yes | Up to 15 digits and 2 decimals; before or including tax per `taxInclusive` |
| taxRateId | uuid | No | GST rate; `null` = no GST. Refused when the chosen vendor cannot charge GST (`gst_not_applicable`) |

### 5.3 Workflow bodies

| Endpoint | Body |
|---|---|
| submit, approve | `{ version }` (int ≥ 1) |
| reject | `{ version, reason }` (reason 3–500) |
| void, reimbursement/void | `{ reason }` (3–500) |
| reimbursement | `{ reimbursementDate?, paidFromAccountId, reference? }` (reference ≤ 100); header `Idempotency-Key` required |

## 6. Business rules and calculations

1. **Who paid** (`expense.service.ts` `prepare()`): company-paid needs a paid-through payment account and no employee; employee-paid needs an employee name and no paid-through account. When the update switches `paidBy`, the other side's field is cleared.
2. **Lines**: each line becomes a document line with quantity 1 and rate = amount, computed by the shared GST calculator (`backend/src/modules/shared/document-lines.ts`) with `use: 'purchase'`. Totals are not rounded to the rupee (`roundTotalToRupee: false`), so `roundOff` is 0.
3. **Supply type**: source of supply = given, else the vendor's, else the organisation's state; intra-state when it equals the organisation's state. When any line has a GST rate, the organisation's state must be set (`organisation_state_required`).
4. **GST allowed**: with a vendor, only when the vendor's GST treatment lets them charge GST; with no vendor, always allowed.
5. **Posting at approval** (`post()`, shared `purchaseCostLines`). Claimable = `gstRegistered && !compositionScheme`:

   | Line | Debit | Credit |
   |---|---|---|
   | Each category account (summed per account) | taxable value (+ tax when not claimable) | |
   | Input CGST / SGST / IGST | tax, when claimable | |
   | Paid-through account (company-paid) | | total |
   | Employee Reimbursements `2200` (`employee_reimbursements`, employee-paid) | | total |

   Source type `expense`, idempotency key `expense:<id>:post`, dated the expense date. A zero-value expense posts nothing. Reverse charge is never applied to expenses.
6. **Reimbursement posting**: Dr Employee Reimbursements / Cr the paid-from account, for the full total, dated the reimbursement date (not before the expense date). Source type `expense_reimbursement`; the idempotency key includes the expense version (`expense:<id>:reimburse:v<n>`), so a voided reimbursement can be followed by a new one. The expense row is locked; a second reimbursement is refused (`already_reimbursed`).
7. **Void reimbursement**: reverses the reimbursement posting on its own date; the expense returns to `approved` and the reimbursement fields are cleared.
8. **Void expense**: only `approved`; refused while `reimbursed` (`expense_reimbursed`). The posting is reversed on the expense date.
9. **Edits**: only `draft` or `rejected`. Saving clears the rejection and sets status `draft`. Delete is allowed in the same statuses.
10. **Approval is not segregated**: any user with `expenses:approve` may approve, including the one who submitted it, and may approve a draft without submitting it. `submittedBy` and `approvedBy` store user ids.
11. **Lock date**: postings and reversals on or before the lock date are refused (`period_locked`, `backend/src/modules/accounting/services/posting.service.ts`).
12. **Numbering**: series `expense`, prefix `EXP-`, 6 digits (`backend/src/modules/settings/constants/settings.constants.ts`).

## 7. Statuses and transitions

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> submitted: submit
  rejected --> submitted: submit
  submitted --> rejected: reject with reason
  rejected --> draft: edit
  draft --> approved: approve directly
  submitted --> approved: approve and post
  approved --> reimbursed: reimburse, employee-paid only
  reimbursed --> approved: void reimbursement
  approved --> void: void
  draft --> [*]: delete
  rejected --> [*]: delete
```

| Status | Allowed actions |
|---|---|
| draft | edit, delete, submit, approve |
| submitted | approve, reject |
| rejected | edit (back to draft), delete, submit |
| approved | reimburse (employee-paid), void |
| reimbursed | void reimbursement |
| void | none |

## 8. Roles and permissions

Resource `expenses`; matrix in [`backend/src/platform/permissions/permissions.ts`](../../backend/src/platform/permissions/permissions.ts).

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| List and view expenses | expenses:view | ✓ | ✓ | ✓ | ✓ |
| Create a draft; submit | expenses:create | ✓ | ✓ | ✓ | ✗ |
| Edit a draft or rejected expense | expenses:edit | ✓ | ✓ | ✓ | ✗ |
| Delete a draft or rejected expense | expenses:delete | ✓ | ✓ | ✗ | ✗ |
| Approve, reject, reimburse, void reimbursement, void | expenses:approve | ✓ | ✓ | ✗ | ✗ |
| Export | expenses:export | ✓ | ✓ | ✗ | ✗ |

The form also needs `accounting:view` (to list categories and paid-through accounts, `GET /accounts`) and `gst:view` (to list GST rates). The staff role has neither, so staff cannot save an expense from the UI; the form says so (`ExpenseFormPage.tsx`, `frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-22). The journal tab needs `accounting:view`.

## 9. API endpoints

Mounted under `/api/v1`, session authentication, envelope `{ success, data, meta }`.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | /expenses | expenses:view | List (status, paidBy, vendorId, customerId, billable `true`/`false`, from, to, search, sort `expenseDate`/`expenseNumber`/`total`, default `-expenseDate`, page, pageSize) |
| GET | /expenses/:id | expenses:view | One expense with lines, approval and reimbursement |
| POST | /expenses | expenses:create | Create draft (201) |
| PUT | /expenses/:id | expenses:edit | Edit draft or rejected |
| DELETE | /expenses/:id | expenses:delete | Delete draft or rejected (204) |
| POST | /expenses/:id/submit | expenses:create | Submit |
| POST | /expenses/:id/approve | expenses:approve | Approve and post |
| POST | /expenses/:id/reject | expenses:approve | Reject with reason |
| POST | /expenses/:id/reimbursement | expenses:approve | Reimburse (Idempotency-Key, 201) |
| POST | /expenses/:id/reimbursement/void | expenses:approve | Void reimbursement |
| POST | /expenses/:id/void | expenses:approve | Void approved expense |

`POST /expenses` request:

```json
{
  "expenseDate": "2026-12-20",
  "paidBy": "employee",
  "employeeName": "Field staff member",
  "vendorId": "uuid",
  "customerId": "uuid",
  "billable": true,
  "reference": "RCPT-118",
  "taxInclusive": true,
  "lines": [
    { "accountId": "uuid", "description": "Taxi to client site", "amount": "590.00", "taxRateId": "uuid" }
  ]
}
```

`Expense` response (`backend/src/modules/expenses/dto/expense.dto.ts`): `id`, `expenseNumber`, `expenseDate`, `status`, `paidBy`, `employeeName`, `vendor {id, displayName} | null`, `customer | null`, `billable`, `reference`, `total`, `version`, `paidThroughAccountId`, `sourceOfSupply`, `supplyType`, `taxInclusive`, `subTotal`, `taxableTotal`, `cgstTotal`, `sgstTotal`, `igstTotal`, `taxTotal`, `roundOff`, `notes`, `submittedAt`, `submittedBy`, `approvedAt`, `approvedBy`, `rejectedAt`, `rejectionReason`, `reimbursement {date, paidFromAccountId, reference} | null`, `voidedAt`, `voidReason`, `lines[] {lineNumber, accountId, description, hsnSac, amount, taxRateId, taxRatePercent, taxableAmount, cgstAmount, sgstAmount, igstAmount, totalAmount}`. The list returns the summary fields only (`ExpenseSummary`). The response has no journal id; the UI finds journals with `GET /journals?sourceType=expense&sourceId=…` and `sourceType=expense_reimbursement`.

## 10. Data model

Schema: [`backend/prisma/tenant/schema/expenses.prisma`](../../backend/prisma/tenant/schema/expenses.prisma); CHECKs in `backend/prisma/tenant/migrations/20261217090722_expenses/migration.sql`.

| Table | Key columns | Notes |
|---|---|---|
| `expenses` | expense_number, expense_date, vendor_id, customer_id, billable, paid_by, paid_through_account_id, employee_name, reference, source_of_supply, supply_type, tax_inclusive, totals, status, submitted_at/by, approved_at/by, rejected_at, rejection_reason, reimbursed_at, reimbursement_date, reimbursed_from_account_id, reimbursement_reference, voided_at, void_reason, version | Unique (organisation, expense_number); indexes on date, status, (customer, billable), vendor |
| `expense_lines` | line_number, account_id, description, hsn_sac, tax_rate_id, tax_rate_percent, amount, taxable_amount, cgst/sgst/igst_amount, total_amount | Cascade with expense; unique (expense, line_number) |

DB CHECK constraints:

- `expenses_amounts`: non-negative totals; `tax_total = cgst + sgst + igst`; `total = taxable_total + tax_total + round_off`.
- `expenses_paid_by`: company ⇒ paid-through set and no employee; employee ⇒ no paid-through and employee name 1–200 characters.
- `expenses_billable_customer`: billable ⇒ customer set.
- `expenses_reimbursement`: reimbursed ⇔ reimbursed_at; reimbursed only when employee-paid with a date and an account.
- `expenses_void`, `expenses_rejected` (rejected ⇒ reason), `expenses_approved` (approved or reimbursed ⇒ approved_at).
- `expense_lines_amounts` and `expense_lines_tax_rate` (0–100).

```mermaid
erDiagram
  EXPENSE ||--|{ EXPENSE_LINE : has
  VENDOR ||--o{ EXPENSE : supplier
  CUSTOMER ||--o{ EXPENSE : billable_to
  ACCOUNT ||--o{ EXPENSE : paid_through
  ACCOUNT ||--o{ EXPENSE : reimbursed_from
  ACCOUNT ||--o{ EXPENSE_LINE : category
  TAX_RATE ||--o{ EXPENSE_LINE : gst
```

## 11. Dependencies on other modules

Calls: Accounting (`postingService`, `accountService.requireUsable`), GST (`supplyTypeOf`, `supplierMayChargeGst`, tax rates), Settings (`nextNumber`, GST registration, composition scheme, state code, lock date), Vendors (`requireActive`), Customers (`requireActive`), Security (`auditService`), shared document lines and purchase posting.

Called by / reads expense data:

- GST returns: approved and reimbursed expenses are inward supplies in GSTR-3B (`backend/src/modules/gst/services/gst-return.service.ts`). See [M08-gst.md](M08-gst.md).
- Reports: through the ledger (P&L, balance sheet, GST summary). See [M09-reports.md](M09-reports.md).
- Vendors and customers: a party cannot be deleted while an expense refers to it (`vendor.repository.ts`, `customer.repository.ts`). See [M02-vendors.md](M02-vendors.md), [M01-customers.md](M01-customers.md).
- Documents: receipts as attachments; deleting a draft removes its attachments (`recordLifecycle`).
- Banking: the statement categoriser refuses posting GST accounts directly and tells the user to record a bill or an expense (`backend/src/modules/banking/services/statement.service.ts`). See [M06-banking.md](M06-banking.md).

Projects ([M12-projects.md](M12-projects.md)) does not use expenses.

## 12. Notifications, jobs and integrations

Outbox events (`backend/src/modules/expenses/events/expense.events.ts`), payload `{ expenseId, expenseNumber, total, status, paidBy, customerId, billable }`:

| Event | When |
|---|---|
| `expenses.expense.submitted` | Submitted for approval |
| `expenses.expense.approved` | Approved and posted |
| `expenses.expense.rejected` | Rejected |
| `expenses.expense.reimbursed` | Reimbursement posted |
| `expenses.expense.reimbursement_voided` | Reimbursement voided |
| `expenses.expense.voided` | Expense voided |

No scheduled job belongs to this module. Not connected: no e-mail or in-app notification to approvers or submitters (Unverified: no consumer of these events was found in this module), no receipt OCR, no corporate card or bank feed import, no payout to the employee (reimbursement is recorded only).

## 13. Errors and edge cases

| Code / rule | HTTP | When |
|---|---|---|
| `paid_through_required`, `employee_not_allowed` | 422 | Company-paid without account, or with an employee name |
| `employee_required`, `paid_through_not_allowed` | 422 | Employee-paid without a name, or with a paid-through account |
| `customer_required` | 422 | Billable without a customer |
| `organisation_state_required` | 422 | GST line while the organisation state is not set |
| `gst_not_applicable` | 422 | GST rate with a vendor who cannot charge GST |
| `account_not_allowed` | 422 | Wrong account for a category, paid-through or paid-from |
| `not_reimbursable` | 422 | Reimbursing a company-paid expense |
| `already_reimbursed` | 422 | Reimbursing twice |
| `invalid_date` | 422 | Reimbursement dated before the expense |
| `expense_reimbursed` | 422 | Voiding a reimbursed expense |
| `period_locked` | 422 | Posting or reversal on or before the lock date |
| `INVALID_STATE_TRANSITION` | 409 | Any action from the wrong status (for example edit an approved expense) |
| `CONCURRENT_UPDATE` | 409 | Stale `version` |
| `RESOURCE_NOT_FOUND` | 404 | Unknown expense in this organisation |
| `IDEMPOTENCY_KEY_REQUIRED` / `BAD_REQUEST` | 400 | Reimbursement without the header, or a key that is not 8–128 characters of `A-Z a-z 0-9 _ -` (`backend/src/common/idempotency/idempotency.ts`) |

The form maps rules without a field path to fields (`RULE_FIELDS` in `expense-form-model.ts`); the detail page refetches on 409. The reimbursement dialog keeps one idempotency key per attempt and reuses it for a retry of the same request (`workflow-dialogs.tsx`).

## 14. Search, filters, exports and reports

- Search: expense number, reference, employee name (case-insensitive, `backend/src/modules/expenses/repositories/expense.repository.ts`).
- Filters: status, paid by, vendor, customer, billable, date range (from / to on the expense date).
- Sort: expense date, expense number, total (default newest first).
- Exports: none in this module. Expense totals reach the P&L and GST reports through the ledger.

## 15. Tests

- Backend cross-module: `backend/tests/cross-module/expenses.test.ts`, `attachments.test.ts`, `gst-returns.test.ts`, `party-in-use.test.ts`.
- Backend integration (shared): `backend/tests/integration/idempotency.test.ts`, `access-control.test.ts`, `tenant-isolation.test.ts`.
- Frontend e2e: `frontend/e2e/expenses.spec.ts`.

## 16. Known limitations and gaps

1. **Billable expenses are not invoiced**: the flag and customer are stored and filterable, but nothing turns them into invoice lines.
2. No project link, mileage, per-diem or expense categories list separate from the chart of accounts (G-16).
3. Staff (who may create and edit expenses) cannot list accounts or GST rates, so cannot save an expense in the UI (G-22, owner decision pending).
4. One approval level only, no policy, and the submitter may approve their own expense when they hold `expenses:approve`.
5. Reimbursement is all-or-nothing per expense; no batch reimbursement.
6. `submittedBy` / `approvedBy` are bare user ids; the UI points to History for names (G-31).
7. Reverse charge is not supported on expenses (always `false` in posting and in GSTR-3B input).
8. The employee is a free-text name, not a link to an Employees record ([M11-employees-payroll.md](M11-employees-payroll.md)).
