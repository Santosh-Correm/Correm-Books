# M04 Purchases

> Status: Implemented (warehouse choice on documents and stock journal display not in the UI; see §16) · Backend: `backend/src/modules/purchases` · Frontend: `frontend/src/modules/purchases` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

Purchases covers everything bought from vendors, from the order to the payment:

- **Purchase orders**: what was ordered from a vendor. They post nothing to the ledger.
- **Bills**: the vendor's invoice. Approving a bill posts it to the ledger (expense or asset, input GST, Accounts Payable) and, for items that track stock, receives the goods into a warehouse.
- **Payments made**: money paid to a vendor, applied to bills or kept as an advance. CORREM BOOKS **records** a payment made outside the application. No money is moved and no payment gateway or bank is called.
- **Vendor credits**: the vendor's credit note (your debit note). Approving one reverses the bill posting. It can be applied to open bills, or refunded by the vendor.
- **Purchase returns**: goods sent back against an approved bill, line by line. A return posts nothing. Its money side is a draft vendor credit made from it.
- **Recurring bills**: a bill template with a schedule. A background job creates a bill on each due date.

All amounts and GST are computed on the server (shared document-line rules with Sales). Money is stored as `NUMERIC(20,4)` and sent as decimal strings. Every financial change runs in one database transaction with row locks, version checks (`version`), an audit record and an outbox event.

Source: [`backend/src/modules/purchases/index.ts`](../../backend/src/modules/purchases/index.ts).

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Purchase orders | Draft create / edit / delete, number from series `PO-` or typed | Implemented | `backend/src/modules/purchases/services/purchase-order.service.ts`, `frontend/src/modules/purchases/docs.tsx` |
| Purchase orders | Issue (draft → issued) | Implemented | `purchase-order.service.ts` `issue()` |
| Purchase orders | Edit an issued order while no bill refers to it | Implemented | `purchase-order.service.ts` `update()` |
| Purchase orders | Convert to a draft bill for the quantities not yet billed | Implemented | `purchase-order.service.ts` `createBill()`, `POST /purchase-orders/:id/bill` |
| Purchase orders | Line-linked partial billing; a line never billed beyond its ordered quantity | Implemented | `backend/src/modules/purchases/services/order-links.ts`, `backend/src/modules/shared/order-quantities.ts` |
| Purchase orders | Close automatically when fully billed; reopen automatically when such a bill is voided | Implemented | `order-links.ts` `refreshPurchaseOrderStatus()` |
| Purchase orders | Close / reopen by hand, void with a reason | Implemented | `purchase-order.service.ts` |
| Purchase orders | Billed progress per line and overall (`not_billed` / `partially_billed` / `billed`) | Implemented | `backend/src/modules/purchases/dto/purchase-order.dto.ts`, `frontend/src/components/trade/OrderProgressPanel.tsx` |
| Purchase orders | Sending the order to the vendor (e-mail / PDF) | Planned | `issue()` comment: "sending it is outside this service"; `frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-05 |
| Bills | Draft CRUD with server-side GST, due date from terms | Implemented | `backend/src/modules/purchases/services/bill.service.ts` |
| Bills | Duplicate vendor bill number refused (unique per vendor) | Implemented | `bills_vendor_number_key` in `backend/prisma/tenant/schema/purchases.prisma` |
| Bills | Approve and post to the ledger | Implemented | `bill.service.ts` `approve()` / `post()` |
| Bills | Reverse charge (tax payable by your organisation) | Implemented | `backend/src/modules/purchases/services/purchase-document.ts`, `backend/src/modules/shared/purchase-posting.ts` |
| Bills | Input tax credit when GST-registered (regular scheme); tax added to cost otherwise | Implemented | `bill.service.ts` `post()`, `purchase-posting.ts` |
| Bills | Stock received for tracked items at approval (FIFO valuation, stock journal) | Implemented | `backend/src/modules/inventory/services/stock.service.ts` `documentApproved()` |
| Bills | Choose the receiving warehouse on the bill | Partially Implemented | Backend `warehouseId` in `backend/src/modules/purchases/validators/purchases.schema.ts`; the bill form does not send it (`frontend/src/modules/purchases/docs.tsx` `billBody`), so the primary warehouse is used |
| Bills | Void a bill with no payments or credits applied (posting and stock reversed) | Implemented | `bill.service.ts` `void()` |
| Bills | Overdue flag and overdue filter | Implemented | `backend/src/modules/purchases/repositories/bill.repository.ts`, `dto/purchases.dto.ts` |
| Bills | Origin link to the recurring profile that made the bill | Implemented | `dto/purchases.dto.ts` `origins` |
| Bills | Returns and credits panel on the bill page | Implemented | `frontend/src/modules/purchases/returns/BillReturnsPanel.tsx` |
| Bills | Multi-level bill approval | Planned | `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` (M13) |
| Payments made | Record a payment (idempotent), optional allocations to bills | Implemented | `backend/src/modules/purchases/services/vendor-payment.service.ts`, `frontend/src/modules/purchases/payments.ts` |
| Payments made | Apply the unused amount to bills later | Implemented | `vendor-payment.service.ts` `allocate()` |
| Payments made | Unused amount kept as an advance (debit balance on Accounts Payable) | Implemented | `vendor-payment.service.ts` class comment |
| Payments made | Void (releases allocations, reverses posting) | Implemented | `vendor-payment.service.ts` `void()` |
| Payments made | Record from a bank statement line (Banking categorise) | Implemented | `backend/src/modules/banking/services/statement.service.ts` (`vendorPaymentService.recordIn`) |
| Payments made | Paying the vendor through a bank or payment gateway | External Dependency | No provider code; route description: "no money is moved" |
| Vendor credits | Draft CRUD, optional link to an approved bill of the same vendor | Implemented | `backend/src/modules/purchases/services/vendor-credit.service.ts` |
| Vendor credits | Approve and post (bill posting with sides swapped) | Implemented | `vendor-credit.service.ts` `approve()`, `backend/src/modules/shared/document-posting.ts` `swapSides()` |
| Vendor credits | Stock leaves for tracked items at approval | Implemented | `stock.service.ts` (`vendor_credit` direction −1) |
| Vendor credits | Apply to open bills of the same vendor; remove an application | Implemented | `vendor-credit.service.ts` `apply()` / `removeApplication()` |
| Vendor credits | Refund received from the vendor (idempotent); void a refund | Implemented | `vendor-credit.service.ts` `refundIn()` / `voidRefund()` |
| Vendor credits | Void a credit without applications or refunds | Implemented | `vendor-credit.service.ts` `void()` |
| Purchase returns | Draft return against an approved bill, quantity per bill line | Implemented | `backend/src/modules/purchases/services/purchase-return.service.ts`, `frontend/src/modules/purchases/pages/PurchaseReturnFormPage.tsx` |
| Purchase returns | Returnable quantities per bill line | Implemented | `GET /bills/:id/returnable-quantities`, `backend/src/modules/purchases/domain/purchase-returns.ts` |
| Purchase returns | Fixed-amount discount shared out by quantity | Implemented | `domain/purchase-returns.ts` `returnLineInput()` |
| Purchase returns | Mark as returned (nothing posted), void | Implemented | `purchase-return.service.ts` |
| Purchase returns | Create one draft vendor credit from a returned return ("credited" status) | Implemented | `purchase-return.service.ts` `createVendorCredit()` |
| Purchase returns | Stock goes out through the vendor credit made from the return (the return itself moves no stock and posts nothing) | Implemented | `stock.service.ts` (`vendor_credit`), `purchase-return.service.ts` class comment |
| Recurring bills | Profile CRUD with schedule (every N weeks / months / years, start, optional end) | Implemented | `backend/src/modules/purchases/services/recurring-bill.service.ts`, `backend/src/modules/shared/recurrence.ts` |
| Recurring bills | Automatic creation by the worker every 15 minutes | Implemented | `backend/src/jobs/schedulers/schedules.ts`, `backend/src/jobs/processors/job-processors.ts` `runRecurringSweep()` |
| Recurring bills | "Create due bills now" (max 24 per call) | Implemented | `recurring-bill.service.ts` `generate()` |
| Recurring bills | Auto-approve (open bills) or drafts; needs `purchases:approve` to switch on | Implemented | `recurring-bill.service.ts`, `backend/src/modules/purchases/controllers/recurring-bill.controller.ts` |
| Recurring bills | Stop / resume (missed occurrences not made up), delete (bills kept) | Implemented | `recurring-bill.service.ts` |
| Recurring bills | Failure recorded on the profile (`lastError`) and retried on the next pass | Implemented | `recurring-bill.service.ts` `recordError()` |
| Recurring bills | Clone a profile (UI) | Implemented | `frontend/src/modules/purchases/pages/RecurringBillDetailPage.tsx` |
| All documents | Attachments | Implemented | `backend/src/modules/documents/services/attachment-targets.ts` (`purchase_order`, `bill`, `vendor_credit`, `vendor_payment`, `purchase_return`) |
| All documents | Print view (browser print) | Implemented | `frontend/src/components/trade/DocDetailPage.tsx` (`window.print()`) |
| All documents | History (audit) tab, journal tab for posted documents | Implemented | `DocDetailPage.tsx`, `frontend/src/components/trade/payments.tsx` |
| All documents | PDF generation, e-mail sending | Planned | `frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-05 |
| All documents | E-way bill for inward goods | External Dependency | Not present in code |

## 3. Screens

All routes are in [`frontend/src/modules/purchases/routes.tsx`](../../frontend/src/modules/purchases/routes.tsx). The sidebar group "Purchases" (`frontend/src/app/navigation.ts`) needs `purchases:view`. `/purchases` redirects to `/purchases/bills`.

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/purchases/orders` | Purchase order list | Search (number, reference), filter by status, vendor, date range; page | purchases:view |
| `/purchases/orders/new`, `/purchases/orders/:id/edit` | Purchase order form | Vendor, number (optional), order date, expected delivery date, reference, source of supply, reverse charge, tax inclusive, lines, notes; "Save and issue" | purchases:create / purchases:edit |
| `/purchases/orders/:id` | Purchase order detail | Issue, Create bill (asks for the vendor's bill number and date), Close order, Reopen, Void (reason), Delete draft; billing progress panel; linked bills; print; attachments; history | purchases:view (+ action permission) |
| `/purchases/bills` | Bill list | Search (bill number, order number), filter by status, vendor, date range, overdue; sort by bill date, due date, number, total | purchases:view |
| `/purchases/bills/new`, `/purchases/bills/:id/edit` | Bill form | Vendor, bill number (required), bill date, due date, payment terms, order number, source of supply, reverse charge, tax inclusive, lines (can link to purchase order lines), notes; "Save and approve" | purchases:create / purchases:edit |
| `/purchases/bills/:id` | Bill detail | Approve, Record payment, Return goods, Create vendor credit, Void (reason; hidden once anything is settled), Delete draft; "Returns and credits" tab; journal tab; attachments; history; print | purchases:view (+ action permission) |
| `/purchases/payments` | Payments made list | Filter by vendor, status (recorded / void), date range | purchases:view |
| `/purchases/payments/new` | Record payment | Vendor, date, amount, mode, paid-through account, reference, notes, allocations to open bills; presets from `?vendorId=&billId=` | purchases:create |
| `/purchases/payments/:id` | Payment detail | Apply unused amount, Void (reason); journal; attachments; history | purchases:view (+ edit / approve) |
| `/purchases/vendor-credits` | Vendor credit list | Search (number), filter by status, vendor, date range | purchases:view |
| `/purchases/vendor-credits/new`, `/:id/edit` | Vendor credit form | Vendor, number (optional), vendor's credit note number, date, bill, reason, source of supply, reverse charge, tax inclusive, lines, notes; "Save and approve" | purchases:create / purchases:edit |
| `/purchases/vendor-credits/:id` | Vendor credit detail | Approve, Void (unused only), Delete draft; credit panel: apply to bills, remove an application, record refund, void refund | purchases:view (+ action permission) |
| `/purchases/recurring-bills` | Recurring bill list | Search (profile name or number), filter by status and vendor; warning icon when `lastError` is set | purchases:view |
| `/purchases/recurring-bills/new`, `/:id/edit` | Recurring bill form | Profile name, vendor, repeat preset (week, 2 weeks, month, 2/3/6 months, year, 2/3 years) or custom, start date, end date or never expires, payment terms, order number, create bills as open or drafts, source of supply, reverse charge, tax inclusive, lines, notes | purchases:create / purchases:edit (open bills: purchases:approve) |
| `/purchases/recurring-bills/:id` | Recurring bill detail | Edit, Create due bills now, Stop, Resume, Clone, Delete; schedule facts; list of bills created (latest 100) | purchases:view (+ action permission) |
| `/purchases/returns` | Purchase return list | Search (return number or bill number), filter by status (draft, returned, credited, void), vendor, date range | purchases:view |
| `/purchases/returns/new`, `/:id/edit` | Purchase return form | Vendor, bill (approved bills only), return date, reason, quantity per bill line within what is returnable, notes; save, or save and mark returned | purchases:create / purchases:edit (mark returned: purchases:approve) |
| `/purchases/returns/:id` | Purchase return detail | Mark as returned, Create vendor credit, Void, Delete draft; links to the bill and the vendor credit | purchases:view (+ action permission) |

## 4. Workflows

### 4.1 Procure to pay

1. Create a purchase order (draft) and issue it (`POST /purchase-orders/:id/issue`).
2. When the vendor's invoice arrives, choose **Create bill** on the order. A draft bill is made with one line per order line that still has quantity left. Edit it to bill less.
3. Approve the bill. The bill becomes `open`, it is posted to the ledger and tracked items are received into stock. The order closes itself once every line is billed on approved bills.
4. Record a payment made and allocate it to the bill. The bill becomes `partially_paid` or `paid`.

```mermaid
sequenceDiagram
  actor U as User
  participant PO as PurchaseOrderService
  participant B as BillService
  participant ST as StockService
  participant GL as PostingService
  participant VP as VendorPaymentService
  U->>PO: create draft, issue
  U->>PO: POST /purchase-orders/:id/bill
  PO->>B: createIn draft bill, lines linked to order lines
  U->>B: POST /bills/:id/approve
  B->>GL: post Dr expense and input GST, Cr Accounts Payable
  B->>ST: documentApproved, stock in
  B->>PO: refreshPurchaseOrderStatus, closes when fully billed
  U->>VP: POST /vendor-payments with Idempotency-Key
  VP->>GL: post Dr Accounts Payable, Cr bank or cash
  VP->>B: applyPayment, status partially_paid or paid
```

### 4.2 Return goods and get the credit

1. On an approved bill choose **Return goods**. Enter the quantity going back per bill line (never more than billed less other returns that are not void).
2. Mark the return as returned once the goods have left. Nothing is posted.
3. Choose **Create vendor credit**. A draft vendor credit is created against the bill, with the returned lines at the billed prices.
4. Approve the vendor credit. It posts the debit note and moves tracked stock out.
5. Apply the credit to open bills of the vendor, or record the refund the vendor paid.

```mermaid
flowchart LR
  A["Approved bill"] --> B["Purchase return draft"]
  B -->|mark-returned| C["Returned, nothing posted"]
  C -->|vendor-credit| D["Vendor credit draft"]
  D -->|approve| E["Vendor credit open, posted, stock out"]
  E -->|applications| F["Applied to bills"]
  E -->|refunds| G["Refund received"]
  C -->|void| H["Void return"]
```

### 4.3 Recurring bills

1. Create a profile with a vendor, lines and a schedule. The start date is today or later.
2. If the next bill is due today, it is created right after the profile is saved.
3. Every 15 minutes the worker runs `recurringBillService.generateAllDue()` for every organisation. Each due occurrence gets one bill numbered `<profile number>/<YYYYMMDD>` (for example `RB-00001/20261218`).
4. With `autoApprove` the bill is approved in a second transaction; if approval fails the bill stays a draft and the reason is stored in `lastError`.
5. Replace the placeholder bill number with the vendor's invoice number when reviewing the bill (only drafts can be edited).

```mermaid
flowchart TD
  S["Worker: recurring.sweep every 15 min"] --> D{"Active profile with next run date on or before today?"}
  D -- no --> X["Nothing"]
  D -- yes --> R{"Run row for this occurrence exists?"}
  R -- yes --> ADV["Advance schedule only"]
  R -- no --> C["Create run row and draft bill, advance schedule"]
  C --> AA{"autoApprove?"}
  AA -- no --> DR["Bill stays draft"]
  AA -- yes --> AP["billService.approve"]
  AP -- fails --> ERR["Bill stays draft, lastError recorded"]
  AP -- ok --> OPEN["Open bill, posted"]
```

## 5. Forms, fields and validation

Validators: [`backend/src/modules/purchases/validators/`](../../backend/src/modules/purchases/validators/). Every body is `.strict()` (unknown fields are refused). Update bodies (`updateBodyOf`) accept the same fields, all optional, plus `version`.

### 5.1 Document line (`DocumentLineBody`, shared with Sales) — [`backend/src/modules/shared/document-lines.ts`](../../backend/src/modules/shared/document-lines.ts)

| Field | Type | Required | Rules |
|---|---|---|---|
| itemId | uuid | No | Item defaults: description, HSN/SAC, unit, purchase price, tax rate, purchase account |
| description | text | No* | ≤ 2000; *required when there is no item ("choose an item or enter a description") |
| hsnSac | string | No | 4, 6 or 8 digits |
| quantity | decimal string | Yes | Up to 12 digits and 6 decimals |
| unit | string | No | ≤ 20 |
| rate | decimal string | No* | Up to 4 decimals; *required when the item has no default price (`rate_required`) |
| discountType / discountValue | `percent` \| `amount` / decimal string | No | Both or neither (`discount_incomplete`) |
| taxRateId | uuid | No | Default from the item; `null` = no GST. GST > 0 refused when the supplier cannot charge GST and the document is not reverse charge (`gst_not_applicable`) |
| accountId | uuid | No | Expense or asset account; default from the item, then General Expenses (`general_expense`). Input tax accounts and system-only subtypes are refused |

Bill lines add `purchaseOrderLineId` (uuid, optional): the order line being billed. Lines per document: 1–200.

### 5.2 Bill (`BillCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| vendorId | uuid | Yes | Active vendor |
| billNumber | string | Yes | 1–50; unique per vendor (`bills_vendor_number_key`) |
| billDate | date | No | Default today (India time) |
| dueDate | date | No | Default bill date + terms; not before the bill date |
| paymentTermDays | int | No | 0–3650; default vendor terms, then organisation default |
| orderNumber | text | No | ≤ 100 |
| sourceOfSupply | 2-digit state code | No | Default the vendor's; required in the end (`source_of_supply_required`) |
| reverseCharge | boolean | No | Needs GST registration; not with `taxInclusive` |
| taxInclusive | boolean | No | |
| notes | text | No | ≤ 2000 |
| warehouseId | uuid | No | Active warehouse; empty = primary warehouse at approval (not exposed in the UI) |
| lines | BillLine[] | Yes | 1–200 |

### 5.3 Purchase order (`PurchaseOrderCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| vendorId | uuid | Yes | Active vendor |
| purchaseOrderNumber | string | No | `^[A-Za-z0-9/_-]{1,40}$`; empty = next `PO-` number |
| orderDate | date | No | Default today |
| expectedDeliveryDate | date | No | Not before the order date |
| reference | text | No | ≤ 100 |
| sourceOfSupply, reverseCharge, taxInclusive, notes, lines | | | As for bills |

Convert to bill (`PurchaseOrderBillBody`): `billNumber` (1–50, required), `billDate` (optional). Void: `version`, `reason` (3–500). Issue / close / reopen: `version`.

### 5.4 Payment made (`VendorPaymentCreateBody`) — header `Idempotency-Key` required

| Field | Type | Required | Rules |
|---|---|---|---|
| vendorId | uuid | Yes | Vendor must exist (inactive vendors are accepted) |
| paymentDate | date | No | Default today |
| amount | money | Yes | > 0, 2 decimals (`vendor_payments_amounts`) |
| mode | enum | Yes | `cash`, `bank_transfer`, `cheque`, `upi`, `card`, `other` |
| paidThroughAccountId | uuid | Yes | Subtype cash, bank, credit card or other current asset; not input tax, TDS receivable or inventory asset |
| reference | text | No | ≤ 100 |
| notes | text | No | ≤ 1000 |
| allocations | `{billId, amount}`[] | No | ≤ 200; each bill once; total ≤ unused amount; amount ≤ bill balance |

Allocate later (`VendorAllocationBody`): `allocations` (1–200). Void: `reason` (3–500).

### 5.5 Vendor credit (`VendorCreditCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| vendorId | uuid | Yes | Active vendor |
| vendorCreditNumber | string | No | `^[A-Za-z0-9/_-]{1,40}$`; empty = next `VC-` number |
| vendorReference | text | No | ≤ 50 (vendor's credit note number) |
| vendorCreditDate | date | No | Default today; not before the linked bill |
| billId | uuid | No | Approved bill (not draft or void) of the same vendor |
| reason | text | No | ≤ 200 |
| sourceOfSupply, reverseCharge, taxInclusive, notes, warehouseId, lines | | | As for bills |

Apply (`VendorCreditApplyBody`): `appliedDate` (optional; not before the credit or any bill), `applications` `{billId, amount}`[] 1–200. Refund (`VendorCreditRefundBody`, header `Idempotency-Key`): `refundDate`, `amount` (> 0), `mode`, `depositAccountId` (payment account), `reference` (≤ 100).

### 5.6 Purchase return (`PurchaseReturnCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| billId | uuid | Yes (create only) | Bill status open, partially paid or paid; cannot change later |
| returnDate | date | No | Default today; not before the bill date |
| reason | text | No | ≤ 500 |
| notes | text | No | ≤ 2000 |
| lines[].billLineId | uuid | Yes | A line of that bill; each bill line once |
| lines[].quantity | decimal string | Yes | > 0; ≤ returnable quantity |

The return number always comes from the `PRT-` series. The UI form checks the same rules before saving (`frontend/src/modules/purchases/returns/return-model.ts`).

### 5.7 Recurring bill (`RecurringBillCreateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| profileName | string | Yes | 1–100; unique per organisation, case-insensitive |
| vendorId | uuid | Yes | Active vendor |
| frequencyUnit | enum | Yes | `week`, `month`, `year` |
| frequencyInterval | int | No | 1–99, default 1 |
| startDate | date | No | Today or later (default today) |
| endDate | date | No | ≥ start date; `null` = never expires |
| paymentTermDays | int | No | 0–3650; `null` = vendor terms |
| autoApprove | boolean | No | `true` needs `purchases:approve` (403 otherwise); default `true` for approvers, `false` for others |
| orderNumber, sourceOfSupply, reverseCharge, taxInclusive, notes, lines | | | As for bills |

## 6. Business rules and calculations

1. **GST side of every purchase document** (`purchase-document.ts`): source of supply defaults to the vendor's. Supply is inter-state when the vendor is overseas or the source is the foreign state code, otherwise intra/inter by comparing with the organisation's state. Reverse charge requires GST registration in Settings and is entered before tax. GST on lines is allowed only when reverse charge applies or the vendor's GST treatment lets them charge GST. The organisation state must be set when GST is allowed.
2. **Totals**: computed by the GST calculator for each line (gross, discount, taxable, CGST/SGST or IGST, total). Totals are rounded to the rupee when Settings "round off totals" is on and the document is not reverse charge. A reverse-charge document's `total` excludes the tax (DB CHECK `bills_amounts`, `vendor_credits_amounts`).
3. **Bill posting at approval** (`bill.service.ts`, `shared/purchase-posting.ts`, `domain/posting.ts`). Input tax is claimable when `gstRegistered && !compositionScheme`:

   | Line | Debit | Credit |
   |---|---|---|
   | Each line account (summed per account) | taxable value (+ tax when not claimable) | |
   | Input CGST / SGST / IGST | tax, when claimable | |
   | GST Payable under Reverse Charge (`reverse_charge_payable`) | | tax, reverse-charge bills only |
   | Accounts Payable (vendor) | | bill total |
   | Rounding Off | positive round-off | negative round-off |

   A zero-value bill posts nothing (`movesMoney`). Idempotency key `bill:<id>:post`.
4. **Stock journal for bills** (separate journal, `sourceModule` `inventory`, source `stock_bill`): Dr item inventory account / Cr the bill line's account, at the cost the bill debited (taxable value, plus tax when tax is a cost). Only items with `trackInventory`. Warehouse = the bill's, else the primary warehouse (`stock.service.ts`).
5. **Vendor credit posting**: the bill posting with debits and credits swapped (`swapSides`): Dr Accounts Payable / Cr line accounts / Cr Input GST (when claimable) / Dr Reverse Charge Payable (reverse-charge credits). Stock journal `stock_vendor_credit`: Dr the line's account / Cr inventory at FIFO value.
6. **Payment made posting**: Dr Accounts Payable (vendor) / Cr paid-through account for the full amount. Allocation moves no money. An unallocated amount is an advance (a debit balance on the vendor's payable).
7. **Vendor credit refund posting**: Dr deposit account / Cr Accounts Payable (vendor). Applying a credit to a bill moves no money.
8. **Settlement** (`shared/settlement.ts`): allocations are validated (each document once, amount > 0 with 2 decimals, total ≤ unused amount) and applied in bill-id order to avoid deadlocks. A bill's `amountPaid` includes payments **and** credits applied; `creditsApplied` is the credit part. Status: balance 0 → `paid`; nothing paid → `open`; otherwise `partially_paid`.
9. **Bill void**: only `open`, `partially_paid` or `paid` bills with `amountPaid = 0` (so neither payments nor credits applied). The posting is reversed **on the bill date**, stock movements are removed and the purchase order status is refreshed.
10. **Order quantities** (`shared/order-quantities.ts`): *committed* = on bills not void (drafts included), the limit; *billed* = on approved bills, closes the order. A bill can bill lines of one purchase order only, of the same vendor, and only while the order is `issued`. The checks run again at bill approval.
11. **Order → bill conversion**: one line per order line with quantity left. A fixed-amount discount carries only what is left of the order line's discount (`remainingOrderLineInput`). Order number, source of supply, reverse charge, tax inclusive and notes are copied.
12. **Purchase order edits**: a draft, or an issued order with no bills at all. Close by hand is refused while draft bills exist. Reopen needs at least one line not fully billed. Void needs no bill that is not void.
13. **Purchase return valuation** (`domain/purchase-returns.ts`): item, description, HSN/SAC, unit, rate, tax rate and account come from the bill line. Tax is recomputed with the **bill's** GST treatment, GSTIN, source of supply and reverse charge, not the vendor's current ones. A fixed discount is shared by quantity (rounded half-up to paise), never more than other returns left of it, and the return that takes the last units gets exactly what is left.
14. **Returnable quantity** = billed − quantity on other returns of the bill that are not void (drafts included). The bill row is locked while checking. Checked again at mark-returned.
15. **Vendor credit from a return**: dated the later of today and the return date, `reason` "Purchase return <number>", lines copied. While that vendor credit is not void the return reports status `credited` (derived, not stored).
16. **Recurring schedule** (`shared/recurrence.ts`): every occurrence is computed from the start date, so month-end dates do not drift (31 Jan monthly → 28/29 Feb, 31 Mar, 30 Apr …). A schedule change or resume sets the next date to the first occurrence on or after today and after the last bill made; missed occurrences are not made up. One run row per occurrence (unique `recurring_bill_runs_occurrence_key`) plus the profile lock make generation idempotent. At most 24 occurrences per pass.
17. **Numbering** (`backend/src/modules/settings/constants/settings.constants.ts`): `PO-` (6 digits), `VP-`, `VC-`, `PRT-` (6 digits), `RB-` (5 digits). Bill numbers are the vendor's own.
18. **Lock date**: every posting and reversal is refused on or before the books lock date (`period_locked`, `backend/src/modules/accounting/services/posting.service.ts`). Voids reverse on the original document date, so voiding a document in a locked period is refused.

## 7. Statuses and transitions

### Purchase order

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> issued: issue
  issued --> closed: close by hand or fully billed
  closed --> issued: reopen or bill voided
  issued --> void: void without bills
  draft --> [*]: delete
```

### Bill

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> open: approve and post
  open --> partially_paid: payment or credit applied
  partially_paid --> paid: balance 0
  open --> paid: balance 0
  paid --> partially_paid: allocation released
  partially_paid --> open: all released
  open --> void: void with nothing applied
  draft --> [*]: delete
```

### Payment made

```mermaid
stateDiagram-v2
  [*] --> recorded
  recorded --> void: void
```

### Vendor credit

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> open: approve, balance above 0
  draft --> closed: approve, zero balance
  open --> closed: fully applied or refunded
  closed --> open: application removed or refund voided
  open --> void: void when unused
  draft --> [*]: delete
```

### Purchase return (stored statuses; `credited` is derived)

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> returned: mark-returned
  returned --> credited: vendor credit created
  credited --> returned: that vendor credit voided or deleted
  returned --> void: void when not credited
  draft --> [*]: delete
```

### Recurring bill profile

```mermaid
stateDiagram-v2
  [*] --> active
  [*] --> expired: no occurrence left
  active --> stopped: stop
  stopped --> active: resume
  stopped --> expired: resume with none left
  active --> expired: last occurrence made
```

| Document | Status | Allowed actions |
|---|---|---|
| Purchase order | draft | edit, delete, issue |
| Purchase order | issued | edit (no bills), create bill (quantity left), close (no draft bills), void (no bills that are not void) |
| Purchase order | closed | reopen (quantity left) |
| Bill | draft | edit, delete, approve |
| Bill | open / partially_paid | record payment, apply credit, return goods, create vendor credit, void (nothing applied) |
| Bill | paid | return goods, create vendor credit |
| Payment made | recorded | allocate unused amount, void |
| Vendor credit | draft | edit, delete, approve |
| Vendor credit | open | apply, refund, void (no applications or refunds) |
| Vendor credit | closed | remove an application, void a refund |
| Purchase return | draft | edit, delete, mark returned |
| Purchase return | returned | create vendor credit, void |
| Purchase return | credited | none (void or delete the vendor credit first) |
| Recurring bill | active | edit, stop, create due bills now, delete |
| Recurring bill | stopped | edit, resume, delete |
| Recurring bill | expired | edit (a new schedule can make it active again), delete |

## 8. Roles and permissions

Resource `purchases`; matrix in [`backend/src/platform/permissions/permissions.ts`](../../backend/src/platform/permissions/permissions.ts). Suite roles map to app roles: owner/admin/administrator/superadmin → admin; accountant/finance → accountant; member/user/staff/employee → staff; viewer/readonly/guest and unknown → viewer.

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| List / view any purchase document, returnable quantities | purchases:view | ✓ | ✓ | ✓ | ✓ |
| Create drafts; order → bill; record payment; record vendor credit refund; return → vendor credit; create due recurring bills | purchases:create | ✓ | ✓ | ✓ | ✗ |
| Edit drafts; allocate payments; apply / remove credit applications; edit, stop, resume recurring profiles | purchases:edit | ✓ | ✓ | ✓ | ✗ |
| Delete drafts and recurring profiles | purchases:delete | ✓ | ✓ | ✗ | ✗ |
| Approve bills and vendor credits; issue / close / reopen / void orders; void bills, payments, credits, refunds; mark returns returned, void returns; set recurring `autoApprove` | purchases:approve | ✓ | ✓ | ✗ | ✗ |
| Export | purchases:export | ✓ | ✓ | ✗ | ✗ |

Note: recording a payment and a vendor credit refund need only `purchases:create`, so the staff role can post those to the ledger. Recurring bills made for a user without `purchases:approve` stay drafts even when the profile auto-approves; resuming an auto-approving profile needs `purchases:approve`.

## 9. API endpoints

Mounted under `/api/v1`; session authentication; responses use the envelope `{ success, data, meta }` (`meta` carries `page`, `pageSize`, `total`, `totalPages` on lists; `page` ≥ 1, `pageSize` 1–200, default 50).

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | /purchase-orders | view | List (status, vendorId, from, to, search) |
| GET | /purchase-orders/:id | view | One order with per-line quantities on documents, billed, remaining |
| POST | /purchase-orders | create | Create draft |
| PUT | /purchase-orders/:id | edit | Edit draft, or issued order without bills |
| DELETE | /purchase-orders/:id | delete | Delete draft (204) |
| POST | /purchase-orders/:id/issue | approve | draft → issued |
| POST | /purchase-orders/:id/close | approve | issued → closed |
| POST | /purchase-orders/:id/reopen | approve | closed → issued |
| POST | /purchase-orders/:id/void | approve | Void issued order without bills |
| POST | /purchase-orders/:id/bill | create | Draft bill for the remaining quantities (201) |
| GET | /bills | view | List (status, vendorId, from, to, overdue=true, search, sort `billDate`/`dueDate`/`billNumber`/`total`, default `-billDate`) |
| GET | /bills/:id | view | One bill with lines, tax, `origins` |
| POST | /bills | create | Create draft |
| PUT | /bills/:id | edit | Edit draft |
| DELETE | /bills/:id | delete | Delete draft |
| POST | /bills/:id/approve | approve | Approve and post |
| POST | /bills/:id/void | approve | Void (reverses posting and stock) |
| GET | /bills/:id/returnable-quantities | view | Billed, returned, returnable per line (`excludePurchaseReturnId`) |
| GET | /vendor-payments | view | List (vendorId, status, from, to) |
| GET | /vendor-payments/:id | view | One payment with allocations |
| POST | /vendor-payments | create | Record payment (Idempotency-Key) |
| POST | /vendor-payments/:id/allocations | edit | Apply unused amount |
| POST | /vendor-payments/:id/void | approve | Void |
| GET | /vendor-credits | view | List (status, vendorId, billId, from, to, search) |
| GET | /vendor-credits/:id | view | One credit with lines, applications, refunds |
| POST | /vendor-credits | create | Create draft |
| PUT | /vendor-credits/:id | edit | Edit draft |
| DELETE | /vendor-credits/:id | delete | Delete draft |
| POST | /vendor-credits/:id/approve | approve | Approve and post |
| POST | /vendor-credits/:id/applications | edit | Apply to bills |
| DELETE | /vendor-credits/:id/applications/:subId | edit | Remove one application |
| POST | /vendor-credits/:id/refunds | create | Record refund (Idempotency-Key) |
| POST | /vendor-credits/:id/refunds/:subId/void | approve | Void refund |
| POST | /vendor-credits/:id/void | approve | Void credit |
| GET | /purchase-returns | view | List (status incl. credited, vendorId, billId, from, to, search) |
| GET | /purchase-returns/:id | view | One return with lines, bill, vendor credit |
| POST | /purchase-returns | create | Create draft |
| PUT | /purchase-returns/:id | edit | Edit draft |
| DELETE | /purchase-returns/:id | delete | Delete draft |
| POST | /purchase-returns/:id/mark-returned | approve | draft → returned |
| POST | /purchase-returns/:id/void | approve | Void returned, not credited |
| POST | /purchase-returns/:id/vendor-credit | create | Draft vendor credit from the return (201) |
| GET | /recurring-bills | view | List (status, vendorId, search) |
| GET | /recurring-bills/:id | view | Profile, lines, latest 100 runs, run count |
| POST | /recurring-bills | create | Create profile |
| PUT | /recurring-bills/:id | edit | Edit profile |
| DELETE | /recurring-bills/:id | delete | Delete profile (bills kept) |
| POST | /recurring-bills/:id/stop | edit | Stop |
| POST | /recurring-bills/:id/resume | edit | Resume |
| POST | /recurring-bills/:id/generate | create | Create due bills now |

### Request and response shapes

`POST /bills` request (field names from `BillCreateBody`):

```json
{
  "vendorId": "uuid",
  "billNumber": "INV-4521",
  "billDate": "2026-12-20",
  "paymentTermDays": 30,
  "orderNumber": "PO-000012",
  "sourceOfSupply": "29",
  "reverseCharge": false,
  "taxInclusive": false,
  "lines": [
    { "itemId": "uuid", "quantity": "10", "rate": "250.00", "taxRateId": "uuid", "purchaseOrderLineId": "uuid" }
  ]
}
```

`Bill` response (`backend/src/modules/purchases/dto/purchases.dto.ts`) carries `id`, `billNumber`, `vendor {id, displayName}`, `billDate`, `dueDate`, `paymentTermDays`, `orderNumber`, `purchaseOrderId`, `origins[]`, `sourceOfSupply`, `supplyType`, `gstTreatment`, `vendorGstin`, `reverseCharge`, `taxInclusive`, `subTotal`, `discountTotal`, `taxableTotal`, `cgstTotal`, `sgstTotal`, `igstTotal`, `taxTotal`, `roundOff`, `total`, `amountPaid`, `creditsApplied`, `balanceDue`, `status`, `overdue`, `notes`, `approvedAt`, `voidedAt`, `voidReason`, `lines[]` (stored line amounts), `version`.

Updates send the changed fields plus `version`; transitions send `{ "version": n }`; voids send `{ "reason": "..." }` (orders and returns: `{ "version": n, "reason": "..." }`).

`POST /recurring-bills/:id/generate` returns `{ created, bills: [{id, billNumber, occurrenceDate, status}], error, profile }` (`dto/recurring-bill.dto.ts`).

## 10. Data model

Schemas: [`purchases.prisma`](../../backend/prisma/tenant/schema/purchases.prisma), [`purchase-orders.prisma`](../../backend/prisma/tenant/schema/purchase-orders.prisma), [`purchase-returns.prisma`](../../backend/prisma/tenant/schema/purchase-returns.prisma), [`recurring.prisma`](../../backend/prisma/tenant/schema/recurring.prisma). Every table has `organisation_id` (tenant key); ids are UUID v7.

| Table | Key columns | Notes |
|---|---|---|
| `bills` | bill_number, vendor_id, bill_date, due_date, purchase_order_id, source_of_supply, supply_type, gst_treatment, vendor_gstin, reverse_charge, totals, amount_paid, credits_applied, balance_due, status, warehouse_id, version | Unique (organisation, vendor, bill_number) |
| `bill_lines` | line_number, item_id, account_id, tax_rate_id, quantity, rate, discount, taxable and tax amounts, purchase_order_line_id | Cascade with bill |
| `vendor_payments` | payment_number, vendor_id, payment_date, amount, amount_applied, mode, paid_through_account_id, status (`recorded`/`void`) | Unique number |
| `vendor_payment_allocations` | payment_id, bill_id, amount | Unique (payment, bill) |
| `vendor_credits` | vendor_credit_number, vendor_reference, bill_id, reason, totals, amount_applied, amount_refunded, balance, status, warehouse_id | Unique number |
| `vendor_credit_lines` | as bill lines (no order link) | |
| `vendor_credit_applications` | vendor_credit_id, bill_id, applied_date, amount | |
| `vendor_credit_refunds` | refund_date, amount, mode, deposit_account_id, status | |
| `purchase_orders` | purchase_order_number, order_date, expected_delivery_date, reference, totals, status, auto_closed, issued_at, closed_at | Unique number |
| `purchase_order_lines` | as bill lines | |
| `purchase_returns` | purchase_return_number, bill_id, return_date, reason, totals, status, vendor_credit_id (SET NULL on delete) | Unique number |
| `purchase_return_lines` | bill_line_id + copied line values | |
| `recurring_bills` | profile_name, name_key, profile_number, frequency_unit, frequency_interval, start/end/next_run/last_run dates, status, auto_approve, last_error | Unique name key and number |
| `recurring_bill_lines` | template lines | |
| `recurring_bill_runs` | occurrence_date, bill_id (SET NULL), created_by_type | Unique (profile, occurrence_date) |

DB CHECK constraints (hand-written in `backend/prisma/tenant/migrations/*/migration.sql`):

- `bills_amounts`: non-negative totals; `tax_total = cgst + sgst + igst`; `total = taxable_total + round_off + (reverse_charge ? 0 : tax_total)`; `0 ≤ amount_paid ≤ total`; `balance_due = total − amount_paid`. Also `bills_due_date`, `bills_source_of_supply` (2 digits), `bills_terms` (0–3650), `bills_void` (void ⇔ voided_at), `bills_paid` (paid ⇒ balance 0), `bills_draft_unpaid`, `bills_number` (1–50), `bills_credits_applied` (0 ≤ credits_applied ≤ amount_paid), `bill_lines_order_link` (linked line ⇒ quantity > 0).
- `vendor_payments_amounts` (amount > 0, 2 decimals, 0 ≤ applied ≤ amount), `vendor_payments_void` (void ⇒ applied 0), `vendor_payment_allocations_amount`.
- `vendor_credits_amounts` (balance = total − applied − refunded ≥ 0), `vendor_credits_status` (draft/void ⇒ nothing applied or refunded; open ⇒ balance > 0; closed ⇒ balance 0), refund and application amount checks.
- `purchase_orders_delivery`, `purchase_orders_void`, `purchase_orders_closed` (closed ⇔ closed_at; auto_closed ⇒ closed), `purchase_orders_issued`.
- `purchase_returns_returned`, `purchase_returns_void`, amount checks.
- `recurring_bills_interval` (1–99), `recurring_bills_end`, `recurring_bills_next`, `recurring_bills_expired` (expired ⇔ next_run_date null), `recurring_bills_stopped`, `recurring_bills_terms`, `recurring_bill_runs_created_by` (`system`/`user`).

```mermaid
erDiagram
  VENDOR ||--o{ PURCHASE_ORDER : orders
  VENDOR ||--o{ BILL : bills
  VENDOR ||--o{ VENDOR_PAYMENT : paid
  VENDOR ||--o{ VENDOR_CREDIT : credits
  VENDOR ||--o{ RECURRING_BILL : schedules
  PURCHASE_ORDER ||--|{ PURCHASE_ORDER_LINE : has
  PURCHASE_ORDER ||--o{ BILL : billed_by
  PURCHASE_ORDER_LINE ||--o{ BILL_LINE : billed_on
  BILL ||--|{ BILL_LINE : has
  VENDOR_PAYMENT ||--o{ VENDOR_PAYMENT_ALLOCATION : allocates
  BILL ||--o{ VENDOR_PAYMENT_ALLOCATION : settled_by
  VENDOR_CREDIT ||--|{ VENDOR_CREDIT_LINE : has
  BILL ||--o{ VENDOR_CREDIT : corrected_by
  VENDOR_CREDIT ||--o{ VENDOR_CREDIT_APPLICATION : applied
  BILL ||--o{ VENDOR_CREDIT_APPLICATION : receives
  VENDOR_CREDIT ||--o{ VENDOR_CREDIT_REFUND : refunded
  BILL ||--o{ PURCHASE_RETURN : returned_against
  PURCHASE_RETURN ||--|{ PURCHASE_RETURN_LINE : has
  BILL_LINE ||--o{ PURCHASE_RETURN_LINE : returns
  VENDOR_CREDIT ||--o| PURCHASE_RETURN : credits
  RECURRING_BILL ||--|{ RECURRING_BILL_LINE : template
  RECURRING_BILL ||--o{ RECURRING_BILL_RUN : runs
  BILL ||--o| RECURRING_BILL_RUN : made_by
```

Journal entries are not stored in purchase tables: they are found by `(source_type, source_id)` in the accounting tables (`bill`, `vendor_payment`, `vendor_credit`, `vendor_credit_refund`; stock journals `stock_bill`, `stock_vendor_credit`). See [M05-accounting.md](M05-accounting.md).

## 11. Dependencies on other modules

Calls (through each module's `index.ts`):

- **Vendors** (`vendorService.requireActive`, `get`): party checks, default source of supply, GST treatment, terms. See [M02-vendors.md](M02-vendors.md).
- **Inventory** (`itemService.resolveForDocument` via shared lines; `stockService.documentWarehouse`, `documentApproved`, `documentVoided`). See [M07-inventory.md](M07-inventory.md).
- **GST** (`supplyTypeOf`, `supplierMayChargeGst`, `PlaceOfSupplySchema`, tax calculator, tax rates). See [M08-gst.md](M08-gst.md).
- **Accounting** (`postingService.post`, `reverse`, `activePostingFor`; `accountService.requireUsable`, `bySystemKey`).
- **Settings** (`nextNumber`, `defaultTermDays`, GST registration, composition scheme, state code, round off, lock date). See [M16-settings.md](M16-settings.md).
- **Security** (`auditService.record`). See [M14-security-users.md](M14-security-users.md).

Called by:

- **Banking**: categorising a withdrawal as a vendor payment calls `vendorPaymentService.recordIn` (`backend/src/modules/banking/services/statement.service.ts`). See [M06-banking.md](M06-banking.md).
- **GST returns**: GSTR-3B reads approved bills, vendor credits and their reverse-charge flags (`backend/src/modules/gst/services/gst-return.service.ts`).
- **Reports**: payables ageing (open bills), vendor balances, purchases by vendor (`backend/src/modules/reports/services/report.service.ts`). See [M09-reports.md](M09-reports.md).
- **Vendors**: a vendor cannot be deleted while purchase orders, returns, bills or other documents refer to it (`backend/src/modules/vendors/repositories/vendor.repository.ts`).
- **Documents**: attachments; deleting a draft calls `recordLifecycle.deleted` so its attachments are removed.
- **Jobs**: the recurring sweep calls `recurringBillService.generateAllDue`.

## 12. Notifications, jobs and integrations

Outbox events (`backend/src/modules/purchases/events/purchases.events.ts`), written in the same transaction:

| Event | When |
|---|---|
| `purchases.bill.approved`, `purchases.bill.voided` | Bill approved / voided |
| `purchases.bill.payment_applied` | Payment or credit applied to or released from a bill (`source` payment / credit) |
| `purchases.payment.recorded`, `purchases.payment.voided` | Payment made recorded / voided |
| `purchases.vendor_credit.approved` / `.applied` / `.refunded` / `.voided` | Vendor credit lifecycle |
| `purchases.purchase_order.issued` / `.closed` / `.reopened` / `.voided` | Order lifecycle (`automatic` flag on close / reopen) |
| `purchases.purchase_return.returned` / `.credited` / `.voided` | Return lifecycle |
| `purchases.recurring_bill.bill_created` | A profile created a bill (`createdByType` system / user) |

Scheduled job: `recurring.sweep` every 15 minutes (`backend/src/jobs/schedulers/schedules.ts`); runs recurring invoices and recurring bills per active organisation and logs a warning when profiles fail.

Not connected: no e-mail or PDF sending of purchase orders or bills; no payment gateway or bank payment initiation (payments are recorded only); no e-way bill; no GST portal (see [M08-gst.md](M08-gst.md)). No user-facing notification is sent on any event in this module (Unverified: no consumer of these event types was found in this module; consumers elsewhere are not covered here).

## 13. Errors and edge cases

Error codes (`backend/src/common/errors/app-error.ts`): business rules return **422** `BUSINESS_RULE_VIOLATION` with `details.rule`; illegal state changes **409** `INVALID_STATE_TRANSITION`; stale `version` **409** (`CONCURRENT_UPDATE`); missing records **404** `RESOURCE_NOT_FOUND`; permission **403**; unique-key clashes **409** with the registered message.

| Rule / code | HTTP | When |
|---|---|---|
| `bills_vendor_number_key` | 409 | Same vendor bill number again ("possible duplicate entry") |
| `due_before_date` | 422 | Due date before bill date |
| `source_of_supply_required` | 422 | Vendor has no source of supply and none given |
| `reverse_charge_requires_registration`, `reverse_charge_tax_inclusive` | 422 | Reverse charge without GST registration, or with tax-inclusive prices |
| `organisation_state_required` | 422 | Organisation state not set but GST applies |
| `gst_not_applicable` | 422 | GST rate on a line from a supplier who cannot charge GST |
| `rate_required`, `description_required`, `discount_incomplete`, `line_invalid` | 422 | Line errors (`details.line`) |
| `account_not_allowed` | 422 | Wrong account type for a line, paid-through or deposit account |
| `purchase_order_line_unknown`, `purchase_order_mixed`, `purchase_order_other_vendor`, `purchase_order_not_open` | 422 | Bad order links on a bill |
| `order_quantity_exceeded` | 422 | Bill would exceed the ordered quantity (`details`: ordered, alreadyBilled, requested) |
| `order_billed`, `order_has_draft_bills`, `order_fully_billed`, `invalid_date` | 422 | Order edit / close / reopen / void / convert refused |
| CONFLICT "Payments are applied to this bill" | 409 | Bill void while payments or credits are applied |
| `bill_other_vendor`, `bill_not_open`, `over_allocation`, `duplicate_allocation`, `allocation_amount`, `payment_void` | 422 | Allocation / application errors |
| `bill_unknown`, `bill_not_approved` | 422 | Vendor credit or return against a missing, draft or void bill |
| `vendor_credit_not_open`, `vendor_credit_in_use` | 422 | Apply / refund a credit that is not open; void a used credit |
| `bill_line_repeated`, `bill_line_unknown`, `return_quantity_exceeded` | 422 | Return line errors |
| `purchase_return_credited`, `purchase_return_not_returned` | 422 | Void a credited return; credit a draft return |
| `recurring_bill_stopped`, `nothing_due` | 422 | Generate on a stopped profile or with nothing due |
| FORBIDDEN | 403 | Setting `autoApprove` or resuming an auto-approving profile without `purchases:approve` |
| `period_locked` | 422 | Posting or reversal on or before the lock date |
| `IDEMPOTENCY_KEY_REQUIRED` / `BAD_REQUEST` | 400 | Payment or refund without an `Idempotency-Key`, or a key that is not 8–128 characters of `A-Z a-z 0-9 _ -` (`backend/src/common/idempotency/idempotency.ts`) |

Edge cases handled in code: concurrent approvals of bills of one order lock the order (`FOR UPDATE`), document first then order; allocations lock bills in id order; a recurring occurrence that already has a run only advances the schedule; a recurring bill that cannot be approved stays a draft with the reason in `lastError`; internal errors are never shown in `lastError` ("An unexpected error stopped CORREM BOOKS from creating the bill; it is tried again on the next run").

## 14. Search, filters, exports and reports

| List | Search | Filters | Sort |
|---|---|---|---|
| Bills | bill number, order number | status, vendor, from/to (bill date), overdue | billDate, dueDate, billNumber, total |
| Purchase orders | number, reference | status, vendor, from/to | order date (fixed, newest first) |
| Payments made | — | vendor, status, from/to | payment date (fixed) |
| Vendor credits | number | status, vendor, bill, from/to | credit date (fixed) |
| Purchase returns | return number, bill number | status (incl. credited), vendor, bill, from/to | return date (fixed) |
| Recurring bills | profile name or number | status, vendor | profile name |

Reports using purchase data (Reports module): payables ageing, vendor balances, purchases by vendor, GST summary, and GSTR-3B preparation. No purchase-specific CSV export endpoint exists in this module; report CSV export is in [M09-reports.md](M09-reports.md).

## 15. Tests

- Backend cross-module: `backend/tests/cross-module/procure-to-pay.test.ts`, `orders.test.ts`, `credits.test.ts`, `purchase-returns.test.ts`, `recurring-bills.test.ts`, `recurring-sweep.test.ts`, `stock-warehouses.test.ts`, `operations-cross-module.test.ts`, `banking.test.ts`, `gst-returns.test.ts`, `attachments.test.ts`, `party-in-use.test.ts`.
- Backend unit: `backend/tests/unit/document-posting.test.ts`, `purchase-returns-domain.test.ts`, `recurring-bills-domain.test.ts`, `recurrence.test.ts`.
- Backend integration (shared behaviour): `backend/tests/integration/idempotency.test.ts`, `access-control.test.ts`, `tenant-isolation.test.ts`.
- Frontend unit: `frontend/src/modules/purchases/recurring/__tests__/recurring-bill-model.test.ts`, `frontend/src/modules/purchases/returns/__tests__/return-model.test.ts`.
- Frontend e2e: `frontend/e2e/purchase-flow.spec.ts`, `purchase-documents.spec.ts`, `purchase-returns.spec.ts`, `recurring-bills.spec.ts`.

## 16. Known limitations and gaps

1. The bill and vendor credit forms do not offer a warehouse (`warehouseId` is accepted by the API only), so stock always moves in or out of the primary warehouse when the UI is used. The stock journal is also not shown on the bill page (no purchase config sets `fields.warehouse`).
2. A vendor credit made from a purchase return does not copy a warehouse, so returned goods leave the primary warehouse at approval.
3. Bill list responses have no order number column (`frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-20); bill detail gives `purchaseOrderId` without the order number (G-21).
4. No e-mail / PDF of purchase orders or bills; printing uses the browser.
5. Payments are recorded only; no bank payment initiation or gateway.
6. Recurring bills get a placeholder number that must be replaced by hand; because only drafts can be edited, an auto-approved bill keeps the placeholder number.
7. No multi-level approval of bills (Module 13).
8. Payments to inactive vendors are accepted (`vendorService.get`, not `requireActive`), unlike documents.
9. Bill void error message says "Payments are applied" also when only vendor credits are applied.
