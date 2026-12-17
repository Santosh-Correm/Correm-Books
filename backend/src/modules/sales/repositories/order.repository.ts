import type { TenantDb } from '../../../database/prisma-client.js';
import type { Estimate, EstimateLine, EstimateStatus, Prisma, SalesOrder, SalesOrderLine, SalesOrderStatus } from '../../../generated/tenant/client.js';

const PARTY = { select: { id: true, displayName: true } };
const LINKED_DOCS = { where: { status: { not: 'void' as const } }, select: { id: true, invoiceNumber: true, status: true }, orderBy: { createdAt: 'asc' as const } };

export type EstimateFull = Estimate & {
  lines: EstimateLine[];
  customer: { id: string; displayName: string };
  invoices: { id: string; invoiceNumber: string; status: string }[];
  salesOrders: { id: string; salesOrderNumber: string; status: string }[];
};

export type SalesOrderFull = SalesOrder & {
  lines: SalesOrderLine[];
  customer: { id: string; displayName: string };
  estimate: { id: string; estimateNumber: string } | null;
  invoices: { id: string; invoiceNumber: string; status: string }[];
};

export interface OrderFilter<S> {
  status?: S | undefined;
  customerId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

const ESTIMATE_FULL = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  customer: PARTY,
  invoices: LINKED_DOCS,
  salesOrders: { where: { status: { not: 'void' as const } }, select: { id: true, salesOrderNumber: true, status: true }, orderBy: { createdAt: 'asc' as const } },
};

const SALES_ORDER_FULL = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  customer: PARTY,
  estimate: { select: { id: true, estimateNumber: true } },
  invoices: LINKED_DOCS,
};

type LineRow = Omit<Prisma.EstimateLineCreateManyInput, 'estimateId'>;
type SoLineRow = Omit<Prisma.SalesOrderLineCreateManyInput, 'salesOrderId'>;

export class EstimateRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<EstimateFull | null> {
    return db.estimate.findFirst({ where: { id, organisationId }, include: ESTIMATE_FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    return (await db.$queryRaw<{ id: string }[]>`SELECT id FROM estimates WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`).length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: OrderFilter<EstimateStatus>, skip: number, take: number) {
    const where: Prisma.EstimateWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.from || f.to ? { estimateDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search ? { OR: [{ estimateNumber: { contains: f.search, mode: 'insensitive' } }, { reference: { contains: f.search, mode: 'insensitive' } }] } : {}),
    };
    const rows = await db.estimate.findMany({ where, include: { customer: PARTY }, orderBy: [{ estimateDate: 'desc' }, { id: 'desc' }], skip, take });
    return { rows, total: await db.estimate.count({ where }) };
  }

  create(db: TenantDb, data: Omit<Prisma.EstimateUncheckedCreateInput, 'lines'>, lines: LineRow[]): Promise<EstimateFull> {
    return db.estimate.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: ESTIMATE_FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.EstimateUncheckedUpdateManyInput): Promise<number> {
    return (await db.estimate.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, estimateId: string, lines: LineRow[]): Promise<void> {
    await db.estimateLine.deleteMany({ where: { organisationId, estimateId } });
    await db.estimateLine.createMany({ data: lines.map((l) => ({ ...l, estimateId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.estimate.deleteMany({ where: { id, organisationId, status: { not: 'converted' } } })).count;
  }
}

export class SalesOrderRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<SalesOrderFull | null> {
    return db.salesOrder.findFirst({ where: { id, organisationId }, include: SALES_ORDER_FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    return (await db.$queryRaw<{ id: string }[]>`SELECT id FROM sales_orders WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`).length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: OrderFilter<SalesOrderStatus>, skip: number, take: number) {
    const where: Prisma.SalesOrderWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.from || f.to ? { orderDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search ? { OR: [{ salesOrderNumber: { contains: f.search, mode: 'insensitive' } }, { reference: { contains: f.search, mode: 'insensitive' } }] } : {}),
    };
    const rows = await db.salesOrder.findMany({ where, include: { customer: PARTY }, orderBy: [{ orderDate: 'desc' }, { id: 'desc' }], skip, take });
    return { rows, total: await db.salesOrder.count({ where }) };
  }

  create(db: TenantDb, data: Omit<Prisma.SalesOrderUncheckedCreateInput, 'lines'>, lines: SoLineRow[]): Promise<SalesOrderFull> {
    return db.salesOrder.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: SALES_ORDER_FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.SalesOrderUncheckedUpdateManyInput): Promise<number> {
    return (await db.salesOrder.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, salesOrderId: string, lines: SoLineRow[]): Promise<void> {
    await db.salesOrderLine.deleteMany({ where: { organisationId, salesOrderId } });
    await db.salesOrderLine.createMany({ data: lines.map((l) => ({ ...l, salesOrderId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.salesOrder.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }
}
