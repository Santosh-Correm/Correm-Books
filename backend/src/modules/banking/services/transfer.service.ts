import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { BankTransfer } from '../../../generated/tenant/client.js';
import { accountService, postingService } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { BankingEvents } from '../events/banking.events.js';
import { BankingRepository } from '../repositories/banking.repository.js';

export interface TransferInput {
  fromAccountId: string;
  toAccountId: string;
  transferDate?: string | undefined;
  amount: string;
  reference?: string | null | undefined;
  description?: string | null | undefined;
}

/**
 * Money moved between two of the organisation's own accounts (bank, cash,
 * card, other current asset): Dr the receiving account / Cr the paying one.
 */
export class TransferService {
  constructor(private readonly repo = new BankingRepository()) {}

  /** Records a transfer; the HTTP layer adds an Idempotency-Key. */
  async createIn(txc: TxContext, input: TransferInput): Promise<BankTransfer> {
    if (input.fromAccountId === input.toAccountId) throw businessRule('same_account', 'Choose two different accounts for a transfer.');
    const from = await accountService.requireUsable(txc.db, txc.organisationId, input.fromAccountId, 'payment', 'From account');
    const to = await accountService.requireUsable(txc.db, txc.organisationId, input.toAccountId, 'payment', 'To account');
    const date = input.transferDate ?? todayIst();
    const transfer = await this.repo.createTransfer(txc.db, {
      organisationId: txc.organisationId,
      fromAccountId: from.id,
      toAccountId: to.id,
      transferDate: toDbDate(date),
      amount: input.amount,
      reference: input.reference ?? null,
      description: input.description ?? null,
    });
    await postingService.post(txc, {
      sourceModule: 'banking',
      sourceType: 'bank_transfer',
      sourceId: transfer.id,
      sourceNumber: null,
      idempotencyKey: `bank_transfer:${transfer.id}:post`,
      transactionDate: date,
      description: input.description ?? `Transfer from ${from.name} to ${to.name}`,
      reference: input.reference ?? null,
      lines: [
        { accountId: to.id, debit: input.amount },
        { accountId: from.id, credit: input.amount },
      ],
    });
    await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'bank_transfer.created', entityType: 'bank_transfer', entityId: transfer.id, metadata: { from: from.name, to: to.name, amount: input.amount, date } });
    await this.emit(txc, BankingEvents.transferRecorded.eventType, transfer, `bank_transfer:${transfer.id}:recorded`);
    return transfer;
  }

  async void(ctx: ServiceContext, id: string, reason: string): Promise<BankTransfer> {
    return inTransaction(ctx.db, (tx) => this.voidIn({ ...ctx, db: tx }, id, reason));
  }

  /** Voids a transfer: its posting is reversed on the transfer date. */
  async voidIn(txc: TxContext, id: string, reason: string): Promise<BankTransfer> {
    if (!(await this.repo.lockTransfer(txc.db, txc.organisationId, id))) throw notFound('Transfer');
    const t = await this.get(txc, id);
    if (t.status === 'void') throw invalidTransition('Transfer', t.status, 'void');
    const posting = await postingService.activePostingFor(txc, 'bank_transfer', id);
    if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(t.transferDate), reason: `Transfer voided: ${reason}`, idempotencyKey: `bank_transfer:${id}:void` });
    assertVersionedUpdate(await this.repo.updateTransfer(txc.db, txc.organisationId, id, t.version, { status: 'void', voidedAt: new Date(), voidReason: reason }), true, 'Transfer');
    const after = await this.get(txc, id);
    await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'bank_transfer.voided', entityType: 'bank_transfer', entityId: id, metadata: { reason } });
    await this.emit(txc, BankingEvents.transferVoided.eventType, after, `bank_transfer:${id}:voided`);
    return after;
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<BankTransfer> {
    const t = await this.repo.findTransfer(ctx.db, ctx.organisationId, id);
    if (!t) throw notFound('Transfer');
    return t;
  }

  list(ctx: ServiceContext, f: { accountId?: string | undefined; from?: string | undefined; to?: string | undefined }, page: PageQuery) {
    return this.repo.listTransfers(
      ctx.db,
      ctx.organisationId,
      { accountId: f.accountId, from: f.from ? toDbDate(f.from) : undefined, to: f.to ? toDbDate(f.to) : undefined },
      offsetOf(page),
      page.pageSize,
    );
  }

  private async emit(ctx: TxContext, eventType: string, t: BankTransfer, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'bank_transfer',
      aggregateId: t.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { transferId: t.id, fromAccountId: t.fromAccountId, toAccountId: t.toAccountId, amount: money(t.amount), transferDate: fromDbDate(t.transferDate), status: t.status },
    });
  }
}

export const transferService = new TransferService();
