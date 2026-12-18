import type { TenantDb } from '../../../database/prisma-client.js';
import type { InvoiceStatus, Prisma, RecurringInvoice, RecurringInvoiceLine, RecurringInvoiceRun, RecurringProfileStatus } from '../../../generated/tenant/client.js';

const PARTY = { select: { id: true, displayName: true } };
/** Runs listed on the profile (most recent first); older ones are counted in `_count`. */
export const RUNS_SHOWN = 100;
const RUN_INVOICE = { select: { id: true, invoiceNumber: true, invoiceDate: true, status: true, total: true } };
const FULL = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  customer: PARTY,
  runs: { orderBy: [{ occurrenceDate: 'desc' as const }, { id: 'desc' as const }], take: RUNS_SHOWN, include: { invoice: RUN_INVOICE } },
  _count: { select: { runs: true } },
};

export interface RunInvoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: Date;
  status: InvoiceStatus;
  total: Prisma.Decimal;
}

export type RecurringInvoiceFull = RecurringInvoice & {
  lines: RecurringInvoiceLine[];
  customer: { id: string; displayName: string };
  runs: (RecurringInvoiceRun & { invoice: RunInvoice | null })[];
  _count: { runs: number };
};

export type RecurringInvoiceWithLines = RecurringInvoice & { lines: RecurringInvoiceLine[] };
export type RecurringInvoiceRow = RecurringInvoice & { customer: { id: string; displayName: string } };

export interface RecurringFilter {
  status?: RecurringProfileStatus | undefined;
  customerId?: string | undefined;
  search?: string | undefined;
}

type LineRow = Omit<Prisma.RecurringInvoiceLineCreateManyInput, 'recurringInvoiceId'>;

/** Persistence of recurring invoice profiles and their runs; every query is scoped by organisation. */
export class RecurringInvoiceRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<RecurringInvoiceFull | null> {
    return db.recurringInvoice.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** The profile and its template lines (what generation needs). */
  findWithLines(db: TenantDb, organisationId: number, id: string): Promise<RecurringInvoiceWithLines | null> {
    return db.recurringInvoice.findFirst({ where: { id, organisationId }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
  }

  /** Locks the profile row until the transaction ends: edits, stop / resume and each generated occurrence serialise on it. */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    return (await db.$queryRaw<{ id: string }[]>`SELECT id FROM recurring_invoices WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`).length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: RecurringFilter, skip: number, take: number): Promise<{ rows: RecurringInvoiceRow[]; total: number }> {
    const where: Prisma.RecurringInvoiceWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.search ? { profileName: { contains: f.search, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await Promise.all([
      db.recurringInvoice.findMany({ where, include: { customer: PARTY }, orderBy: [{ profileName: 'asc' }, { id: 'asc' }], skip, take }),
      db.recurringInvoice.count({ where }),
    ]);
    return { rows, total };
  }

  /** Active profiles with an occurrence due on or before `today`, oldest first. */
  async dueIds(db: TenantDb, organisationId: number, today: Date): Promise<string[]> {
    const rows = await db.recurringInvoice.findMany({
      where: { organisationId, status: 'active', nextRunDate: { lte: today } },
      select: { id: true },
      orderBy: [{ nextRunDate: 'asc' }, { id: 'asc' }],
    });
    return rows.map((r) => r.id);
  }

  create(db: TenantDb, data: Omit<Prisma.RecurringInvoiceUncheckedCreateInput, 'lines'>, lines: LineRow[]): Promise<RecurringInvoice> {
    return db.recurringInvoice.create({ data: { ...data, lines: { createMany: { data: lines } } } });
  }

  /** Version-guarded update; 0 = changed (or removed) by someone else. */
  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.RecurringInvoiceUncheckedUpdateManyInput): Promise<number> {
    return (await db.recurringInvoice.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, recurringInvoiceId: string, lines: LineRow[]): Promise<void> {
    await db.recurringInvoiceLine.deleteMany({ where: { organisationId, recurringInvoiceId } });
    await db.recurringInvoiceLine.createMany({ data: lines.map((l) => ({ ...l, recurringInvoiceId })) });
  }

  /** Deletes the profile; lines and runs cascade, the invoices already made are kept. */
  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.recurringInvoice.deleteMany({ where: { id, organisationId } })).count;
  }

  /**
   * Claims one occurrence: inserts its run row unless it exists already
   * (unique per profile and date), so an occurrence is never invoiced twice.
   */
  async claimRun(db: TenantDb, organisationId: number, recurringInvoiceId: string, occurrenceDate: Date, createdByType: 'system' | 'user'): Promise<boolean> {
    const r = await db.recurringInvoiceRun.createMany({ data: [{ organisationId, recurringInvoiceId, occurrenceDate, createdByType }], skipDuplicates: true });
    return r.count === 1;
  }

  async linkRun(db: TenantDb, organisationId: number, recurringInvoiceId: string, occurrenceDate: Date, invoiceId: string): Promise<void> {
    await db.recurringInvoiceRun.updateMany({ where: { organisationId, recurringInvoiceId, occurrenceDate }, data: { invoiceId } });
  }
}
