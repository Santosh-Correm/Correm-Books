import { businessRule, notFound } from '../../../common/errors/app-error.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { Decimal, toAmountString } from '../../../common/money/money.js';
import type { FieldEncryptor } from '../../../common/security/crypto.js';
import { toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import type { BankAccount, Prisma } from '../../../generated/tenant/client.js';
import { accountService } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { BANKING_SUBTYPES, BankingRepository, type BankAccountRow } from '../repositories/banking.repository.js';

const ACCOUNT_NUMBER_AAD = 'bank_accounts.account_number';

export type BankingSubtype = (typeof BANKING_SUBTYPES)[number];

export interface BankAccountCreateInput {
  name: string;
  code?: string | null | undefined;
  kind: 'bank' | 'credit_card';
  description?: string | null | undefined;
  bankName?: string | null | undefined;
  accountHolderName?: string | null | undefined;
  accountNumber?: string | null | undefined;
  ifsc?: string | null | undefined;
  branch?: string | null | undefined;
  isPrimary?: boolean | undefined;
}

export interface BankDetailsUpdateInput {
  version?: number | undefined;
  bankName?: string | null | undefined;
  accountHolderName?: string | null | undefined;
  accountNumber?: string | null | undefined;
  ifsc?: string | null | undefined;
  branch?: string | null | undefined;
  isPrimary?: boolean | undefined;
}

export interface BankAccountView {
  row: BankAccountRow;
  profile: BankAccount | null;
  /** Balance in the account's natural direction: money held, or owed on a card. */
  balance: string;
}

/**
 * Balance of a banking account in its natural direction: bank and cash hold
 * money (debit − credit); a credit card is owed (credit − debit).
 */
export function naturalAmount(subtype: string, debitMinusCredit: Decimal): Decimal {
  return subtype === 'credit_card' ? debitMinusCredit.negated() : debitMinusCredit;
}

/**
 * Module 6 — bank, credit card and cash accounts. The ledger account (chart of
 * accounts) is the account; its bank details live in bank_accounts, created
 * with the account or on first use (statement import, reconciliation).
 */
export class BankAccountService {
  private encryptor: FieldEncryptor | null = null;

  constructor(private readonly repo = new BankingRepository()) {}

  /** Field encryption for account numbers (configured at start-up from DATA_ENCRYPTION_KEY). */
  useEncryptor(encryptor: FieldEncryptor): void {
    this.encryptor = encryptor;
  }

  async list(ctx: ServiceContext, asOf?: string): Promise<BankAccountView[]> {
    const rows = await this.repo.accountRows(ctx.db, ctx.organisationId, toDbDate(asOf ?? todayIst()));
    const profiles = new Map((await ctx.db.bankAccount.findMany({ where: { organisationId: ctx.organisationId } })).map((p) => [p.accountId, p]));
    return rows.map((row) => this.view(row, profiles.get(row.accountId) ?? null));
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, accountId: string, asOf?: string): Promise<BankAccountView> {
    const [row] = await this.repo.accountRows(ctx.db, ctx.organisationId, toDbDate(asOf ?? todayIst()), accountId);
    if (!row) throw notFound('Bank account');
    return this.view(row, await this.repo.profileByAccount(ctx.db, ctx.organisationId, accountId));
  }

  /** Creates the ledger account (subtype bank or credit_card) and its bank details together. */
  async create(ctx: ServiceContext, input: BankAccountCreateInput): Promise<BankAccountView> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const account = await accountService.createIn(txc, { name: input.name, code: input.code, subtype: input.kind, description: input.description });
      const profile = await this.repo.createProfile(tx, { organisationId: ctx.organisationId, accountId: account.id, ...this.details(input), isPrimary: input.isPrimary ?? false });
      if (profile.isPrimary) await this.repo.clearPrimary(tx, ctx.organisationId, profile.id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bank_account.created', entityType: 'account', entityId: account.id, metadata: { name: account.name, kind: input.kind, accountNumberLast4: profile.accountNumberLast4 } });
      return this.get(txc, account.id);
    });
  }

  /** Updates bank details (the account's name and code are edited in the chart of accounts). */
  async updateDetails(ctx: ServiceContext, accountId: string, input: BankDetailsUpdateInput): Promise<BankAccountView> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.get(txc, accountId);
      if (before.row.subtype === 'cash' && input.accountNumber) throw businessRule('not_a_bank_account', 'A cash account has no bank account number.');
      const changes = this.changedDetails(input);
      let profile: BankAccount;
      if (before.profile) {
        if (input.version === undefined) throw businessRule('version_required', 'Send the version of the bank details you are changing.');
        assertVersionedUpdate(await this.repo.updateProfile(tx, ctx.organisationId, before.profile.id, input.version, { ...changes, ...(input.isPrimary === undefined ? {} : { isPrimary: input.isPrimary }) }), true, 'Bank account');
        profile = (await this.repo.profileByAccount(tx, ctx.organisationId, accountId)) as BankAccount;
      } else {
        profile = await this.repo.createProfile(tx, { organisationId: ctx.organisationId, accountId, ...(changes as Omit<Prisma.BankAccountUncheckedCreateInput, 'organisationId' | 'accountId'>), isPrimary: input.isPrimary ?? false });
      }
      if (profile.isPrimary) await this.repo.clearPrimary(tx, ctx.organisationId, profile.id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'bank_account.updated',
        entityType: 'account',
        entityId: accountId,
        metadata: { fields: Object.keys(input).filter((k) => k !== 'version'), accountNumberLast4: profile.accountNumberLast4 },
      });
      return this.get(txc, accountId);
    });
  }

  /**
   * The bank details row of a banking account, created on first use. Refuses
   * accounts that are not bank, credit card or cash, and inactive ones.
   */
  async profileFor(ctx: Pick<TxContext, 'db' | 'organisationId'>, accountId: string): Promise<{ profile: BankAccount; subtype: BankingSubtype; name: string }> {
    const account = await accountService.get(ctx.db, ctx.organisationId, accountId).catch(() => null);
    if (!account || !(BANKING_SUBTYPES as readonly string[]).includes(account.subtype)) throw notFound('Bank account');
    if (!account.isActive) throw businessRule('account_inactive', `Account "${account.name}" is inactive.`);
    const existing = await this.repo.profileByAccount(ctx.db, ctx.organisationId, accountId);
    if (existing) return { profile: existing, subtype: account.subtype as BankingSubtype, name: account.name };
    // Concurrent first use: the unique account_id makes the second insert fail; re-read instead.
    const created = await ctx.db.bankAccount.upsert({ where: { accountId }, create: { organisationId: ctx.organisationId, accountId }, update: {} });
    return { profile: created, subtype: account.subtype as BankingSubtype, name: account.name };
  }

  private view(row: BankAccountRow, profile: BankAccount | null): BankAccountView {
    return { row, profile, balance: toAmountString(naturalAmount(row.subtype, new Decimal(row.net))) };
  }

  /** Bank detail columns from input; the account number is encrypted, only the last four digits kept. */
  private details(input: BankAccountCreateInput) {
    return {
      bankName: input.bankName ?? null,
      accountHolderName: input.accountHolderName ?? null,
      ifsc: input.ifsc ?? null,
      branch: input.branch ?? null,
      ...this.accountNumber(input.accountNumber ?? null),
    };
  }

  /** Only the fields sent (undefined = unchanged, null = cleared). */
  private changedDetails(input: BankDetailsUpdateInput): Prisma.BankAccountUncheckedUpdateManyInput {
    return {
      ...(input.bankName === undefined ? {} : { bankName: input.bankName }),
      ...(input.accountHolderName === undefined ? {} : { accountHolderName: input.accountHolderName }),
      ...(input.ifsc === undefined ? {} : { ifsc: input.ifsc }),
      ...(input.branch === undefined ? {} : { branch: input.branch }),
      ...(input.accountNumber === undefined ? {} : this.accountNumber(input.accountNumber)),
    };
  }

  private accountNumber(value: string | null): { accountNumberEncrypted: string | null; accountNumberLast4: string | null } {
    if (!value) return { accountNumberEncrypted: null, accountNumberLast4: null };
    if (!this.encryptor) throw new Error('bank accounts: encryption is not configured');
    return { accountNumberEncrypted: this.encryptor.encrypt(value, ACCOUNT_NUMBER_AAD), accountNumberLast4: value.slice(-4) };
  }
}

export const bankAccountService = new BankAccountService();

