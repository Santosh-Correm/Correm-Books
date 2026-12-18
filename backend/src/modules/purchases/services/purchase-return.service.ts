import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { Decimal } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, plain, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { BillLine, BillStatus } from '../../../generated/tenant/client.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';
import { storedLineAsInput } from '../../shared/stored-lines.js';
import { vendorService } from '../../vendors/index.js';
import { NOTHING_RETURNED, returnableOf, returnLineInput, type ReturnedOnLine } from '../domain/purchase-returns.js';
import { PurchaseEvents } from '../events/purchases.events.js';
import type { BillFull } from '../repositories/bill.repository.js';
import { PurchaseReturnRepository, type PurchaseReturnFilter, type PurchaseReturnFull } from '../repositories/purchase-return.repository.js';
import type { VendorCreditFull } from '../repositories/vendor-credit.repository.js';
import type { PurchaseReturnCreateInput, PurchaseReturnUpdateInput } from '../validators/purchase-return.schema.js';
import { billService } from './bill.service.js';
import { computePurchaseDocument } from './purchase-document.js';
import { vendorCreditService } from './vendor-credit.service.js';

registerUniqueConstraint('purchase_returns_number_key', 'A purchase return with this number already exists.', 'purchaseReturnNumber');

/** Bills goods can be returned against: approved (posted), not void. */
const RETURNABLE_BILL: readonly BillStatus[] = ['open', 'partially_paid', 'paid'];
export const billAcceptsReturns = (status: BillStatus): boolean => RETURNABLE_BILL.includes(status);

/** A return is credited while the vendor credit made from it exists and is not void. */
export const isCredited = (r: Pick<PurchaseReturnFull, 'vendorCredit'>): boolean => r.vendorCredit !== null && r.vendorCredit.status !== 'void';

/** The status shown to users: the stored one, or "credited" for a returned return with a live vendor credit. */
export const displayStatusOf = (r: Pick<PurchaseReturnFull, 'status' | 'vendorCredit'>): 'draft' | 'returned' | 'credited' | 'void' =>
  r.status === 'returned' && isCredited(r) ? 'credited' : r.status;

export interface ReturnableLine {
  line: BillLine;
  billed: Decimal;
  returned: Decimal;
  returnable: Decimal;
}

export interface ReturnableView {
  bill: BillFull;
  lines: ReturnableLine[];
}

interface ReturnFields {
  returnDate?: string | undefined;
  reason?: string | null | undefined;
  notes?: string | null | undefined;
  lines: readonly { billLineId: string; quantity: string }[];
}

/**
 * Module 4 — purchase returns: goods sent back to a vendor against an approved
 * bill, line by line. The return posts nothing; its financial effect is the
 * vendor credit (debit note) made from it, which posts when approved.
 *
 *   draft → returned (goods sent back) → [credited: a vendor credit that is not void exists]
 *   returned and not credited → void;   drafts are deleted instead
 *
 * No bill line is returned beyond its billed quantity, counting every other
 * return of the bill that is not void (drafts included); the bill row is
 * locked while that is checked.
 */
export class PurchaseReturnService {
  constructor(private readonly repo = new PurchaseReturnRepository()) {}

  async create(ctx: ServiceContext, input: PurchaseReturnCreateInput): Promise<PurchaseReturnFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input.billId, input);
      const purchaseReturnNumber = await settingsService.nextNumber(txc, 'purchase_return');
      const pr = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, purchaseReturnNumber, status: 'draft' }, prepared.lineRows(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'purchase_return.created',
        entityType: 'purchase_return',
        entityId: pr.id,
        metadata: { purchaseReturnNumber, billId: pr.billId, billNumber: pr.bill.billNumber, total: money(pr.total) },
      });
      return pr;
    });
  }

  async update(ctx: ServiceContext, id: string, input: PurchaseReturnUpdateInput): Promise<PurchaseReturnFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition('Purchase return', displayStatusOf(before), 'edited (only drafts can be edited)');
      const merged: ReturnFields = {
        returnDate: input.returnDate ?? fromDbDate(before.returnDate),
        reason: input.reason === undefined ? before.reason : input.reason,
        notes: input.notes === undefined ? before.notes : input.notes,
        lines: input.lines ?? before.lines.map((l) => ({ billLineId: l.billLineId, quantity: plain(l.quantity) })),
      };
      const prepared = await this.prepare(txc, before.billId, merged, id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, prepared.header), true, 'Purchase return');
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'purchase_return.updated',
        entityType: 'purchase_return',
        entityId: id,
        changes: { total: { from: money(before.total), to: money(after.total) }, returnDate: { from: fromDbDate(before.returnDate), to: fromDbDate(after.returnDate) } },
      });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const pr = await this.locked({ ...ctx, db: tx }, id);
      if (pr.status !== 'draft' || !(await this.repo.delete(tx, ctx.organisationId, id))) {
        throw invalidTransition('Purchase return', displayStatusOf(pr), 'deleted (only drafts can be deleted; void it instead)');
      }
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_return.deleted', entityType: 'purchase_return', entityId: id, metadata: { purchaseReturnNumber: pr.purchaseReturnNumber } });
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'purchase_return', id);
    });
  }

  /** The goods were sent back: draft → returned. Nothing is posted. */
  async markReturned(ctx: ServiceContext, id: string, version: number): Promise<PurchaseReturnFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const pr = await this.locked(txc, id);
      if (pr.status !== 'draft') throw invalidTransition('Purchase return', displayStatusOf(pr), 'returned');
      // The bill may have been voided since the draft was saved: check it (and the quantities) again.
      const bill = await this.lockedReturnableBill(txc, pr.billId);
      await this.checkQuantities(txc, bill, pr.lines.map((l) => ({ billLineId: l.billLineId, quantity: plain(l.quantity) })), id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'returned', returnedAt: new Date() }), true, 'Purchase return');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_return.returned', entityType: 'purchase_return', entityId: id, metadata: { purchaseReturnNumber: pr.purchaseReturnNumber, total: money(pr.total) } });
      await this.emit(txc, PurchaseEvents.purchaseReturnReturned.eventType, after, `purchase_return:${id}:returned`);
      return after;
    });
  }

  /** Voids a returned return that is not credited (its quantities can be returned again). */
  async void(ctx: ServiceContext, id: string, input: { version: number; reason: string }): Promise<PurchaseReturnFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const pr = await this.locked(txc, id);
      if (pr.status !== 'returned') throw invalidTransition('Purchase return', pr.status, pr.status === 'draft' ? 'void (delete the draft instead)' : 'void');
      if (isCredited(pr)) {
        throw businessRule('purchase_return_credited', `Purchase return ${pr.purchaseReturnNumber} has vendor credit ${pr.vendorCredit?.vendorCreditNumber ?? ''}; void or delete that vendor credit first.`);
      }
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { status: 'void', voidedAt: new Date(), voidReason: input.reason }), true, 'Purchase return');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_return.voided', entityType: 'purchase_return', entityId: id, metadata: { purchaseReturnNumber: pr.purchaseReturnNumber, reason: input.reason } });
      await this.emit(txc, PurchaseEvents.purchaseReturnVoided.eventType, after, `purchase_return:${id}:voided`);
      return after;
    });
  }

  /**
   * Creates a draft vendor credit (debit note) for the returned goods, in the
   * same transaction, and links it to the return. The vendor credit posts when
   * it is approved; while it is not void the return counts as credited.
   */
  async createVendorCredit(ctx: ServiceContext, id: string): Promise<VendorCreditFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const pr = await this.locked(txc, id);
      if (pr.status !== 'returned') {
        throw businessRule('purchase_return_not_returned', `Purchase return ${pr.purchaseReturnNumber} is ${pr.status}; mark the goods as returned before creating the vendor credit.`);
      }
      if (isCredited(pr)) throw businessRule('purchase_return_credited', `Purchase return ${pr.purchaseReturnNumber} already has vendor credit ${pr.vendorCredit?.vendorCreditNumber ?? ''}.`);
      const returnDate = fromDbDate(pr.returnDate);
      const today = todayIst();
      const vc = await vendorCreditService.createIn(
        txc,
        {
          vendorId: pr.vendorId,
          vendorCreditDate: today > returnDate ? today : returnDate,
          billId: pr.billId,
          reason: `Purchase return ${pr.purchaseReturnNumber}`,
          sourceOfSupply: pr.sourceOfSupply,
          reverseCharge: pr.reverseCharge,
          taxInclusive: pr.taxInclusive,
          notes: pr.notes,
          lines: pr.lines.map((l) => storedLineAsInput(l)),
        },
        { purchaseReturnId: id, purchaseReturnNumber: pr.purchaseReturnNumber },
      );
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, pr.version, { vendorCreditId: vc.id }), true, 'Purchase return');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'purchase_return.credited',
        entityType: 'purchase_return',
        entityId: id,
        metadata: { purchaseReturnNumber: pr.purchaseReturnNumber, vendorCreditId: vc.id, vendorCreditNumber: vc.vendorCreditNumber },
      });
      await emitEvent(tx, ctx.organisationId, {
        eventType: PurchaseEvents.purchaseReturnCredited.eventType,
        aggregateType: 'purchase_return',
        aggregateId: id,
        idempotencyKey: `purchase_return:${id}:credited:${vc.id}`,
        correlationId: ctx.actor.requestId,
        payload: { ...this.payloadOf(after), vendorCreditId: vc.id, vendorCreditNumber: vc.vendorCreditNumber },
      });
      return vc;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<PurchaseReturnFull> {
    const pr = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!pr) throw notFound('Purchase return');
    return pr;
  }

  list(ctx: ServiceContext, f: PurchaseReturnFilter, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  /** Per bill line: billed, already returned (other returns that are not void) and still returnable. */
  async returnable(ctx: Pick<TxContext, 'db' | 'organisationId'>, billId: string, excludePurchaseReturnId?: string): Promise<ReturnableView> {
    const bill = await billService.get(ctx, billId);
    const returned = await this.repo.returnedPerBillLine(ctx.db, ctx.organisationId, billId, excludePurchaseReturnId);
    return { bill, lines: bill.lines.map((line) => ({ line, ...returnableOf(line.quantity, returned.get(line.id) ?? NOTHING_RETURNED) })) };
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<PurchaseReturnFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Purchase return');
    return this.get(ctx, id);
  }

  /** Locks the bill and checks goods can be returned against it. */
  private async lockedReturnableBill(ctx: TxContext, billId: string): Promise<BillFull> {
    const bill = (await this.repo.lockBill(ctx.db, ctx.organisationId, billId)) ? await billService.find(ctx, billId) : null;
    if (!bill) throw businessRule('bill_unknown', 'The bill does not exist.');
    if (!billAcceptsReturns(bill.status)) {
      throw businessRule('bill_not_approved', `Bill ${bill.billNumber} is ${bill.status}; goods can be returned only against an approved bill.`, { billStatus: bill.status });
    }
    return bill;
  }

  /** Every line within what is left of its bill line; returns what other returns already took, per bill line. */
  private async checkQuantities(ctx: TxContext, bill: BillFull, lines: ReturnFields['lines'], excludeId?: string): Promise<Map<string, ReturnedOnLine>> {
    const seen = new Set<string>();
    for (const l of lines) {
      if (seen.has(l.billLineId)) throw businessRule('bill_line_repeated', 'Each bill line can appear once on a purchase return; enter its total quantity on one line.', { billLineId: l.billLineId });
      seen.add(l.billLineId);
      if (!bill.lines.some((b) => b.id === l.billLineId)) throw businessRule('bill_line_unknown', `A line refers to a line that is not on bill ${bill.billNumber}.`, { billLineId: l.billLineId });
    }
    const returned = await this.repo.returnedPerBillLine(ctx.db, ctx.organisationId, bill.id, excludeId);
    for (const l of lines) {
      const billLine = bill.lines.find((b) => b.id === l.billLineId) as BillLine;
      const q = returnableOf(billLine.quantity, returned.get(l.billLineId) ?? NOTHING_RETURNED);
      if (q.returnable.lt(l.quantity)) {
        throw businessRule(
          'return_quantity_exceeded',
          `"${billLine.description}": ${q.billed.toString()} billed, ${q.returned.toString()} already on other returns; at most ${q.returnable.toString()} more can be returned.`,
          { billLineId: l.billLineId, billed: q.billed.toString(), alreadyReturned: q.returned.toString(), returnable: q.returnable.toString(), requested: l.quantity },
        );
      }
    }
    return returned;
  }

  /** Checks the bill, the vendor and the quantities, and values the lines as they were billed. */
  private async prepare(ctx: TxContext, billId: string, input: ReturnFields, excludeId?: string) {
    const bill = await this.lockedReturnableBill(ctx, billId);
    const vendor = await vendorService.requireActive(ctx, bill.vendorId);
    const returnDate = input.returnDate ?? todayIst();
    if (returnDate < fromDbDate(bill.billDate)) throw businessRule('invalid_date', `A purchase return cannot be dated before its bill (${fromDbDate(bill.billDate)}).`);
    const returned = await this.checkQuantities(ctx, bill, input.lines, excludeId);
    // Bill line order, whatever order the lines were sent in.
    const ordered = [...input.lines]
      .map((l) => ({ ...l, billLine: bill.lines.find((b) => b.id === l.billLineId) as BillLine }))
      .sort((a, b) => a.billLine.lineNumber - b.billLine.lineNumber);
    const lines = ordered.map((l) => returnLineInput(l.billLine, new Decimal(l.quantity), returned.get(l.billLineId) ?? NOTHING_RETURNED));
    // Valued with the bill's own GST facts (treatment, GSTIN, source of supply, reverse charge), not the vendor's current ones.
    const doc = await computePurchaseDocument(ctx, { ...vendor, gstTreatment: bill.gstTreatment, gstin: bill.vendorGstin }, { sourceOfSupply: bill.sourceOfSupply, reverseCharge: bill.reverseCharge, taxInclusive: bill.taxInclusive, lines });
    return {
      header: {
        ...doc.header,
        vendorId: bill.vendorId,
        billId: bill.id,
        returnDate: toDbDate(returnDate),
        reason: input.reason ?? null,
        notes: input.notes ?? null,
      },
      lineRows: (organisationId: number) => doc.lineRows(organisationId).map((row, i) => ({ ...row, billLineId: ordered[i]?.billLineId as string })),
    };
  }

  private payloadOf(pr: PurchaseReturnFull) {
    return { purchaseReturnId: pr.id, purchaseReturnNumber: pr.purchaseReturnNumber, vendorId: pr.vendorId, billId: pr.billId, total: money(pr.total), status: displayStatusOf(pr) };
  }

  private async emit(ctx: TxContext, eventType: string, pr: PurchaseReturnFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, { eventType, aggregateType: 'purchase_return', aggregateId: pr.id, idempotencyKey: key, correlationId: ctx.actor.requestId, payload: this.payloadOf(pr) });
  }
}

export const purchaseReturnService = new PurchaseReturnService();
