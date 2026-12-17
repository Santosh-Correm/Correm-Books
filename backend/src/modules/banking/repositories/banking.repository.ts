import type { TenantDb } from '../../../database/prisma-client.js';
import type {
  BankAccount,
  BankLineDirection,
  BankReconciliation,
  BankReconciliationLine,
  BankStatementLine,
  BankStatementLineStatus,
  BankTransfer,
  Prisma,
} from '../../../generated/tenant/client.js';

/** Ledger subtypes that banking manages (bank feeds, statements, reconciliation). */
export const BANKING_SUBTYPES = ['bank', 'credit_card', 'cash'] as const;

export interface BankAccountRow {
  accountId: string;
  name: string;
  code: string | null;
  subtype: (typeof BANKING_SUBTYPES)[number];
  isActive: boolean;
  /** debit − credit of every line up to the date. */
  net: string;
  uncategorized: number;
  lastReconciledDate: Date | null;
  lastReconciledBalance: string | null;
}

export interface LedgerLineRow {
  journalLineId: string;
  journalEntryId: string;
  entryNumber: bigint;
  entryDate: Date;
  sourceModule: string;
  sourceType: string;
  sourceId: string | null;
  sourceNumber: string | null;
  description: string | null;
  reference: string | null;
  debit: string;
  credit: string;
}

export type ReconciliationFull = BankReconciliation & { lines: (BankReconciliationLine & { journalLine: { journalEntryId: string; entryDate: Date; debit: Prisma.Decimal; credit: Prisma.Decimal; description: string | null } })[] };

export interface StatementLineFilter {
  status?: BankStatementLineStatus | undefined;
  direction?: BankLineDirection | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

export class BankingRepository {
  // ---- bank accounts ------------------------------------------------------------

  /** Bank, card and cash accounts with their ledger net, open statement lines and last reconciliation. */
  accountRows(db: TenantDb, organisationId: number, asOf: Date, accountId?: string): Promise<BankAccountRow[]> {
    return db.$queryRaw<BankAccountRow[]>`
      SELECT a.id AS "accountId", a.name, a.code, a.subtype::text AS subtype, a.is_active AS "isActive",
             COALESCE((SELECT SUM(l.debit - l.credit) FROM journal_lines l WHERE l.account_id = a.id AND l.entry_date <= ${asOf}), 0)::text AS net,
             (SELECT COUNT(*)::int FROM bank_statement_lines s JOIN bank_accounts b ON b.id = s.bank_account_id WHERE b.account_id = a.id AND s.status = 'uncategorized') AS uncategorized,
             r.statement_date AS "lastReconciledDate", r.statement_ending_balance::text AS "lastReconciledBalance"
        FROM accounts a
        LEFT JOIN bank_accounts ba ON ba.account_id = a.id
        LEFT JOIN LATERAL (
          SELECT statement_date, statement_ending_balance FROM bank_reconciliations
           WHERE bank_account_id = ba.id AND status = 'completed' ORDER BY statement_date DESC LIMIT 1
        ) r ON true
       WHERE a.organisation_id = ${organisationId}
         AND a.subtype::text IN ('bank', 'credit_card', 'cash')
         AND (${accountId ?? null}::uuid IS NULL OR a.id = ${accountId ?? null}::uuid)
       ORDER BY a.subtype, a.name`;
  }

  profileByAccount(db: TenantDb, organisationId: number, accountId: string): Promise<BankAccount | null> {
    return db.bankAccount.findFirst({ where: { organisationId, accountId } });
  }

  createProfile(db: TenantDb, data: Prisma.BankAccountUncheckedCreateInput): Promise<BankAccount> {
    return db.bankAccount.create({ data });
  }

  async updateProfile(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.BankAccountUncheckedUpdateManyInput): Promise<number> {
    return (await db.bankAccount.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async clearPrimary(db: TenantDb, organisationId: number, exceptId: string): Promise<void> {
    await db.bankAccount.updateMany({ where: { organisationId, isPrimary: true, id: { not: exceptId } }, data: { isPrimary: false } });
  }

  /** Serialises statement imports and reconciliations of one bank account. */
  async lockProfile(db: TenantDb, id: string): Promise<void> {
    await db.$queryRaw`SELECT id FROM bank_accounts WHERE id = ${id}::uuid FOR UPDATE`;
  }

  // ---- statement imports and lines ---------------------------------------------------

  createImport(db: TenantDb, data: Prisma.BankStatementImportUncheckedCreateInput) {
    return db.bankStatementImport.create({ data });
  }

  async insertLines(db: TenantDb, rows: Prisma.BankStatementLineCreateManyInput[]): Promise<number> {
    if (rows.length === 0) return 0;
    return (await db.bankStatementLine.createMany({ data: rows, skipDuplicates: true })).count;
  }

  async importsOf(db: TenantDb, organisationId: number, bankAccountId: string) {
    return db.bankStatementImport.findMany({ where: { organisationId, bankAccountId }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  findLine(db: TenantDb, organisationId: number, id: string): Promise<(BankStatementLine & { bankAccount: BankAccount }) | null> {
    return db.bankStatementLine.findFirst({ where: { id, organisationId }, include: { bankAccount: true } });
  }

  async lockLine(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM bank_statement_lines WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async listLines(db: TenantDb, organisationId: number, bankAccountId: string, f: StatementLineFilter, skip: number, take: number) {
    const where: Prisma.BankStatementLineWhereInput = {
      organisationId,
      bankAccountId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.direction ? { direction: f.direction } : {}),
      ...(f.from || f.to ? { transactionDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search ? { OR: [{ description: { contains: f.search, mode: 'insensitive' } }, { reference: { contains: f.search, mode: 'insensitive' } }] } : {}),
    };
    const rows = await db.bankStatementLine.findMany({ where, orderBy: [{ transactionDate: 'desc' }, { id: 'desc' }], skip, take });
    const total = await db.bankStatementLine.count({ where });
    return { rows, total };
  }

  async updateLine(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.BankStatementLineUncheckedUpdateManyInput): Promise<number> {
    return (await db.bankStatementLine.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async deleteLine(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.bankStatementLine.deleteMany({ where: { id, organisationId, status: { in: ['uncategorized', 'excluded'] } } })).count;
  }

  /** Statement lines explained by a ledger entry (released when the entry is reversed). */
  linesOfEntry(db: TenantDb, organisationId: number, journalEntryId: string): Promise<BankStatementLine[]> {
    return db.bankStatementLine.findMany({ where: { organisationId, journalEntryId } });
  }

  async releaseLinesOfEntry(db: TenantDb, organisationId: number, journalEntryId: string): Promise<number> {
    return (
      await db.bankStatementLine.updateMany({
        where: { organisationId, journalEntryId },
        data: { status: 'uncategorized', journalEntryId: null, categorization: null, counterAccountId: null, documentId: null, version: { increment: 1 } },
      })
    ).count;
  }

  // ---- ledger side ---------------------------------------------------------------

  /**
   * Ledger lines of an account that could explain a statement line: same
   * direction and amount, within the date window, not a reversal and not
   * reversed, and not already explaining another line of this bank account.
   */
  matchCandidates(
    db: TenantDb,
    organisationId: number,
    q: { accountId: string; bankAccountId: string; direction: BankLineDirection; amount: string; around: Date; from: Date; to: Date; journalEntryId?: string | undefined },
  ): Promise<LedgerLineRow[]> {
    const debitSide = q.direction === 'deposit';
    return db.$queryRaw<LedgerLineRow[]>`
      SELECT l.id AS "journalLineId", e.id AS "journalEntryId", e.entry_number AS "entryNumber", e.entry_date AS "entryDate",
             e.source_module AS "sourceModule", e.source_type AS "sourceType", e.source_id AS "sourceId", e.source_number AS "sourceNumber",
             COALESCE(l.description, e.description) AS description, e.reference, l.debit::text AS debit, l.credit::text AS credit
        FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id
       WHERE l.organisation_id = ${organisationId} AND l.account_id = ${q.accountId}::uuid
         AND l.entry_date BETWEEN ${q.from} AND ${q.to}
         AND (CASE WHEN ${debitSide} THEN l.debit ELSE l.credit END) = ${q.amount}::numeric
         AND e.reversal_of_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversal_of_id = e.id)
         AND NOT EXISTS (SELECT 1 FROM bank_statement_lines s WHERE s.journal_entry_id = e.id AND s.bank_account_id = ${q.bankAccountId}::uuid)
         AND (${q.journalEntryId ?? null}::uuid IS NULL OR e.id = ${q.journalEntryId ?? null}::uuid)
       ORDER BY abs(l.entry_date - ${q.around}::date), e.entry_number
       LIMIT 20`;
  }

  /** Ledger lines of the account up to a date that no reconciliation has cleared (or cleared by this one). */
  reconcilableLines(db: TenantDb, organisationId: number, accountId: string, upTo: Date): Promise<(LedgerLineRow & { clearedIn: string | null })[]> {
    return db.$queryRaw<(LedgerLineRow & { clearedIn: string | null })[]>`
      SELECT l.id AS "journalLineId", e.id AS "journalEntryId", e.entry_number AS "entryNumber", e.entry_date AS "entryDate",
             e.source_module AS "sourceModule", e.source_type AS "sourceType", e.source_id AS "sourceId", e.source_number AS "sourceNumber",
             COALESCE(l.description, e.description) AS description, e.reference, l.debit::text AS debit, l.credit::text AS credit,
             rl.reconciliation_id AS "clearedIn"
        FROM journal_lines l
        JOIN journal_entries e ON e.id = l.journal_entry_id
        LEFT JOIN bank_reconciliation_lines rl ON rl.journal_line_id = l.id
        LEFT JOIN bank_reconciliations r ON r.id = rl.reconciliation_id
       WHERE l.organisation_id = ${organisationId} AND l.account_id = ${accountId}::uuid AND l.entry_date <= ${upTo}
         AND (rl.id IS NULL OR r.status = 'in_progress')
       ORDER BY l.entry_date, e.entry_number, l.line_number`;
  }

  ledgerLines(db: TenantDb, organisationId: number, ids: readonly string[]) {
    return db.journalLine.findMany({ where: { organisationId, id: { in: [...ids] } }, include: { reconciled: { include: { reconciliation: true } } } });
  }

  /** Ledger lines of an entry that are cleared in a reconciliation. */
  clearedLinesOfEntry(db: TenantDb, organisationId: number, journalEntryId: string) {
    return db.bankReconciliationLine.findMany({ where: { organisationId, journalLine: { journalEntryId } }, include: { reconciliation: true } });
  }

  async unclear(db: TenantDb, organisationId: number, journalLineIds: readonly string[]): Promise<void> {
    await db.bankReconciliationLine.deleteMany({ where: { organisationId, journalLineId: { in: [...journalLineIds] } } });
  }

  // ---- transfers -----------------------------------------------------------------

  createTransfer(db: TenantDb, data: Prisma.BankTransferUncheckedCreateInput): Promise<BankTransfer> {
    return db.bankTransfer.create({ data });
  }

  findTransfer(db: TenantDb, organisationId: number, id: string): Promise<BankTransfer | null> {
    return db.bankTransfer.findFirst({ where: { id, organisationId } });
  }

  async lockTransfer(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM bank_transfers WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async updateTransfer(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.BankTransferUncheckedUpdateManyInput): Promise<number> {
    return (await db.bankTransfer.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async listTransfers(db: TenantDb, organisationId: number, f: { accountId?: string | undefined; from?: Date | undefined; to?: Date | undefined }, skip: number, take: number) {
    const where: Prisma.BankTransferWhereInput = {
      organisationId,
      ...(f.accountId ? { OR: [{ fromAccountId: f.accountId }, { toAccountId: f.accountId }] } : {}),
      ...(f.from || f.to ? { transferDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
    };
    const rows = await db.bankTransfer.findMany({ where, orderBy: [{ transferDate: 'desc' }, { id: 'desc' }], skip, take });
    const total = await db.bankTransfer.count({ where });
    return { rows, total };
  }

  // ---- reconciliations ------------------------------------------------------------

  findReconciliation(db: TenantDb, organisationId: number, id: string): Promise<ReconciliationFull | null> {
    return db.bankReconciliation.findFirst({
      where: { id, organisationId },
      include: { lines: { include: { journalLine: { select: { journalEntryId: true, entryDate: true, debit: true, credit: true, description: true } } } } },
    });
  }

  async lockReconciliation(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM bank_reconciliations WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  reconciliationsOf(db: TenantDb, organisationId: number, bankAccountId: string) {
    return db.bankReconciliation.findMany({ where: { organisationId, bankAccountId }, orderBy: [{ statementDate: 'desc' }, { createdAt: 'desc' }] });
  }

  lastCompleted(db: TenantDb, organisationId: number, bankAccountId: string): Promise<BankReconciliation | null> {
    return db.bankReconciliation.findFirst({ where: { organisationId, bankAccountId, status: 'completed' }, orderBy: { statementDate: 'desc' } });
  }

  inProgress(db: TenantDb, organisationId: number, bankAccountId: string): Promise<BankReconciliation | null> {
    return db.bankReconciliation.findFirst({ where: { organisationId, bankAccountId, status: 'in_progress' } });
  }

  createReconciliation(db: TenantDb, data: Prisma.BankReconciliationUncheckedCreateInput): Promise<BankReconciliation> {
    return db.bankReconciliation.create({ data });
  }

  async updateReconciliation(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.BankReconciliationUncheckedUpdateManyInput): Promise<number> {
    return (await db.bankReconciliation.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async deleteReconciliation(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.bankReconciliation.deleteMany({ where: { id, organisationId, status: 'in_progress' } })).count;
  }

  async addCleared(db: TenantDb, rows: Prisma.BankReconciliationLineCreateManyInput[]): Promise<void> {
    if (rows.length) await db.bankReconciliationLine.createMany({ data: rows });
  }

  async removeCleared(db: TenantDb, organisationId: number, reconciliationId: string, journalLineIds: readonly string[]): Promise<void> {
    await db.bankReconciliationLine.deleteMany({ where: { organisationId, reconciliationId, journalLineId: { in: [...journalLineIds] } } });
  }
}
