import type { TenantDb } from '../../../database/prisma-client.js';
import type { JournalEntry, JournalLine, Prisma } from '../../../generated/tenant/client.js';

export type JournalWithLines = JournalEntry & { lines: (JournalLine & { account: { id: string; code: string | null; name: string } })[] };

export interface JournalFilter {
  sourceType?: string | undefined;
  sourceId?: string | undefined;
  sourceModule?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  accountId?: string | undefined;
}

const WITH_LINES = {
  lines: { orderBy: { lineNumber: 'asc' as const }, include: { account: { select: { id: true, code: true, name: true } } } },
};

/**
 * Database access for journals. Only the posting service inserts; nothing
 * updates or deletes (the database refuses it anyway).
 */
export class JournalRepository {
  findByKey(db: TenantDb, organisationId: number, idempotencyKey: string): Promise<JournalEntry | null> {
    return db.journalEntry.findUnique({ where: { organisationId_idempotencyKey: { organisationId, idempotencyKey } } });
  }

  find(db: TenantDb, organisationId: number, id: string): Promise<JournalWithLines | null> {
    return db.journalEntry.findFirst({ where: { id, organisationId }, include: WITH_LINES });
  }

  /** The reversal of an entry, if it has one. */
  findReversalOf(db: TenantDb, entryId: string): Promise<JournalEntry | null> {
    return db.journalEntry.findUnique({ where: { reversalOfId: entryId } });
  }

  /** Entries posted for a source document, oldest first (postings and their reversals). */
  bySource(db: TenantDb, organisationId: number, sourceType: string, sourceId: string): Promise<JournalWithLines[]> {
    return db.journalEntry.findMany({
      where: { organisationId, sourceType, sourceId },
      include: WITH_LINES,
      orderBy: { entryNumber: 'asc' },
    });
  }

  insert(db: TenantDb, entry: Prisma.JournalEntryUncheckedCreateInput, lines: Omit<Prisma.JournalLineCreateManyInput, 'journalEntryId'>[]) {
    return db.journalEntry.create({
      data: { ...entry, lines: { createMany: { data: lines.map(({ ...l }) => l) } } },
      include: WITH_LINES,
    });
  }

  async list(db: TenantDb, organisationId: number, f: JournalFilter, skip: number, take: number): Promise<{ rows: JournalWithLines[]; total: number }> {
    const where: Prisma.JournalEntryWhereInput = {
      organisationId,
      ...(f.sourceType ? { sourceType: f.sourceType } : {}),
      ...(f.sourceId ? { sourceId: f.sourceId } : {}),
      ...(f.sourceModule ? { sourceModule: f.sourceModule } : {}),
      ...(f.from || f.to ? { entryDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.accountId ? { lines: { some: { accountId: f.accountId } } } : {}),
    };
    const [rows, total] = await Promise.all([
      db.journalEntry.findMany({ where, include: WITH_LINES, orderBy: [{ entryDate: 'desc' }, { entryNumber: 'desc' }], skip, take }),
      db.journalEntry.count({ where }),
    ]);
    return { rows, total };
  }
}
