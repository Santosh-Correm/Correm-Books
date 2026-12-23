# M07 Inventory

> Status: Implemented (with the gaps listed in §16) · Backend: `backend/src/modules/inventory` · Frontend: `frontend/src/modules/inventory` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

The Inventory module holds the **item master** (goods and services used on sales and purchase documents) and, for goods that track inventory, a **stock ledger** kept per warehouse and valued **FIFO**.

- Every item has a type (goods or service), an optional SKU, unit and HSN/SAC code, default sales and purchase prices and accounts, and a default tax rate. Sales and Purchases fill document lines from these defaults.
- A goods item can **track inventory**. Its stock is then recorded as an append-only list of stock movements (opening stock, bills, invoices, credit notes, vendor credits, inventory adjustments, transfer orders). Quantities can never go below zero in any warehouse on any date.
- Valuation is FIFO **per item across all warehouses**. The value of every outbound movement comes from replaying the item's movements in date order. Each source document gets its own stock journal (Dr/Cr the item's inventory asset account). When a backdated change alters a later document's cost, that document's stock journal is reversed and posted again. So the Inventory Asset balance always equals the stock valuation.
- Transfers between warehouses move quantity only and post nothing.

Source: module comments in [`index.ts`](../../backend/src/modules/inventory/index.ts), [`stock.service.ts`](../../backend/src/modules/inventory/services/stock.service.ts), [`domain/fifo.ts`](../../backend/src/modules/inventory/domain/fifo.ts), [`stock.prisma`](../../backend/prisma/tenant/schema/stock.prisma).

```mermaid
flowchart LR
  subgraph Sales_Purchases["Sales and Purchases (M03, M04)"]
    INV[Invoice approve or void]
    CN[Credit note approve or void]
    BILL[Bill approve or void]
    VC[Vendor credit approve or void]
  end
  subgraph Inventory["Inventory (M07)"]
    OPEN[Opening stock]
    ADJ[Inventory adjustment]
    TO[Transfer order]
    SM[(stock_movements)]
    FIFO[FIFO replay and never-below-zero check]
  end
  GL[(Journal entries, M05)]
  INV --> SM
  CN --> SM
  BILL --> SM
  VC --> SM
  OPEN --> SM
  ADJ --> SM
  TO --> SM
  SM --> FIFO
  FIFO -->|"stock journal per source, sourceModule inventory"| GL
```

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Items | Create, edit, list, view goods and service items (name, SKU, unit, HSN/SAC, description) | Implemented | `backend/src/modules/inventory/services/item.service.ts`, `frontend/src/modules/inventory/pages/ItemFormPage.tsx`, `frontend/e2e/items.spec.ts` |
| Items | Sellable / purchasable flags with prices and default accounts (defaults: Sales; Cost of Goods Sold for goods or General Expenses for services) | Implemented | `item.service.ts` `validate()`, `backend/tests/integration/master-data.test.ts` |
| Items | Default tax rate per item (must be an active rate) | Implemented | `item.service.ts`, `backend/src/modules/gst/services/tax-rate.service.ts` |
| Items | HSN/SAC validation (4, 6 or 8 digits; SAC for services starts with 99) | Implemented | `backend/src/modules/inventory/validators/item.schema.ts`, `item.service.ts` |
| Items | Activate / deactivate; delete only when unused | Implemented | `item.service.ts`, `backend/src/modules/inventory/repositories/item.repository.ts` |
| Items | Search (name, SKU prefix, HSN/SAC prefix), filters, sort, pagination; stock on hand column | Implemented | `item.repository.ts`, `item.controller.ts`, `frontend/src/modules/inventory/pages/ItemListPage.tsx` |
| Items | Item resolution for documents (exists, active, sellable/purchasable) | Implemented | `item.service.ts` `resolveForDocument`, `backend/src/modules/shared/document-lines.ts` |
| Items | Track inventory (goods only), inventory asset account, reorder level | Implemented | `item.service.ts`, `backend/tests/cross-module/stock-warehouses.test.ts` |
| Warehouses | Create, edit, list, delete unused, activate/deactivate, make primary | Implemented | `backend/src/modules/inventory/services/warehouse.service.ts`, `frontend/src/modules/inventory/pages/WarehousesPage.tsx` |
| Warehouses | Automatic "Primary warehouse" from the organisation address when none exists | Implemented | `warehouse.service.ts` `ensurePrimary` |
| Stock ledger | Stock movements per item and warehouse, never below zero on any date | Implemented | `stock.service.ts` `applyChange`, `domain/fifo.ts` `firstShortfall`, `backend/tests/unit/stock-fifo.test.ts` |
| Stock ledger | FIFO valuation with revaluation of later documents and re-posted stock journals | Implemented | `domain/fifo.ts` `replayFifo`, `stock.service.ts` `planJournal`/`postPlan` |
| Stock ledger | Lock-date guard on revaluation (`stock_revaluation_locked`) | Implemented | `stock.service.ts`, `stock-warehouses.test.ts` "lock date" |
| Stock ledger | Item stock view: per warehouse, in transit, value, average cost, opening stock, low-stock flag | Implemented | `stock.service.ts` `itemStock`, `frontend/src/modules/inventory/components/item-stock-panel.tsx` |
| Stock ledger | Movement history per item (warehouse and date filters, paginated) | Implemented | `stock.service.ts` `itemMovements`, `stock.repository.ts` |
| Opening stock | Set, replace or remove opening stock per warehouse, posted Dr Inventory Asset / Cr Opening Balance Offset | Implemented | `stock.service.ts` `setOpeningStock`, `item-stock-panel.tsx` |
| Document stock | Bills, invoices, credit notes, vendor credits move stock on approval and remove it on void | Implemented | `backend/src/modules/purchases/services/bill.service.ts`, `vendor-credit.service.ts`, `backend/src/modules/sales/services/invoice.service.ts`, `credit-note.service.ts` |
| Document stock | Warehouse per document (empty = primary warehouse at approval) | Implemented | `stock.service.ts` `documentWarehouse`/`assignWarehouse`, sales and purchase validators |
| Document stock | Stock movement on purchase returns, delivery challans, sales/purchase orders | Planned | No stock call in `purchase-return.service.ts` or `delivery-challan.service.ts`; `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` line 103 |
| Inventory adjustments | Quantity adjustments (increase at a unit cost, decrease at FIFO) and value adjustments | Implemented | `backend/src/modules/inventory/services/adjustment.service.ts`, `AdjustmentFormPage.tsx` |
| Inventory adjustments | Draft → adjusted → void, with posting and reversal; numbering series `ADJ-` | Implemented | `adjustment.service.ts`, `backend/src/modules/settings/constants/settings.constants.ts` |
| Transfer orders | Draft → in transit → transferred, or draft → transferred in one step; void; numbering series `TO-` | Implemented | `backend/src/modules/inventory/services/transfer-order.service.ts`, `TransferDetailPage.tsx` |
| Reports | Inventory summary (quantities per warehouse, in transit, reorder level, low stock) | Implemented | `backend/src/modules/inventory/services/stock-report.service.ts`, `InventorySummaryReportPage.tsx` |
| Reports | Inventory valuation as of a date (FIFO) compared with the Inventory Asset ledger balance | Implemented | `stock-report.service.ts` `valuation`, `InventoryValuationReportPage.tsx` |
| Reports | Stock movement summary for a period (opening, in, out, closing) | Implemented | `stock-report.service.ts` `movementSummary`, `StockMovementReportPage.tsx` |
| Reports | CSV/PDF export of inventory reports | Planned | No `format` parameter on the inventory report validators (`stock.schema.ts`) |
| Stock dashboard | "Stock & Warehouses" page with tiles, stock on hand, reorder list, in-transit list, ledger mismatch warning | Implemented | `frontend/src/modules/inventory/pages/StockPage.tsx` |
| Item master | Item categories / groups, variants, price lists, barcodes, batch / serial numbers, weighted-average costing | Planned | Not present in schema `inventory.prisma` or services |

## 3. Screens

Routes from [`frontend/src/modules/inventory/routes.tsx`](../../frontend/src/modules/inventory/routes.tsx). The sidebar ([`navigation.ts`](../../frontend/src/app/navigation.ts)) shows "Inventory" with "Items" and "Stock & Warehouses" under "Products & Compliance". The other pages are reached from those two.

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/inventory` | Redirect | Goes to `/inventory/items` | — |
| `/inventory/items` | Items list | Search (name, SKU or HSN/SAC), filter by status, type, sellable, purchasable; sort by name or created date; see HSN/SAC, prices, stock on hand, GST rate; "New item" | items:view (New: items:create) |
| `/inventory/items/new` | New item | Fill the item form (§5.1) | items:create |
| `/inventory/items/:id` | Item detail | View details, accounts (if accounting:view), tax rate (if gst:view); stock tab with per-warehouse stock, opening stock and movements; edit, activate/deactivate, delete | items:view (edit: items:edit; delete: items:delete; opening stock: items:approve) |
| `/inventory/items/:id/edit` | Edit item | Change the item; type locked once used; tracking rules (§6) | items:edit |
| `/inventory/stock` | Stock & Warehouses | Tiles (items tracking stock, at/below reorder level, transfers in transit, stock value FIFO, active warehouses), stock on hand per warehouse, reorder list, in-transit list, warning when Inventory Asset ≠ stock value; "New transfer order", "New adjustment" | items:view (stock value tile and mismatch warning: reports:view; New buttons: items:create) |
| `/inventory/warehouses` | Warehouses | Create, edit, make primary, activate/deactivate, delete | items:view (create/edit/delete gated per action) |
| `/inventory/adjustments` | Inventory adjustments list | Search (number, reason, reference), filter by status, type (mode), warehouse, date range | items:view |
| `/inventory/adjustments/new` | New adjustment | "Save as draft"; "Save and adjust" | items:create (adjust: items:approve) |
| `/inventory/adjustments/:id` | Adjustment detail | View lines and posted values; "Adjust stock", "Void" (with reason), "Delete" draft | items:view (adjust/void: items:approve; edit: items:edit; delete: items:delete) |
| `/inventory/adjustments/:id/edit` | Edit adjustment | Edit a draft | items:edit |
| `/inventory/transfer-orders` | Transfer orders list | Search (number, reason), filter by status, warehouse, date range | items:view |
| `/inventory/transfer-orders/new` | New transfer order | "Save as draft", "Save and initiate", "Save and transfer now" | items:create (initiate/transfer: items:edit) |
| `/inventory/transfer-orders/:id` | Transfer order detail | "Initiate transfer", "Transfer now", "Receive" (date), "Void" (reason), "Delete" draft | items:view (moves: items:edit; delete: items:delete) |
| `/inventory/transfer-orders/:id/edit` | Edit transfer order | Edit a draft | items:edit |
| `/inventory/reports` | Redirect | Goes to the inventory summary | — |
| `/inventory/reports/inventory-summary` | Inventory summary | Filter by warehouse, search, low stock only, include inactive | items:view |
| `/inventory/reports/valuation` | Inventory valuation | As-of date, warehouse; ledger comparison | reports:view |
| `/inventory/reports/movement-summary` | Stock movement summary | Period and warehouse | reports:view |

The report tabs ([`inventory-report-tabs.tsx`](../../frontend/src/modules/inventory/components/inventory-report-tabs.tsx)) show the valuation and movement tabs only to users with reports:view.

## 4. Workflows

### 4.1 Create an item and turn on stock tracking
1. Open Items → New item. Choose goods or service, enter name, optional SKU, unit and HSN/SAC.
2. Mark it sellable and/or purchasable, with prices and accounts. Empty accounts get the defaults (Sales; Cost of Goods Sold for goods, General Expenses for services).
3. For goods, tick "Track inventory". The inventory account defaults to the system Inventory Asset account. The purchase account must then be an expense (COGS) account.
4. Save. The item is created as `active`; event `inventory.item.created` is written to the outbox.

### 4.2 Opening stock
1. On the item's stock tab, open the opening stock dialog (needs items:approve).
2. Give the as-of date and one line per warehouse (quantity, unit cost).
3. On save, all earlier opening lines of the item are replaced. The movements are inserted, the never-below-zero check and FIFO replay run, and the opening journal is posted on the as-of date: Dr item inventory account / Cr Opening Balance Offset. If later sales were valued from the old opening cost, their stock journals are re-posted.
4. An empty list removes the opening stock. This is refused if the stock was already used (it would go below zero).

### 4.3 Documents move stock (bills, invoices, credit notes, vendor credits)
1. The user may choose a warehouse on the document draft. It is validated as active (`stockService.documentWarehouse`).
2. When the document is approved, its own posting happens first (M03/M04). Then `stockService.documentApproved` records one movement per line with a tracked item and non-zero quantity. If no warehouse was chosen, the primary warehouse is used and written back to the document.
3. Direction and value:
   - Bill: stock in at the line's taxable value. The line's GST is added to the cost when the organisation cannot claim input tax (not GST-registered, or on the composition scheme).
   - Invoice: stock out, valued FIFO.
   - Credit note: stock back in at the cost the goods left at on the linked invoice. Without a linked invoice: the last outbound cost, or else the last inbound cost.
   - Vendor credit: stock out, valued FIFO.
4. The stock journal for the document is posted (§6, rule 9). When the document is voided, `documentVoided` deletes its movements and reverses its stock journal. The void is refused if the stock was already consumed.

```mermaid
sequenceDiagram
  participant U as User
  participant D as Sales or Purchases service
  participant S as stockService
  participant F as FIFO domain
  participant P as postingService
  U->>D: POST approve
  D->>P: post document journal
  D->>S: documentApproved
  S->>S: lock item rows in id order
  S->>S: insert stock_movements
  S->>F: firstShortfall per warehouse
  alt any warehouse below zero on any date
    F-->>S: shortfall
    S-->>U: 422 insufficient_stock, whole transaction rolled back
  else stock sufficient
    S->>F: replayFifo
    F-->>S: value of every movement
    S->>S: store changed values
    S->>P: reverse and re-post stock journals of revalued sources
    S->>P: post this document's stock journal
    S-->>U: 200 approved
  end
```

### 4.4 Inventory adjustment
1. Inventory adjustments → New. Choose mode **quantity** or **value**, warehouse (default primary), account (default Cost of Goods Sold), reason (the form offers Damaged goods, Stolen goods, Stock written off, Stocktaking result, Inventory revaluation, Other; any text up to 200 characters is accepted), reference, description, and lines.
2. "Save as draft" creates a draft (number from the `ADJ-` series unless given). A draft changes no stock and posts nothing.
3. "Adjust stock" (items:approve) validates the draft again, inserts the movements, runs the checks and posts: increase Dr inventory / Cr account (quantity × unit cost); decrease Dr account / Cr inventory (FIFO value); value change Dr/Cr inventory vs account.
4. "Void" (items:approve, reason ≥ 3 characters) removes the movements (refused if stock would go negative) and reverses the posting. Later costs are recalculated.
5. Only drafts can be edited or deleted.

### 4.5 Transfer order
1. Transfer orders → New. Choose the source and destination warehouses (different, both active), the date and lines (tracked items, quantity > 0, each item once).
2. "Initiate transfer": stock leaves the source on the transfer date (status `in_transit`). While in transit, the stock belongs to no warehouse.
3. "Receive" with a received date (default today, India time; not before the transfer date): stock enters the destination (status `transferred`).
4. "Transfer now" does both on the transfer date.
5. "Void" (reason) removes both movements, for `in_transit` or `transferred` transfers. It is refused if a warehouse would go below zero, for example when the goods were already sold at the destination.
6. Nothing is posted to the ledger at any step.

## 5. Forms, fields and validation

All bodies are strict Zod objects (unknown fields are refused with 400). Update bodies take the same fields, all optional, plus a required `version` (optimistic locking, see `backend/src/common/validation/update-body.ts`).

### 5.1 Item — `ItemCreateBody` / `ItemUpdateBody` ([`item.schema.ts`](../../backend/src/modules/inventory/validators/item.schema.ts))

| Field | Type | Required | Rules |
|---|---|---|---|
| itemType | `goods` \| `service` | Yes | Cannot change once the item is used on documents (`item_type_locked`) |
| name | string | Yes | Trimmed, 1–200; unique per organisation, case-insensitive (`items_name_key`) |
| sku | string \| null | No | `^[A-Za-z0-9._/-]{1,50}$`; unique per organisation (`items_sku_key`) |
| unit | string \| null | No | Max 20 (free text; mapped to a GST UQC in M08 returns) |
| hsnSac | string \| null | No | 4, 6 or 8 digits; for services must start with 99 (`sac_invalid`) |
| description | string \| null | No | Max 2000 |
| sellable | boolean | No | Default true; at least one of sellable/purchasable (`item_unusable`) |
| sellingPrice | decimal string \| null | No | ≥ 0, up to 4 decimals; cleared when not sellable |
| salesAccountId | uuid \| null | No | Must be a usable income account; defaults to system Sales |
| purchasable | boolean | No | Default true |
| purchasePrice | decimal string \| null | No | ≥ 0, up to 4 decimals; cleared when not purchasable |
| purchaseAccountId | uuid \| null | No | Expense or asset account; defaults to COGS (goods) / General Expenses (services). For tracked items it must be an expense account (`inventory_purchase_account`) |
| taxRateId | uuid \| null | No | Active tax rate of the organisation |
| trackInventory | boolean | No | Goods only (`inventory_tracking_goods_only`); see §6 rules 3–4 |
| inventoryAccountId | uuid \| null | No | Tracked items: an active `stock` account, or a non-system `other_current_asset` account; default Inventory Asset; locked once the item has movements |
| reorderLevel | quantity string \| null | No | ≥ 0, up to 6 decimals |

Status change: `ItemStatusBody` = `{ version, status: active|inactive }`.

### 5.2 Warehouse — `WarehouseCreateBody` / `WarehouseUpdateBody` ([`stock.schema.ts`](../../backend/src/modules/inventory/validators/stock.schema.ts))

| Field | Type | Required | Rules |
|---|---|---|---|
| name | string | Yes | 1–100; unique per organisation (`warehouses_name_key`) |
| code | string \| null | No | Max 20 |
| addressLine1, addressLine2 | string \| null | No | Max 200 each |
| city | string \| null | No | Max 100 |
| stateCode | string \| null | No | Two-digit GST state code |
| postalCode | string \| null | No | Six digits |
| phone | string \| null | No | `^[+0-9 ()-]{6,20}$` |
| email | string \| null | No | E-mail, max 254 |

`WarehouseStatusBody` = `{ version, status }`; `WarehouseVersionBody` = `{ version }` (make primary).

### 5.3 Opening stock — `OpeningStockBody`

| Field | Type | Required | Rules |
|---|---|---|---|
| asOfDate | ISO date | Yes | Posting date of the opening journal |
| lines[] | array (max 100) | Yes | Empty array removes the opening stock |
| lines[].warehouseId | uuid | Yes | Active warehouse; each warehouse once (`opening_stock_duplicate_warehouse`) |
| lines[].quantity | quantity string | Yes | ≥ 0, up to 6 decimals; zero lines are ignored |
| lines[].unitCost | string | Yes | ≥ 0, up to 6 decimals |

### 5.4 Inventory adjustment — `AdjustmentCreateBody` / `AdjustmentUpdateBody`

| Field | Type | Required | Rules |
|---|---|---|---|
| adjustmentNumber | string | No | `^[A-Za-z0-9/_-]{1,40}$`; empty = next `ADJ-` number; unique (`inventory_adjustments_number_key`) |
| adjustmentDate | ISO date | No | Default today (India time) |
| mode | `quantity` \| `value` | Yes | |
| warehouseId | uuid | No | Active; default primary |
| accountId | uuid | No | Active; not AR, AP, bank, cash, credit card, stock, or a GST/TDS system account (`account_not_allowed`); default Cost of Goods Sold |
| reason | string | Yes | 1–200 (DB CHECK `inventory_adjustments_reason`) |
| reference | string \| null | No | Max 100 |
| description | string \| null | No | Max 2000 |
| lines[] | array 1–200 | Yes | Each item once (`adjustment_duplicate_item`); item must exist, track inventory and be active |
| lines[].itemId | uuid | Yes | |
| lines[].quantityAdjusted | signed quantity | Quantity mode | Non-zero; negative decreases; must be zero/absent in value mode |
| lines[].unitCost | string \| null | No | Increases only; defaults to the item's purchase price, else `unit_cost_required` |
| lines[].valueAdjusted | signed amount (2 decimals) | Value mode | Non-zero; must be zero/absent in quantity mode (`adjustment_mode_mismatch`) |
| lines[].description | string \| null | No | Max 500 |

Void: `StockVoidBody` = `{ version, reason (3–500) }`. Adjust: `StockVersionBody` = `{ version }`.

### 5.5 Transfer order — `TransferCreateBody` / `TransferUpdateBody`

| Field | Type | Required | Rules |
|---|---|---|---|
| transferNumber | string | No | As adjustment numbers; empty = next `TO-` number; unique (`transfer_orders_number_key`) |
| transferDate | ISO date | No | Default today (India time) |
| fromWarehouseId, toWarehouseId | uuid | Yes | Different (`transfer_same_warehouse`, DB CHECK `transfer_orders_warehouses`), both active |
| reason | string \| null | No | Max 500 |
| lines[] | array 1–200 | Yes | Each item once (`transfer_duplicate_item`); tracked, active items |
| lines[].quantity | quantity string | Yes | > 0 (`quantity_required`, DB CHECK) |
| lines[].description | string \| null | No | Max 500 |

Receive: `TransferReceiveBody` = `{ version, receivedDate? }`.

The frontend repeats the main rules before submit (e.g. [`item-form-model.ts`](../../frontend/src/modules/inventory/components/item-form-model.ts): sellable-or-purchasable, SAC starts with 99, only goods track inventory). The server is authoritative.

## 6. Business rules and calculations

1. **Default accounts** — sales: system `sales`; purchase: `cost_of_goods_sold` for goods, `general_expense` for services; inventory: `inventory_asset` (`item.service.ts`).
2. **Services never track inventory** — service validation and DB CHECK `items_services_untracked` (`migrations/20261217074702_business_core`).
3. **Tracking cannot be turned on** for an item already on an approved (not draft, not void) invoice, bill, credit note or vendor credit (`inventory_tracking_after_transactions`). Create a new tracked item instead (`item.repository.ts` `onPostedDocuments`).
4. **Tracking cannot be turned off**, and the inventory account cannot change, once the item has stock movements (`inventory_tracking_in_use`, `inventory_account_locked`).
5. **Delete** an item only when no invoice line, bill line, stock movement, adjustment line or transfer line refers to it (409 "deactivate it instead"). Lines of other documents (estimates, orders, credit notes, challans, recurring profiles, purchase returns) reference items with `ON DELETE RESTRICT`. A delete blocked by them is returned as 409 CONFLICT by `backend/src/common/errors/database-errors.ts`.
6. **One primary warehouse** — the first warehouse created becomes primary. Exactly one active warehouse is primary (DB CHECK `warehouses_primary_active`). Changes to the primary are serialised by a transaction-scoped advisory lock (`warehouse.repository.ts` `lockPrimary`). If no warehouse exists when stock first needs one (or when the warehouse list is first opened), "Primary warehouse" is created from the organisation's address in Settings.
7. **Warehouse deactivation** is refused for the primary (`warehouse_primary`), while it holds stock (`warehouse_has_stock`), or while a transfer to or from it is in transit (`warehouse_in_transit`). **Delete** only if nothing ever referred to it (stock, adjustments, transfers, invoices, bills, credit notes, vendor credits).
8. **Never below zero** — after every change, the item's movements are replayed per warehouse in replay order. The first point where any warehouse would go below zero is refused with `insufficient_stock`, naming the warehouse, date, source document and shortfall (`fifo.ts` `firstShortfall`, `stock.service.ts` `insufficient`).
9. **Stock journals** (`stock.service.ts` class comment, `STOCK_JOURNAL_SOURCE`) — posted by `postingService` with `sourceModule: 'inventory'`:

   | Source | sourceType | Debit | Credit | Amount |
   |---|---|---|---|---|
   | Bill | `stock_bill` | item inventory account | the bill line's account | cost as the bill debited it |
   | Invoice | `stock_invoice` | item purchase (COGS) account | item inventory account | FIFO value |
   | Credit note | `stock_credit_note` | item inventory account | item purchase (COGS) account | cost the goods left at |
   | Vendor credit | `stock_vendor_credit` | the line's account | item inventory account | FIFO value |
   | Opening stock | `stock_opening` | item inventory account | Opening Balance Offset | quantity × unit cost |
   | Adjustment | `inventory_adjustment` | inventory or adjustment account | the other | as §4.4 |
   | Transfer | — | nothing posted | | |

10. **FIFO replay order** (`fifo.ts`): by movement date; within a date, stock received at a known cost and transfers in come first, then value adjustments, then stock going out (sales, vendor credits, decreases, transfers out), then customer returns; then creation order. A purchase can therefore be sold on the same day.
11. **Layers** — each inbound movement creates a layer (quantity, value). Outbound movements take the oldest layers first, splitting a layer pro rata and rounding to paise. Value adjustments are spread over the layers by quantity, or by value if spreading by quantity would take a layer below zero. They are refused with no stock on hand (`stock_not_on_hand`) or if the value would go below zero (`stock_value_below_zero`).
12. **Revaluation** — every source whose stored movement values change is re-planned. Its active stock journal is reversed and a new one is posted on the source's own date, described "(revalued)". This is recorded in the audit log as `stock.revalued` with outbox event `inventory.stock.revalued`. If any revalued source other than the one being changed is dated on or before the lock date, the whole change is refused with `stock_revaluation_locked` before anything is posted.
13. **Concurrency** — `applyChange` locks the affected item rows in id order. Adjustments, transfers and warehouses are locked by row. Updates check `version` (409 CONCURRENT_UPDATE).
14. **Per-warehouse value** on the item stock view and on the valuation report with a warehouse filter is the item's total FIFO value **shared by quantity** (largest remainder, exact to the paisa, `shareValue`). It is not a separate FIFO per warehouse.
15. **Low stock** = item tracks inventory, has a reorder level, and stock on hand (all warehouses, excluding in transit) ≤ reorder level.
16. **In transit** = total quantity (movements other than transfers) − on hand (all movements including transfers).
17. **Untracked items** create no movements, no stock journals and no warehouse assignment (`stock-warehouses.test.ts` "untracked items").

## 7. Statuses and transitions

### Item and warehouse (`RecordStatus`)
`active` ⇄ `inactive` through `POST /items/:id/status` and `POST /warehouses/:id/status`. Inactive items cannot be used on new documents (`item_inactive`). Inactive warehouses cannot receive or send stock (`warehouse_inactive`).

### Inventory adjustment

```mermaid
stateDiagram-v2
  [*] --> draft: create
  draft --> draft: edit
  draft --> [*]: delete
  draft --> adjusted: adjust
  adjusted --> void: void with reason
  void --> [*]
```

| Status | Allowed actions | Refused with |
|---|---|---|
| draft | edit (items:edit), delete (items:delete), adjust (items:approve) | void → 409 INVALID_STATE_TRANSITION ("delete the draft instead") |
| adjusted | void (items:approve) | edit/delete/adjust → 409 INVALID_STATE_TRANSITION |
| void | — | everything → 409 |

DB CHECKs: `inventory_adjustments_adjusted` (non-draft has `adjusted_at`), `inventory_adjustments_void` (void ⇔ `voided_at`).

### Transfer order

```mermaid
stateDiagram-v2
  [*] --> draft: create
  draft --> [*]: delete
  draft --> in_transit: initiate
  draft --> transferred: transfer
  in_transit --> transferred: receive
  in_transit --> void: void
  transferred --> void: void
```

| Status | Allowed actions | Refused with |
|---|---|---|
| draft | edit, delete, initiate, transfer | receive/void → 409 INVALID_STATE_TRANSITION |
| in_transit | receive, void | edit/delete → 409 |
| transferred | void | — |
| void | — | everything → 409 |

DB CHECKs: `transfer_orders_initiated`, `transfer_orders_received` (`received_date ≥ transfer_date`), `transfer_orders_void`.

## 8. Roles and permissions

From [`backend/src/platform/permissions/permissions.ts`](../../backend/src/platform/permissions/permissions.ts). `items` is a transactional resource: admin and accountant get all actions, staff get view/create/edit, viewer gets view. `reports`: admin all, accountant view/export, viewer view, staff none.

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| View items, warehouses, stock, movements, adjustments, transfers, inventory summary | items:view | ✓ | ✓ | ✓ | ✓ |
| Create item, warehouse, draft adjustment, draft transfer | items:create | ✓ | ✓ | ✓ | — |
| Edit item/warehouse/drafts, status, make primary; initiate, transfer, receive, void transfers | items:edit | ✓ | ✓ | ✓ | — |
| Delete item, warehouse, draft adjustment/transfer | items:delete | ✓ | ✓ | — | — |
| Set opening stock; adjust; void adjustment (anything that posts) | items:approve | ✓ | ✓ | — | — |
| Inventory valuation, stock movement summary (money) | reports:view | ✓ | ✓ | — | ✓ |

Staff cannot adjust stock (`stock-warehouses.test.ts`); staff may create and edit items but not delete them (`frontend/e2e/items.spec.ts`). Note that a staff user can void a **transfer order** (items:edit), because transfers post nothing.

## 9. API endpoints

All paths under `/api/v1`, session auth, JSON envelope `{ success, data, meta? }` (lists carry `meta: { page, pageSize, total, totalPages }`, page size max 200). Source: [`item.routes.ts`](../../backend/src/modules/inventory/routes/item.routes.ts), [`stock.routes.ts`](../../backend/src/modules/inventory/routes/stock.routes.ts).

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/items` | items:view | List (query: page, pageSize, status, itemType, sellable, purchasable, trackInventory, search, sort `name`/`-name`/`createdAt`/`-createdAt`) |
| GET | `/items/:id` | items:view | One item |
| POST | `/items` | items:create | Create (201) |
| PUT | `/items/:id` | items:edit | Update (version) |
| POST | `/items/:id/status` | items:edit | Activate/deactivate |
| DELETE | `/items/:id` | items:delete | Delete unused item (204) |
| GET | `/items/:id/stock` | items:view | Stock per warehouse, in transit, value, opening stock |
| GET | `/items/:id/stock-movements` | items:view | Movement history (warehouseId, from, to, page) |
| PUT | `/items/:id/opening-stock` | items:approve | Set/replace/remove opening stock |
| GET | `/warehouses` | items:view | All warehouses, primary first (status, search); creates the primary if none |
| GET | `/warehouses/:id` | items:view | One warehouse |
| POST | `/warehouses` | items:create | Create (first becomes primary) |
| PUT | `/warehouses/:id` | items:edit | Update |
| POST | `/warehouses/:id/primary` | items:edit | Make primary |
| POST | `/warehouses/:id/status` | items:edit | Activate/deactivate |
| DELETE | `/warehouses/:id` | items:delete | Delete never-used warehouse |
| GET | `/inventory-adjustments` | items:view | List (status, mode, warehouseId, itemId, from, to, search, page) |
| GET | `/inventory-adjustments/:id` | items:view | One, with lines and posted values |
| POST | `/inventory-adjustments` | items:create | Create draft |
| PUT | `/inventory-adjustments/:id` | items:edit | Edit draft |
| DELETE | `/inventory-adjustments/:id` | items:delete | Delete draft |
| POST | `/inventory-adjustments/:id/adjust` | items:approve | draft → adjusted |
| POST | `/inventory-adjustments/:id/void` | items:approve | adjusted → void |
| GET | `/transfer-orders` | items:view | List (status, warehouseId from or to, itemId, from, to, search, page) |
| GET | `/transfer-orders/:id` | items:view | One with lines |
| POST | `/transfer-orders` | items:create | Create draft |
| PUT | `/transfer-orders/:id` | items:edit | Edit draft |
| DELETE | `/transfer-orders/:id` | items:delete | Delete draft |
| POST | `/transfer-orders/:id/initiate` | items:edit | draft → in_transit |
| POST | `/transfer-orders/:id/transfer` | items:edit | draft → transferred |
| POST | `/transfer-orders/:id/receive` | items:edit | in_transit → transferred |
| POST | `/transfer-orders/:id/void` | items:edit | in_transit/transferred → void |
| GET | `/inventory/reports/inventory-summary` | items:view | Quantities (warehouseId, search, lowStock=true, includeInactive=true) |
| GET | `/inventory/reports/valuation` | reports:view | FIFO valuation as of a date (asOf, warehouseId) |
| GET | `/inventory/reports/movement-summary` | reports:view | Movement summary (from, to required; warehouseId) |

**Request/response shapes (main endpoints)**

- `POST /items` body: see §5.1. Response `Item` (`dto/item.dto.ts`): `id, itemType, name, sku, unit, hsnSac, description, sellable, sellingPrice, salesAccountId, purchasable, purchasePrice, purchaseAccountId, taxRateId, trackInventory, inventoryAccountId, reorderLevel, status, version, createdAt, updatedAt, stockOnHand` (`stockOnHand` is null for untracked items and excludes stock in transit).
- `GET /items/:id/stock` → `ItemStock`: `itemId, itemName, unit, trackInventory, reorderLevel, warehouses[{warehouseId, warehouseName, isPrimary, status, quantity, value}], inTransit, inTransitValue, stockOnHand, totalQuantity, totalValue, averageCost, lowStock, opening{asOfDate, lines[{warehouseId, warehouseName, quantity, unitCost, value}]} | null`.
- `POST /inventory-adjustments` body: §5.4, e.g.
  ```json
  { "mode": "quantity", "reason": "Damaged goods", "lines": [ { "itemId": "…", "quantityAdjusted": "-2" } ] }
  ```
  Response `InventoryAdjustment`: header fields, `warehouse`, `account {id, name, code}`, status timestamps, and `lines[]` with item and the posted value of each line.
- `POST /transfer-orders` body: §5.5. Response `TransferOrder`: header, `fromWarehouse`, `toWarehouse`, `status`, `receivedDate`, `lines[{id, lineNumber, item{id,name,sku,unit}, quantity, description}]`.
- Reports: `InventorySummary { warehouses[], rows[{itemId, name, sku, unit, status, reorderLevel, byWarehouse[], stockOnHand, inTransit, lowStock}], totals{items, lowStock} }`; `InventoryValuation { asOf, warehouseId, rows[{…, quantity, value, averageCost}], totalValue, ledger{accounts[], balance, difference, matches} | null }`; `StockMovementSummary { from, to, openingDate, warehouseId, rows[…], totals | null }`.

Money values are decimal strings with 2 decimals; quantities are decimal strings without trailing zeros.

## 10. Data model

Schemas: [`inventory.prisma`](../../backend/prisma/tenant/schema/inventory.prisma), [`stock.prisma`](../../backend/prisma/tenant/schema/stock.prisma). Every table carries `organisation_id` (tenant isolation). Ids are UUID v7.

| Table | Key columns | Notes |
|---|---|---|
| `items` | item_type, name/name_key, sku, unit, hsn_sac, sellable, selling_price NUMERIC(20,4), sales_account_id, purchasable, purchase_price, purchase_account_id, tax_rate_id, track_inventory, inventory_account_id, reorder_level NUMERIC(18,6), status, version | Unique (org, name_key), (org, sku). CHECKs `items_name_key`, `items_prices` (≥ 0), `items_reorder_level` (≥ 0), `items_services_untracked` |
| `warehouses` | name/name_key, code, address, state_code CHAR(2), postal_code, phone, email, is_primary, status, version | Unique (org, name_key). CHECKs `warehouses_name`, `warehouses_state_code`, `warehouses_primary_active` |
| `stock_movements` | item_id, warehouse_id, movement_date DATE, source_type, source_id, source_line_id, source_number, quantity NUMERIC(18,6), unit_cost NUMERIC(20,6), value NUMERIC(20,4), created_at | Append-only ledger; indexes by item/date, warehouse/item, source. CHECKs `stock_movements_unit_cost` (≥ 0), `stock_movements_direction` (in ⇒ value ≥ 0, out ⇒ value ≤ 0, zero quantity only for adjustments), `stock_movements_transfer_value` (transfers value 0) |
| `inventory_adjustments` | adjustment_number, adjustment_date, mode, warehouse_id, account_id, reason, reference, description, status, adjusted_at, voided_at, void_reason, version | Unique (org, number). CHECKs listed in §7 |
| `inventory_adjustment_lines` | adjustment_id, line_number, item_id, quantity_adjusted, unit_cost, value_adjusted, description | Cascade delete with header; CHECK `unit_cost ≥ 0` |
| `transfer_orders` | transfer_number, transfer_date, from/to_warehouse_id, reason, status, received_date, initiated_at, received_at, voided_at, void_reason, version | Unique (org, number). CHECKs in §7 |
| `transfer_order_lines` | transfer_order_id, line_number, item_id, quantity, description | CHECK quantity > 0 |

`source_type` enum: `opening` (source_id = the item), `bill`, `invoice`, `credit_note`, `vendor_credit`, `adjustment`, `transfer_out`, `transfer_in`. Invoices, bills, credit notes and vendor credits each have a nullable `warehouse_id`.

```mermaid
erDiagram
  ITEMS ||--o{ STOCK_MOVEMENTS : has
  WAREHOUSES ||--o{ STOCK_MOVEMENTS : holds
  ITEMS }o--o| TAX_RATES : "default tax"
  ITEMS }o--o| ACCOUNTS : "sales, purchase, inventory accounts"
  INVENTORY_ADJUSTMENTS ||--|{ INVENTORY_ADJUSTMENT_LINES : contains
  INVENTORY_ADJUSTMENT_LINES }o--|| ITEMS : adjusts
  INVENTORY_ADJUSTMENTS }o--|| WAREHOUSES : in
  INVENTORY_ADJUSTMENTS }o--|| ACCOUNTS : "counter account"
  TRANSFER_ORDERS ||--|{ TRANSFER_ORDER_LINES : contains
  TRANSFER_ORDER_LINES }o--|| ITEMS : moves
  TRANSFER_ORDERS }o--|| WAREHOUSES : from
  TRANSFER_ORDERS }o--|| WAREHOUSES : to
  INVOICES }o--o| WAREHOUSES : "ships from"
  BILLS }o--o| WAREHOUSES : "receives into"
```

## 11. Dependencies on other modules

**Uses (through other modules' `index.ts`):**
- Accounting (M05): `accountService` (system accounts `sales`, `cost_of_goods_sold`, `general_expense`, `inventory_asset`, `opening_balance_offset`; account validation), `postingService` (post, reverse, `activePostingFor`), `ledgerService.accountBalances` (valuation report). See [M05-accounting.md](M05-accounting.md).
- GST (M08): `taxRateService.resolveForDocument` for an item's default tax rate. See [M08-gst.md](M08-gst.md).
- Settings (M16): organisation address (default warehouse), GST registration and composition flag (bill stock cost), lock date, numbering series `inventory_adjustment` and `transfer_order`. See [M16-settings.md](M16-settings.md).
- Security (M14): `auditService` for every create/update/transition. See [M14-security-users.md](M14-security-users.md).
- Shared: `recordLifecycle.deleted` on deletes.

**Used by:**
- Sales (M03): `invoice.service.ts`, `credit-note.service.ts` call `stockService.documentWarehouse/documentApproved/documentVoided`; `shared/document-lines.ts` calls `itemService.resolveForDocument`. See [M03-sales.md](M03-sales.md).
- Purchases (M04): `bill.service.ts`, `vendor-credit.service.ts` (same calls). See [M04-purchases.md](M04-purchases.md).
- Exported: `itemService`, `stockService`, `warehouseService`, `STOCK_JOURNAL_SOURCE`.

**Events emitted** (outbox, [`item.events.ts`](../../backend/src/modules/inventory/events/item.events.ts), [`stock.events.ts`](../../backend/src/modules/inventory/events/stock.events.ts)): `inventory.item.created`, `inventory.item.updated`, `inventory.warehouse.created`, `inventory.warehouse.updated`, `inventory.warehouse.deleted`, `inventory.opening_stock.set`, `inventory.stock.revalued`, `inventory.adjustment.adjusted`, `inventory.adjustment.voided`, `inventory.transfer_order.initiated`, `inventory.transfer_order.received`, `inventory.transfer_order.voided`. Creating, editing or deleting an adjustment or transfer draft is audited but emits no event.

## 12. Notifications, jobs and integrations

- Events are written to the transactional outbox in the same database transaction. The BullMQ worker (`backend/src/worker.ts`, `events/outbox/outbox-dispatcher.ts`) delivers them to the in-process event bus. No subscriber for inventory events was found in `backend/src` (grep for `inventory.` event types outside the module).
- No scheduled jobs for inventory. No low-stock e-mail or notification: low stock is shown only on the Stock & Warehouses page and in the inventory summary.
- No external integrations (no barcode scanners, marketplaces or e-commerce sync).

## 13. Errors and edge cases

| HTTP | Code (`details.rule`) | When |
|---|---|---|
| 400 | VALIDATION_FAILED | Zod validation (formats, unknown fields) |
| 404 | RESOURCE_NOT_FOUND | Item, warehouse, adjustment, transfer not in this organisation (other organisations always get 404) |
| 409 | DUPLICATE_RECORD | Duplicate item name/SKU, warehouse name, adjustment/transfer number |
| 409 | CONFLICT | Delete of a used item or warehouse; FK-restricted delete |
| 409 | CONCURRENT_UPDATE | Stale `version` |
| 409 | INVALID_STATE_TRANSITION | Wrong status for edit/delete/adjust/initiate/receive/void |
| 422 | item_type_locked, item_unusable, sac_invalid, inventory_tracking_goods_only, inventory_tracking_after_transactions, inventory_tracking_in_use, inventory_purchase_account, inventory_account_not_allowed, inventory_account_locked, account_unknown, account_inactive | Item rules |
| 422 | item_unknown, item_inactive, item_not_sellable, item_not_purchasable, item_not_tracked | Items on documents, adjustments, transfers, opening stock |
| 422 | warehouse_unknown, warehouse_inactive, warehouse_primary, warehouse_has_stock, warehouse_in_transit | Warehouse rules |
| 422 | opening_stock_duplicate_warehouse | Opening stock |
| 422 | adjustment_duplicate_item, adjustment_mode_mismatch, adjustment_line_empty, unit_cost_required, account_not_allowed | Adjustments |
| 422 | transfer_same_warehouse, transfer_duplicate_item, quantity_required, received_before_transfer | Transfers |
| 422 | insufficient_stock | Any change that would take a warehouse below zero on any date (details: itemId, itemName, warehouseId, warehouseName, date, shortBy, sourceType, sourceNumber) |
| 422 | stock_not_on_hand, stock_value_below_zero | Value adjustments |
| 422 | stock_revaluation_locked | A change would revalue a document dated in the locked period |
| 422 | period_locked | The changed record's own date is locked (posting service) |
| 422 | invalid_period | Movement summary `to` before `from` |

Edge cases covered by code: a backdated bill revalues later invoices; voiding a bill whose stock was sold is refused and leaves everything unchanged; a transfer whose goods were sold at the destination cannot be voided; a credit note dated the same day as its invoice comes back at that invoice's cost (replay phase order).

## 14. Search, filters, exports and reports

- Items: search by name (contains), SKU (prefix) or HSN/SAC (prefix). Filters: status, type, sellable, purchasable, trackInventory. Sort by name or created date.
- Warehouses: search name (contains), code (prefix), city (contains); filter status.
- Adjustments: search number, reference, reason; filters status, mode, warehouse, item, date range; newest first.
- Transfers: search number, reason; filters status, warehouse (from or to), item, date range; newest first.
- Item movements: warehouse and date range; newest first.
- Reports: inventory summary (quantities only), valuation as of a date with ledger comparison (only without a warehouse filter), movement summary for a period. With a warehouse filter, the movement summary includes transfers and shows quantities only (money columns null). Without a filter, transfers are excluded and values are shown.
- Exports: none for inventory data (no CSV/PDF endpoint).

## 15. Tests

- Backend unit: [`backend/tests/unit/stock-fifo.test.ts`](../../backend/tests/unit/stock-fifo.test.ts) — FIFO layers, backdating, same-day ordering, value spreading, refusal cases, customer returns, transfers ignored, paise exactness, per-warehouse negative check.
- Backend integration: [`backend/tests/integration/master-data.test.ts`](../../backend/tests/integration/master-data.test.ts) — items (SAC rule, services cannot track).
- Backend cross-module: [`backend/tests/cross-module/stock-warehouses.test.ts`](../../backend/tests/cross-module/stock-warehouses.test.ts) — warehouses, tracked items, opening stock, documents at FIFO cost, adjustments, transfers, ledger = valuation, untracked items, lock date, organisation isolation. Items are also used throughout `order-to-cash`, `procure-to-pay` and other cross-module tests.
- Frontend e2e: [`frontend/e2e/items.spec.ts`](../../frontend/e2e/items.spec.ts) (item CRUD, delete guard, viewer and staff permissions), [`frontend/e2e/inventory-stock.spec.ts`](../../frontend/e2e/inventory-stock.spec.ts) (stock moves only through approved adjustments and transfers, never below zero).

## 16. Known limitations and gaps

1. **Purchase returns, delivery challans, sales orders and purchase orders do not move stock.** Only bills, invoices, credit notes, vendor credits, opening stock, adjustments and transfers do.
2. **Costing is FIFO only**; there is no weighted-average option. `backend/docs/decisions/DECISION_LOG.md` D-16/B-07 still describe stock tracking as refused pending this decision. The code now implements FIFO, so the owner decision should be recorded.
3. Valuation per warehouse is a quantity share of the item's overall FIFO value, not a per-warehouse FIFO.
4. No item categories/groups, variants, composite items, batches, serial numbers, expiry dates, bin locations, barcodes or price lists.
5. No CSV/PDF export of inventory reports and no low-stock notifications.
6. Units are free text (max 20). They are mapped to GST UQC codes only when GST returns are prepared (M08).
7. The item delete pre-check only looks at invoice and bill lines and stock records. Other references are caught by database foreign keys and returned as a generic 409 message.
8. Transfer voids need only items:edit (staff can void a transfer), while adjustment voids need items:approve. This is deliberate in `stock.routes.ts` (transfers post nothing), but it is worth confirming with the owner.
