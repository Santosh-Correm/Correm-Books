import { badRequest, businessRule, conflict, notFound, validationFailed } from '../../../common/errors/app-error.js';
import { dec } from '../../../common/money/money.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, fromDbDateOrNull, money, nameKey, toDbDate } from '../../../common/utils/db-values.js';
import { partyListProblems } from '../../../common/validation/party.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Customer } from '../../../generated/tenant/client.js';
import { accountService, ledgerService, postingService } from '../../accounting/index.js';
import { defaultStateCode, gstTreatmentProblems } from '../../gst/index.js';
import { auditService, diffFields } from '../../security/index.js';
import { CustomerEvents } from '../events/customer.events.js';
import { CustomerRepository, type CustomerFilter, type CustomerFull } from '../repositories/customer.repository.js';
import type { CustomerCreateInput, CustomerUpdateInput } from '../validators/customer.schema.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';

registerUniqueConstraint('customers_name_key', 'A customer with this display name already exists.', 'displayName');

const AUDITED = [
  'customerType', 'displayName', 'salutation', 'firstName', 'lastName', 'companyName', 'email', 'phone', 'mobile', 'website', 'gstTreatment',
  'gstin', 'pan', 'placeOfSupply', 'paymentTermDays', 'creditLimit', 'openingBalance', 'openingBalanceDate', 'notes', 'status',
] as const;

/** For receivable balances that include every posting, whatever its date. */
const END_OF_TIME = '9999-12-31';

/**
 * Module 1 — customers. Owns the customer master; posts opening balances
 * through the accounting engine; answers receivable questions from the ledger.
 */
export class CustomerService {
  constructor(private readonly repo = new CustomerRepository()) {}

  async create(ctx: ServiceContext, input: CustomerCreateInput): Promise<CustomerFull> {
    return inTransaction(ctx.db, (tx) => this.createIn({ ...ctx, db: tx }, input));
  }

  private async createIn(ctx: TxContext, input: CustomerCreateInput): Promise<CustomerFull> {
    const normalised = this.normalise(input);
    const { addresses = [], contactPersons = [], ...fields } = normalised;
    const customer = await this.repo.create(
      ctx.db,
      {
        ...fields,
        organisationId: ctx.organisationId,
        displayName: fields.displayName.trim(),
        nameKey: nameKey(fields.displayName),
        openingBalance: fields.openingBalance ?? '0',
        openingBalanceDate: fields.openingBalanceDate ? toDbDate(fields.openingBalanceDate) : null,
      },
      addresses,
      contactPersons,
    );
    await this.syncOpeningBalance(ctx, customer);
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'customer.created', entityType: 'customer', entityId: customer.id, metadata: { displayName: customer.displayName } });
    await this.emit(ctx, CustomerEvents.created.eventType, customer);
    return customer;
  }

  async update(ctx: ServiceContext, id: string, input: CustomerUpdateInput): Promise<CustomerFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.get(txc, id);
      const merged = this.normalise({
        ...this.toInput(before),
        ...Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([k, v]) => k !== 'version' && v !== undefined)),
      });
      const { addresses, contactPersons, ...fields } = merged;
      const count = await this.repo.update(tx, ctx.organisationId, id, input.version, {
        ...fields,
        displayName: fields.displayName.trim(),
        nameKey: nameKey(fields.displayName),
        openingBalance: fields.openingBalance ?? '0',
        openingBalanceDate: fields.openingBalanceDate ? toDbDate(fields.openingBalanceDate) : null,
      });
      assertVersionedUpdate(count, true, 'Customer');
      if (input.addresses) await this.repo.replaceAddresses(tx, ctx.organisationId, id, addresses ?? []);
      if (input.contactPersons) await this.repo.replaceContacts(tx, ctx.organisationId, id, contactPersons ?? []);
      const after = await this.get(txc, id);
      await this.syncOpeningBalance(txc, after);
      const changes = diffFields(this.auditView(before), this.auditView(after), AUDITED);
      if (changes || input.addresses || input.contactPersons) {
        await auditService.record(tx, ctx.organisationId, ctx.actor, {
          action: 'customer.updated',
          entityType: 'customer',
          entityId: id,
          changes,
          metadata: { addressesReplaced: Boolean(input.addresses), contactsReplaced: Boolean(input.contactPersons) },
        });
        await this.emit(txc, CustomerEvents.updated.eventType, after);
      }
      return after;
    });
  }

  async setStatus(ctx: ServiceContext, id: string, version: number, status: 'active' | 'inactive'): Promise<CustomerFull> {
    return inTransaction(ctx.db, async (tx) => {
      const before = await this.get({ ...ctx, db: tx }, id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status }), true, 'Customer');
      const after = await this.get({ ...ctx, db: tx }, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: `customer.${status === 'active' ? 'activated' : 'deactivated'}`, entityType: 'customer', entityId: id, changes: { status: { from: before.status, to: status } } });
      await this.emit({ ...ctx, db: tx }, CustomerEvents.updated.eventType, after);
      return after;
    });
  }

  /** Deletes a customer that was never used; otherwise it can only be deactivated. */
  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const customer = await this.get({ ...ctx, db: tx }, id);
      if (await this.repo.hasActivity(tx, ctx.organisationId, id)) throw conflict('This customer has transactions or an opening balance; deactivate it instead.');
      await this.repo.delete(tx, ctx.organisationId, id);
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'customer', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'customer.deleted', entityType: 'customer', entityId: id, metadata: { displayName: customer.displayName } });
      await this.emit({ ...ctx, db: tx }, CustomerEvents.deleted.eventType, customer);
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<CustomerFull> {
    const c = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!c) throw notFound('Customer');
    return c;
  }

  /** For documents: the customer must exist in this organisation and be active. */
  async requireActive(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<CustomerFull> {
    const c = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!c) throw businessRule('customer_unknown', 'The customer does not exist.');
    if (c.status !== 'active') throw businessRule('customer_inactive', `Customer "${c.displayName}" is inactive.`);
    return c;
  }

  async list(ctx: ServiceContext, filter: CustomerFilter, sort: { field: 'displayName' | 'createdAt'; direction: 'asc' | 'desc' }, page: PageQuery) {
    const { rows, total } = await this.repo.list(ctx.db, ctx.organisationId, filter, sort, offsetOf(page), page.pageSize);
    const balances = await ledgerService.partyBalances(ctx.db, ctx.organisationId, 'customer', END_OF_TIME, rows.map((r) => r.id));
    return { rows: rows.map((r) => ({ customer: r, receivable: balances.get(r.id) ?? '0.00' })), total };
  }

  /** Outstanding receivable from the ledger (negative = the customer has credit with us). */
  receivable(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string, asOf = END_OF_TIME): Promise<string> {
    return ledgerService.partyBalance(ctx.db, ctx.organisationId, 'customer', id, asOf);
  }

  possibleDuplicates(ctx: ServiceContext, q: { displayName?: string | undefined; gstin?: string | undefined; pan?: string | undefined; email?: string | undefined; excludeId?: string | undefined }) {
    return this.repo.possibleDuplicates(
      ctx.db,
      ctx.organisationId,
      {
        ...(q.displayName ? { nameKey: nameKey(q.displayName) } : {}),
        ...(q.gstin ? { gstin: q.gstin } : {}),
        ...(q.pan ? { pan: q.pan } : {}),
        ...(q.email ? { email: q.email } : {}),
      },
      q.excludeId,
    );
  }

  /** Statement of account from the receivable ledger: opening balance, transactions, closing balance. */
  async statement(ctx: ServiceContext, id: string, from: string, to: string, page: PageQuery) {
    if (from > to) throw badRequest('"from" must not be after "to".');
    const customer = await this.get(ctx, id);
    const ar = await accountService.bySystemKey(ctx.db, ctx.organisationId, 'accounts_receivable');
    const ledger = await ledgerService.accountLedger(ctx.db, ctx.organisationId, { accountId: ar.id, from, to, customerId: id, skip: offsetOf(page), take: page.pageSize });
    return {
      customer: { id: customer.id, displayName: customer.displayName, gstin: customer.gstin },
      from,
      to,
      openingBalance: ledger.openingBalance,
      closingBalance: ledger.closingBalance,
      total: ledger.total,
      transactions: ledger.lines.map((l) => ({
        date: l.date,
        type: l.source.type,
        documentId: l.source.id,
        documentNumber: l.source.number,
        description: l.description,
        debit: l.debit,
        credit: l.credit,
        balance: l.balance,
        journalEntryId: l.journalEntryId,
      })),
    };
  }

  /** All-or-nothing import: every row is validated first, then created in one transaction. */
  async import(ctx: ServiceContext, rows: CustomerCreateInput[]): Promise<{ created: number }> {
    const problems = rows.flatMap((row, i) => {
      try {
        this.normalise(row);
        return [];
      } catch (err) {
        return [{ path: `rows.${String(i)}`, message: (err as Error).message, code: 'invalid_row' }];
      }
    });
    const keys = rows.map((r) => nameKey(r.displayName));
    keys.forEach((k, i) => {
      if (keys.indexOf(k) !== i) problems.push({ path: `rows.${String(i)}.displayName`, message: 'Duplicate display name within the file.', code: 'duplicate' });
    });
    if (problems.length > 0) throw validationFailed(problems);
    return inTransaction(
      ctx.db,
      async (tx) => {
        for (const row of rows) await this.createIn({ ...ctx, db: tx }, row);
        await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'customer.imported', entityType: 'customer', metadata: { rows: rows.length } });
        return { created: rows.length };
      },
      { timeoutMs: 120_000 },
    );
  }

  exportAll(ctx: ServiceContext): Promise<CustomerFull[]> {
    return this.repo.all(ctx.db, ctx.organisationId);
  }

  // ---- internals ----------------------------------------------------------------

  /** Validates cross-field rules and fills derived defaults. Throws a 422 on inconsistency. */
  private normalise(input: CustomerCreateInput): CustomerCreateInput & { customerType: 'business' | 'individual' } {
    const placeOfSupply = input.placeOfSupply ?? defaultStateCode({ gstTreatment: input.gstTreatment, gstin: input.gstin ?? null });
    const pan = input.pan ?? (input.gstin ? input.gstin.slice(2, 12) : null);
    const problems = gstTreatmentProblems({ gstTreatment: input.gstTreatment, gstin: input.gstin ?? null, pan, stateCode: placeOfSupply });
    if (problems.length > 0) throw businessRule('gst_details_inconsistent', problems.map((p) => p.message).join(' '), { problems });
    const listProblems = partyListProblems(input.addresses ?? [], input.contactPersons ?? []);
    if (listProblems.length > 0) throw businessRule('contact_details_inconsistent', listProblems.join(' '));
    const opening = input.openingBalance ?? '0';
    if (dec(opening).gt(0) && !input.openingBalanceDate) throw businessRule('opening_balance_date_required', 'An opening balance needs the date it was carried over (usually the day before you start).');
    return {
      ...input,
      customerType: input.customerType ?? 'business',
      placeOfSupply,
      pan,
      openingBalance: opening,
      openingBalanceDate: dec(opening).gt(0) ? (input.openingBalanceDate ?? null) : null,
    };
  }

  /**
   * Keeps the ledger in step with the customer's opening balance: unchanged →
   * nothing; changed → reverse the previous posting and post the new amount.
   */
  private async syncOpeningBalance(ctx: TxContext, c: Customer): Promise<void> {
    const amount = money(c.openingBalance);
    const date = fromDbDateOrNull(c.openingBalanceDate);
    const current = await postingService.activePostingFor(ctx, 'customer_opening_balance', c.id);
    if (current && money(current.totalAmount) === amount && fromDbDate(current.entryDate) === date) return;
    if (!current && amount === '0.00') return;
    if (current) {
      await postingService.reverse(ctx, current.id, { date: fromDbDate(current.entryDate), reason: 'Opening balance changed', idempotencyKey: `customer:${c.id}:opening:v${String(c.version)}:reverse` });
    }
    if (amount !== '0.00' && date) {
      await postingService.post(ctx, {
        sourceModule: 'customers',
        sourceType: 'customer_opening_balance',
        sourceId: c.id,
        sourceNumber: c.displayName,
        idempotencyKey: `customer:${c.id}:opening:v${String(c.version)}`,
        transactionDate: date,
        description: `Opening balance of ${c.displayName}`,
        lines: [
          { systemKey: 'accounts_receivable', debit: amount, customerId: c.id },
          { systemKey: 'opening_balance_offset', credit: amount },
        ],
      });
    }
  }

  private toInput(c: CustomerFull): CustomerCreateInput {
    return {
      customerType: c.customerType,
      displayName: c.displayName,
      salutation: c.salutation,
      firstName: c.firstName,
      lastName: c.lastName,
      companyName: c.companyName,
      email: c.email,
      phone: c.phone,
      mobile: c.mobile,
      website: c.website,
      gstTreatment: c.gstTreatment,
      gstin: c.gstin,
      pan: c.pan,
      placeOfSupply: c.placeOfSupply,
      paymentTermDays: c.paymentTermDays,
      creditLimit: c.creditLimit === null ? null : money(c.creditLimit),
      openingBalance: money(c.openingBalance),
      openingBalanceDate: fromDbDateOrNull(c.openingBalanceDate),
      notes: c.notes,
    };
  }

  private auditView(c: CustomerFull): Record<string, unknown> {
    return { ...this.toInput(c), status: c.status };
  }

  private async emit(ctx: TxContext, eventType: string, c: Customer): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'customer',
      aggregateId: c.id,
      idempotencyKey: `${eventType}:${c.id}:v${String(c.version)}`,
      correlationId: ctx.actor.requestId,
      payload: { customerId: c.id, displayName: c.displayName, version: c.version },
    });
  }
}

export const customerService = new CustomerService();
