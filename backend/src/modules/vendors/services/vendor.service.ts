import { badRequest, businessRule, conflict, notFound, validationFailed } from '../../../common/errors/app-error.js';
import { dec } from '../../../common/money/money.js';
import type { FieldEncryptor } from '../../../common/security/crypto.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, fromDbDateOrNull, money, nameKey, toDbDate } from '../../../common/utils/db-values.js';
import { partyListProblems } from '../../../common/validation/party.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Vendor } from '../../../generated/tenant/client.js';
import { accountService, ledgerService, postingService } from '../../accounting/index.js';
import { defaultStateCode, gstTreatmentProblems } from '../../gst/index.js';
import { auditService, diffFields } from '../../security/index.js';
import { VendorEvents } from '../events/vendor.events.js';
import { VendorRepository, type StoredBankAccount, type VendorFilter, type VendorFull } from '../repositories/vendor.repository.js';
import type { BankAccountInput, VendorCreateInput, VendorUpdateInput } from '../validators/vendor.schema.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';

/** Associated data binding encrypted account numbers to their purpose. */
const BANK_AAD = 'vendor_bank_account';

registerUniqueConstraint('vendors_name_key', 'A vendor with this display name already exists.', 'displayName');

const AUDITED = [
  'displayName', 'salutation', 'firstName', 'lastName', 'companyName', 'email', 'phone', 'mobile', 'website', 'gstTreatment',
  'gstin', 'pan', 'sourceOfSupply', 'paymentTermDays', 'openingBalance', 'openingBalanceDate', 'notes', 'status',
] as const;

/** For payable balances that include every posting, whatever its date. */
const END_OF_TIME = '9999-12-31';

/**
 * Module 2 — vendors. Owns the vendor master; posts opening balances
 * through the accounting engine; answers payable questions from the ledger.
 */
export class VendorService {
  private encryptor: FieldEncryptor | null = null;

  constructor(private readonly repo = new VendorRepository()) {}

  /** Field encryption for bank account numbers (configured at start-up from DATA_ENCRYPTION_KEY). */
  useEncryptor(encryptor: FieldEncryptor): void {
    this.encryptor = encryptor;
  }

  /** Encrypts new account numbers; keeps stored ones referenced by keepAccountNumberOf. */
  private storeBanks(inputs: readonly BankAccountInput[], existing: VendorFull['bankAccounts']): StoredBankAccount[] {
    if (inputs.filter((b) => b.isPrimary).length > 1) throw businessRule('bank_details_inconsistent', 'Only one bank account can be primary.');
    return inputs.map((b) => {
      const common = { accountHolderName: b.accountHolderName, bankName: b.bankName, ifsc: b.ifsc, isPrimary: b.isPrimary };
      if (b.accountNumber !== undefined) {
        if (!this.encryptor) throw new Error('vendor bank accounts: encryption is not configured');
        return { ...common, accountNumberEncrypted: this.encryptor.encrypt(b.accountNumber, BANK_AAD), accountNumberLast4: b.accountNumber.slice(-4) };
      }
      const kept = existing.find((e) => e.id === b.keepAccountNumberOf);
      if (!kept) throw businessRule('bank_account_unknown', 'keepAccountNumberOf does not refer to a bank account of this vendor.');
      return { ...common, accountNumberEncrypted: kept.accountNumberEncrypted, accountNumberLast4: kept.accountNumberLast4 };
    });
  }

  async create(ctx: ServiceContext, input: VendorCreateInput): Promise<VendorFull> {
    return inTransaction(ctx.db, (tx) => this.createIn({ ...ctx, db: tx }, input));
  }

  private async createIn(ctx: TxContext, input: VendorCreateInput): Promise<VendorFull> {
    const normalised = this.normalise(input);
    const { addresses = [], contactPersons = [], bankAccounts = [], ...fields } = normalised;
    const vendor = await this.repo.create(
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
      this.storeBanks(bankAccounts, []),
    );
    await this.syncOpeningBalance(ctx, vendor);
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'vendor.created', entityType: 'vendor', entityId: vendor.id, metadata: { displayName: vendor.displayName } });
    await this.emit(ctx, VendorEvents.created.eventType, vendor);
    return vendor;
  }

  async update(ctx: ServiceContext, id: string, input: VendorUpdateInput): Promise<VendorFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.get(txc, id);
      const merged = this.normalise({
        ...this.toInput(before),
        ...Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([k, v]) => k !== 'version' && v !== undefined)),
      });
      const { addresses, contactPersons, bankAccounts: _banks, ...fields } = merged;
      const count = await this.repo.update(tx, ctx.organisationId, id, input.version, {
        ...fields,
        displayName: fields.displayName.trim(),
        nameKey: nameKey(fields.displayName),
        openingBalance: fields.openingBalance ?? '0',
        openingBalanceDate: fields.openingBalanceDate ? toDbDate(fields.openingBalanceDate) : null,
      });
      assertVersionedUpdate(count, true, 'Vendor');
      if (input.addresses) await this.repo.replaceAddresses(tx, ctx.organisationId, id, addresses ?? []);
      if (input.contactPersons) await this.repo.replaceContacts(tx, ctx.organisationId, id, contactPersons ?? []);
      if (input.bankAccounts) await this.repo.replaceBankAccounts(tx, ctx.organisationId, id, this.storeBanks(input.bankAccounts, before.bankAccounts));
      const after = await this.get(txc, id);
      await this.syncOpeningBalance(txc, after);
      const changes = diffFields(this.auditView(before), this.auditView(after), AUDITED);
      if (changes || input.addresses || input.contactPersons || input.bankAccounts) {
        await auditService.record(tx, ctx.organisationId, ctx.actor, {
          action: 'vendor.updated',
          entityType: 'vendor',
          entityId: id,
          changes,
          metadata: { addressesReplaced: Boolean(input.addresses), contactsReplaced: Boolean(input.contactPersons), bankAccountsReplaced: Boolean(input.bankAccounts) },
        });
        await this.emit(txc, VendorEvents.updated.eventType, after);
      }
      return after;
    });
  }

  async setStatus(ctx: ServiceContext, id: string, version: number, status: 'active' | 'inactive'): Promise<VendorFull> {
    return inTransaction(ctx.db, async (tx) => {
      const before = await this.get({ ...ctx, db: tx }, id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status }), true, 'Vendor');
      const after = await this.get({ ...ctx, db: tx }, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: `vendor.${status === 'active' ? 'activated' : 'deactivated'}`, entityType: 'vendor', entityId: id, changes: { status: { from: before.status, to: status } } });
      await this.emit({ ...ctx, db: tx }, VendorEvents.updated.eventType, after);
      return after;
    });
  }

  /** Deletes a vendor that was never used; otherwise it can only be deactivated. */
  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const vendor = await this.get({ ...ctx, db: tx }, id);
      if (await this.repo.hasActivity(tx, ctx.organisationId, id)) throw conflict('This vendor has transactions or an opening balance; deactivate it instead.');
      await this.repo.delete(tx, ctx.organisationId, id);
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'vendor', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor.deleted', entityType: 'vendor', entityId: id, metadata: { displayName: vendor.displayName } });
      await this.emit({ ...ctx, db: tx }, VendorEvents.deleted.eventType, vendor);
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<VendorFull> {
    const c = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!c) throw notFound('Vendor');
    return c;
  }

  /** For documents: the vendor must exist in this organisation and be active. */
  async requireActive(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<VendorFull> {
    const c = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!c) throw businessRule('vendor_unknown', 'The vendor does not exist.');
    if (c.status !== 'active') throw businessRule('vendor_inactive', `Vendor "${c.displayName}" is inactive.`);
    return c;
  }

  async list(ctx: ServiceContext, filter: VendorFilter, sort: { field: 'displayName' | 'createdAt'; direction: 'asc' | 'desc' }, page: PageQuery) {
    const { rows, total } = await this.repo.list(ctx.db, ctx.organisationId, filter, sort, offsetOf(page), page.pageSize);
    const balances = await ledgerService.partyBalances(ctx.db, ctx.organisationId, 'vendor', END_OF_TIME, rows.map((r) => r.id));
    return { rows: rows.map((r) => ({ vendor: r, payable: balances.get(r.id) ?? '0.00' })), total };
  }

  /** Outstanding payable from the ledger (negative = the vendor has credit with us). */
  payable(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string, asOf = END_OF_TIME): Promise<string> {
    return ledgerService.partyBalance(ctx.db, ctx.organisationId, 'vendor', id, asOf);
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

  /** Statement of account from the payable ledger: opening balance, transactions, closing balance. */
  async statement(ctx: ServiceContext, id: string, from: string, to: string, page: PageQuery) {
    if (from > to) throw badRequest('"from" must not be after "to".');
    const vendor = await this.get(ctx, id);
    const ar = await accountService.bySystemKey(ctx.db, ctx.organisationId, 'accounts_payable');
    const ledger = await ledgerService.accountLedger(ctx.db, ctx.organisationId, { accountId: ar.id, from, to, vendorId: id, skip: offsetOf(page), take: page.pageSize });
    return {
      vendor: { id: vendor.id, displayName: vendor.displayName, gstin: vendor.gstin },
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
  async import(ctx: ServiceContext, rows: VendorCreateInput[]): Promise<{ created: number }> {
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
        await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor.imported', entityType: 'vendor', metadata: { rows: rows.length } });
        return { created: rows.length };
      },
      { timeoutMs: 120_000 },
    );
  }

  exportAll(ctx: ServiceContext): Promise<VendorFull[]> {
    return this.repo.all(ctx.db, ctx.organisationId);
  }

  // ---- internals ----------------------------------------------------------------

  /** Validates cross-field rules and fills derived defaults. Throws a 422 on inconsistency. */
  private normalise(input: VendorCreateInput): VendorCreateInput {
    const sourceOfSupply = input.sourceOfSupply ?? defaultStateCode({ gstTreatment: input.gstTreatment, gstin: input.gstin ?? null });
    const pan = input.pan ?? (input.gstin ? input.gstin.slice(2, 12) : null);
    const problems = gstTreatmentProblems({ gstTreatment: input.gstTreatment, gstin: input.gstin ?? null, pan, stateCode: sourceOfSupply });
    if (problems.length > 0) throw businessRule('gst_details_inconsistent', problems.map((p) => p.message).join(' '), { problems });
    const listProblems = partyListProblems(input.addresses ?? [], input.contactPersons ?? []);
    if (listProblems.length > 0) throw businessRule('contact_details_inconsistent', listProblems.join(' '));
    const opening = input.openingBalance ?? '0';
    if (dec(opening).gt(0) && !input.openingBalanceDate) throw businessRule('opening_balance_date_required', 'An opening balance needs the date it was carried over (usually the day before you start).');
    return { ...input, sourceOfSupply, pan, openingBalance: opening, openingBalanceDate: dec(opening).gt(0) ? (input.openingBalanceDate ?? null) : null };
  }

  /**
   * Keeps the ledger in step with the vendor's opening balance: unchanged →
   * nothing; changed → reverse the previous posting and post the new amount.
   */
  private async syncOpeningBalance(ctx: TxContext, c: Vendor): Promise<void> {
    const amount = money(c.openingBalance);
    const date = fromDbDateOrNull(c.openingBalanceDate);
    const current = await postingService.activePostingFor(ctx, 'vendor_opening_balance', c.id);
    if (current && money(current.totalAmount) === amount && fromDbDate(current.entryDate) === date) return;
    if (!current && amount === '0.00') return;
    if (current) {
      await postingService.reverse(ctx, current.id, { date: fromDbDate(current.entryDate), reason: 'Opening balance changed', idempotencyKey: `vendor:${c.id}:opening:v${String(c.version)}:reverse` });
    }
    if (amount !== '0.00' && date) {
      await postingService.post(ctx, {
        sourceModule: 'vendors',
        sourceType: 'vendor_opening_balance',
        sourceId: c.id,
        sourceNumber: c.displayName,
        idempotencyKey: `vendor:${c.id}:opening:v${String(c.version)}`,
        transactionDate: date,
        description: `Opening balance of ${c.displayName}`,
        lines: [
          { systemKey: 'opening_balance_offset', debit: amount },
          { systemKey: 'accounts_payable', credit: amount, vendorId: c.id },
        ],
      });
    }
  }

  private toInput(c: VendorFull): VendorCreateInput {
    return {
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
      sourceOfSupply: c.sourceOfSupply,
      paymentTermDays: c.paymentTermDays,
      openingBalance: money(c.openingBalance),
      openingBalanceDate: fromDbDateOrNull(c.openingBalanceDate),
      notes: c.notes,
    };
  }

  private auditView(c: VendorFull): Record<string, unknown> {
    return { ...this.toInput(c), status: c.status };
  }

  private async emit(ctx: TxContext, eventType: string, c: Vendor): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'vendor',
      aggregateId: c.id,
      idempotencyKey: `${eventType}:${c.id}:v${String(c.version)}`,
      correlationId: ctx.actor.requestId,
      payload: { vendorId: c.id, displayName: c.displayName, version: c.version },
    });
  }
}

export const vendorService = new VendorService();
