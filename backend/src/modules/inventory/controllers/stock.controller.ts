import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import {
  toAdjustmentDto,
  toAdjustmentSummaryDto,
  toStockMovementDto,
  toTransferOrderDto,
  toTransferOrderSummaryDto,
  toWarehouseDto,
} from '../dto/stock.dto.js';
import type { AdjustmentService } from '../services/adjustment.service.js';
import type { StockReportService } from '../services/stock-report.service.js';
import type { StockService } from '../services/stock.service.js';
import type { TransferOrderService } from '../services/transfer-order.service.js';
import type { WarehouseService } from '../services/warehouse.service.js';
import type {
  AdjustmentCreateInput,
  AdjustmentListQuery,
  AdjustmentUpdateInput,
  InventorySummaryQuery,
  MovementListQuery,
  MovementSummaryQuery,
  OpeningStockInput,
  StockVoidBody,
  TransferCreateInput,
  TransferListQuery,
  TransferReceiveBody,
  TransferUpdateInput,
  ValuationQuery,
  WarehouseCreateInput,
  WarehouseListQuery,
  WarehouseStatusBody,
  WarehouseUpdateInput,
} from '../validators/stock.schema.js';

const date = (v: string | undefined) => (v ? toDbDate(v) : undefined);

/** HTTP layer of Module 7 stock: warehouses, item stock, adjustments, transfer orders and inventory reports. */
export class StockController {
  constructor(
    private readonly warehouses: WarehouseService,
    private readonly stock: StockService,
    private readonly adjustments: AdjustmentService,
    private readonly transfers: TransferOrderService,
    private readonly reports: StockReportService,
  ) {}

  // ---- warehouses ----
  async listWarehouses(req: Request, q: z.output<typeof WarehouseListQuery>): Promise<EndpointResult> {
    return { data: (await this.warehouses.list(contextOf(req), q)).map(toWarehouseDto) };
  }
  async getWarehouse(req: Request, id: string): Promise<EndpointResult> {
    return { data: toWarehouseDto(await this.warehouses.get(contextOf(req), id)) };
  }
  async createWarehouse(req: Request, body: WarehouseCreateInput): Promise<EndpointResult> {
    return { data: toWarehouseDto(await this.warehouses.create(contextOf(req), body)) };
  }
  async updateWarehouse(req: Request, id: string, body: WarehouseUpdateInput): Promise<EndpointResult> {
    return { data: toWarehouseDto(await this.warehouses.update(contextOf(req), id, body)) };
  }
  async makePrimary(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toWarehouseDto(await this.warehouses.makePrimary(contextOf(req), id, version)) };
  }
  async setWarehouseStatus(req: Request, id: string, body: z.output<typeof WarehouseStatusBody>): Promise<EndpointResult> {
    return { data: toWarehouseDto(await this.warehouses.setStatus(contextOf(req), id, body.version, body.status)) };
  }
  async deleteWarehouse(req: Request, id: string): Promise<EndpointResult> {
    await this.warehouses.delete(contextOf(req), id);
    return undefined;
  }

  // ---- item stock ----
  async itemStock(req: Request, id: string): Promise<EndpointResult> {
    return { data: await this.stock.itemStock(contextOf(req), id) };
  }
  async itemMovements(req: Request, id: string, q: z.output<typeof MovementListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.stock.itemMovements(contextOf(req), id, q, q);
    return { data: rows.map(toStockMovementDto), meta: pageMeta(q, total) };
  }
  async setOpeningStock(req: Request, id: string, body: OpeningStockInput): Promise<EndpointResult> {
    return { data: await this.stock.setOpeningStock(contextOf(req), id, body) };
  }

  // ---- adjustments ----
  async listAdjustments(req: Request, q: z.output<typeof AdjustmentListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.adjustments.list(contextOf(req), { status: q.status, mode: q.mode, warehouseId: q.warehouseId, itemId: q.itemId, from: date(q.from), to: date(q.to), search: q.search }, q);
    return { data: rows.map(toAdjustmentSummaryDto), meta: pageMeta(q, total) };
  }
  async getAdjustment(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const adj = await this.adjustments.get(ctx, id);
    return { data: toAdjustmentDto(adj, await this.adjustments.postedValues(ctx, id)) };
  }
  async createAdjustment(req: Request, body: AdjustmentCreateInput): Promise<EndpointResult> {
    return { data: toAdjustmentDto(await this.adjustments.create(contextOf(req), body), new Map()) };
  }
  async updateAdjustment(req: Request, id: string, body: AdjustmentUpdateInput): Promise<EndpointResult> {
    return { data: toAdjustmentDto(await this.adjustments.update(contextOf(req), id, body), new Map()) };
  }
  async deleteAdjustment(req: Request, id: string): Promise<EndpointResult> {
    await this.adjustments.delete(contextOf(req), id);
    return undefined;
  }
  async adjust(req: Request, id: string, version: number): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const adj = await this.adjustments.adjust(ctx, id, version);
    return { data: toAdjustmentDto(adj, await this.adjustments.postedValues(ctx, id)) };
  }
  async voidAdjustment(req: Request, id: string, body: z.output<typeof StockVoidBody>): Promise<EndpointResult> {
    return { data: toAdjustmentDto(await this.adjustments.void(contextOf(req), id, body), new Map()) };
  }

  // ---- transfer orders ----
  async listTransfers(req: Request, q: z.output<typeof TransferListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.transfers.list(contextOf(req), { status: q.status, warehouseId: q.warehouseId, itemId: q.itemId, from: date(q.from), to: date(q.to), search: q.search }, q);
    return { data: rows.map(toTransferOrderSummaryDto), meta: pageMeta(q, total) };
  }
  async getTransfer(req: Request, id: string): Promise<EndpointResult> {
    return { data: toTransferOrderDto(await this.transfers.get(contextOf(req), id)) };
  }
  async createTransfer(req: Request, body: TransferCreateInput): Promise<EndpointResult> {
    return { data: toTransferOrderDto(await this.transfers.create(contextOf(req), body)) };
  }
  async updateTransfer(req: Request, id: string, body: TransferUpdateInput): Promise<EndpointResult> {
    return { data: toTransferOrderDto(await this.transfers.update(contextOf(req), id, body)) };
  }
  async deleteTransfer(req: Request, id: string): Promise<EndpointResult> {
    await this.transfers.delete(contextOf(req), id);
    return undefined;
  }
  async transferStep(req: Request, id: string, step: 'initiate' | 'transfer', version: number): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return { data: toTransferOrderDto(step === 'initiate' ? await this.transfers.initiate(ctx, id, version) : await this.transfers.transfer(ctx, id, version)) };
  }
  async receiveTransfer(req: Request, id: string, body: z.output<typeof TransferReceiveBody>): Promise<EndpointResult> {
    return { data: toTransferOrderDto(await this.transfers.receive(contextOf(req), id, body)) };
  }
  async voidTransfer(req: Request, id: string, body: z.output<typeof StockVoidBody>): Promise<EndpointResult> {
    return { data: toTransferOrderDto(await this.transfers.void(contextOf(req), id, body)) };
  }

  // ---- reports ----
  async inventorySummary(req: Request, q: z.output<typeof InventorySummaryQuery>): Promise<EndpointResult> {
    return { data: await this.reports.inventorySummary(contextOf(req), { warehouseId: q.warehouseId, search: q.search, lowStock: q.lowStock === 'true', includeInactive: q.includeInactive === 'true' }) };
  }
  async valuation(req: Request, q: z.output<typeof ValuationQuery>): Promise<EndpointResult> {
    return { data: await this.reports.valuation(contextOf(req), q) };
  }
  async movementSummary(req: Request, q: z.output<typeof MovementSummaryQuery>): Promise<EndpointResult> {
    return { data: await this.reports.movementSummary(contextOf(req), q) };
  }
}
