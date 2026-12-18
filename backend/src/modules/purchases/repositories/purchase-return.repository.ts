import { Decimal } from '../../../common/money/money.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import type { BillStatus, Prisma, PurchaseReturn, PurchaseReturnLine, VendorCreditStatus } from '../../../generated/tenant/client.js';
import type { ReturnedOnLine } from '../domain/purchase-returns.js';

export type PurchaseReturnFull = PurchaseReturn & {
  lines: PurchaseReturnLine[];
  vendor: { id: string; displayName: string };
  bill: { id: string; billNumber: string; billDate: Date; status: BillStatus };
  vendorCredit: { id: string; vendorCreditNumber: string; status: VendorCreditStatus } | null;
};

export type PurchaseReturnSummary = PurchaseReturn & {
  vendor: { id: string; displayName: string };
  bill: { id: string; billNumber: string };
  vendorCredit: { id: string; vendorCreditNumber: string; status: VendorCreditStatus } | null;
};

/** Stored status, plus the derived "credited" (returned, with a vendor credit that is not void). */
export type PurchaseReturnFilterStatus = 'draft' | 'returned' | 'credited' | 'void';

export interface PurchaseReturnFilter {
  status?: PurchaseReturnFilterStatus | undefined;
  vendorId?: string | undefined;
  billId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

const VENDOR_CREDIT = { select: { id: true, vendorCreditNumber: true, status: true } };
const FULL = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  vendor: { select: { id: true, displayName: true } },
  bill: { select: { id: true, billNumber: true, billDate: true, status: true } },
  vendorCredit: VENDOR_CREDIT,
};

function statusWhere(status: PurchaseReturnFilterStatus | undefined): Prisma.PurchaseReturnWhereInput {
  switch (status) {
    case undefined:
      return {};
    case 'returned':
      return { status: 'returned', OR: [{ vendorCreditId: null }, { vendorCredit: { is: { status: 'void' } } }] };
    case 'credited':
      return { status: 'returned', vendorCredit: { is: { status: { not: 'void' } } } };
    default:
      return { status };
  }
}

export class PurchaseReturnRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<PurchaseReturnFull | null> {
    return db.purchaseReturn.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the purchase return row until the transaction ends. */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM purchase_returns WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  /**
   * Locks the bill row: every return of one bill is checked against the bill's
   * quantities while holding it, so two returns saved at the same time cannot
   * both take the same units back. (Locks are taken return first, bill second.)
   */
  async lockBill(db: TenantDb, organisationId: number, billId: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM bills WHERE id = ${billId}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: PurchaseReturnFilter, skip: number, take: number): Promise<{ rows: PurchaseReturnSummary[]; total: number }> {
    const where: Prisma.PurchaseReturnWhereInput = {
      organisationId,
      ...statusWhere(f.status),
      ...(f.vendorId ? { vendorId: f.vendorId } : {}),
      ...(f.billId ? { billId: f.billId } : {}),
      ...(f.from || f.to ? { returnDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search
        ? { AND: [{ OR: [{ purchaseReturnNumber: { contains: f.search, mode: 'insensitive' as const } }, { bill: { billNumber: { contains: f.search, mode: 'insensitive' as const } } }] }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      db.purchaseReturn.findMany({
        where,
        include: { vendor: { select: { id: true, displayName: true } }, bill: { select: { id: true, billNumber: true } }, vendorCredit: VENDOR_CREDIT },
        orderBy: [{ returnDate: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      db.purchaseReturn.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.PurchaseReturnUncheckedCreateInput, 'lines'>, lines: Omit<Prisma.PurchaseReturnLineCreateManyInput, 'purchaseReturnId'>[]): Promise<PurchaseReturnFull> {
    return db.purchaseReturn.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  /** Optimistic update: changes nothing (returns 0) when the version is stale. */
  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.PurchaseReturnUncheckedUpdateManyInput): Promise<number> {
    return (await db.purchaseReturn.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, purchaseReturnId: string, lines: Omit<Prisma.PurchaseReturnLineCreateManyInput, 'purchaseReturnId'>[]): Promise<void> {
    await db.purchaseReturnLine.deleteMany({ where: { organisationId, purchaseReturnId } });
    await db.purchaseReturnLine.createMany({ data: lines.map((l) => ({ ...l, purchaseReturnId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.purchaseReturn.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }

  /** Quantity and discount per bill line on the bill's purchase returns that are not void (drafts included), optionally leaving one return out. */
  async returnedPerBillLine(db: TenantDb, organisationId: number, billId: string, excludePurchaseReturnId?: string): Promise<Map<string, ReturnedOnLine>> {
    const groups = await db.purchaseReturnLine.groupBy({
      by: ['billLineId'],
      where: {
        organisationId,
        purchaseReturn: { organisationId, billId, status: { not: 'void' }, ...(excludePurchaseReturnId ? { id: { not: excludePurchaseReturnId } } : {}) },
      },
      _sum: { quantity: true, discountAmount: true },
    });
    return new Map(
      groups.map((g) => [
        g.billLineId,
        { quantity: new Decimal(g._sum.quantity?.toString() ?? '0'), discountAmount: new Decimal(g._sum.discountAmount?.toString() ?? '0') },
      ]),
    );
  }
}
