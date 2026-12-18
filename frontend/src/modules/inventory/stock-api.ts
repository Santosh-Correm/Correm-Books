import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import type { components, paths } from '@/api/schema';

/** Stock & warehouses (Module 7): FIFO-valued stock per item across warehouses, from the backend only. */
export type Warehouse = components['schemas']['Warehouse'];
export type ItemStock = components['schemas']['ItemStock'];
export type StockMovement = components['schemas']['StockMovement'];
export type Adjustment = components['schemas']['InventoryAdjustment'];
export type AdjustmentSummary = components['schemas']['InventoryAdjustmentSummary'];
export type TransferOrder = components['schemas']['TransferOrder'];
export type TransferOrderSummary = components['schemas']['TransferOrderSummary'];
export type InventorySummary = components['schemas']['InventorySummary'];
export type InventoryValuation = components['schemas']['InventoryValuation'];
export type StockMovementSummary = components['schemas']['StockMovementSummary'];

type Body<P extends keyof paths, M extends 'post' | 'put'> = paths[P][M] extends { requestBody?: { content: { 'application/json': infer B } } } ? B : never;
type Query<P extends keyof paths> = paths[P] extends { get: { parameters: { query?: infer Q } } } ? NonNullable<Q> : never;

export type WarehouseCreateBody = Body<'/api/v1/warehouses', 'post'>;
export type WarehouseUpdateBody = Body<'/api/v1/warehouses/{id}', 'put'>;
export type OpeningStockBody = Body<'/api/v1/items/{id}/opening-stock', 'put'>;
export type MovementQuery = Query<'/api/v1/items/{id}/stock-movements'>;
export type AdjustmentCreateBody = Body<'/api/v1/inventory-adjustments', 'post'>;
export type AdjustmentUpdateBody = Body<'/api/v1/inventory-adjustments/{id}', 'put'>;
export type AdjustmentListQuery = Query<'/api/v1/inventory-adjustments'>;
export type TransferCreateBody = Body<'/api/v1/transfer-orders', 'post'>;
export type TransferUpdateBody = Body<'/api/v1/transfer-orders/{id}', 'put'>;
export type TransferListQuery = Query<'/api/v1/transfer-orders'>;
export type InventorySummaryQuery = Query<'/api/v1/inventory/reports/inventory-summary'>;
export type ValuationQuery = Query<'/api/v1/inventory/reports/valuation'>;
export type MovementSummaryQuery = Query<'/api/v1/inventory/reports/movement-summary'>;

export const stockKeys = {
  all: ['stock'] as const,
  warehouses: ['stock', 'warehouses'] as const,
  warehouse: (id: string) => ['stock', 'warehouses', id] as const,
  item: (id: string) => ['stock', 'item', id] as const,
  movements: (id: string, q: MovementQuery) => ['stock', 'item', id, 'movements', q] as const,
  adjustments: ['stock', 'adjustments'] as const,
  adjustmentList: (q: AdjustmentListQuery) => ['stock', 'adjustments', 'list', q] as const,
  adjustment: (id: string) => ['stock', 'adjustments', id] as const,
  transfers: ['stock', 'transfers'] as const,
  transferList: (q: TransferListQuery) => ['stock', 'transfers', 'list', q] as const,
  transfer: (id: string) => ['stock', 'transfers', id] as const,
  report: (name: string, q: unknown) => ['stock', 'report', name, q] as const,
};

const path = (id: string) => ({ path: { id } });

export const warehouseApi = {
  list: (query: { status?: 'active' | 'inactive'; search?: string }, signal: AbortSignal) => unwrap(api.GET('/api/v1/warehouses', { params: { query }, signal })),
  get: (id: string, signal: AbortSignal) => unwrap(api.GET('/api/v1/warehouses/{id}', { params: path(id), signal })),
  create: (body: WarehouseCreateBody) => unwrap(api.POST('/api/v1/warehouses', { body })),
  update: (id: string, body: WarehouseUpdateBody) => unwrap(api.PUT('/api/v1/warehouses/{id}', { params: path(id), body })),
  makePrimary: (id: string, version: number) => unwrap(api.POST('/api/v1/warehouses/{id}/primary', { params: path(id), body: { version } })),
  setStatus: (id: string, version: number, status: 'active' | 'inactive') => unwrap(api.POST('/api/v1/warehouses/{id}/status', { params: path(id), body: { version, status } })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/warehouses/{id}', { params: path(id) })),
};

export const stockApi = {
  item: (id: string, signal: AbortSignal) => unwrap(api.GET('/api/v1/items/{id}/stock', { params: path(id), signal })),
  movements: (id: string, query: MovementQuery, signal: AbortSignal) => unwrapPage(api.GET('/api/v1/items/{id}/stock-movements', { params: { path: { id }, query }, signal })),
  setOpening: (id: string, body: OpeningStockBody) => unwrap(api.PUT('/api/v1/items/{id}/opening-stock', { params: path(id), body })),
};

export const adjustmentApi = {
  list: (query: AdjustmentListQuery, signal: AbortSignal) => unwrapPage(api.GET('/api/v1/inventory-adjustments', { params: { query }, signal })),
  get: (id: string, signal: AbortSignal) => unwrap(api.GET('/api/v1/inventory-adjustments/{id}', { params: path(id), signal })),
  create: (body: AdjustmentCreateBody) => unwrap(api.POST('/api/v1/inventory-adjustments', { body })),
  update: (id: string, body: AdjustmentUpdateBody) => unwrap(api.PUT('/api/v1/inventory-adjustments/{id}', { params: path(id), body })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/inventory-adjustments/{id}', { params: path(id) })),
  adjust: (id: string, version: number) => unwrap(api.POST('/api/v1/inventory-adjustments/{id}/adjust', { params: path(id), body: { version } })),
  void: (id: string, version: number, reason: string) => unwrap(api.POST('/api/v1/inventory-adjustments/{id}/void', { params: path(id), body: { version, reason } })),
};

export const transferApi = {
  list: (query: TransferListQuery, signal: AbortSignal) => unwrapPage(api.GET('/api/v1/transfer-orders', { params: { query }, signal })),
  get: (id: string, signal: AbortSignal) => unwrap(api.GET('/api/v1/transfer-orders/{id}', { params: path(id), signal })),
  create: (body: TransferCreateBody) => unwrap(api.POST('/api/v1/transfer-orders', { body })),
  update: (id: string, body: TransferUpdateBody) => unwrap(api.PUT('/api/v1/transfer-orders/{id}', { params: path(id), body })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/transfer-orders/{id}', { params: path(id) })),
  initiate: (id: string, version: number) => unwrap(api.POST('/api/v1/transfer-orders/{id}/initiate', { params: path(id), body: { version } })),
  transfer: (id: string, version: number) => unwrap(api.POST('/api/v1/transfer-orders/{id}/transfer', { params: path(id), body: { version } })),
  receive: (id: string, version: number, receivedDate: string) => unwrap(api.POST('/api/v1/transfer-orders/{id}/receive', { params: path(id), body: { version, receivedDate } })),
  void: (id: string, version: number, reason: string) => unwrap(api.POST('/api/v1/transfer-orders/{id}/void', { params: path(id), body: { version, reason } })),
};

export const inventoryReportApi = {
  summary: (query: InventorySummaryQuery, signal: AbortSignal) => unwrap(api.GET('/api/v1/inventory/reports/inventory-summary', { params: { query }, signal })),
  valuation: (query: ValuationQuery, signal: AbortSignal) => unwrap(api.GET('/api/v1/inventory/reports/valuation', { params: { query }, signal })),
  movementSummary: (query: MovementSummaryQuery, signal: AbortSignal) => unwrap(api.GET('/api/v1/inventory/reports/movement-summary', { params: { query }, signal })),
};

export const ADJUSTMENT_STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'adjusted', label: 'Adjusted' },
  { value: 'void', label: 'Void' },
] as const;

export const TRANSFER_STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'in_transit', label: 'In transit' },
  { value: 'transferred', label: 'Transferred' },
  { value: 'void', label: 'Void' },
] as const;

/** Reasons offered on the adjustment form (free text is accepted too, as in Zoho). */
export const ADJUSTMENT_REASONS = ['Stock count', 'Damaged goods', 'Stolen goods', 'Stock written off', 'Expired goods', 'Inventory revaluation', 'Opening correction'] as const;

/** Where a stock movement came from → label and page. */
const MOVEMENT_SOURCES: Record<StockMovement['sourceType'], { label: string; path: (id: string) => string }> = {
  opening: { label: 'Opening stock', path: (id) => `/inventory/items/${id}` },
  bill: { label: 'Bill', path: (id) => `/purchases/bills/${id}` },
  invoice: { label: 'Invoice', path: (id) => `/sales/invoices/${id}` },
  credit_note: { label: 'Credit note', path: (id) => `/sales/credit-notes/${id}` },
  vendor_credit: { label: 'Vendor credit', path: (id) => `/purchases/vendor-credits/${id}` },
  adjustment: { label: 'Inventory adjustment', path: (id) => `/inventory/adjustments/${id}` },
  transfer_out: { label: 'Transfer out', path: (id) => `/inventory/transfer-orders/${id}` },
  transfer_in: { label: 'Transfer in', path: (id) => `/inventory/transfer-orders/${id}` },
};

export const movementSourceLabel = (t: StockMovement['sourceType']) => MOVEMENT_SOURCES[t].label;
export const movementSourcePath = (t: StockMovement['sourceType'], id: string) => MOVEMENT_SOURCES[t].path(id);

/** Permission area of a movement's source page (a user without it sees the number without a link). */
export const movementSourceResource = (t: StockMovement['sourceType']): 'sales' | 'purchases' | 'items' =>
  t === 'invoice' || t === 'credit_note' ? 'sales' : t === 'bill' || t === 'vendor_credit' ? 'purchases' : 'items';
