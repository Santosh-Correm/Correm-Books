import { AppError, businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { CsvParseError, parseCsv } from '../../../common/utils/csv.js';
import { addDays, fromDbDate, money, toDbDate } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { BankAccount, BankStatementLine } from '../../../generated/tenant/client.js';
import { accountService, postingService } from '../../accounting/index.js';
import { customerPaymentService } from '../../sales/index.js';
import { auditService } from '../../security/index.js';
import { vendorPaymentService } from '../../purchases/index.js';
import { dedupeHashes, locateColumns, MAX_STATEMENT_ROWS, readStatementRow, type StatementColumns, type StatementRow } from '../domain/statement.js';
import { BankingEvents } from '../events/banking.events.js';
import { BankingRepository, type LedgerLineRow, type StatementLineFilter } from '../repositories/banking.repository.js';
import { bankAccountService } from './bank-account.service.js';
import { transferService } from './transfer.service.js';

export interface ImportInput {
  fileName?: string | null | undefined;
  csv: string;
  columns: StatementColumns;
}

export interface ImportResult {
  importId: string;
  totalRows: number;
  importedRows: number;
  duplicateRows: number;
  skippedRows: number;
}

registerUniqueConstraint('bank_statement_lines_entry_key', 'This ledger entry already explains another statement line of this account.');

type CustomerPaymentInput = Parameters<typeof customerPaymentService.recordIn>[1];
type VendorPaymentInput = Parameters<typeof vendorPaymentService.recordIn>[1];

export type CategorizeInput = { version: number; notes?: string | null | undefined } & (
  | { type: 'account'; accountId: string; description?: string | null | undefined }
  | { type: 'transfer'; accountId: string; description?: string | null | undefined }
  | { type: 'customer_payment'; customerId: string; mode?: CustomerPaymentInput['mode'] | undefined; allocations?: CustomerPaymentInput['allocations'] }
  | { type: 'vendor_payment'; vendorId: string; mode?: VendorPaymentInput['mode'] | undefined; allocations?: VendorPaymentInput['allocations'] }
);

export type StatementLineFull = BankStatementLine & { bankAccount: BankAccount };

/**
 * Module 6 — the bank's statement inside the books: import (CSV, duplicates
 * skipped), then explain every line by matching it to an existing ledger
 * entry or categorising it (banking creates the entry, a transfer, or a
 * customer / vendor payment in Sales / Purchases).
 */
export class StatementService {
  constructor(private readonly repo = new BankingRepository()) {}

  /** Imports a CSV statement. Every row must be readable, or nothing is imported. */
  async import(ctx: ServiceContext, accountId: string, input: ImportInput): Promise<ImportResult> {
    let table: string[][];
    try {
      table = parseCsv(input.csv, { maxRows: MAX_STATEMENT_ROWS + 1 });
    } catch (err) {
      if (err instanceof CsvParseError) throw new AppError(400, 'VALIDATION_FAILED', 'The file is not valid CSV.', [{ path: 'csv', message: `Line ${String(err.line)}: ${err.message}` }]);
      throw err;
    }
    const [header, ...data] = table;
    if (!header || data.length === 0) throw new AppError(400, 'VALIDATION_FAILED', 'The file has no statement rows.', [{ path: 'csv', message: 'Expected a header row and at least one row.' }]);
    const { index, missing } = locateColumns(header, input.columns);
    if (index['amount'] === undefined && index['withdrawal'] === undefined && index['deposit'] === undefined) missing.push('amount, or withdrawal and deposit');
    if (missing.length) throw new AppError(400, 'VALIDATION_FAILED', 'Some mapped columns are not in the file.', missing.map((m) => ({ path: 'columns', message: `Column not found: ${m}` })));

    const rows: StatementRow[] = [];
    const errors: { path: string; message: string }[] = [];
    let skipped = 0;
    data.forEach((cells, i) => {
      const r = readStatementRow(cells, index, input.columns.dateFormat);
      if (r.ok === true) rows.push(r.row);
      else if (r.ok === 'skip') skipped++;
      else errors.push({ path: `rows.${String(i + 1)}`, message: r.error });
    });
    if (errors.length) throw new AppError(400, 'VALIDATION_FAILED', `${String(errors.length)} row(s) could not be read; nothing was imported.`, errors.slice(0, 100));

    return inTransaction(
      ctx.db,
      async (tx) => {
        const txc = { ...ctx, db: tx };
        const { profile } = await bankAccountService.profileFor(txc, accountId);
        await this.repo.lockProfile(tx, profile.id);
        const hashes = dedupeHashes(rows);
        const imp = await this.repo.createImport(tx, {
          organisationId: ctx.organisationId,
          bankAccountId: profile.id,
          fileName: input.fileName ?? null,
          totalRows: data.length,
          importedRows: 0,
          duplicateRows: 0,
          importedBy: ctx.actor.name ?? ctx.actor.userId ?? null,
        });
        const imported = await this.repo.insertLines(
          tx,
          rows.map((r, i) => ({
            organisationId: ctx.organisationId,
            bankAccountId: profile.id,
            importId: imp.id,
            transactionDate: toDbDate(r.date),
            description: r.description,
            reference: r.reference,
            direction: r.direction,
            amount: r.amount,
            dedupeHash: hashes[i] as string,
          })),
        );
        const result: ImportResult = { importId: imp.id, totalRows: data.length, importedRows: imported, duplicateRows: rows.length - imported, skippedRows: skipped };
        await tx.bankStatementImport.update({ where: { id: imp.id }, data: { importedRows: result.importedRows, duplicateRows: result.duplicateRows } });
        await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bank_statement.imported', entityType: 'account', entityId: accountId, metadata: { ...result, fileName: input.fileName ?? null } });
        await emitEvent(tx, ctx.organisationId, {
          eventType: BankingEvents.statementImported.eventType,
          aggregateType: 'bank_statement_import',
          aggregateId: imp.id,
          idempotencyKey: `bank_statement_import:${imp.id}`,
          correlationId: ctx.actor.requestId,
          payload: { ...result, accountId },
        });
        return result;
      },
      { timeoutMs: 120_000 },
    );
  }

  async imports(ctx: ServiceContext, accountId: string) {
    const { profile } = await bankAccountService.profileFor(ctx, accountId);
    return this.repo.importsOf(ctx.db, ctx.organisationId, profile.id);
  }

  async list(ctx: ServiceContext, accountId: string, f: StatementLineFilter, page: PageQuery) {
    const { profile } = await bankAccountService.profileFor(ctx, accountId);
    return this.repo.listLines(ctx.db, ctx.organisationId, profile.id, f, offsetOf(page), page.pageSize);
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<StatementLineFull> {
    const line = await this.repo.findLine(ctx.db, ctx.organisationId, id);
    if (!line) throw notFound('Statement line');
    return line;
  }

  /** Ledger entries on this account with the same amount and direction, nearest date first. */
  async suggestions(ctx: ServiceContext, id: string, windowDays = 15): Promise<LedgerLineRow[]> {
    const line = await this.get(ctx, id);
    if (line.status !== 'uncategorized') return [];
    const date = fromDbDate(line.transactionDate);
    return this.repo.matchCandidates(ctx.db, ctx.organisationId, {
      accountId: line.bankAccount.accountId,
      bankAccountId: line.bankAccountId,
      direction: line.direction,
      amount: money(line.amount),
      around: toDbDate(date),
      from: toDbDate(addDays(date, -windowDays)),
      to: toDbDate(addDays(date, windowDays)),
    });
  }

  /** Links the line to an existing ledger entry that records the same movement on this account. */
  async match(ctx: ServiceContext, id: string, version: number, journalEntryId: string): Promise<StatementLineFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const line = await this.lockedOpen(txc, id, version);
      // The same checks as the suggestions, on any date: the entry must move this amount on this account.
      const [candidate] = await this.repo.matchCandidates(tx, ctx.organisationId, {
        accountId: line.bankAccount.accountId,
        bankAccountId: line.bankAccountId,
        direction: line.direction,
        amount: money(line.amount),
        around: line.transactionDate,
        from: toDbDate('1900-01-01'),
        to: toDbDate('9999-12-31'),
        journalEntryId,
      });
      if (!candidate) {
        throw businessRule(
          'match_mismatch',
          `The entry does not ${line.direction === 'deposit' ? 'receive' : 'pay'} ${money(line.amount)} through this account, or it is reversed or already matched to another statement line.`,
        );
      }
      assertVersionedUpdate(await this.repo.updateLine(tx, ctx.organisationId, id, version, { status: 'matched', journalEntryId }), true, 'Statement line');
      return this.explained(txc, id, 'bank_statement_line.matched', { journalEntryId, entryNumber: candidate.entryNumber.toString() });
    });
  }

  /**
   * Explains the line by creating what it records: a posting to an account,
   * a transfer, or a customer / vendor payment (Sales / Purchases), all in one
   * transaction. The HTTP layer adds an Idempotency-Key.
   */
  async categorizeIn(txc: TxContext, id: string, input: CategorizeInput): Promise<StatementLineFull> {
    const line = await this.lockedOpen(txc, id, input.version);
    const bankAccountId = line.bankAccount.accountId;
    const date = fromDbDate(line.transactionDate);
    const amount = money(line.amount);
    const deposit = line.direction === 'deposit';
    let journalEntryId: string;
    let documentId: string | null = null;
    let counterAccountId: string | null = null;

    switch (input.type) {
      case 'account': {
        const counter = await accountService.get(txc.db, txc.organisationId, input.accountId).catch(() => null);
        if (!counter) throw businessRule('account_unknown', 'The account does not exist.');
        if (counter.id === bankAccountId) throw businessRule('account_not_allowed', 'Choose an account other than the bank account itself.');
        if (['accounts_receivable', 'accounts_payable'].includes(counter.subtype)) {
          throw businessRule('use_payment', 'Receivables and payables change through payments: categorise the line as a customer or vendor payment.');
        }
        if (counter.systemKey && ['input_cgst', 'input_sgst', 'input_igst', 'output_cgst', 'output_sgst', 'output_igst'].includes(counter.systemKey)) {
          throw businessRule('account_not_allowed', 'GST accounts are posted by documents; record a bill or an expense for a purchase with GST.');
        }
        counterAccountId = counter.id;
        const posted = await postingService.post(txc, {
          sourceModule: 'banking',
          sourceType: 'bank_statement_line',
          sourceId: line.id,
          sourceNumber: line.reference,
          idempotencyKey: `bank_statement_line:${line.id}:categorize:v${String(line.version)}`,
          transactionDate: date,
          description: input.description ?? line.description,
          reference: line.reference,
          lines: deposit
            ? [
                { accountId: bankAccountId, debit: amount },
                { accountId: counter.id, credit: amount },
              ]
            : [
                { accountId: counter.id, debit: amount },
                { accountId: bankAccountId, credit: amount },
              ],
        });
        journalEntryId = posted.journalEntryId;
        break;
      }
      case 'transfer': {
        const transfer = await transferService.createIn(txc, {
          fromAccountId: deposit ? input.accountId : bankAccountId,
          toAccountId: deposit ? bankAccountId : input.accountId,
          transferDate: date,
          amount,
          reference: line.reference,
          description: input.description ?? line.description,
        });
        journalEntryId = await this.postingOf(txc, 'bank_transfer', transfer.id);
        documentId = transfer.id;
        counterAccountId = input.accountId;
        break;
      }
      case 'customer_payment': {
        if (!deposit) throw businessRule('direction_mismatch', 'A customer payment is money received: categorise a deposit.');
        const payment = await customerPaymentService.recordIn(txc, {
          customerId: input.customerId,
          paymentDate: date,
          amount,
          mode: input.mode ?? 'bank_transfer',
          depositAccountId: bankAccountId,
          reference: line.reference,
          notes: input.notes ?? line.description,
          allocations: input.allocations,
        });
        journalEntryId = await this.postingOf(txc, 'customer_payment', payment.id);
        documentId = payment.id;
        break;
      }
      case 'vendor_payment': {
        if (deposit) throw businessRule('direction_mismatch', 'A vendor payment is money paid out: categorise a withdrawal.');
        const payment = await vendorPaymentService.recordIn(txc, {
          vendorId: input.vendorId,
          paymentDate: date,
          amount,
          mode: input.mode ?? 'bank_transfer',
          paidThroughAccountId: bankAccountId,
          reference: line.reference,
          notes: input.notes ?? line.description,
          allocations: input.allocations,
        });
        journalEntryId = await this.postingOf(txc, 'vendor_payment', payment.id);
        documentId = payment.id;
        break;
      }
    }
    assertVersionedUpdate(
      await this.repo.updateLine(txc.db, txc.organisationId, id, input.version, {
        status: 'categorized',
        journalEntryId,
        categorization: input.type,
        counterAccountId,
        documentId,
        notes: input.notes ?? null,
      }),
      true,
      'Statement line',
    );
    return this.explained(txc, id, 'bank_statement_line.categorized', { type: input.type, journalEntryId, documentId });
  }

  /**
   * Opens the line again. A match is simply removed; a categorisation is
   * undone by reversing what banking created (posting or transfer). Payments
   * belong to Sales / Purchases: void the payment there, which releases the line.
   */
  async uncategorize(ctx: ServiceContext, id: string, version: number): Promise<StatementLineFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      if (!(await this.repo.lockLine(tx, ctx.organisationId, id))) throw notFound('Statement line');
      const line = await this.get(txc, id);
      if (line.version !== version) assertVersionedUpdate(0, true, 'Statement line');
      if (line.status === 'matched') {
        await this.refuseIfReconciled(txc, line);
        assertVersionedUpdate(await this.repo.updateLine(tx, ctx.organisationId, id, version, { status: 'uncategorized', journalEntryId: null }), true, 'Statement line');
        const after = await this.get(txc, id);
        await this.emitLine(txc, BankingEvents.statementLineReleased.eventType, after, `bank_statement_line:${id}:released:v${String(after.version)}`);
      } else if (line.status === 'categorized' && line.journalEntryId) {
        const reason = `Statement line uncategorised`;
        if (line.categorization === 'account') {
          // The reversal releases the line (see releaseOnReversal).
          await postingService.reverse(txc, line.journalEntryId, { date: fromDbDate(line.transactionDate), reason, idempotencyKey: `bank_statement_line:${id}:uncategorize:v${String(version)}` });
        } else if (line.categorization === 'transfer' && line.documentId) {
          await transferService.voidIn(txc, line.documentId, reason);
        } else {
          throw businessRule('void_payment_first', `This line was categorised as a ${line.categorization === 'customer_payment' ? 'customer' : 'vendor'} payment: void that payment, and the line is released.`);
        }
      } else {
        throw invalidTransition('Statement line', line.status, 'uncategorized');
      }
      // A reversed categorisation was released (and its event emitted) by releaseOnReversal.
      const after = await this.get(txc, id);
      if (after.status !== 'uncategorized') throw new Error(`banking: statement line ${id} was not released`);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bank_statement_line.released', entityType: 'bank_statement_line', entityId: id, metadata: { was: line.status, categorization: line.categorization } });
      return after;
    });
  }

  /** Excludes a line that is not a real movement (e.g. a duplicate in the bank's export), or restores it. */
  async setExcluded(ctx: ServiceContext, id: string, version: number, excluded: boolean): Promise<StatementLineFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      if (!(await this.repo.lockLine(tx, ctx.organisationId, id))) throw notFound('Statement line');
      const line = await this.get(txc, id);
      const from = excluded ? 'uncategorized' : 'excluded';
      if (line.status !== from) throw invalidTransition('Statement line', line.status, excluded ? 'excluded' : 'uncategorized');
      assertVersionedUpdate(await this.repo.updateLine(tx, ctx.organisationId, id, version, { status: excluded ? 'excluded' : 'uncategorized' }), true, 'Statement line');
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: excluded ? 'bank_statement_line.excluded' : 'bank_statement_line.restored', entityType: 'bank_statement_line', entityId: id });
      return this.get(txc, id);
    });
  }

  /** Deletes an open or excluded line (imported in error). Explained lines must be released first. */
  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      if (!(await this.repo.lockLine(tx, ctx.organisationId, id))) throw notFound('Statement line');
      const line = await this.get({ ...ctx, db: tx }, id);
      if (!(await this.repo.deleteLine(tx, ctx.organisationId, id))) throw invalidTransition('Statement line', line.status, 'deleted (uncategorise it first)');
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bank_statement_line.deleted', entityType: 'bank_statement_line', entityId: id, metadata: { date: fromDbDate(line.transactionDate), amount: money(line.amount), direction: line.direction } });
    });
  }

  /**
   * Ledger hook: an entry that explains statement lines is being reversed
   * (a payment, expense or transfer voided anywhere). Its lines are released
   * in the same transaction, so a statement line never points at a reversed entry.
   */
  async releaseOnReversal(ctx: TxContext, journalEntryId: string): Promise<void> {
    const lines = await this.repo.linesOfEntry(ctx.db, ctx.organisationId, journalEntryId);
    if (lines.length === 0) return;
    await this.repo.releaseLinesOfEntry(ctx.db, ctx.organisationId, journalEntryId);
    for (const l of lines) {
      const after = await this.get(ctx, l.id);
      await this.emitLine(ctx, BankingEvents.statementLineReleased.eventType, after, `bank_statement_line:${l.id}:released:v${String(after.version)}`);
    }
  }

  // ---- internals ----------------------------------------------------------------

  private async lockedOpen(txc: TxContext, id: string, version: number): Promise<StatementLineFull> {
    if (!(await this.repo.lockLine(txc.db, txc.organisationId, id))) throw notFound('Statement line');
    const line = await this.get(txc, id);
    if (line.status !== 'uncategorized') throw invalidTransition('Statement line', line.status, 'matched or categorised (uncategorise it first)');
    if (line.version !== version) assertVersionedUpdate(0, true, 'Statement line');
    return line;
  }

  private async postingOf(txc: TxContext, sourceType: string, sourceId: string): Promise<string> {
    const posting = await postingService.activePostingFor(txc, sourceType, sourceId);
    if (!posting) throw new Error(`banking: ${sourceType} ${sourceId} has no posting`);
    return posting.id;
  }

  /** A matched line's entry may be cleared in a completed reconciliation: then it stays. */
  private async refuseIfReconciled(txc: TxContext, line: StatementLineFull): Promise<void> {
    if (!line.journalEntryId) return;
    const cleared = await this.repo.clearedLinesOfEntry(txc.db, txc.organisationId, line.journalEntryId);
    const done = cleared.find((c) => c.reconciliation.status === 'completed' && c.reconciliation.bankAccountId === line.bankAccountId);
    if (done) throw businessRule('reconciled_transaction', `This transaction is reconciled (statement of ${fromDbDate(done.reconciliation.statementDate)}). Undo that reconciliation first.`);
  }

  private async explained(txc: TxContext, id: string, action: string, metadata: Record<string, unknown>): Promise<StatementLineFull> {
    const after = await this.get(txc, id);
    await auditService.record(txc.db, txc.organisationId, txc.actor, { action, entityType: 'bank_statement_line', entityId: id, metadata: { ...metadata, amount: money(after.amount), direction: after.direction } });
    await this.emitLine(txc, BankingEvents.statementLineExplained.eventType, after, `bank_statement_line:${id}:explained:v${String(after.version)}`);
    return after;
  }

  private async emitLine(ctx: TxContext, eventType: string, l: StatementLineFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'bank_statement_line',
      aggregateId: l.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: {
        statementLineId: l.id,
        accountId: l.bankAccount.accountId,
        transactionDate: fromDbDate(l.transactionDate),
        direction: l.direction,
        amount: money(l.amount),
        status: l.status,
        journalEntryId: l.journalEntryId,
        categorization: l.categorization,
      },
    });
  }
}

export const statementService = new StatementService();
