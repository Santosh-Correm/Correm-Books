import { AppError, businessRule, conflict, notFound } from '../../../common/errors/app-error.js';
import type { TxContext } from '../../../common/http/context.js';
import { requestFingerprint } from '../../../common/idempotency/idempotency.js';
import { isValidIsoDate } from '../../../common/utils/dates.js';
import { fromDbDate, money, toDbDate } from '../../../common/utils/db-values.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Account, TaxComponent } from '../../../generated/tenant/client.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import type { SystemAccountKey } from '../constants/chart-of-accounts.js';
import { normalisePostingLines, PostingRuleError, reversedLines } from '../domain/posting-rules.js';
import { AccountingEvents } from '../events/accounting.events.js';
import { AccountRepository } from '../repositories/account.repository.js';
import { JournalRepository, type JournalWithLines } from '../repositories/journal.repository.js';
import { toAmountString } from '../../../common/money/money.js';

/** A line of a posting: the account by id or by system key, and one non-negative amount. */
export interface PostingLineInput {
  accountId?: string | undefined;
  systemKey?: SystemAccountKey | undefined;
  debit?: string | undefined;
  credit?: string | undefined;
  description?: string | null | undefined;
  /** Required on receivable lines (sub-ledger). */
  customerId?: string | null | undefined;
  /** Required on payable lines (sub-ledger). */
  vendorId?: string | null | undefined;
  taxComponent?: TaxComponent | null | undefined;
}

/** The single contract through which every module posts to the ledger. */
export interface JournalPostingRequest {
  sourceModule: string;
  sourceType: string;
  sourceId?: string | null | undefined;
  sourceNumber?: string | null | undefined;
  /** Unique per business fact, e.g. "invoice:<id>:post". */
  idempotencyKey: string;
  /** YYYY-MM-DD */
  transactionDate: string;
  description?: string | null | undefined;
  reference?: string | null | undefined;
  lines: PostingLineInput[];
}

export interface PostingResult {
  journalEntryId: string;
  entryNumber: string;
  totalAmount: string;
  /** True when this exact posting already existed (safe retry). */
  replayed: boolean;
}

/**
 * The Accounting Engine's posting service: the ONLY code that writes journal
 * entries. Callers pass their open transaction, so the business document and
 * its journal commit or roll back together.
 *
 * Steps: validate the request → idempotency (replay / conflicting reuse) →
 * date and lock-date check → amount rules (one-sided, paise, balanced) →
 * resolve accounts (exist, active) → sub-ledger rules (receivables carry the
 * customer, payables the vendor) → insert entry and lines → domain event →
 * audit record. The database independently refuses unbalanced, back-dated
 * (locked) or modified journals.
 */
/**
 * Called inside the reversing transaction, before a reversal is posted. A
 * hook may refuse (throw a business rule) or bring its own records in line
 * (e.g. banking releases statement lines the entry explained). This lets
 * modules that depend on accounting react without accounting depending on them.
 */
export type ReversalHook = (ctx: TxContext, entry: JournalWithLines) => Promise<void>;

export class JournalPostingService {
  private readonly reversalHooks = new Map<string, ReversalHook>();

  constructor(
    private readonly accounts = new AccountRepository(),
    private readonly journals = new JournalRepository(),
  ) {}

  /** Registers (or replaces) a named reversal hook; see ReversalHook. */
  onReverse(name: string, hook: ReversalHook): void {
    this.reversalHooks.set(name, hook);
  }

  async post(ctx: TxContext, request: JournalPostingRequest, options: { allowInactiveAccounts?: boolean; reversalOfId?: string } = {}): Promise<PostingResult> {
    const { db, organisationId } = ctx;
    if (!request.idempotencyKey || request.idempotencyKey.length > 200) throw new Error('posting: idempotencyKey is required (max 200 characters)');
    if (!isValidIsoDate(request.transactionDate)) throw businessRule('invalid_date', 'The transaction date is not a valid date.');

    const requestHash = requestFingerprint('journal.post', { ...request, reversalOfId: options.reversalOfId ?? null });
    const existing = await this.journals.findByKey(db, organisationId, request.idempotencyKey);
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This business transaction was already posted with different details.');
      }
      return { journalEntryId: existing.id, entryNumber: existing.entryNumber.toString(), totalAmount: money(existing.totalAmount), replayed: true };
    }

    const lockDate = await settingsService.lockDateOf(db, organisationId);
    if (lockDate !== null && request.transactionDate <= lockDate) {
      throw businessRule('period_locked', `The books are locked up to ${lockDate}. Choose a later date or ask an administrator to reopen the period.`, { lockDate });
    }

    let normalised;
    try {
      normalised = normalisePostingLines(request.lines);
    } catch (err) {
      if (err instanceof PostingRuleError) throw businessRule(err.rule, err.message, err.lineIndex === undefined ? {} : { line: err.lineIndex + 1 });
      throw err;
    }

    const resolved = await this.resolveAccounts(ctx, normalised.lines, options.allowInactiveAccounts === true);
    const lineRows = normalised.lines.map((line, i) => {
      const account = resolved[i] as Account;
      this.checkSubLedger(account, line, line.originalIndex);
      return {
        organisationId,
        lineNumber: i + 1,
        entryDate: toDbDate(request.transactionDate),
        accountId: account.id,
        debit: toAmountString(line.debitAmount),
        credit: toAmountString(line.creditAmount),
        description: line.description ?? null,
        customerId: line.customerId ?? null,
        vendorId: line.vendorId ?? null,
        taxComponent: line.taxComponent ?? null,
      };
    });

    const entry = await this.journals.insert(
      db,
      {
        organisationId,
        entryDate: toDbDate(request.transactionDate),
        sourceModule: request.sourceModule,
        sourceType: request.sourceType,
        sourceId: request.sourceId ?? null,
        sourceNumber: request.sourceNumber ?? null,
        idempotencyKey: request.idempotencyKey,
        requestHash,
        description: request.description ?? null,
        reference: request.reference ?? null,
        reversalOfId: options.reversalOfId ?? null,
        totalAmount: toAmountString(normalised.total),
        postedByType: ctx.actor.type,
        postedByUserId: ctx.actor.userId,
        postedByName: ctx.actor.name,
        correlationId: ctx.actor.requestId,
      },
      lineRows,
    );

    const entryNumber = entry.entryNumber.toString();
    await emitEvent(db, organisationId, {
      eventType: AccountingEvents.journalPosted.eventType,
      aggregateType: 'journal_entry',
      aggregateId: entry.id,
      idempotencyKey: `journal:${entry.id}:posted`,
      correlationId: ctx.actor.requestId,
      payload: {
        journalEntryId: entry.id,
        entryNumber,
        entryDate: request.transactionDate,
        sourceModule: request.sourceModule,
        sourceType: request.sourceType,
        sourceId: request.sourceId ?? null,
        totalAmount: toAmountString(normalised.total),
        reversalOfId: options.reversalOfId ?? null,
      },
    });
    await auditService.record(db, organisationId, ctx.actor, {
      action: options.reversalOfId ? 'journal.reversed' : 'journal.posted',
      entityType: 'journal_entry',
      entityId: entry.id,
      metadata: {
        entryNumber,
        source: `${request.sourceModule}/${request.sourceType}`,
        sourceId: request.sourceId ?? null,
        sourceNumber: request.sourceNumber ?? null,
        total: toAmountString(normalised.total),
        reversalOf: options.reversalOfId ?? null,
      },
    });
    return { journalEntryId: entry.id, entryNumber, totalAmount: toAmountString(normalised.total), replayed: false };
  }

  /**
   * Posts the mirror image of an entry. An entry can be reversed once; a
   * reversal itself cannot be reversed (post a new entry instead).
   */
  async reverse(ctx: TxContext, entryId: string, input: { date: string; reason: string; idempotencyKey: string; sourceModule?: string; sourceType?: string }): Promise<PostingResult> {
    const original = await this.journals.find(ctx.db, ctx.organisationId, entryId);
    if (!original) throw notFound('Journal entry');
    if (original.reversalOfId) throw conflict('A reversal entry cannot itself be reversed.');
    const already = await this.journals.findReversalOf(ctx.db, original.id);
    if (already) {
      // Only an exact retry (same key, date and reason) gets the existing reversal back.
      const sameRequest =
        already.idempotencyKey === input.idempotencyKey &&
        fromDbDate(already.entryDate) === input.date &&
        already.description === `Reversal of entry ${original.entryNumber.toString()}: ${input.reason}`;
      if (sameRequest) {
        return { journalEntryId: already.id, entryNumber: already.entryNumber.toString(), totalAmount: money(already.totalAmount), replayed: true };
      }
      throw conflict('This journal entry has already been reversed.', { reversalId: already.id });
    }
    if (input.date < fromDbDate(original.entryDate)) throw businessRule('reversal_before_original', 'A reversal cannot be dated before the entry it reverses.');
    for (const hook of this.reversalHooks.values()) await hook(ctx, original);
    const lines = reversedLines(
      original.lines.map((l) => ({
        accountId: l.accountId,
        debit: money(l.debit),
        credit: money(l.credit),
        description: l.description,
        customerId: l.customerId,
        vendorId: l.vendorId,
        taxComponent: l.taxComponent,
      })),
    );
    return this.post(
      ctx,
      {
        sourceModule: input.sourceModule ?? original.sourceModule,
        sourceType: input.sourceType ?? original.sourceType,
        sourceId: original.sourceId,
        sourceNumber: original.sourceNumber,
        idempotencyKey: input.idempotencyKey,
        transactionDate: input.date,
        description: `Reversal of entry ${original.entryNumber.toString()}: ${input.reason}`,
        reference: original.reference,
        lines: lines.map((l) => ({ ...l, debit: l.debit === '0.00' ? undefined : l.debit, credit: l.credit === '0.00' ? undefined : l.credit })),
      },
      { allowInactiveAccounts: true, reversalOfId: original.id },
    );
  }

  /** The current (not reversed) posting of a source document, if any. */
  async activePostingFor(ctx: TxContext, sourceType: string, sourceId: string): Promise<JournalWithLines | null> {
    const entries = await this.journals.bySource(ctx.db, ctx.organisationId, sourceType, sourceId);
    const reversed = new Set(entries.map((e) => e.reversalOfId).filter((x): x is string => x !== null));
    return entries.filter((e) => e.reversalOfId === null && !reversed.has(e.id)).at(-1) ?? null;
  }

  private async resolveAccounts(ctx: TxContext, lines: readonly PostingLineInput[], allowInactive: boolean): Promise<Account[]> {
    const ids = [...new Set(lines.map((l) => l.accountId).filter((x): x is string => typeof x === 'string'))];
    const keys = [...new Set(lines.map((l) => l.systemKey).filter((x): x is SystemAccountKey => typeof x === 'string'))];
    const found = await this.accounts.findMany(ctx.db, ctx.organisationId, ids, keys);
    return lines.map((line, i) => {
      if ((line.accountId === undefined) === (line.systemKey === undefined)) throw new Error(`posting line ${String(i + 1)}: give exactly one of accountId and systemKey`);
      const account = line.accountId ? found.find((a) => a.id === line.accountId) : found.find((a) => a.systemKey === line.systemKey);
      if (!account) {
        if (line.systemKey) throw new Error(`system account ${line.systemKey} is missing from the chart of accounts`);
        throw businessRule('account_unknown', `Line ${String(i + 1)}: the account does not exist.`, { line: i + 1 });
      }
      if (!account.isActive && !allowInactive) throw businessRule('account_inactive', `Line ${String(i + 1)}: account "${account.name}" is inactive.`, { line: i + 1 });
      return account;
    });
  }

  private checkSubLedger(account: Account, line: PostingLineInput, index: number): void {
    const n = String(index + 1);
    if (account.subtype === 'accounts_receivable' && !line.customerId) throw businessRule('customer_required', `Line ${n}: receivable lines need a customer.`, { line: index + 1 });
    if (account.subtype === 'accounts_payable' && !line.vendorId) throw businessRule('vendor_required', `Line ${n}: payable lines need a vendor.`, { line: index + 1 });
    if (line.customerId && account.subtype !== 'accounts_receivable') throw businessRule('customer_not_allowed', `Line ${n}: only receivable lines carry a customer.`, { line: index + 1 });
    if (line.vendorId && account.subtype !== 'accounts_payable') throw businessRule('vendor_not_allowed', `Line ${n}: only payable lines carry a vendor.`, { line: index + 1 });
  }
}

export const postingService = new JournalPostingService();
