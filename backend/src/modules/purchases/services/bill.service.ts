import { businessRule, conflict, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import type { Decimal } from '../../../common/money/money.js';
import { ZERO, dec, toAmountString } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { addDays, fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { BillStatus, GstTreatment } from '../../../generated/tenant/client.js';
import { postingService, type PostingLineInput } from '../../accounting/index.js';
import { FOREIGN_STATE_CODE, supplyTypeOf } from '../../gst/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { computeDocumentLines, totalsByAccount } from '../../shared/document-lines.js';
import { settle } from '../../shared/settlement.js';
import { vendorService } from '../../vendors/index.js';
import { PurchaseEvents } from '../events/purchases.events.js';
import { BillRepository, type BillFilter, type BillFull } from '../repositories/bill.repository.js';
import type { BillCreateInput, BillUpdateInput } from '../validators/purchases.schema.js';

registerUniqueConstraint('bills_vendor_number_key', 'This vendor already has a bill with this number (possible duplicate entry).', 'billNumber');

/**
 * Vendors that may charge GST on their own invoice. Composition dealers may not
 * collect tax (CGST Act s.10(4)); unregistered parties and consumers have no
 * GSTIN; overseas suppliers do not charge Indian GST (imports of services are
 * taxed under reverse charge instead).
 */
const VENDOR_MAY_CHARGE_GST: ReadonlySet<GstTreatment> = new Set(['registered_business', 'special_economic_zone', 'deemed_export']);

const OPEN: readonly BillStatus[] = ['open', 'partially_paid'];

/**
 * Module 4 — bills (vendor invoices). Lifecycle: draft → open (approved and
 * posted) → partially paid → paid; an open bill without payments can be voided.
 *
 * Posting at approval:
 *   Dr expense/asset account(s)       taxable value (plus the tax when it cannot be claimed)
 *   Dr Input CGST / SGST / IGST       tax, when the organisation can claim input tax credit
 *   Cr GST Payable (reverse charge)   tax, for reverse-charge bills
 *   Cr Accounts Payable (vendor)      bill total (excludes reverse-charge tax)
 *   Dr/Cr Rounding Off                round-off, if any
 */
export class BillService {
  constructor(private readonly repo = new BillRepository()) {}

  async create(ctx: ServiceContext, input: BillCreateInput): Promise<BillFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input);
      const bill = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, billNumber: input.billNumber, status: 'draft' }, prepared.lineRows(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bill.created', entityType: 'bill', entityId: bill.id, metadata: { billNumber: bill.billNumber, total: money(bill.total) } });
      return bill;
    });
  }

  async update(ctx: ServiceContext, id: string, input: BillUpdateInput): Promise<BillFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition('Bill', before.status, 'edited (only drafts can be edited; void the bill instead)');
      const merged: BillCreateInput = {
        vendorId: input.vendorId ?? before.vendorId,
        billNumber: input.billNumber ?? before.billNumber,
        billDate: input.billDate ?? fromDbDate(before.billDate),
        dueDate: input.dueDate === undefined ? (input.billDate || input.paymentTermDays !== undefined ? undefined : fromDbDate(before.dueDate)) : input.dueDate,
        paymentTermDays: input.paymentTermDays ?? before.paymentTermDays,
        orderNumber: input.orderNumber === undefined ? before.orderNumber : input.orderNumber,
        sourceOfSupply: input.sourceOfSupply ?? (input.vendorId ? undefined : before.sourceOfSupply),
        reverseCharge: input.reverseCharge ?? before.reverseCharge,
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        lines:
          input.lines ??
          before.lines.map((l) => ({
            itemId: l.itemId, description: l.description, hsnSac: l.hsnSac, quantity: l.quantity.toString(), unit: l.unit, rate: l.rate.toString(),
            discountType: l.discountType, discountValue: l.discountValue?.toString() ?? null, taxRateId: l.taxRateId, accountId: l.accountId,
          })),
      };
      const prepared = await this.prepare(txc, merged);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, billNumber: merged.billNumber }), true, 'Bill');
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'bill.updated',
        entityType: 'bill',
        entityId: id,
        changes: { total: { from: money(before.total), to: money(after.total) }, vendorId: { from: before.vendorId, to: after.vendorId } },
      });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const bill = await this.locked({ ...ctx, db: tx }, id);
      if (bill.status !== 'draft') throw invalidTransition('Bill', bill.status, 'deleted (only drafts can be deleted; void it instead)');
      await this.repo.delete(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bill.deleted', entityType: 'bill', entityId: id, metadata: { billNumber: bill.billNumber } });
    });
  }

  /** Approves a draft (status "open") and posts it in the same transaction. */
  async approve(ctx: ServiceContext, id: string, version: number): Promise<BillFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const bill = await this.locked(txc, id);
      if (bill.status !== 'draft') throw invalidTransition('Bill', bill.status, 'approved');
      if (bill.version !== version) throw conflict('Bill was changed by someone else. Reload it and try again.');
      await vendorService.requireActive(txc, bill.vendorId);
      await this.post(txc, bill);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'open', approvedAt: new Date() }), true, 'Bill');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bill.approved', entityType: 'bill', entityId: id, metadata: { billNumber: bill.billNumber, total: money(bill.total) } });
      await this.emit(txc, PurchaseEvents.billApproved.eventType, after, `bill:${id}:approved`);
      return after;
    });
  }

  /** Voids an unpaid bill: its posting is reversed on the bill date (refused if that date is locked). */
  async void(ctx: ServiceContext, id: string, reason: string): Promise<BillFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const bill = await this.locked(txc, id);
      if (!OPEN.includes(bill.status) && bill.status !== 'paid') throw invalidTransition('Bill', bill.status, 'void');
      if (!dec(money(bill.amountPaid)).isZero()) throw conflict('Payments are applied to this bill; void those payments first.');
      const posting = await postingService.activePostingFor(txc, 'bill', id);
      if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(bill.billDate), reason: `Bill ${bill.billNumber} voided: ${reason}`, idempotencyKey: `bill:${id}:void` });
      await this.repo.update(tx, ctx.organisationId, id, bill.version, { status: 'void', voidedAt: new Date(), voidReason: reason });
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bill.voided', entityType: 'bill', entityId: id, metadata: { reason } });
      await this.emit(txc, PurchaseEvents.billVoided.eventType, after, `bill:${id}:voided`);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<BillFull> {
    const bill = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!bill) throw notFound('Bill');
    return bill;
  }

  list(ctx: ServiceContext, f: BillFilter, sort: Parameters<BillRepository['list']>[3], page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, sort, offsetOf(page), page.pageSize);
  }

  /** Applies (positive) or releases (negative) a vendor payment amount; the bill row is locked first. */
  async applyPayment(ctx: TxContext, billId: string, vendorId: string, amount: Decimal): Promise<BillFull> {
    const bill = await this.locked(ctx, billId);
    if (bill.vendorId !== vendorId) throw businessRule('bill_other_vendor', `Bill ${bill.billNumber} belongs to another vendor.`);
    if (amount.gt(0) && !OPEN.includes(bill.status)) throw businessRule('bill_not_open', `Bill ${bill.billNumber} is ${bill.status} and cannot receive payments.`);
    const { paid, balance } = settle({ number: `bill ${bill.billNumber}`, total: money(bill.total), amountPaid: money(bill.amountPaid), balanceDue: money(bill.balanceDue) }, amount);
    const status: BillStatus = balance.isZero() ? 'paid' : paid.isZero() ? 'open' : 'partially_paid';
    await this.repo.update(ctx.db, ctx.organisationId, billId, bill.version, { amountPaid: toAmountString(paid), balanceDue: toAmountString(balance), status });
    const after = await this.get(ctx, billId);
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType: PurchaseEvents.billPaymentApplied.eventType,
      aggregateType: 'bill',
      aggregateId: billId,
      idempotencyKey: `bill:${billId}:payment:v${String(after.version)}`,
      correlationId: ctx.actor.requestId,
      payload: { billId, billNumber: after.billNumber, vendorId, total: money(after.total), status: after.status, amountApplied: toAmountString(amount), balanceDue: money(after.balanceDue) },
    });
    return after;
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<BillFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Bill');
    return this.get(ctx, id);
  }

  private async prepare(ctx: TxContext, input: BillCreateInput) {
    const vendor = await vendorService.requireActive(ctx, input.vendorId);
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const billDate = input.billDate ?? todayIst();
    const terms = input.paymentTermDays ?? vendor.paymentTermDays ?? (await settingsService.defaultTermDays(ctx.db, ctx.organisationId));
    const dueDate = input.dueDate ?? addDays(billDate, terms);
    if (dueDate < billDate) throw businessRule('due_before_date', 'The due date cannot be before the bill date.');
    const sourceOfSupply = input.sourceOfSupply ?? vendor.sourceOfSupply;
    if (!sourceOfSupply) throw businessRule('source_of_supply_required', "Set the vendor's source of supply (the state the goods or services come from).");
    const reverseCharge = input.reverseCharge ?? false;
    const taxInclusive = input.taxInclusive ?? false;
    if (reverseCharge && !settings.gstRegistered) {
      throw businessRule('reverse_charge_requires_registration', 'Reverse charge applies to GST-registered recipients. Turn on GST registration in Settings first.');
    }
    if (reverseCharge && taxInclusive) throw businessRule('reverse_charge_tax_inclusive', 'Reverse-charge bills are entered at the price before tax.');
    const gstAllowed = reverseCharge || VENDOR_MAY_CHARGE_GST.has(vendor.gstTreatment);
    if (gstAllowed && !settings.stateCode) throw businessRule('organisation_state_required', "Set your business state in Settings; it decides whether CGST/SGST or IGST applies.");
    const supplyType = vendor.gstTreatment === 'overseas' || sourceOfSupply === FOREIGN_STATE_CODE ? 'inter_state' : supplyTypeOf(sourceOfSupply, settings.stateCode);
    const computed = await computeDocumentLines(ctx, input.lines, {
      use: 'purchase',
      supplyType,
      taxInclusive,
      roundTotalToRupee: settings.roundOffTotals && !reverseCharge,
      gstAllowed,
    });
    const t = computed.totals;
    const total = reverseCharge ? toAmountString(dec(t.taxableTotal).plus(dec(t.roundOff))) : t.total;
    return {
      header: {
        vendorId: vendor.id,
        billDate: toDbDate(billDate),
        dueDate: toDbDate(dueDate),
        paymentTermDays: terms,
        orderNumber: input.orderNumber ?? null,
        sourceOfSupply,
        supplyType,
        gstTreatment: vendor.gstTreatment,
        vendorGstin: vendor.gstin,
        reverseCharge,
        taxInclusive,
        subTotal: t.subTotal,
        discountTotal: t.discountTotal,
        taxableTotal: t.taxableTotal,
        cgstTotal: t.cgstTotal,
        sgstTotal: t.sgstTotal,
        igstTotal: t.igstTotal,
        taxTotal: t.taxTotal,
        roundOff: t.roundOff,
        total,
        amountPaid: '0',
        balanceDue: total,
        notes: input.notes ?? null,
      },
      lineRows: (organisationId: number) => computed.lines.map(({ taxKind: _k, ...l }) => ({ ...l, organisationId })),
    };
  }

  private async post(ctx: TxContext, bill: BillFull): Promise<void> {
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const claimable = settings.gstRegistered && !settings.compositionScheme;
    const taxOf = (l: BillFull['lines'][number]) => dec(money(l.cgstAmount)).plus(dec(money(l.sgstAmount))).plus(dec(money(l.igstAmount)));
    const costLines = bill.lines.map((l) => ({ accountId: l.accountId, cost: toAmountString((claimable ? dec(money(l.taxableAmount)) : dec(money(l.taxableAmount)).plus(taxOf(l)))) }));
    const byAccount = totalsByAccount(costLines, (l) => l.cost);
    const lines: PostingLineInput[] = [...byAccount].map(([accountId, amount]) => ({ accountId, debit: amount }));
    if (claimable) {
      lines.push(
        { systemKey: 'input_cgst', debit: money(bill.cgstTotal), taxComponent: 'cgst' },
        { systemKey: 'input_sgst', debit: money(bill.sgstTotal), taxComponent: 'sgst' },
        { systemKey: 'input_igst', debit: money(bill.igstTotal), taxComponent: 'igst' },
      );
    }
    if (bill.reverseCharge) {
      lines.push(
        { systemKey: 'reverse_charge_payable', credit: money(bill.cgstTotal), taxComponent: 'cgst' },
        { systemKey: 'reverse_charge_payable', credit: money(bill.sgstTotal), taxComponent: 'sgst' },
        { systemKey: 'reverse_charge_payable', credit: money(bill.igstTotal), taxComponent: 'igst' },
      );
    }
    lines.push({ systemKey: 'accounts_payable', credit: money(bill.total), vendorId: bill.vendorId, description: `Bill ${bill.billNumber}` });
    const roundOff = dec(money(bill.roundOff));
    if (roundOff.gt(0)) lines.push({ systemKey: 'round_off', debit: toAmountString(roundOff) });
    if (roundOff.lt(0)) lines.push({ systemKey: 'round_off', credit: toAmountString(roundOff.negated()) });

    const debits = lines.reduce((s, l) => s.plus(dec(l.debit ?? '0')), ZERO);
    if (debits.isZero()) return; // a zero-value bill has nothing to post
    await postingService.post(ctx, {
      sourceModule: 'purchases',
      sourceType: 'bill',
      sourceId: bill.id,
      sourceNumber: bill.billNumber,
      idempotencyKey: `bill:${bill.id}:post`,
      transactionDate: fromDbDate(bill.billDate),
      description: `Bill ${bill.billNumber} from ${bill.vendor.displayName}${bill.reverseCharge ? ' (reverse charge)' : ''}`,
      reference: bill.orderNumber,
      lines,
    });
  }

  private async emit(ctx: TxContext, eventType: string, bill: BillFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'bill',
      aggregateId: bill.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { billId: bill.id, billNumber: bill.billNumber, vendorId: bill.vendorId, total: money(bill.total), status: bill.status },
    });
  }
}

export const billService = new BillService();
