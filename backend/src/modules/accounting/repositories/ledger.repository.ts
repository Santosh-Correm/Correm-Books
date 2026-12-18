import type { TenantDb } from '../../../database/prisma-client.js';
import { Prisma, type AccountSubtype, type AccountType } from '../../../generated/tenant/client.js';

export interface AccountTotalsRow {
  accountId: string;
  code: string | null;
  name: string;
  type: AccountType;
  subtype: AccountSubtype;
  systemKey: string | null;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
}

export interface LedgerLineRow {
  lineId: string;
  journalEntryId: string;
  entryNumber: bigint;
  entryDate: Date;
  sourceModule: string;
  sourceType: string;
  sourceId: string | null;
  sourceNumber: string | null;
  description: string | null;
  lineDescription: string | null;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  runningBalance: Prisma.Decimal;
  customerId: string | null;
  vendorId: string | null;
}

export interface PartyBalanceRow {
  partyId: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
}

export interface AccountMonthRow {
  accountId: string;
  /** First day of the calendar month. */
  month: Date;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
}

/**
 * Read-only ledger queries. Every figure in every financial report comes from
 * journal lines — the authoritative record — never from document tables.
 */
export class LedgerRepository {
  /** Debit and credit totals per account for lines dated within [from, to] (from optional). */
  accountTotals(db: TenantDb, organisationId: number, range: { from?: Date; to: Date }): Promise<AccountTotalsRow[]> {
    const from = range.from ? Prisma.sql`AND l.entry_date >= ${range.from}` : Prisma.empty;
    return db.$queryRaw<AccountTotalsRow[]>`
      SELECT a.id AS "accountId", a.code, a.name, a.type, a.subtype, a.system_key AS "systemKey",
             coalesce(sum(l.debit), 0) AS debit, coalesce(sum(l.credit), 0) AS credit
        FROM accounts a
        JOIN journal_lines l ON l.account_id = a.id AND l.organisation_id = a.organisation_id
       WHERE a.organisation_id = ${organisationId} AND l.entry_date <= ${range.to} ${from}
       GROUP BY a.id
       ORDER BY a.code NULLS LAST, a.name`;
  }

  /**
   * Debit and credit totals per account and calendar month for lines dated
   * within [from, to] — every posted line, reversals included (budget versus
   * actuals and "prefill from last year's actuals").
   */
  accountMonthlyTotals(db: TenantDb, organisationId: number, q: { accountIds: readonly string[]; from: Date; to: Date }): Promise<AccountMonthRow[]> {
    if (q.accountIds.length === 0) return Promise.resolve([]);
    return db.$queryRaw<AccountMonthRow[]>`
      SELECT l.account_id AS "accountId", (l.entry_date - (EXTRACT(DAY FROM l.entry_date)::int - 1)) AS month,
             coalesce(sum(l.debit), 0) AS debit, coalesce(sum(l.credit), 0) AS credit
        FROM journal_lines l
       WHERE l.organisation_id = ${organisationId}
         AND l.account_id IN (${Prisma.join(q.accountIds.map((id) => Prisma.sql`${id}::uuid`))})
         AND l.entry_date >= ${q.from} AND l.entry_date <= ${q.to}
       GROUP BY l.account_id, 2`;
  }

  /**
   * Net (debit − credit) of an account before a date: the opening balance of a
   * ledger view — of one customer or vendor when a party is given (statements).
   */
  async netBefore(db: TenantDb, organisationId: number, accountId: string, before: Date, party: { customerId?: string | undefined; vendorId?: string | undefined } = {}): Promise<Prisma.Decimal> {
    const partyFilter = party.customerId
      ? Prisma.sql`AND customer_id = ${party.customerId}::uuid`
      : party.vendorId
        ? Prisma.sql`AND vendor_id = ${party.vendorId}::uuid`
        : Prisma.empty;
    const rows = await db.$queryRaw<{ net: Prisma.Decimal }[]>`
      SELECT coalesce(sum(debit - credit), 0) AS net FROM journal_lines
       WHERE organisation_id = ${organisationId} AND account_id = ${accountId}::uuid AND entry_date < ${before} ${partyFilter}`;
    return rows[0]?.net ?? new Prisma.Decimal(0);
  }

  /**
   * Lines of one account within [from, to] with a running balance (opening
   * balance included), in posting order. Paged.
   */
  accountLines(
    db: TenantDb,
    organisationId: number,
    q: { accountId: string; from: Date; to: Date; customerId?: string | undefined; vendorId?: string | undefined; skip: number; take: number },
  ): Promise<LedgerLineRow[]> {
    const party = q.customerId
      ? Prisma.sql`AND l.customer_id = ${q.customerId}::uuid`
      : q.vendorId
        ? Prisma.sql`AND l.vendor_id = ${q.vendorId}::uuid`
        : Prisma.empty;
    return db.$queryRaw<LedgerLineRow[]>`
      WITH opening AS (
        SELECT coalesce(sum(l.debit - l.credit), 0) AS net FROM journal_lines l
         WHERE l.organisation_id = ${organisationId} AND l.account_id = ${q.accountId}::uuid AND l.entry_date < ${q.from} ${party}
      )
      SELECT l.id AS "lineId", e.id AS "journalEntryId", e.entry_number AS "entryNumber", l.entry_date AS "entryDate",
             e.source_module AS "sourceModule", e.source_type AS "sourceType", e.source_id AS "sourceId", e.source_number AS "sourceNumber",
             e.description, l.description AS "lineDescription", l.debit, l.credit, l.customer_id AS "customerId", l.vendor_id AS "vendorId",
             (SELECT net FROM opening) + sum(l.debit - l.credit) OVER (ORDER BY l.entry_date, e.entry_number, l.line_number) AS "runningBalance"
        FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id
       WHERE l.organisation_id = ${organisationId} AND l.account_id = ${q.accountId}::uuid
         AND l.entry_date >= ${q.from} AND l.entry_date <= ${q.to} ${party}
       ORDER BY l.entry_date, e.entry_number, l.line_number
       OFFSET ${q.skip} LIMIT ${q.take}`;
  }

  async countAccountLines(db: TenantDb, organisationId: number, q: { accountId: string; from: Date; to: Date; customerId?: string | undefined; vendorId?: string | undefined }): Promise<number> {
    const party = q.customerId
      ? Prisma.sql`AND customer_id = ${q.customerId}::uuid`
      : q.vendorId
        ? Prisma.sql`AND vendor_id = ${q.vendorId}::uuid`
        : Prisma.empty;
    const rows = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM journal_lines
       WHERE organisation_id = ${organisationId} AND account_id = ${q.accountId}::uuid AND entry_date >= ${q.from} AND entry_date <= ${q.to} ${party}`;
    return Number(rows[0]?.n ?? 0);
  }

  /** Receivable (customers) or payable (vendors) balances per party as of a date. */
  partyBalances(db: TenantDb, organisationId: number, party: 'customer' | 'vendor', asOf: Date, partyIds?: string[]): Promise<PartyBalanceRow[]> {
    const column = party === 'customer' ? Prisma.raw('customer_id') : Prisma.raw('vendor_id');
    const subtype = party === 'customer' ? 'accounts_receivable' : 'accounts_payable';
    const only = partyIds && partyIds.length > 0 ? Prisma.sql`AND l.${column} IN (${Prisma.join(partyIds.map((id) => Prisma.sql`${id}::uuid`))})` : Prisma.empty;
    return db.$queryRaw<PartyBalanceRow[]>`
      SELECT l.${column} AS "partyId", sum(l.debit) AS debit, sum(l.credit) AS credit
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id
       WHERE l.organisation_id = ${organisationId} AND a.subtype = ${subtype}::account_subtype
         AND l.${column} IS NOT NULL AND l.entry_date <= ${asOf} ${only}
       GROUP BY l.${column}`;
  }

  /** Sum of all debits and all credits (books must always balance). */
  async grandTotals(db: TenantDb, organisationId: number): Promise<{ debit: Prisma.Decimal; credit: Prisma.Decimal; entries: number; unbalanced: number }> {
    const rows = await db.$queryRaw<{ debit: Prisma.Decimal; credit: Prisma.Decimal; entries: bigint; unbalanced: bigint }[]>`
      WITH per_entry AS (
        SELECT journal_entry_id, sum(debit) AS d, sum(credit) AS c FROM journal_lines WHERE organisation_id = ${organisationId} GROUP BY journal_entry_id
      )
      SELECT coalesce(sum(d), 0) AS debit, coalesce(sum(c), 0) AS credit, count(*) AS entries, count(*) FILTER (WHERE d <> c) AS unbalanced FROM per_entry`;
    const r = rows[0];
    return { debit: r?.debit ?? new Prisma.Decimal(0), credit: r?.credit ?? new Prisma.Decimal(0), entries: Number(r?.entries ?? 0), unbalanced: Number(r?.unbalanced ?? 0) };
  }
}
