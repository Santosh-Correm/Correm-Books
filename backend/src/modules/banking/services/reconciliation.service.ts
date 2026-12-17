import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { Decimal, ZERO, toAmountString } from '../../../common/money/money.js';
import { fromDbDate, money, toDbDate } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { BankReconciliation } from '../../../generated/tenant/client.js';
import { accountService } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { BankingEvents } from '../events/banking.events.js';
import { BankingRepository, type LedgerLineRow } from '../repositories/banking.repository.js';
import { bankAccountService, naturalAmount, type BankingSubtype } from './bank-account.service.js';

registerUniqueConstraint('bank_reconciliations_in_progress_key', 'A reconciliation of this account is already in progress: finish or delete it first.');

export interface ReconciliationView {
  reconciliation: BankReconciliation;
  accountId: string;
  accountName: string;
  subtype: BankingSubtype;
  /** Opening + cleared lines, in the account's natural direction. */
  clearedBalance: string;
  /** Statement ending balance − cleared balance; must be 0.00 to complete. */
  difference: string;
  cleared: (LedgerLineRow & { amount: string })[];
  /** Ledger lines up to the statement date not yet cleared (in-progress reconciliations only). */
  uncleared: (LedgerLineRow & { amount: string })[];
}

/**
 * Module 6 — bank reconciliation. Tick the ledger lines that appear on the
 * bank's statement; the reconciliation completes only when
 *   opening balance + cleared lines = statement ending balance
 * (opening = the previous completed reconciliation's ending balance).
 * Cleared lines of a completed reconciliation cannot be reversed (the
 * document cannot be voided) until that reconciliation is undone; only the
 * latest completed reconciliation of an account can be undone.
 */
export class ReconciliationService {
  constructor(private readonly repo = new BankingRepository()) {}

  async start(ctx: ServiceContext, accountId: string, input: { statementDate: string; statementEndingBalance: string }): Promise<ReconciliationView> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const { profile } = await bankAccountService.profileFor(txc, accountId);
      await this.repo.lockProfile(tx, profile.id);
      if (await this.repo.inProgress(tx, ctx.organisationId, profile.id)) throw businessRule('reconciliation_in_progress', 'A reconciliation of this account is already in progress: finish or delete it first.');
      const last = await this.repo.lastCompleted(tx, ctx.organisationId, profile.id);
      if (last && input.statementDate <= fromDbDate(last.statementDate)) {
        throw businessRule('statement_date_order', `The statement date must be after the last reconciled statement (${fromDbDate(last.statementDate)}).`);
      }
      const rec = await this.repo.createReconciliation(tx, {
        organisationId: ctx.organisationId,
        bankAccountId: profile.id,
        statementDate: toDbDate(input.statementDate),
        statementEndingBalance: input.statementEndingBalance,
        openingBalance: last ? money(last.statementEndingBalance) : '0.00',
      });
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bank_reconciliation.started', entityType: 'bank_reconciliation', entityId: rec.id, metadata: { accountId, ...input } });
      return this.view(txc, rec.id);
    });
  }

  /** Changes the statement date or ending balance of an in-progress reconciliation. */
  async update(ctx: ServiceContext, id: string, input: { version: number; statementDate?: string | undefined; statementEndingBalance?: string | undefined }): Promise<ReconciliationView> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const rec = await this.lockedInProgress(txc, id, input.version);
      if (input.statementDate) {
        const last = await this.repo.lastCompleted(tx, ctx.organisationId, rec.bankAccountId);
        if (last && input.statementDate <= fromDbDate(last.statementDate)) throw businessRule('statement_date_order', `The statement date must be after the last reconciled statement (${fromDbDate(last.statementDate)}).`);
        const latestCleared = rec.lines.map((l) => fromDbDate(l.journalLine.entryDate)).sort().at(-1);
        if (latestCleared && input.statementDate < latestCleared) throw businessRule('statement_date_order', `Lines dated up to ${latestCleared} are cleared; the statement date cannot be earlier.`);
      }
      assertVersionedUpdate(
        await this.repo.updateReconciliation(tx, ctx.organisationId, id, input.version, {
          ...(input.statementDate ? { statementDate: toDbDate(input.statementDate) } : {}),
          ...(input.statementEndingBalance ? { statementEndingBalance: input.statementEndingBalance } : {}),
        }),
        true,
        'Reconciliation',
      );
      return this.view(txc, id);
    });
  }

  /** Ticks (clear) or unticks (unclear) ledger lines of the account. */
  async setCleared(ctx: ServiceContext, id: string, input: { version: number; clear?: string[] | undefined; unclear?: string[] | undefined }): Promise<ReconciliationView> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const rec = await this.lockedInProgress(txc, id, input.version);
      const { profile, subtype } = await bankAccountService.profileFor(txc, (await this.accountOf(txc, rec.bankAccountId)).accountId);
      const clear = [...new Set(input.clear ?? [])];
      const unclear = [...new Set(input.unclear ?? [])];
      if (clear.some((x) => unclear.includes(x))) throw businessRule('reconciliation_lines_conflict', 'A line cannot be cleared and uncleared at once.');
      if (clear.length) {
        const lines = await this.repo.ledgerLines(tx, ctx.organisationId, clear);
        if (lines.length !== clear.length) throw businessRule('ledger_line_unknown', 'Some lines do not exist.');
        const statementDate = fromDbDate(rec.statementDate);
        for (const l of lines) {
          if (l.accountId !== profile.accountId) throw businessRule('ledger_line_other_account', 'Only lines of this account can be cleared.');
          if (fromDbDate(l.entryDate) > statementDate) throw businessRule('ledger_line_after_statement', `A line dated ${fromDbDate(l.entryDate)} is after the statement date ${statementDate}.`);
          if (l.reconciled && l.reconciled.reconciliationId !== id) throw businessRule('ledger_line_cleared', `A line dated ${fromDbDate(l.entryDate)} is already cleared in another reconciliation.`);
        }
        await this.repo.addCleared(
          tx,
          lines
            .filter((l) => !l.reconciled)
            .map((l) => ({
              organisationId: ctx.organisationId,
              reconciliationId: id,
              journalLineId: l.id,
              amount: toAmountString(naturalAmount(subtype, new Decimal(money(l.debit)).minus(money(l.credit)))),
            })),
        );
      }
      if (unclear.length) await this.repo.removeCleared(tx, ctx.organisationId, id, unclear);
      assertVersionedUpdate(await this.repo.updateReconciliation(tx, ctx.organisationId, id, input.version, {}), true, 'Reconciliation');
      return this.view(txc, id);
    });
  }

  async complete(ctx: ServiceContext, id: string, version: number): Promise<ReconciliationView> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      await this.lockedInProgress(txc, id, version);
      const before = await this.view(txc, id);
      if (before.difference !== '0.00') {
        throw businessRule('reconciliation_difference', `The cleared balance ${before.clearedBalance} differs from the statement balance ${money(before.reconciliation.statementEndingBalance)} by ${before.difference}.`);
      }
      assertVersionedUpdate(
        await this.repo.updateReconciliation(tx, ctx.organisationId, id, version, { status: 'completed', completedAt: new Date(), completedBy: ctx.actor.name ?? ctx.actor.userId ?? null }),
        true,
        'Reconciliation',
      );
      const after = await this.view(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bank_reconciliation.completed', entityType: 'bank_reconciliation', entityId: id, metadata: { statementDate: fromDbDate(after.reconciliation.statementDate), cleared: after.cleared.length } });
      await this.emit(txc, BankingEvents.reconciliationCompleted.eventType, after, `bank_reconciliation:${id}:completed:v${String(after.reconciliation.version)}`);
      return after;
    });
  }

  /** Reopens the latest completed reconciliation of the account. */
  async undo(ctx: ServiceContext, id: string, version: number): Promise<ReconciliationView> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const rec = await this.locked(txc, id);
      if (rec.status !== 'completed') throw invalidTransition('Reconciliation', rec.status, 'undone');
      if (rec.version !== version) assertVersionedUpdate(0, true, 'Reconciliation');
      await this.repo.lockProfile(tx, rec.bankAccountId);
      const last = await this.repo.lastCompleted(tx, ctx.organisationId, rec.bankAccountId);
      if (last?.id !== id) throw businessRule('reconciliation_not_latest', 'Only the latest completed reconciliation can be undone; undo the later ones first.');
      if (await this.repo.inProgress(tx, ctx.organisationId, rec.bankAccountId)) throw businessRule('reconciliation_in_progress', 'Finish or delete the reconciliation in progress first.');
      assertVersionedUpdate(await this.repo.updateReconciliation(tx, ctx.organisationId, id, version, { status: 'in_progress', completedAt: null, completedBy: null }), true, 'Reconciliation');
      const after = await this.view(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bank_reconciliation.undone', entityType: 'bank_reconciliation', entityId: id });
      await this.emit(txc, BankingEvents.reconciliationUndone.eventType, after, `bank_reconciliation:${id}:undone:v${String(after.reconciliation.version)}`);
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const rec = await this.locked({ ...ctx, db: tx }, id);
      if (!(await this.repo.deleteReconciliation(tx, ctx.organisationId, id))) throw invalidTransition('Reconciliation', rec.status, 'deleted (undo it first)');
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bank_reconciliation.deleted', entityType: 'bank_reconciliation', entityId: id });
    });
  }

  async list(ctx: ServiceContext, accountId: string): Promise<BankReconciliation[]> {
    const { profile } = await bankAccountService.profileFor(ctx, accountId);
    return this.repo.reconciliationsOf(ctx.db, ctx.organisationId, profile.id);
  }

  async view(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<ReconciliationView> {
    const rec = await this.repo.findReconciliation(ctx.db, ctx.organisationId, id);
    if (!rec) throw notFound('Reconciliation');
    const profile = await this.accountOf(ctx, rec.bankAccountId);
    // Read directly (not profileFor): a reconciliation stays viewable after its account is deactivated.
    const account = await accountService.get(ctx.db, ctx.organisationId, profile.accountId);
    const subtype = account.subtype as BankingSubtype;
    const withAmount = (l: LedgerLineRow) => ({ ...l, amount: toAmountString(naturalAmount(subtype, new Decimal(l.debit).minus(l.credit))) });
    const rows = (await this.repo.reconcilableLines(ctx.db, ctx.organisationId, profile.accountId, rec.status === 'completed' ? new Date('9999-12-31') : rec.statementDate)).map((r) => ({
      ...withAmount(r),
      clearedIn: r.clearedIn,
    }));
    // Completed reconciliations: their cleared lines are excluded from reconcilableLines, so read them directly.
    const cleared = rec.status === 'completed' ? await this.clearedOf(ctx, rec, subtype) : rows.filter((r) => r.clearedIn === id);
    const clearedTotal = cleared.reduce((acc, l) => acc.plus(l.amount), ZERO);
    const clearedBalance = new Decimal(money(rec.openingBalance)).plus(clearedTotal);
    return {
      reconciliation: rec,
      accountId: profile.accountId,
      accountName: account.name,
      subtype,
      clearedBalance: toAmountString(clearedBalance),
      difference: toAmountString(new Decimal(money(rec.statementEndingBalance)).minus(clearedBalance)),
      cleared: cleared.map(({ clearedIn: _c, ...l }) => l),
      uncleared: rec.status === 'completed' ? [] : rows.filter((r) => r.clearedIn === null).map(({ clearedIn: _c, ...l }) => l),
    };
  }

  /**
   * Ledger hook, before an entry is reversed: refused when one of its lines is
   * cleared in a completed reconciliation; ticks in an in-progress one are removed.
   */
  async guardReversal(ctx: TxContext, journalEntryId: string): Promise<void> {
    const cleared = await this.repo.clearedLinesOfEntry(ctx.db, ctx.organisationId, journalEntryId);
    const done = cleared.find((c) => c.reconciliation.status === 'completed');
    if (done) {
      throw businessRule('reconciled_transaction', `This transaction is reconciled with the bank statement of ${fromDbDate(done.reconciliation.statementDate)}. Undo that reconciliation before changing it.`);
    }
    if (cleared.length) await this.repo.unclear(ctx.db, ctx.organisationId, cleared.map((c) => c.journalLineId));
  }

  // ---- internals ----------------------------------------------------------------

  private async clearedOf(ctx: Pick<TxContext, 'db' | 'organisationId'>, rec: { id: string }, subtype: BankingSubtype) {
    const rows = await ctx.db.$queryRaw<LedgerLineRow[]>`
      SELECT l.id AS "journalLineId", e.id AS "journalEntryId", e.entry_number AS "entryNumber", e.entry_date AS "entryDate",
             e.source_module AS "sourceModule", e.source_type AS "sourceType", e.source_id AS "sourceId", e.source_number AS "sourceNumber",
             COALESCE(l.description, e.description) AS description, e.reference, l.debit::text AS debit, l.credit::text AS credit
        FROM bank_reconciliation_lines rl
        JOIN journal_lines l ON l.id = rl.journal_line_id
        JOIN journal_entries e ON e.id = l.journal_entry_id
       WHERE rl.reconciliation_id = ${rec.id}::uuid
       ORDER BY l.entry_date, e.entry_number, l.line_number`;
    return rows.map((l) => ({ ...l, clearedIn: rec.id, amount: toAmountString(naturalAmount(subtype, new Decimal(l.debit).minus(l.credit))) }));
  }

  private async accountOf(ctx: Pick<TxContext, 'db' | 'organisationId'>, bankAccountId: string): Promise<{ accountId: string }> {
    const p = await ctx.db.bankAccount.findFirst({ where: { id: bankAccountId, organisationId: ctx.organisationId }, select: { accountId: true } });
    if (!p) throw notFound('Bank account');
    return p;
  }

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string) {
    if (!(await this.repo.lockReconciliation(ctx.db, ctx.organisationId, id))) throw notFound('Reconciliation');
    const rec = await this.repo.findReconciliation(ctx.db, ctx.organisationId, id);
    if (!rec) throw notFound('Reconciliation');
    return rec;
  }

  private async lockedInProgress(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string, version: number) {
    const rec = await this.locked(ctx, id);
    if (rec.status !== 'in_progress') throw invalidTransition('Reconciliation', rec.status, 'changed (undo it first)');
    if (rec.version !== version) assertVersionedUpdate(0, true, 'Reconciliation');
    return rec;
  }

  private async emit(ctx: TxContext, eventType: string, v: ReconciliationView, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'bank_reconciliation',
      aggregateId: v.reconciliation.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: {
        reconciliationId: v.reconciliation.id,
        accountId: v.accountId,
        statementDate: fromDbDate(v.reconciliation.statementDate),
        statementEndingBalance: money(v.reconciliation.statementEndingBalance),
        status: v.reconciliation.status,
      },
    });
  }
}

export const reconciliationService = new ReconciliationService();
