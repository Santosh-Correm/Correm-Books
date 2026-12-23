# M03 Sales

> Status: Implemented (with gaps listed in §16) · Backend: `backend/src/modules/sales` · Frontend: `frontend/src/modules/sales` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

Sales covers the order-to-cash cycle: quoting a customer (estimates), recording what the customer committed to buy (sales orders), moving goods without a sale (delivery challans), billing (invoices and recurring invoice profiles), collecting money (payments received) and correcting or refunding (credit notes).

The module owns seven kinds of record. Only invoices, credit notes, credit note refunds and customer payments post to the general ledger. Estimates, sales orders, delivery challans and recurring profiles never post anything.

| Document | Posts to ledger | Moves stock | Number series (default) |
|---|---|---|---|
| Estimate | No | No | `EST-000001` |
| Sales order | No | No | `SO-000001` |
| Delivery challan | No | No | `DC-000001` |
| Invoice | Yes, at approval | Yes, tracked items out at approval | `INV-000001` |
| Recurring invoice profile | No (the invoices it makes do) | No | none (unique profile name) |
| Payment received | Yes, when recorded | No | `PR-000001` |
| Credit note | Yes, at approval; refunds post too | Yes, tracked items back in at approval | `CN-000001` |

Number prefixes come from `backend/src/modules/settings/constants/settings.constants.ts` (`DEFAULT_NUMBER_SERIES`). The organisation can change them in Settings (see [M16-settings.md](M16-settings.md)).

Ground rules that hold for every Sales document:

- **The server computes every amount.** Request bodies are `.strict()` Zod objects with no total fields. Clients cannot send totals (`backend/src/modules/sales/routes/sales.routes.ts`, the `POST /invoices` description).
- **Money is a decimal string.** Amounts are stored as `NUMERIC(20,4)` and computed with decimal.js. API amounts are strings such as `"59000.00"`.
- **Tenant isolation.** Every query filters on `organisationId`, and every table carries `organisation_id`.
- **Optimistic concurrency.** Most mutations carry `version`. A stale version returns 409 `CONCURRENT_UPDATE`, or 409 `CONFLICT` for invoice approval.
- **Row locks.** Each mutation locks its document row (`SELECT … FOR UPDATE` in the repositories' `lock()`). Documents that settle other documents lock them in id order, so concurrent operations cannot over-apply or deadlock.

Module entry point: `backend/src/modules/sales/index.ts` (`registerSalesModule`). Routes are mounted under `/api/v1`.

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Estimates | Create, edit (draft and sent), delete (not converted, no linked documents), server-side GST, expiry date | Implemented | `backend/src/modules/sales/services/estimate.service.ts`, `frontend/src/modules/sales/docs.tsx` (`estimateConfig`), `backend/tests/cross-module/orders.test.ts` |
| Estimates | Mark as sent, accepted or declined | Implemented | `estimate.service.ts` (`markSent`, `accept`, `decline`), `frontend/e2e/sales-documents.spec.ts` |
| Estimates | Convert to a draft invoice or a draft sales order; expiry check; deleting the draft releases the estimate | Implemented | `estimate.service.ts` (`convert`), `services/order-links.ts` (`releaseEstimate`), `orders.test.ts` |
| Sales orders | Create, edit (draft, or confirmed without invoices), delete draft, server-side GST | Implemented | `services/sales-order.service.ts`, `docs.tsx` (`salesOrderConfig`) |
| Sales orders | Confirm, close by hand, reopen, void with reason | Implemented | `sales-order.service.ts`, `frontend/e2e/sales-documents.spec.ts` |
| Sales orders | Invoice what is left, line by line (partial invoicing); never more than ordered; automatic close when fully invoiced and automatic reopen when such an invoice is voided | Implemented | `sales-order.service.ts` (`createInvoice`), `services/order-links.ts`, `backend/src/modules/shared/order-quantities.ts`, `orders.test.ts` |
| Sales orders | Per-line ordered, on-invoices, invoiced and remaining quantities; invoicing progress | Implemented | `backend/src/modules/shared/document-line.dto.ts` (`OrderLineDto`, `billingProgress`), `frontend/src/components/trade/OrderProgressPanel` |
| Delivery challans | Create, edit (draft, or open or delivered while not invoiced), delete draft, clone, four challan types | Implemented | `services/delivery-challan.service.ts`, `domain/delivery-challan.ts`, `frontend/src/modules/sales/delivery-challans.tsx` |
| Delivery challans | Mark open, delivered, returned, convert back to open, void with reason | Implemented | `delivery-challan.service.ts`, `frontend/e2e/delivery-challans.spec.ts` |
| Delivery challans | Convert to one linked draft invoice; derived "invoiced" status | Implemented | `delivery-challan.service.ts` (`createInvoice`), `domain/delivery-challan.ts`, `backend/tests/cross-module/delivery-challans.test.ts`, `backend/tests/unit/sales-challans-recurring.test.ts` |
| Delivery challans | e-way bill | External Dependency | Not called anywhere; the challan's own notice says nothing is posted (`delivery-challans.tsx`) |
| Invoices | Draft create, edit and delete, server-side totals and GST, numbering, billing and shipping address snapshot | Implemented | `services/invoice.service.ts`, `services/sales-document.ts`, `backend/tests/cross-module/order-to-cash.test.ts` |
| Invoices | Approve and post (credit limit, GSTR-1 filed-period check, lock date, sales-order link re-check, stock out) | Implemented | `invoice.service.ts` (`approve`, `checkCreditLimit`), `backend/src/modules/gst/services/document-guard.ts`, `frontend/e2e/invoice-flow.spec.ts` |
| Invoices | Mark as sent (records delivery made outside the app) | Implemented | `invoice.service.ts` (`markSent`) |
| Invoices | Send by e-mail | External Dependency | Route description in `sales.routes.ts`: "E-mail delivery … requires the e-mail integration, which is not configured" |
| Invoices | Void unpaid invoice (posting and stock reversed) | Implemented | `invoice.service.ts` (`void`) |
| Invoices | Journal drill-down | Implemented | `GET /invoices/:id/journal` in `sales.routes.ts`, `controllers/sales.controller.ts` (`invoiceJournal`) |
| Invoices | Origins: recurring profile, delivery challan, project | Implemented | `dto/sales.dto.ts` (`invoiceOrigins`) |
| Invoices | Overdue flag and overdue filter | Implemented | `dto/sales.dto.ts` (`isOverdue`), `repositories/invoice.repository.ts` (`overdueOn`) |
| Invoices | Warehouse for tracked items | Partially Implemented | `warehouseId` is accepted by the API (`validators/sales.schema.ts`), but the invoice form does not show it (`invoiceConfig.fields` has no `warehouse`). Approval falls back to the primary warehouse |
| Invoices | Print or PDF | Partially Implemented | Browser print of the detail view only (`frontend/src/components/trade/DocDetailPage.tsx`, `window.print()`). The server renders no PDF |
| Invoices | e-Invoice JSON and manually recorded IRN | Implemented (in M08) | `frontend/src/modules/sales/pages/InvoiceDetailPage.tsx` (`EInvoicePanel`), `backend/src/modules/gst/services/e-invoice.service.ts`. IRN generation on the IRP is an External Dependency, see [M08-gst.md](M08-gst.md) |
| Recurring invoices | Profile CRUD, every N weeks, months or years, start and end dates, month-end anchoring | Implemented | `services/recurring-invoice.service.ts`, `domain/recurring-schedule.ts`, `backend/src/modules/shared/recurrence.ts`, `backend/tests/unit/recurrence.test.ts` |
| Recurring invoices | Stop, resume (missed occurrences skipped), automatic expiry | Implemented | `recurring-invoice.service.ts` (`stop`, `resume`), `backend/tests/cross-module/recurring-invoices.test.ts` |
| Recurring invoices | First invoice at once when the profile starts today; "Create due invoices now" | Implemented | `recurring-invoice.service.ts` (`create`, `generate`), `frontend/e2e/recurring-invoices.spec.ts` |
| Recurring invoices | Worker sweep `recurring.sweep` every 15 minutes, once per occurrence | Implemented | `backend/src/jobs/schedulers/schedules.ts`, `backend/src/jobs/processors/job-processors.ts` (`runRecurringSweep`), `backend/tests/cross-module/recurring-sweep.test.ts` |
| Recurring invoices | Automatic approval (needs `sales:approve`); failures recorded on the profile | Implemented | `recurring-invoice.service.ts` (`generateDue`, `recordFailure`), `controllers/recurring-invoice.controller.ts` (`permissionsOf`) |
| Recurring invoices | Clone profile | Implemented | `frontend/src/modules/sales/recurring/recurring-model.ts` (`profileToForm` with `clone`), `RecurringInvoiceDetailPage.tsx` |
| Payments received | Record (idempotent), allocate to invoices, keep the unused amount as an advance | Implemented | `services/payment.service.ts`, `controllers/sales.controller.ts` (`recordPayment` → `idempotentCreate`), `frontend/src/modules/sales/payments.ts` |
| Payments received | Allocate unused amount later | Implemented | `POST /customer-payments/:id/allocations` |
| Payments received | Void (allocations released, posting reversed) | Implemented | `payment.service.ts` (`void`) |
| Payments received | Remove one allocation; edit a payment; refund an unused advance | Planned / not implemented | No route exists in `sales.routes.ts`. `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` lists advance refunds as NOT_IMPLEMENTED |
| Payments received | Online collection (payment gateway) | External Dependency | No gateway code. Payments are recorded, not collected |
| Credit notes | Draft create, edit and delete, optional reference to an approved invoice, server-side GST | Implemented | `services/credit-note.service.ts`, `docs.tsx` (`creditNoteConfig`) |
| Credit notes | Approve (mirror posting of an invoice), stock back in | Implemented | `credit-note.service.ts` (`approve`), `backend/src/modules/shared/document-posting.ts` (`swapSides`), `backend/tests/unit/document-posting.test.ts` |
| Credit notes | Apply to open invoices; remove an application | Implemented | `credit-note.service.ts` (`apply`, `removeApplication`), `backend/tests/cross-module/credits.test.ts` |
| Credit notes | Refund (idempotent) and void a refund | Implemented | `credit-note.service.ts` (`refundIn`, `voidRefund`), `credits.test.ts` |
| Credit notes | Void (no applications or refunds) | Implemented | `credit-note.service.ts` (`void`) |
| Sales returns | Separate sales-return document | Planned / not implemented | Credit notes cover returns (`frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-06) |
| Shared lines | Line engine: item defaults, account and tax validation, GST calculation, discounts, round-off | Implemented | `backend/src/modules/shared/document-lines.ts`, `backend/src/modules/sales/services/sales-document.ts` |
| Domain events | 25 outbox event types | Implemented (written); no consumer | `events/sales.events.ts`. No `eventBus.subscribe(...)` call exists in `backend/src` |

## 3. Screens

Routes are in `frontend/src/modules/sales/routes.tsx`. Every route is wrapped in `guarded(resource, action, …)`, so a user without the permission sees the "no access" screen. The sidebar entries come from `frontend/src/app/navigation.ts`. The parent "Sales" entry needs `sales:view`; its children are Estimates, Sales Orders, Invoices, Payments Received, Credit Notes, Recurring Invoices and Delivery Challans. Most screens are generic trade pages driven by a config object: `DocListPage`, `DocFormPage` and `DocDetailPage` in `frontend/src/components/trade/`, with configs in `docs.tsx` and `delivery-challans.tsx`.

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/sales` | Redirect | Goes to `/sales/invoices` | — |
| `/sales/estimates` | Estimate list | Search by number or reference, filter by status, customer and period, paginate | `sales:view` |
| `/sales/estimates/new`, `/:id/edit` | Estimate form | Customer, number, date, expiry, reference, place of supply, tax inclusive, lines, notes, terms. "Save and mark as sent" | `sales:create` / `sales:edit` |
| `/sales/estimates/:id` | Estimate detail | Print. Mark as sent (draft), mark as accepted or declined (sent), convert to invoice or sales order (draft, sent or accepted, asks for a date), delete (not converted). Shows linked documents, attachments and history | `sales:view` (actions need edit, create or delete) |
| `/sales/orders` | Sales order list | Search, status, customer and period filters | `sales:view` |
| `/sales/orders/new`, `/:id/edit` | Sales order form | As estimate, with "Expected shipment date". "Save and confirm" | `sales:create` / `sales:edit` |
| `/sales/orders/:id` | Sales order detail | Confirm. Create invoice (confirmed with quantity remaining, asks for the invoice date). Close order. Reopen (closed with quantity remaining). Void with reason (confirmed without invoices). Delete draft. The order progress panel shows quantities per line | `sales:view`. Confirm, close, reopen and void need `sales:approve`. Create invoice needs `sales:create` |
| `/sales/invoices` | Invoice list | Search number or order number. Filter by status, customer and period, and an "Overdue" filter. Sort by date, number, total or due date | `sales:view` |
| `/sales/invoices/new`, `/:id/edit` | Invoice form | Customer, number, invoice date, due date, payment terms, order number, place of supply, tax inclusive, lines (each may bill a sales order line), notes, terms. "Save and approve" | `sales:create` / `sales:edit` |
| `/sales/invoices/:id` | Invoice detail | Approve (draft). Record payment (open with balance > 0). Mark as sent (approved). Create credit note (not draft or void). Void with reason (approved or sent, nothing settled). Delete draft. Print. Journal postings. e-Invoice panel (from M08). Attachments, history, linked estimate, order, profile, challan or project | `sales:view`. Approve and void need `sales:approve` |
| `/sales/payments` | Payments received list | Filter by customer, status and period | `sales:view` |
| `/sales/payments/new` | Record payment | Customer, date, amount, mode, deposit account (empty means Undeposited Funds), reference, notes, allocations to open invoices. Opened with `?customerId=&invoiceId=` from an invoice | `sales:create` |
| `/sales/payments/:id` | Payment detail | Allocate the unused amount, void with reason | `sales:view`. Allocate needs `sales:edit`, void needs `sales:approve` |
| `/sales/credit-notes` | Credit note list | Search number, status, customer and period | `sales:view` |
| `/sales/credit-notes/new`, `/:id/edit` | Credit note form | Customer, number, date, against invoice, reason, place of supply, tax inclusive, lines, notes. "Save and approve". Opened with `?customerId=&invoiceId=` from an invoice | `sales:create` / `sales:edit` |
| `/sales/credit-notes/:id` | Credit note detail | Approve. Credit panel: apply to open invoices, remove an application, refund (from a bank or cash account), void a refund. Void (open, unused). Delete draft. e-Invoice panel. Print | `sales:view` (actions per §8) |
| `/sales/recurring-invoices` | Recurring invoice list | Search by profile name, filter by status and customer. Warning icon when the last invoice failed | `sales:view` |
| `/sales/recurring-invoices/new`, `/:id/edit` | Recurring profile form | Profile name, customer, "Repeat every" preset or custom (1–99 weeks, months or years), start date, end date or "Never expires", payment terms, create as draft or approved, order number, place of supply, tax inclusive, lines, notes, terms | `sales:create` / `sales:edit`. "Approved" needs `sales:approve` |
| `/sales/recurring-invoices/:id` | Recurring profile detail | Create due invoices now (when due). Stop (active). Resume (stopped; also needs `sales:approve` if the profile auto-approves). Clone. Delete. Tabs show the template, schedule and invoices created (latest 100) | `sales:view` |
| `/sales/delivery-challans` | Challan list | Search number or reference. Filter by status (including derived "Invoiced"), challan type, customer and period | `sales:view` |
| `/sales/delivery-challans/new`, `/:id/edit` | Challan form | Customer ("Deliver to"), number, date, challan type, reference, place of supply, tax inclusive, lines, notes, terms. "Save and mark as open" | `sales:create` / `sales:edit` |
| `/sales/delivery-challans/:id` | Challan detail | Mark as open, mark as delivered, convert to invoice, mark as returned, convert to open, clone, void with reason, delete draft, print. Notice "No accounting entries" | `sales:view` (actions per §8) |

## 4. Workflows

### 4.1 Quote to cash

```mermaid
flowchart LR
  EST[Estimate] -->|convert| SO[Sales order]
  EST -->|convert| INV[Invoice draft]
  SO -->|confirm, then create invoice| INV
  DC[Delivery challan] -->|convert to invoice| INV
  RI[Recurring profile] -->|each occurrence| INV
  PRJ["Project - M12"] -->|invoice project| INV
  INV -->|approve: posts and stock out| OPEN[Open invoice]
  OPEN -->|payment allocation| PAID[Paid]
  OPEN -->|credit note application| PAID
  CN[Credit note] -->|apply| OPEN
  CN -->|refund| BANK[Bank or cash]
```

### 4.2 Estimate

1. Create the estimate as a draft. The customer must be active. Lines are computed on the server (§6).
2. Optionally "Mark as sent", which sets `sentAt`. Nothing is e-mailed.
3. Record the customer's answer: accept (from draft or sent) or decline (from draft, sent or accepted). The UI offers these only on a sent estimate.
4. Convert to an invoice or a sales order with an optional date. Estimate customer, place of supply, tax-inclusive flag, notes, terms and lines are copied with the exact rates and discounts, and tax is recomputed. The estimate's `reference` becomes the invoice's `orderNumber` or the order's `reference`. The estimate becomes `converted`. The new draft carries `estimateId`.
5. If the estimate has expired (conversion date after `expiryDate`) and it is not `accepted`, conversion is refused with `estimate_expired`.
6. If every non-void invoice and sales order made from it is deleted, the estimate goes back to `accepted` and can be converted again. Voiding the derived document does not release the estimate.

### 4.3 Sales order and partial invoicing

1. Create a draft and confirm it (`sales:approve`). The customer must be active.
2. "Create invoice" makes a draft invoice with one line per order line that still has quantity left. The quantity left is the ordered quantity minus the quantity on invoices that are not void, drafts included. Each line carries `salesOrderLineId`. The invoice `orderNumber` is the order's reference, or its number when there is no reference.
3. A fixed-amount discount on an order line is carried over only as far as it has not already been used by earlier invoices (`remainingOrderLineInput` in `backend/src/modules/shared/stored-lines.ts`). A percentage discount is copied as it is.
4. Users may also add `salesOrderLineId` to lines of a hand-made invoice. The checks are the same: one order per invoice, the same customer, the order confirmed, and not beyond the ordered quantity. The order row is locked while checking.
5. When an invoice against the order is approved and every line is fully billed on approved invoices, the order closes itself (`autoClosed = true`). If such an invoice is later voided, the order reopens itself.
6. The user may close a confirmed order by hand (refused while draft invoices exist), and reopen it while some line is not fully billed on approved invoices.
7. A confirmed order with no non-void invoices can be voided with a reason. A draft is deleted instead.

### 4.4 Delivery challan

1. Create a draft with a challan type: `job_work`, `supply_on_approval`, `supply_of_liquid_gas` or `others`. GST is computed as for a sales order. Nothing is posted and no stock moves.
2. "Mark as open" (`issue`) checks that the customer is active and sets `issuedAt`.
3. "Mark as delivered" (open → delivered).
4. If the customer keeps the goods, "Convert to invoice" (from open or delivered, not already invoiced) creates a draft invoice in the same transaction and stores `invoiceId` on the challan. The invoice `orderNumber` is the challan reference, or the challan number.
5. While that invoice exists and is not void, the challan is *invoiced*. Its display status is `invoiced`, and it cannot be edited, returned, voided, reopened or invoiced again (`challan_invoiced`). Voiding the invoice frees the challan. Deleting the draft invoice clears the link (`ON DELETE SET NULL`).
6. If the goods come back: "Mark as returned" (open or delivered, not invoiced).
7. "Convert to open" (delivered or returned, not invoiced) clears `deliveredAt` and `returnedAt`.
8. Void needs a reason and works only on open or delivered challans that are not invoiced. Drafts are deleted instead.

### 4.5 Invoice approval and posting

```mermaid
sequenceDiagram
  participant UI as Invoice detail
  participant API as POST /invoices/:id/approve
  participant INV as InvoiceService
  participant GST as GST document guard
  participant CUS as CustomerService
  participant ACC as PostingService
  participant STK as StockService
  UI->>API: version
  API->>INV: approve - one DB transaction
  INV->>INV: lock row, status must be draft, version must match
  INV->>GST: GSTR-1 period not recorded as filed
  INV->>CUS: customer active, credit limit
  INV->>INV: re-check sales order links and quantities
  INV->>ACC: post journal - lock date enforced
  INV->>STK: tracked items out, COGS stock journal
  INV->>INV: status approved, refresh sales order status
  INV->>INV: audit record, outbox sales.invoice.approved
  API-->>UI: Invoice DTO
```

### 4.6 Payment received

1. Record a payment: customer, amount, mode, optional deposit account, and optional allocations. The request must carry an `Idempotency-Key` header of 8–128 characters. A retry with the same key and body returns the original payment with the `Idempotent-Replayed` header. The same key with a different body returns 422 `IDEMPOTENCY_KEY_REUSED`.
2. The full amount is posted: Dr deposit account / Cr Accounts Receivable (customer). With no deposit account the system account `undeposited_funds` is used.
3. Allocations settle invoices: each allocation raises the invoice's `amountPaid` and lowers `balanceDue`. Invoice status becomes `partially_paid` or `paid`.
4. Any unallocated amount stays on the payment as `unusedAmount`: an advance, visible as a credit on the customer's receivable. It can be allocated later.
5. Voiding releases all allocations (the invoices are due again) and reverses the posting on the payment date.

### 4.7 Credit note

1. Draft with optional `invoiceId`. The invoice must be approved (not draft or void), belong to the same customer and be dated on or before the credit note.
2. Approve: posts the mirror of an invoice posting, and any tracked items return to stock. Status becomes `open` (balance > 0), or `closed` for a zero-value note.
3. Apply to open invoices of the same customer. The application date defaults to today and may not be before the credit note or the invoice. This moves no money in the ledger, because both sides are the customer's receivable. It raises the invoice's `amountPaid` and `creditsApplied`.
4. Remove an application: the invoice is due again and the credit balance is restored.
5. Refund part or all of the balance from a bank or cash account. Idempotent; the `Idempotency-Key` header is required. Posts Dr Accounts Receivable / Cr paid-from account.
6. Void a refund: its posting is reversed on the refund date and the balance is restored.
7. Void the credit note only when nothing is applied or refunded. The posting and stock movements are reversed.

### 4.8 Recurring invoices and the `recurring.sweep` job

```mermaid
flowchart TD
  T["BullMQ maintenance queue: recurring.sweep every 15 min"] --> O[For each active organisation, as SYSTEM_ACTOR]
  O --> D["dueIds: active profiles with nextRunDate on or before today IST"]
  D --> P[For each profile, up to 24 occurrences per pass]
  P --> TX["Transaction: lock profile, claim run row for profile and date"]
  TX -->|claimed| MK[Create draft invoice dated the occurrence]
  TX -->|already claimed| MV[Only move schedule on]
  MK --> NX[Set lastRunDate, nextRunDate or expire]
  MV --> NX
  NX --> AA{autoApprove?}
  AA -->|yes| AP["Approve in its own transaction"]
  AA -->|no| P
  AP -->|fails| RF[Keep draft, store lastError on profile]
  AP -->|ok| P
```

1. A profile is a template (customer, lines, terms) plus a schedule (`frequencyUnit` week, month or year; `frequencyInterval` 1–99; `startDate`; optional `endDate`).
2. Occurrences are computed from the start date, never from the previous occurrence, so month ends do not drift. A profile starting 31 Jan runs on 28 or 29 Feb, 31 Mar, 30 Apr. A yearly profile starting 29 Feb runs on 28 Feb in other years (`backend/src/modules/shared/recurrence.ts`).
3. On create, the start date must be today or later. When the first occurrence is today, its invoice is made immediately after the profile is saved. If that fails, the profile is still saved and the failure is recorded.
4. The scheduler (`backend/src/jobs/schedulers/schedules.ts`) registers `recurring-sweep` every 15 minutes. `runRecurringSweep` (`backend/src/jobs/processors/job-processors.ts`) loops over active organisations and calls `recurringInvoiceService.generateAllDue(ctx, todayIst())`, then the purchases module's recurring bills. A failing organisation is logged ("recurring sweep skipped organisation") and the others still run.
5. Each occurrence is made in its own transaction. The transaction locks the profile, then claims a `recurring_invoice_runs` row that is unique per (profile, occurrence date) via `createMany … skipDuplicates`. Overlapping passes, "Create due invoices now" and several workers therefore never invoice the same occurrence twice.
6. The invoice is dated the occurrence date. Payment terms are the profile's `paymentTermDays`, else the customer's terms, else the organisation default. Amounts are recomputed when the invoice is made. The profile `total` only shows the amount at the last edit.
7. When `autoApprove` is set, the invoice is approved in its own transaction after it is made. The scheduler may always approve. A user-triggered generation (create, resume, "Create due invoices now") approves only if that user has `sales:approve`; otherwise the invoice stays a draft and the reason is stored on the profile. An approval failure (for example `credit_limit_exceeded`) leaves the draft and stores the message in `lastError`.
8. If making an invoice fails, the pass stops for that profile and stores the error in `lastError` and `lastErrorAt`. The same occurrence is tried on the next pass. Unexpected errors are stored as a generic message.
9. One pass makes at most 24 occurrences per profile (`MAX_OCCURRENCES_PER_PASS`). A profile far behind catches up over several passes.
10. After the last occurrence (past `endDate`) the profile becomes `expired` and `nextRunDate` is null.
11. Stop sets `stoppedAt`. Resume restarts from today: occurrences missed while stopped are skipped, and an invoice due today is made at once.
12. Deleting a profile keeps the invoices it made; their run rows are deleted with the profile (cascade).

## 5. Forms, fields and validation

Source validators: `backend/src/modules/sales/validators/*.schema.ts` and `backend/src/modules/shared/document-lines.ts`. Shared field types are in `backend/src/common/validation/fields.ts`:

- `IsoDate`: a valid `YYYY-MM-DD` date.
- `Money`: a non-negative string with at most 2 decimals.
- `PositiveMoney`: `Money` greater than 0.
- `Quantity`: a string with up to 6 decimals.
- `UnitRate`: a string with up to 4 decimals.
- `OptionalText(n)`: trimmed, at most n characters, nullable.

All bodies are strict, so unknown keys are rejected with 400 `VALIDATION_FAILED`. Update bodies are built with `updateBodyOf`: every create field becomes optional, and `version` (integer ≥ 1) is required.

### 5.1 Document line (`DocumentLineBody`, used by every Sales document)

| Field | Type | Required | Rules |
|---|---|---|---|
| `itemId` | uuid | No | Item defaults: description = name, rate = selling price, account = sales account, tax rate, HSN/SAC, unit |
| `description` | text ≤ 2000 | No | Required if no item (`description_required`) |
| `hsnSac` | string | No | 4, 6 or 8 digits |
| `quantity` | Quantity | Yes | DB CHECK `quantity > 0` |
| `unit` | string ≤ 20 | No | |
| `rate` | UnitRate | No | Defaults to the item's price. Required if neither is given (`rate_required`) |
| `discountType` | `percent` \| `amount` | No | Give both type and value, or neither (`discount_incomplete`) |
| `discountValue` | decimal string, up to 4 decimals | No | |
| `taxRateId` | uuid \| null | No | Omitted means the item's rate; `null` means no GST on the line |
| `accountId` | uuid | No | Must be a usable income account. Defaults to the item's sales account, then the system `sales` account |
| `salesOrderLineId` (invoice only) | uuid \| null | No | The order line it bills (§4.3) |

Lines: 1–200 per document.

### 5.2 Estimate (`EstimateCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `customerId` | uuid | Yes | Active customer |
| `estimateNumber` | string | No | `^[A-Za-z0-9/_-]{1,40}$`. Empty takes the next number of the series. Unique (`estimates_number_key` → 409) |
| `estimateDate` | IsoDate | No | Defaults to today (IST) |
| `expiryDate` | IsoDate \| null | No | Not before the estimate date (`invalid_date`, DB CHECK `estimates_expiry`) |
| `reference` | text ≤ 100 | No | |
| `placeOfSupply` | 2-digit state code | No | §6 |
| `taxInclusive` | boolean | No | Defaults to the organisation setting |
| `notes` / `terms` | text ≤ 2000 / ≤ 5000 | No | |
| `lines` | line[] 1–200 | Yes | |

Convert body: `to` (`invoice` \| `sales_order`, required) and `date` (IsoDate, optional).

### 5.3 Sales order (`SalesOrderCreateBody`)

Same as the estimate, with `salesOrderNumber`, `orderDate` and `expectedShipmentDate`. The expected shipment date may not be before the order date (`invalid_date`, CHECK `sales_orders_shipment`). `reference` holds the customer's PO number. Void body: `version` and `reason` (3–500 characters). Invoice body: `invoiceDate` (optional).

### 5.4 Delivery challan (`DeliveryChallanCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `customerId` | uuid | Yes | Active |
| `challanNumber` | string | No | Same pattern as other numbers. Unique |
| `challanDate` | IsoDate | No | Today by default |
| `challanType` | `job_work` \| `supply_on_approval` \| `supply_of_liquid_gas` \| `others` | Yes | The UI throws "Choose the challan type." if it is missing |
| `reference` | text ≤ 100 | No | |
| `placeOfSupply`, `taxInclusive`, `notes`, `terms`, `lines` | as estimate | | |

Transitions (`issue`, `deliver`, `return`, `reopen`) take `{ version }`. Void takes `{ version, reason (3–500) }`. Invoice takes `{ invoiceDate? }`.

### 5.5 Invoice (`InvoiceCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `customerId` | uuid | Yes | Active |
| `invoiceNumber` | string | No | `^[A-Za-z0-9/_-]{1,40}$`. The message notes that GST allows 16 characters for e-invoices. Unique (`invoices_number_key`) |
| `invoiceDate` | IsoDate | No | Today (IST) |
| `dueDate` | IsoDate | No | Default: invoice date plus terms. Not before the invoice date (`due_before_date`, CHECK `invoices_due_date`) |
| `paymentTermDays` | int 0–3650 | No | Default: the customer's terms, then the organisation default (0 if none) |
| `orderNumber` | text ≤ 100 | No | |
| `placeOfSupply`, `taxInclusive`, `notes`, `terms` | | No | Notes and terms default to the organisation's invoice notes and terms |
| `warehouseId` | uuid \| null | No | Must be an active warehouse. Empty means the primary warehouse at approval |
| `lines` | invoice line[] 1–200 | Yes | |

Approve takes `{ version }`. Void takes `{ reason (3–500) }`. Mark-sent has no body.

### 5.6 Payment received (`PaymentCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `customerId` | uuid | Yes | Must exist |
| `paymentDate` | IsoDate | No | Today |
| `amount` | PositiveMoney | Yes | CHECK `customer_payments_amounts` (2 decimals) |
| `mode` | `cash` \| `bank_transfer` \| `cheque` \| `upi` \| `card` \| `other` | Yes | |
| `depositAccountId` | uuid | No | Must be usable for payments. Default is the system `undeposited_funds` account |
| `reference` | text ≤ 100 | No | |
| `notes` | text ≤ 1000 | No | |
| `allocations` | `{ invoiceId, amount }[]` ≤ 200 | No | Each invoice at most once (`duplicate_allocation`). Amount > 0 with at most 2 decimals (`allocation_amount`). Total ≤ unused amount (`over_allocation`) |

Header: `Idempotency-Key` (required, `[A-Za-z0-9_-]{8,128}`). Allocation body: `allocations` (1–200). Void takes `{ reason }`.

### 5.7 Credit note (`CreditNoteCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `customerId` | uuid | Yes | Active |
| `creditNoteNumber` | string | No | Number pattern. Unique |
| `creditNoteDate` | IsoDate | No | Today. Not before the referenced invoice |
| `invoiceId` | uuid \| null | No | Approved invoice of the same customer (`invoice_unknown`, `invoice_other_customer`) |
| `reason` | text ≤ 200 | No | |
| `placeOfSupply`, `taxInclusive`, `notes` | | No | |
| `warehouseId` | uuid \| null | No | Where returned tracked goods go. Not shown in the UI form |
| `lines` | line[] 1–200 | Yes | |

Apply body: `appliedDate?` and `applications: { invoiceId, amount }[]` (1–200). Refund body: `refundDate?`, `amount` (PositiveMoney), `mode`, `paidFromAccountId` (uuid, required), `reference?`, plus the `Idempotency-Key` header. Void and void-refund take `{ reason }`.

### 5.8 Recurring invoice profile (`RecurringInvoiceCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `profileName` | 1–100 characters | Yes | Unique per organisation, case-insensitive (`name_key`) |
| `customerId` | uuid | Yes | Active |
| `frequencyUnit` | `week` \| `month` \| `year` | Yes | |
| `frequencyInterval` | int 1–99 | No | Default 1 |
| `startDate` | IsoDate | Yes | Today or later (`start_date_past`). On edit it may move only to today or later |
| `endDate` | IsoDate \| null | No | Not before the start (`invalid_date`). Null means it never expires |
| `paymentTermDays` | int 0–3650 \| null | No | Null means the customer's terms |
| `autoApprove` | boolean | No | Needs `sales:approve` (403 `FORBIDDEN`) |
| `orderNumber`, `placeOfSupply`, `taxInclusive`, `notes`, `terms`, `lines` | | | as invoice |

Frontend form validation (`frontend/src/modules/sales/recurring/recurring-model.ts`, `recurringFormSchema`) mirrors these rules. It adds "Enter the end date, or choose 'Never expires'". Presets are Week, 2 Weeks, Month, 2, 3 or 6 Months, Year, 2 or 3 Years, or Custom.

## 6. Business rules and calculations

1. **Place of supply.** The request value is used first, then the customer's place of supply, then the organisation's state. If none is set, the request fails with `place_of_supply_required` (`services/sales-document.ts`).
2. **Supply type.** Overseas customers, SEZ customers and state code `96` (foreign) are always `inter_state`. Otherwise the type is intra- or inter-state by comparing the business state with the place of supply (`supplyTypeOf`). Intra-state lines charge CGST plus SGST; inter-state lines charge IGST.
3. **GST allowed.** GST may be charged only if the organisation is GST-registered and not on the composition scheme. Otherwise any GST rate above 0 fails with `gst_not_applicable` (`backend/src/modules/shared/document-lines.ts`).
4. **Line arithmetic.** Gross = quantity × rate. The discount is a percentage or a fixed amount. Taxable = gross − discount. Tax is per component. Line total = taxable + tax. The calculation itself is the GST module's `calculateTaxDocument`. A calculation error becomes `line_invalid` with the line number.
5. **Tax-inclusive prices** default to the organisation setting `pricesIncludeTax`.
6. **Round-off.** When `roundOffTotals` is on, the document total is rounded to the rupee and the difference is stored in `roundOff`. The DB CHECK requires `total = taxable_total + tax_total + round_off`.
7. **Due date.** Due = invoice date + terms (request, else customer, else organisation default, else 0) unless a due date is given (`invoice.service.ts`, `prepare`).
8. **Address snapshot.** At save, the invoice stores the customer's default billing and shipping addresses as JSON.
9. **Credit limit.** At approval, the customer's ledger receivable balance plus the invoice total may not exceed `creditLimit` (`credit_limit_exceeded`, details `creditLimit`, `outstanding`). There is no check when the limit is null.
10. **Invoice posting** (`domain/posting.ts`, `salesPostingLines`): Dr Accounts Receivable (customer) for the total. Cr each income account for its taxable value (lines grouped per account). Cr Output CGST, SGST and IGST. Round-off: positive is Cr `round_off`, negative is Dr. Zero lines are dropped. A zero-value invoice posts nothing (`movesMoney`). The posting idempotency key is `invoice:<id>:post`. The journal source is module `sales`, type `invoice`.
11. **Stock on invoice approval** (`backend/src/modules/inventory/services/stock.service.ts`). Lines with tracked items and non-zero quantity create outgoing movements from the invoice's warehouse, or the primary warehouse, which is then saved on the invoice. A separate stock journal `stock_invoice` posts Dr the item's purchase (COGS) account / Cr its inventory account at FIFO value. Stock may never go below zero in any warehouse on any date (`insufficient_stock`). See [M07-inventory.md](M07-inventory.md).
12. **Credit note posting.** The invoice posting with every side swapped (`swapSides`): Dr income, Dr Output GST, Cr Accounts Receivable. Stock: tracked lines come back in (`stock_credit_note`, Dr inventory / Cr COGS) at the cost they left at. When the credit note references an invoice, the cost is linked to that invoice's movements.
13. **Credit application** posts nothing. It raises the invoice's `amountPaid` and `creditsApplied` (the DB `amount_paid` includes credits). The API's `amountPaid` shows payments only (`amountPaid − creditsApplied` in `dto/sales.dto.ts`).
14. **Refund posting.** Dr Accounts Receivable (customer) / Cr paid-from account. Source type `credit_note_refund`.
15. **Payment posting.** Dr deposit account / Cr Accounts Receivable (customer) for the full amount. Source type `customer_payment`.
16. **Invoice status from payments** (`domain/invoice-status.ts`): balance 0 → `paid`. Otherwise something paid → `partially_paid`. Otherwise `sent` if `sentAt` is set, else `approved`.
17. **Settlement limits** (`backend/src/modules/shared/settlement.ts`). Nothing may be applied beyond an invoice's balance (`over_allocation`). Invoices of another customer are refused (`invoice_other_customer`), and so are invoices that are not open (`invoice_not_open`). Only approved, sent and partially-paid invoices accept new settlement.
18. **Credit note balance.** Balance = total − applied − refunded, and never below zero. Status is `open` while the balance is above 0 and `closed` at 0 (DB CHECK `credit_notes_status`).
19. **Order quantities** (`backend/src/modules/shared/order-quantities.ts`). *Committed* is the quantity on non-void invoices, drafts included; it is the limit. *Billed* is the quantity on approved invoices; it closes the order. *Discount used* is what earlier invoices already took of a fixed discount.
20. **Void is a reversal, never a delete.** Invoice, credit note, refund and payment voids reverse the original journal on the original document date (`postingService.reverse`). Posted journals are append-only (DB triggers `journal_entries_append_only`, `journal_lines_append_only`). A locked date refuses the reversal (`period_locked`).
21. **Lock date.** Every posting is refused when its date is on or before the books lock date (`period_locked`; DB trigger `journal_entries_lock_date`). See [M05-accounting.md](M05-accounting.md).
22. **GST filed period.** Invoices and credit notes dated in a period with a recorded GSTR-1 filing cannot be approved or voided (`gst_period_filed`). A document with an active IRN cannot be voided until the IRN's cancellation is recorded (`e_invoice_active`) (`backend/src/modules/gst/services/document-guard.ts`). Delivery challans, payments and refunds are not checked.
23. **Numbering.** If a number is left empty, the next number of the series is taken (`settingsService.nextNumber`). Deleted draft numbers are not reused (UI text: "Its number is not reused").

## 7. Statuses and transitions

### 7.1 Estimate

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> sent: mark-sent
  draft --> accepted: accept
  sent --> accepted: accept
  draft --> declined: decline
  sent --> declined: decline
  accepted --> declined: decline
  draft --> converted: convert
  sent --> converted: convert
  accepted --> converted: convert
  converted --> accepted: all derived drafts deleted
```

| Status | Edit | Delete | Mark sent | Accept | Decline | Convert |
|---|---|---|---|---|---|---|
| draft | ✓ | ✓¹ | ✓ | ✓ | ✓ | ✓² |
| sent | ✓ | ✓¹ | — | ✓ | ✓ | ✓² |
| accepted | — | ✓¹ | — | — | ✓ | ✓ |
| declined | — | ✓¹ | — | — | — | — |
| converted | — | — | — | — | — | — |

¹ Only if no invoice or sales order (void ones included) refers to it (`estimate_has_documents`). ² Refused after the expiry date unless accepted.

### 7.2 Sales order

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> confirmed: confirm
  confirmed --> closed: close by hand or fully invoiced
  closed --> confirmed: reopen or invoice voided
  confirmed --> void: void with reason
  draft --> [*]: delete
```

| Status | Edit | Delete | Confirm | Create invoice | Close | Reopen | Void |
|---|---|---|---|---|---|---|---|
| draft | ✓ | ✓ | ✓ | — | — | — | — |
| confirmed | ✓ only while no invoice of any status refers to it | — | — | ✓ while quantity is left | ✓ unless draft invoices exist | — | ✓ unless non-void invoices exist |
| closed | — | — | — | — | — | ✓ if a line is not fully billed | — |
| void | — | — | — | — | — | — | — |

Invoicing progress (`invoicedStatus`): `not_invoiced`, `partially_invoiced` or `invoiced`, from approved invoices.

### 7.3 Delivery challan

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> open: issue
  open --> delivered: deliver
  open --> returned: return
  delivered --> returned: return
  delivered --> open: reopen
  returned --> open: reopen
  open --> void: void
  delivered --> void: void
  draft --> [*]: delete
```

"Invoiced" is not a stored status. An open or delivered challan with a non-void linked invoice is shown as `invoiced`, and return, reopen, void, edit and invoice are all refused until the invoice is voided or the draft deleted.

| Status (not invoiced) | Edit | Delete | Issue | Deliver | Return | Reopen | Void | Invoice |
|---|---|---|---|---|---|---|---|---|
| draft | ✓ | ✓ | ✓ | — | — | — | — | — |
| open | ✓ | — | — | ✓ | ✓ | — | ✓ | ✓ |
| delivered | ✓ | — | — | — | ✓ | ✓ | ✓ | ✓ |
| returned | — | — | — | — | — | ✓ | — | — |
| void | — | — | — | — | — | — | — | — |

Clone is available in any status (UI only: it opens a new form pre-filled from the challan).

### 7.4 Invoice

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> approved: approve and post
  approved --> sent: mark-sent
  approved --> partially_paid: settlement
  sent --> partially_paid: settlement
  partially_paid --> paid: settlement
  approved --> paid: settlement
  sent --> paid: settlement
  paid --> partially_paid: release
  partially_paid --> approved: release all, not sent
  partially_paid --> sent: release all, sent
  approved --> void: void
  sent --> void: void
  draft --> [*]: delete
```

| Status | Edit / delete | Mark sent | Receive payment or credit | Void |
|---|---|---|---|---|
| draft | ✓ | — | — | — |
| approved | — | ✓ | ✓ | ✓ if nothing applied |
| sent | — | already sent | ✓ | ✓ if nothing applied |
| partially_paid | — | sets `sentAt` only | ✓ | — (`amountPaid` > 0) |
| paid | — | sets `sentAt` only | — | — |
| void | — | — | — | — |

Void is refused with "Payments are applied to this invoice; void those payments first." while the stored `amount_paid` is not 0. That amount includes credit note applications. "Settlement" means a payment allocation or a credit application; "release" means a payment void or a removed credit application.

### 7.5 Payment received and credit note refund

`recorded → void`. No other transitions. A payment cannot be edited or deleted.

### 7.6 Credit note

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> open: approve, balance above 0
  draft --> closed: approve, zero total
  open --> closed: applied or refunded in full
  closed --> open: application removed or refund voided
  open --> void: void, nothing used
  closed --> void: void, nothing used
  draft --> [*]: delete
```

### 7.7 Recurring invoice profile

```mermaid
stateDiagram-v2
  [*] --> active: create, occurrence left
  [*] --> expired: create, no occurrence
  active --> stopped: stop
  stopped --> active: resume
  stopped --> expired: resume, no occurrence left
  active --> expired: last occurrence made or schedule edited
  expired --> active: schedule edited, occurrence left
```

An edit keeps a stopped profile stopped. Delete is allowed in any status. "Create due invoices now" is refused for a stopped profile (`recurring_stopped`) and when nothing is due (`nothing_due`).

## 8. Roles and permissions

Source: `backend/src/platform/permissions/permissions.ts`. Sales is a "transactional" resource: admin and accountant have all actions, staff have view, create and edit, and viewer has view only. Checks run in the backend (`requirePermission(events, 'sales', action)` in each route file). The frontend hides actions the role lacks.

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| List and view any Sales document | `sales:view` | ✓ | ✓ | ✓ | ✓ |
| Create drafts: estimate, order, challan, invoice, credit note, profile | `sales:create` | ✓ | ✓ | ✓ | — |
| Convert estimate, invoice order, invoice challan | `sales:create` | ✓ | ✓ | ✓ | — |
| Record payment, refund credit note, create due recurring invoices | `sales:create` | ✓ | ✓ | ✓ | — |
| Edit drafts and editable documents, estimate and challan transitions, mark invoice sent, allocate payment, apply or remove credit, stop or resume profile | `sales:edit` | ✓ | ✓ | ✓ | — |
| Delete draft documents and recurring profiles | `sales:delete` | ✓ | ✓ | — | — |
| Approve invoice or credit note; confirm, close or reopen order; void invoice, payment, credit note, refund, order or challan | `sales:approve` | ✓ | ✓ | — | — |
| Set, keep or resume `autoApprove` on a recurring profile | `sales:approve` (checked in the service) | ✓ | ✓ | — | — |
| Invoice journal drill-down `GET /invoices/:id/journal` | `accounting:view` | ✓ | ✓ | — | ✓ |

Suite roles map to app roles in `mapSuiteRole`: owner and admin → admin, accountant and finance → accountant, member and user → staff, and unknown roles → viewer. See [M14-security-users.md](M14-security-users.md). `backend/tests/cross-module/order-to-cash.test.ts` verifies "staff can draft but not approve".

## 9. API endpoints

All endpoints use session authentication (`auth: 'session'`) under `/api/v1`. Successful responses use the envelope `{ "success": true, "data": …, "meta"?: … }`; list endpoints add `meta` (page metadata) (`backend/src/common/http/endpoint.ts`). Deletes return 204. List queries accept `page` and `pageSize` (`PageQuerySchema`).

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/estimates` | sales:view | List; `status`, `customerId`, `from`, `to`, `search` (number or reference) |
| GET | `/estimates/:id` | sales:view | One estimate with lines and non-void invoices and orders made from it |
| POST | `/estimates` | sales:create | Create a draft (201) |
| PUT | `/estimates/:id` | sales:edit | Edit a draft or sent estimate |
| DELETE | `/estimates/:id` | sales:delete | Delete an estimate that was not converted |
| POST | `/estimates/:id/mark-sent` | sales:edit | draft → sent |
| POST | `/estimates/:id/accept` | sales:edit | → accepted |
| POST | `/estimates/:id/decline` | sales:edit | → declined |
| POST | `/estimates/:id/convert` | sales:create | Draft invoice or sales order (201, `EstimateConversion`) |
| GET | `/sales-orders` | sales:view | List; `status`, `customerId`, `from`, `to`, `search` |
| GET | `/sales-orders/:id` | sales:view | One order with per-line quantities and `invoicedStatus` |
| POST | `/sales-orders` | sales:create | Create a draft |
| PUT | `/sales-orders/:id` | sales:edit | Edit a draft, or a confirmed order without invoices |
| DELETE | `/sales-orders/:id` | sales:delete | Delete a draft |
| POST | `/sales-orders/:id/confirm` | sales:approve | draft → confirmed |
| POST | `/sales-orders/:id/close` | sales:approve | Close by hand |
| POST | `/sales-orders/:id/reopen` | sales:approve | Reopen a closed order with quantity left |
| POST | `/sales-orders/:id/void` | sales:approve | Void a confirmed order without invoices |
| POST | `/sales-orders/:id/invoice` | sales:create | Draft invoice for what is left (201) |
| GET | `/delivery-challans` | sales:view | List; `status` (including `invoiced`), `challanType`, `customerId`, `from`, `to`, `search` (number or reference) |
| GET | `/delivery-challans/:id` | sales:view | One challan with lines and linked invoice |
| POST | `/delivery-challans` | sales:create | Create a draft |
| PUT | `/delivery-challans/:id` | sales:edit | Edit a draft, or an open or delivered challan that is not invoiced |
| DELETE | `/delivery-challans/:id` | sales:delete | Delete a draft |
| POST | `/delivery-challans/:id/issue` | sales:edit | draft → open |
| POST | `/delivery-challans/:id/deliver` | sales:edit | open → delivered |
| POST | `/delivery-challans/:id/return` | sales:edit | open or delivered → returned |
| POST | `/delivery-challans/:id/reopen` | sales:edit | delivered or returned → open |
| POST | `/delivery-challans/:id/void` | sales:approve | Void with reason |
| POST | `/delivery-challans/:id/invoice` | sales:create | Convert to a linked draft invoice (201) |
| GET | `/invoices` | sales:view | List; `status`, `customerId`, `from`, `to`, `overdue=true`, `search` (number or order number), `sort` (`invoiceDate`, `dueDate`, `invoiceNumber` or `total`, `-` prefix for descending; default `-invoiceDate`) |
| GET | `/invoices/:id` | sales:view | One invoice with lines, tax breakdown and origins |
| POST | `/invoices` | sales:create | Create a draft (201) |
| PUT | `/invoices/:id` | sales:edit | Edit a draft |
| DELETE | `/invoices/:id` | sales:delete | Delete a draft |
| POST | `/invoices/:id/approve` | sales:approve | Approve and post |
| POST | `/invoices/:id/mark-sent` | sales:edit | Record that the invoice was sent |
| POST | `/invoices/:id/void` | sales:approve | Void an unpaid invoice |
| GET | `/invoices/:id/journal` | accounting:view | Journal entries `{ id, entryNumber, reversalOfId }[]` |
| GET | `/customer-payments` | sales:view | List; `customerId`, `status` (`recorded`, `void`), `from`, `to` |
| GET | `/customer-payments/:id` | sales:view | One payment with allocations |
| POST | `/customer-payments` | sales:create | Record a payment (Idempotency-Key required) (201) |
| POST | `/customer-payments/:id/allocations` | sales:edit | Apply the unused amount |
| POST | `/customer-payments/:id/void` | sales:approve | Void |
| GET | `/credit-notes` | sales:view | List; `status`, `customerId`, `invoiceId`, `from`, `to`, `search` (number) |
| GET | `/credit-notes/:id` | sales:view | One credit note with lines, applications and refunds |
| POST | `/credit-notes` | sales:create | Create a draft |
| PUT | `/credit-notes/:id` | sales:edit | Edit a draft |
| DELETE | `/credit-notes/:id` | sales:delete | Delete a draft |
| POST | `/credit-notes/:id/approve` | sales:approve | Approve and post |
| POST | `/credit-notes/:id/applications` | sales:edit | Apply to invoices |
| DELETE | `/credit-notes/:id/applications/:subId` | sales:edit | Remove one application |
| POST | `/credit-notes/:id/refunds` | sales:create | Refund (Idempotency-Key required) |
| POST | `/credit-notes/:id/refunds/:subId/void` | sales:approve | Void a refund |
| POST | `/credit-notes/:id/void` | sales:approve | Void |
| GET | `/recurring-invoices` | sales:view | List; `status`, `customerId`, `search` (profile name) |
| GET | `/recurring-invoices/:id` | sales:view | One profile with lines, `runCount` and the latest 100 runs |
| POST | `/recurring-invoices` | sales:create | Create a profile (may make today's invoice) |
| PUT | `/recurring-invoices/:id` | sales:edit | Edit a profile |
| DELETE | `/recurring-invoices/:id` | sales:delete | Delete a profile (its invoices are kept) |
| POST | `/recurring-invoices/:id/stop` | sales:edit | Stop |
| POST | `/recurring-invoices/:id/resume` | sales:edit | Resume from today |
| POST | `/recurring-invoices/:id/generate` | sales:create | Create due invoices now (`RecurringInvoiceGeneration`) |

### 9.1 Main request and response shapes

Create invoice, `POST /api/v1/invoices`:

```json
{
  "customerId": "0193…",
  "invoiceDate": "2026-12-23",
  "paymentTermDays": 30,
  "orderNumber": "PO-77",
  "placeOfSupply": "27",
  "lines": [
    { "itemId": "0193…", "quantity": "2", "rate": "25000", "discountType": "percent", "discountValue": "10", "taxRateId": "0193…" },
    { "description": "Installation", "quantity": "1", "rate": "5000", "accountId": "0193…", "salesOrderLineId": null }
  ]
}
```

Response `data` (`Invoice`, `backend/src/modules/sales/dto/sales.dto.ts`) contains:

- Identity and dates: `id`, `invoiceNumber`, `customer {id, displayName}`, `invoiceDate`, `dueDate`, `paymentTermDays`, `orderNumber`.
- Origin: `estimateId`, `salesOrderId`, `origins[] {kind, id, number}`.
- Tax context: `placeOfSupply`, `supplyType`, `gstTreatment`, `customerGstin`, `billingAddress`, `shippingAddress`, `taxInclusive`.
- Amounts: `subTotal`, `discountTotal`, `taxableTotal`, `cgstTotal`, `sgstTotal`, `igstTotal`, `taxTotal`, `roundOff`, `total`, `amountPaid` (payments only), `creditsApplied`, `balanceDue`.
- State: `status`, `overdue`, `notes`, `terms`, `approvedAt`, `sentAt`, `voidedAt`, `voidReason`, `warehouseId`, `version`.
- `lines[]`: `lineNumber`, `itemId`, `description`, `hsnSac`, `quantity`, `unit`, `rate`, `discountType`, `discountValue`, `taxRateId`, `taxRatePercent`, `accountId`, `grossAmount`, `discountAmount`, `taxableAmount`, `cgstAmount`, `sgstAmount`, `igstAmount`, `totalAmount`, `salesOrderLineId`.

Update invoice, `PUT /api/v1/invoices/:id`: any create field plus `"version": 3`. Omitted lines keep the stored lines. Changing the customer without a place of supply re-derives the place of supply.

Record payment, `POST /api/v1/customer-payments` with header `Idempotency-Key: pay-2026-12-23-0001`:

```json
{ "customerId": "0193…", "paymentDate": "2026-12-23", "amount": "59000.00", "mode": "bank_transfer",
  "depositAccountId": "0193…", "reference": "UTR123", "allocations": [ { "invoiceId": "0193…", "amount": "59000.00" } ] }
```

Response (`CustomerPayment`): `id`, `paymentNumber`, `customer`, `paymentDate`, `amount`, `amountApplied`, `unusedAmount`, `mode`, `depositAccountId`, `reference`, `notes`, `status`, `voidedAt`, `voidReason`, `allocations[] {invoiceId, invoiceNumber, amount}`, `version`.

Credit note (`CreditNote`) adds `invoice {id, invoiceNumber} | null`, `reason`, `amountApplied`, `amountRefunded`, `balance`, `applications[] {id, invoiceId, invoiceNumber, appliedDate, amount}` and `refunds[] {id, refundDate, amount, mode, paidFromAccountId, reference, status, voidReason}`.

Sales order (`SalesOrder`) lines add `quantityOnDocuments`, `quantityBilled` and `quantityRemaining`. The order adds `estimate`, `invoices[]`, `invoicedStatus`, `autoClosed`, `confirmedAt`, `closedAt`, `voidedAt` and `voidReason`.

Delivery challan (`DeliveryChallan`) adds `challanType`, `invoiced` (derived), `displayStatus`, `editable`, `invoice {id, invoiceNumber, status} | null`, `issuedAt`, `deliveredAt` and `returnedAt`.

Estimate conversion response: `{ estimate, documentType: "invoice" | "sales_order", documentId, documentNumber }`.

Recurring profile (`RecurringInvoice`) contains `profileName`, `customer`, `frequencyUnit`, `frequencyInterval`, `frequency` ("Every 3 months"), `startDate`, `endDate`, `nextRunDate`, `lastRunDate`, `status`, `autoApprove`, `total`, `lastError`, `lastErrorAt`, `stoppedAt`, the tax totals, `lines[]`, `runCount` and `runs[] {id, occurrenceDate, createdByType, createdAt, invoice | null}`. The generate response is `{ created: [{ occurrenceDate, invoiceId, invoiceNumber, status, total }], profile }`.

## 10. Data model

Prisma schemas are in `backend/prisma/tenant/schema/sales.prisma` (invoices, payments, credit notes), `sales-orders.prisma` (estimates, sales orders), `delivery-challans.prisma` and `recurring.prisma`. Every table has `organisation_id` and a UUIDv7 `id`. Header tables have `version`, `created_at` and `updated_at`. Money columns are `NUMERIC(20,4)`, quantities `NUMERIC(18,6)` and tax percentages `NUMERIC(7,4)`. Every line table has the same line columns: item, description, HSN/SAC, quantity, unit, rate, discount, tax rate, account, gross, discount, taxable, CGST, SGST, IGST and total.

| Table | Key columns | Relations | DB constraints (migrations) |
|---|---|---|---|
| `invoices` | `invoice_number` (unique per org), `status` (`invoice_status`), `invoice_date`, `due_date`, `payment_term_days`, `place_of_supply` CHAR(2), `supply_type`, `gst_treatment`, totals, `amount_paid`, `credits_applied`, `balance_due`, `estimate_id`, `sales_order_id`, `warehouse_id`, address JSON | customer, estimate (Restrict), sales order (Restrict), warehouse, lines, allocations, credit notes, credit applications, challans, recurring runs, e-invoice records, time entries, project invoices | `invoices_amounts` (totals add up, `balance_due = total − amount_paid`), `invoices_due_date`, `invoices_place_of_supply`, `invoices_terms`, `invoices_void`, `invoices_paid`, `invoices_draft_unpaid`, `invoices_credits_applied` (`credits_applied ≤ amount_paid`) |
| `invoice_lines` | `line_number` unique per invoice, `sales_order_line_id` | invoice (Cascade), item, tax rate, account, sales order line (Restrict) | `invoice_lines_amounts`, `invoice_lines_tax_rate`, `invoice_lines_order_link` |
| `customer_payments` | `payment_number` unique, `amount`, `amount_applied`, `mode`, `deposit_account_id`, `status` (`recorded`, `void`) | customer, deposit account, allocations | `customer_payments_amounts`, `customer_payments_void` (a void payment has `amount_applied = 0`) |
| `customer_payment_allocations` | unique (payment, invoice), `amount` | payment, invoice (Restrict) | `customer_payment_allocations_amount` |
| `credit_notes` | `credit_note_number` unique, `status` (`draft`, `open`, `closed`, `void`), `invoice_id`, totals, `amount_applied`, `amount_refunded`, `balance`, `warehouse_id` | customer, invoice, lines, applications, refunds, e-invoice records | `credit_notes_amounts`, `credit_notes_place_of_supply`, `credit_notes_status` |
| `credit_note_lines` | | credit note (Cascade) | `credit_note_lines_amounts`, `…_tax_rate` |
| `credit_note_applications` | `invoice_id`, `applied_date`, `amount` | credit note, invoice (Restrict) | `credit_note_applications_amount` |
| `credit_note_refunds` | `refund_date`, `amount`, `mode`, `paid_from_account_id`, `status` | credit note, account | `credit_note_refunds_amount`, `credit_note_refunds_void` |
| `estimates` | `estimate_number` unique, `status` (`estimate_status`), `expiry_date`, `sent_at`, `accepted_at`, `declined_at`, `converted_at` | customer, lines, invoices, sales orders | `estimates_amounts`, `estimates_expiry`, `estimates_place_of_supply`, `estimates_converted` |
| `sales_orders` | `sales_order_number` unique, `status`, `auto_closed`, `expected_shipment_date`, `estimate_id` | customer, estimate (SetNull), lines, invoices | `sales_orders_amounts`, `sales_orders_shipment`, `sales_orders_void`, `sales_orders_closed`, `sales_orders_confirmed` |
| `delivery_challans` | `challan_number` unique, `challan_type`, `status`, `invoice_id`, `issued_at`, `delivered_at`, `returned_at` | customer, invoice (SetNull), lines | `delivery_challans_amounts`, `…_issued`, `…_delivered`, `…_returned`, `…_void` |
| `recurring_invoices` | `profile_name`, `name_key` unique, `frequency_unit`, `frequency_interval`, `start_date`, `end_date`, `next_run_date`, `last_run_date`, `status`, `auto_approve`, `last_error` | customer, lines, runs | `recurring_invoices_name`, `…_interval` (1–99), `…_end`, `…_next`, `…_expired` (expired ⇔ no next run), `…_stopped`, `…_terms`; index `recurring_invoices_due_idx` |
| `recurring_invoice_runs` | unique (profile, `occurrence_date`), `invoice_id`, `created_by_type` | profile (Cascade), invoice (SetNull) | `recurring_invoice_runs_created_by` (`system` or `user`) |

There are no Sales-specific triggers. Journal integrity comes from the accounting triggers: append-only journals, the lock date and balanced entries (`backend/prisma/tenant/migrations/20261217074702_business_core/migration.sql`).

```mermaid
erDiagram
  CUSTOMER ||--o{ ESTIMATE : quotes
  CUSTOMER ||--o{ SALES_ORDER : orders
  CUSTOMER ||--o{ DELIVERY_CHALLAN : receives
  CUSTOMER ||--o{ INVOICE : billed
  CUSTOMER ||--o{ CUSTOMER_PAYMENT : pays
  CUSTOMER ||--o{ CREDIT_NOTE : credited
  CUSTOMER ||--o{ RECURRING_INVOICE : profiles
  ESTIMATE ||--o{ ESTIMATE_LINE : has
  ESTIMATE |o--o{ INVOICE : converted_to
  ESTIMATE |o--o{ SALES_ORDER : converted_to
  SALES_ORDER ||--o{ SALES_ORDER_LINE : has
  SALES_ORDER |o--o{ INVOICE : billed_by
  SALES_ORDER_LINE |o--o{ INVOICE_LINE : billed_by
  DELIVERY_CHALLAN ||--o{ DELIVERY_CHALLAN_LINE : has
  INVOICE |o--o{ DELIVERY_CHALLAN : invoices
  INVOICE ||--o{ INVOICE_LINE : has
  INVOICE ||--o{ CUSTOMER_PAYMENT_ALLOCATION : settled_by
  CUSTOMER_PAYMENT ||--o{ CUSTOMER_PAYMENT_ALLOCATION : allocates
  INVOICE |o--o{ CREDIT_NOTE : corrected_by
  CREDIT_NOTE ||--o{ CREDIT_NOTE_LINE : has
  CREDIT_NOTE ||--o{ CREDIT_NOTE_APPLICATION : applied
  INVOICE ||--o{ CREDIT_NOTE_APPLICATION : receives
  CREDIT_NOTE ||--o{ CREDIT_NOTE_REFUND : refunded
  RECURRING_INVOICE ||--o{ RECURRING_INVOICE_LINE : template
  RECURRING_INVOICE ||--o{ RECURRING_INVOICE_RUN : runs
  INVOICE |o--o{ RECURRING_INVOICE_RUN : made_by
```

## 11. Dependencies on other modules

What Sales calls, always through the other module's `index.ts`:

| Module | Used for |
|---|---|
| Customers ([M01-customers.md](M01-customers.md)) | `customerService.requireActive` (`customer_unknown`, `customer_inactive`), `get`, place of supply, GST treatment, GSTIN, payment terms, credit limit, addresses |
| Inventory and items ([M07-inventory.md](M07-inventory.md)) | `itemService.resolveForDocument` (line defaults), `stockService.documentWarehouse`, `documentApproved`, `documentVoided` for invoices and credit notes |
| GST ([M08-gst.md](M08-gst.md)) | `PlaceOfSupplySchema`, `supplyTypeOf`, `FOREIGN_STATE_CODE`, tax rate resolution, `calculateTaxDocument`, `assertGstAllowsDocumentChange` (filed GSTR-1 period, active IRN) |
| Accounting ([M05-accounting.md](M05-accounting.md)) | `postingService.post`, `reverse`, `activePostingFor`; `accountService.bySystemKey` (`accounts_receivable`, `output_cgst`, `output_sgst`, `output_igst`, `round_off`, `sales`, `undeposited_funds`) and `requireUsable`; `ledgerService.partyBalance` (credit limit); `journalService.bySource` (drill-down) |
| Settings ([M16-settings.md](M16-settings.md)) | `nextNumber` (series), `get` (state code, GST registration, composition, prices include tax, round-off, invoice notes and terms), `defaultTermDays` |
| Security ([M14-security-users.md](M14-security-users.md)) | `auditService.record` on every create, update, delete and transition; `requirePermission`; security events |
| Shared | `backend/src/modules/shared/*` for lines, posting helpers, settlement, order quantities, recurrence, stored lines and `recordLifecycle.deleted` (removes attachments of deleted drafts, M15/documents) |

What calls Sales:

| Caller | Call |
|---|---|
| Projects ([M12-projects.md](M12-projects.md)) | `invoiceService.createIn` in `backend/src/modules/projects/services/project-billing.service.ts` (draft invoice from time and fixed fees) |
| Banking ([M06-banking.md](M06-banking.md)) | `customerPaymentService.recordIn` in `backend/src/modules/banking/services/statement.service.ts` (categorise a statement line as a customer payment) |
| Jobs worker | `recurringInvoiceService.generateAllDue` in `backend/src/jobs/processors/job-processors.ts` |
| GST e-invoicing and returns (M08) | Reads `invoices` and `credit_notes` (`backend/src/modules/gst/repositories/e-invoice.repository.ts`, `gst-return.repository.ts`) |
| Customers (M01) | Refuses customer deletion while invoices exist (`customer.repository.ts`) |
| Reports ([M09-reports.md](M09-reports.md)) | Receivables ageing, sales by customer and the GST summary are built from the ledger and documents (see M09) |

Events emitted (outbox, `backend/src/modules/sales/events/sales.events.ts`, all `eventVersion` 1), written in the business transaction:

- Invoices and payments: `sales.invoice.approved`, `.sent`, `.voided` and `.payment_applied` (payload includes `source: payment|credit`); `sales.payment.recorded` and `.voided`.
- Credit notes: `sales.credit_note.approved`, `.applied`, `.refunded` and `.voided`.
- Estimates and orders: `sales.estimate.accepted`, `.declined` and `.converted`; `sales.sales_order.confirmed`, `.closed` and `.reopened` (both with `automatic`), and `.voided`.
- Delivery challans: `sales.delivery_challan.issued`, `.delivered`, `.returned`, `.reopened`, `.voided` and `.invoiced`.
- Recurring invoices: `sales.recurring_invoice.invoice_created` (with `createdBy: system|user`), `.stopped`, `.resumed` and `.expired`.

## 12. Notifications, jobs and integrations

- **Background job:** `recurring.sweep` on the BullMQ `maintenance` queue, every 15 minutes (`upsertJobScheduler('recurring-sweep', { every: 15 * 60_000 })`). It runs as `SYSTEM_ACTOR`, so runs record `createdByType: system`. The empty payload `{}` is validated strictly. See §4.8.
- **Outbox:** Sales events are written to the tenant outbox and dispatched by the `outbox.dispatch` and `outbox.sweep` jobs. No code in `backend/src` subscribes a handler to any Sales event, so they currently trigger nothing.
- **Not connected:**
  - E-mail: "Mark as sent" only records the date, and estimates are "sent" the same way. No e-mail is sent.
  - Payment gateway: payments are recorded by hand. Nothing is collected online.
  - IRN: CORREM BOOKS prepares e-invoice JSON (INV-01) for the user to upload on the IRP. The user records the IRN, and the void guard respects it (M08). No call is made to the IRP.
  - e-way bills: none for invoices or delivery challans.
  - PDF: browser print only.
  - Reminders and dunning: none.

## 13. Errors and edge cases

Error envelope codes come from `backend/src/common/errors/app-error.ts`. Business rules return 422 `BUSINESS_RULE_VIOLATION` with `details.rule`.

| HTTP | Code / rule | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Body or query fails Zod (unknown key, bad number pattern, too many lines…) |
| 400 | `IDEMPOTENCY_KEY_REQUIRED`, `BAD_REQUEST` | Payment or refund without an `Idempotency-Key`, or with a malformed one |
| 401 / 403 | `UNAUTHENTICATED`, `FORBIDDEN` | No session, missing permission, `autoApprove` without `sales:approve` |
| 404 | `RESOURCE_NOT_FOUND` | "Invoice not found." and so on, also for another organisation's id; a credit application or refund id that does not exist |
| 409 | `DUPLICATE_RECORD` | Number already used (`invoices_number_key`, `estimates_number_key`, `sales_orders_number_key`, `delivery_challans_number_key`, `credit_notes_number_key`, `customer_payments_number_key`); profile name used (`recurring_invoices_name_key`) |
| 409 | `CONCURRENT_UPDATE` | `version` stale on update or transition |
| 409 | `CONFLICT` | Invoice approve with a stale version. Void of an invoice that has payments or credits applied: "Payments are applied to this invoice; void those payments first." Idempotency key still in use |
| 409 | `INVALID_STATE_TRANSITION` | Any transition from a wrong status, e.g. "Invoice cannot change from approved to edited (only drafts can be edited…)" |
| 422 | `IDEMPOTENCY_KEY_REUSED` | Same key with a different body |
| 422 | `customer_unknown`, `customer_inactive` | |
| 422 | `place_of_supply_required`, `gst_not_applicable`, `rate_required`, `description_required`, `discount_incomplete`, `line_invalid`, `account_unknown`, `account_inactive` | Line and tax computation |
| 422 | `due_before_date`, `invalid_date` | Due before invoice date; expiry or shipment before document date; credit note before invoice; application or refund before credit note or invoice; end before start |
| 422 | `credit_limit_exceeded` | Invoice approval above the customer's credit limit |
| 422 | `period_locked` | Posting or reversal on or before the lock date |
| 422 | `gst_period_filed`, `e_invoice_active` | GST guard on approve or void of invoices and credit notes |
| 422 | `insufficient_stock`, `stock_value_below_zero` | Approving an invoice, or voiding a credit note, would take stock or value below zero |
| 422 | `sales_order_line_unknown`, `sales_order_mixed`, `sales_order_other_customer`, `sales_order_not_open`, `order_quantity_exceeded` (details `ordered`, `alreadyInvoiced`, `requested`) | Order links on invoice save or approve |
| 422 | `order_fully_invoiced`, `order_has_draft_invoices`, `order_invoiced` | Sales order invoice, close, reopen, void or edit |
| 422 | `estimate_expired`, `estimate_has_documents` | Estimate convert or delete |
| 422 | `challan_invoiced`, `challan_not_open` | Challan edit or transitions while invoiced; invoicing a challan that is not open or delivered |
| 422 | `invoice_unknown`, `invoice_other_customer`, `invoice_not_open`, `over_allocation`, `duplicate_allocation`, `allocation_amount`, `payment_void`, `credit_note_not_open`, `credit_note_in_use` | Settlement |
| 422 | `start_date_past`, `recurring_stopped`, `nothing_due` | Recurring profiles |

Edge cases worth knowing:

- An invoice draft made from an estimate releases the estimate when deleted. Voiding the approved invoice does not release it.
- A sales order cannot be edited once any invoice ever referred to it, even a void one, because the count has no status filter (`sales-order.service.ts`, `update`). Void and close checks do filter by status.
- A zero-value invoice or credit note posts no journal. Its stock movements are still recorded.
- Invoice void is allowed in the service for `paid` or `partially_paid` only when the stored `amount_paid` is 0, which in practice means never. The UI offers Void only for approved and sent invoices with nothing settled.
- Every credit note line with a tracked item returns stock at approval, because a line quantity is always above 0. A credit note for a price correction on a tracked item therefore also brings the quantity back into stock. Use a line without an item, or an untracked item, for price-only corrections.
- Recurring generation failures do not throw to the scheduler. They are stored on the profile (at most 1000 characters) and retried on the next pass.
- The invoice and credit note forms do not show a warehouse field. Tracked goods use the primary warehouse unless `warehouseId` is sent through the API.

## 14. Search, filters, exports and reports

| List | Search | Filters | Sort |
|---|---|---|---|
| Invoices | number or order number (case-insensitive, ≤ 50 characters) | status, customer, from/to (invoice date), overdue (due before today with balance > 0, open statuses) | `invoiceDate`, `dueDate`, `invoiceNumber`, `total` (default newest first) |
| Estimates | number or reference | status, customer, period | estimate date, newest first |
| Sales orders | number or reference | status, customer, period | order date, newest first |
| Delivery challans | number or reference | status (with derived `invoiced`; `open` and `delivered` exclude invoiced challans), challan type, customer, period | challan date, newest first |
| Credit notes | number | status, customer, invoice, period | credit note date, newest first |
| Payments received | — | customer, status, period | payment date, newest first |
| Recurring invoices | profile name (≤ 100) | status, customer | profile name A–Z |

The frontend keeps list state in the URL (`useListParams` in `frontend/src/components/trade/DocListPage.tsx`). There is no CSV export from Sales lists. Sales figures are reported by M09 (receivables ageing, sales by customer, customer balances, GST summary, with CSV export there) and by the customer statement in M01. The command palette searches invoices and estimates through these list endpoints (`frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-02).

## 15. Tests

Backend (Vitest):

- `backend/tests/cross-module/order-to-cash.test.ts`: provisioning; intra- and inter-state GST (₹50,000 at 18% gives CGST 4,500 + SGST 4,500 = ₹59,000, or IGST 9,000); client totals refused; drafts; staff cannot approve; approve, payment and paid.
- `backend/tests/cross-module/orders.test.ts`: estimate lifecycle, expiry, conversion and release; sales order partial invoicing, quantity limits, close and reopen.
- `backend/tests/cross-module/delivery-challans.test.ts`: DC- series; no posting; inactive customer; conversion; invoiced locks; derived list status.
- `backend/tests/cross-module/credits.test.ts`: mirror posting; references; apply, remove and over-apply; idempotent refunds.
- `backend/tests/cross-module/recurring-invoices.test.ts`: validation, first invoice today, terms, auto-approve, approval failure, concurrency (never twice).
- `backend/tests/cross-module/recurring-sweep.test.ts`: every organisation once as the system; an unreachable organisation is skipped.
- `backend/tests/cross-module/operations-cross-module.test.ts`, `stock-warehouses.test.ts`, `gst-returns.test.ts`, `projects-timesheets.test.ts`, `banking.test.ts`, `attachments.test.ts`, `party-in-use.test.ts`: Sales documents used from other modules.
- `backend/tests/unit/document-posting.test.ts`: sales posting lines, round-off, credit note mirror, zero value.
- `backend/tests/unit/sales-challans-recurring.test.ts`: challan derived status rules, recurring next-run rules.
- `backend/tests/unit/recurrence.test.ts`: calendar arithmetic.
- `backend/tests/integration/idempotency.test.ts`: idempotency store, exercised with the `customer-payments.create` operation. Refund idempotency is covered in `credits.test.ts`.

Frontend:

- e2e (Playwright): `frontend/e2e/invoice-flow.spec.ts` (customer → invoice → approve → payment → paid, with the journal), `sales-documents.spec.ts` (estimate, sales order and invoice flows), `delivery-challans.spec.ts`, `recurring-invoices.spec.ts`, plus `roles.spec.ts`, `cross-module.spec.ts` and `document-attachments.spec.ts`.
- Unit (Vitest): `frontend/src/modules/sales/__tests__/delivery-challans.test.tsx`, `frontend/src/modules/sales/recurring/__tests__/recurring-model.test.ts`.

## 16. Known limitations and gaps

1. **E-mail sending** of invoices and estimates: not configured. "Mark as sent" records the date only. (External Dependency)
2. **Payment gateway / online collection:** not implemented. Payments are recorded by hand or from bank statement categorisation (M06). (External Dependency)
3. **IRN and e-way bill:** CORREM BOOKS prepares e-invoice JSON and stores IRNs entered by the user (M08). Nothing is generated on the IRP, and there are no e-way bills for invoices or challans. (External Dependency)
4. **PDF:** no server-side rendering. The browser print view is used.
5. **Payments:** a single allocation cannot be removed (only the whole payment voided), a recorded payment cannot be edited, and an unused advance cannot be refunded. (Not implemented)
6. **Sales returns** as a separate document: not implemented. Credit notes (with stock return for tracked items) are used instead.
7. **Warehouse choice** on invoices and credit notes: API only. The UI forms do not show it, and the invoice detail does not list the stock journal (`config.fields.warehouse` is unset). (Partially Implemented)
8. **Sales orders** become uneditable once any invoice (even void) referred to them.
9. **Domain events** are emitted but nothing consumes them yet. There are no notifications or reminders (M13).
10. **List gaps** (from `frontend/docs/FRONTEND_BACKEND_API_GAPS.md`, still true in code): invoice and credit note list responses have no order or reference number (G-20). Invoice detail has `estimateId` and `salesOrderId` without their numbers (G-21). Staff cannot open the journal drill-down (`accounting:view`) and cannot list tax rates or accounts (G-22).
11. **Number length:** invoice numbers may be up to 40 characters. The validator message warns that e-invoices allow 16, but this is not enforced.
