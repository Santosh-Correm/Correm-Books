import type { TenantDb } from '../../../database/prisma-client.js';
import type { CreditNote, CreditNoteApplication, CreditNoteLine, CreditNoteRefund, CreditNoteStatus, Prisma } from '../../../generated/tenant/client.js';

export type CreditNoteFull = CreditNote & {
  lines: CreditNoteLine[];
  customer: { id: string; displayName: string };
  invoice: { id: string; invoiceNumber: string } | null;
  applications: (CreditNoteApplication & { invoice: { id: string; invoiceNumber: string } })[];
  refunds: CreditNoteRefund[];
};

export interface CreditNoteFilter {
  status?: CreditNoteStatus | undefined;
  customerId?: string | undefined;
  invoiceId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

const FULL = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  customer: { select: { id: true, displayName: true } },
  invoice: { select: { id: true, invoiceNumber: true } },
  applications: { include: { invoice: { select: { id: true, invoiceNumber: true } } }, orderBy: { createdAt: 'asc' as const } },
  refunds: { orderBy: { createdAt: 'asc' as const } },
};

export class CreditNoteRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<CreditNoteFull | null> {
    return db.creditNote.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the credit note row until the transaction ends (applications, refunds and voids serialise on it). */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM credit_notes WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: CreditNoteFilter, skip: number, take: number) {
    const where: Prisma.CreditNoteWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.invoiceId ? { invoiceId: f.invoiceId } : {}),
      ...(f.from || f.to ? { creditNoteDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search ? { creditNoteNumber: { contains: f.search, mode: 'insensitive' } } : {}),
    };
    const rows = await db.creditNote.findMany({ where, include: { customer: { select: { id: true, displayName: true } } }, orderBy: [{ creditNoteDate: 'desc' }, { id: 'desc' }], skip, take });
    const total = await db.creditNote.count({ where });
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.CreditNoteUncheckedCreateInput, 'lines'>, lines: Omit<Prisma.CreditNoteLineCreateManyInput, 'creditNoteId'>[]): Promise<CreditNoteFull> {
    return db.creditNote.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  /** Optimistic update: changes nothing (returns 0) when the version is stale. */
  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.CreditNoteUncheckedUpdateManyInput): Promise<number> {
    return (await db.creditNote.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, creditNoteId: string, lines: Omit<Prisma.CreditNoteLineCreateManyInput, 'creditNoteId'>[]): Promise<void> {
    await db.creditNoteLine.deleteMany({ where: { organisationId, creditNoteId } });
    await db.creditNoteLine.createMany({ data: lines.map((l) => ({ ...l, creditNoteId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.creditNote.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }

  addApplication(db: TenantDb, data: Prisma.CreditNoteApplicationUncheckedCreateInput): Promise<CreditNoteApplication> {
    return db.creditNoteApplication.create({ data });
  }

  async deleteApplication(db: TenantDb, organisationId: number, id: string): Promise<void> {
    await db.creditNoteApplication.deleteMany({ where: { id, organisationId } });
  }

  createRefund(db: TenantDb, data: Prisma.CreditNoteRefundUncheckedCreateInput): Promise<CreditNoteRefund> {
    return db.creditNoteRefund.create({ data });
  }

  async updateRefund(db: TenantDb, organisationId: number, id: string, data: Prisma.CreditNoteRefundUncheckedUpdateManyInput): Promise<void> {
    await db.creditNoteRefund.updateMany({ where: { id, organisationId }, data });
  }
}
