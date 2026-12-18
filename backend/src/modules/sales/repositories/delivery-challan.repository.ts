import type { TenantDb } from '../../../database/prisma-client.js';
import type { DeliveryChallan, DeliveryChallanLine, DeliveryChallanStatus, DeliveryChallanType, InvoiceStatus, Prisma } from '../../../generated/tenant/client.js';

const PARTY = { select: { id: true, displayName: true } };
const INVOICE_LINK = { select: { id: true, invoiceNumber: true, status: true } };
const FULL = { lines: { orderBy: { lineNumber: 'asc' as const } }, customer: PARTY, invoice: INVOICE_LINK };

export interface ChallanInvoiceLink {
  id: string;
  invoiceNumber: string;
  status: InvoiceStatus;
}

export type DeliveryChallanFull = DeliveryChallan & {
  lines: DeliveryChallanLine[];
  customer: { id: string; displayName: string };
  invoice: ChallanInvoiceLink | null;
};

export type DeliveryChallanRow = DeliveryChallan & { customer: { id: string; displayName: string }; invoice: ChallanInvoiceLink | null };

export interface ChallanFilter {
  /** A stored status, or the derived "invoiced". */
  status?: DeliveryChallanStatus | 'invoiced' | undefined;
  challanType?: DeliveryChallanType | undefined;
  customerId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

type LineRow = Omit<Prisma.DeliveryChallanLineCreateManyInput, 'deliveryChallanId'>;

/** A live invoice is linked (it exists and is not void). */
const INVOICED: Prisma.DeliveryChallanWhereInput = { invoice: { is: { status: { not: 'void' } } } };
const NOT_INVOICED: Prisma.DeliveryChallanWhereInput = { OR: [{ invoiceId: null }, { invoice: { is: { status: 'void' } } }] };

function statusWhere(status: ChallanFilter['status']): Prisma.DeliveryChallanWhereInput[] {
  if (!status) return [];
  if (status === 'invoiced') return [{ status: { in: ['open', 'delivered'] } }, INVOICED];
  if (status === 'open' || status === 'delivered') return [{ status }, NOT_INVOICED];
  return [{ status }];
}

/** Persistence of delivery challans; every query is scoped by organisation. */
export class DeliveryChallanRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<DeliveryChallanFull | null> {
    return db.deliveryChallan.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the challan row until the transaction ends (transitions and edits serialise on it). */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    return (await db.$queryRaw<{ id: string }[]>`SELECT id FROM delivery_challans WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`).length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: ChallanFilter, skip: number, take: number): Promise<{ rows: DeliveryChallanRow[]; total: number }> {
    const and: Prisma.DeliveryChallanWhereInput[] = [
      ...statusWhere(f.status),
      ...(f.search ? [{ OR: [{ challanNumber: { contains: f.search, mode: 'insensitive' as const } }, { reference: { contains: f.search, mode: 'insensitive' as const } }] }] : []),
    ];
    const where: Prisma.DeliveryChallanWhereInput = {
      organisationId,
      ...(f.challanType ? { challanType: f.challanType } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.from || f.to ? { challanDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(and.length > 0 ? { AND: and } : {}),
    };
    const [rows, total] = await Promise.all([
      db.deliveryChallan.findMany({ where, include: { customer: PARTY, invoice: INVOICE_LINK }, orderBy: [{ challanDate: 'desc' }, { id: 'desc' }], skip, take }),
      db.deliveryChallan.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.DeliveryChallanUncheckedCreateInput, 'lines'>, lines: LineRow[]): Promise<DeliveryChallanFull> {
    return db.deliveryChallan.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  /** Version-guarded update; 0 = changed (or removed) by someone else. */
  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.DeliveryChallanUncheckedUpdateManyInput): Promise<number> {
    return (await db.deliveryChallan.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, deliveryChallanId: string, lines: LineRow[]): Promise<void> {
    await db.deliveryChallanLine.deleteMany({ where: { organisationId, deliveryChallanId } });
    await db.deliveryChallanLine.createMany({ data: lines.map((l) => ({ ...l, deliveryChallanId })) });
  }

  /** Deletes a draft (lines cascade); 0 when it is not a draft. */
  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.deliveryChallan.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }
}
