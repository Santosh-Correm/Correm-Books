import { businessRule, conflict, notFound } from '../../../common/errors/app-error.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { nameKey } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import type { Account, AccountSubtype } from '../../../generated/tenant/client.js';
import { auditService, diffFields } from '../../security/index.js';
import { DEFAULT_CHART, INPUT_TAX_KEYS, NOT_FOR_PAYMENT_KEYS, PAYMENT_ACCOUNT_SUBTYPES, SYSTEM_ONLY_SUBTYPES, TYPE_OF_SUBTYPE, type SystemAccountKey } from '../constants/chart-of-accounts.js';
import { AccountRepository, type AccountFilter } from '../repositories/account.repository.js';

export interface AccountInput {
  name: string;
  code?: string | null | undefined;
  subtype: AccountSubtype;
  parentId?: string | null | undefined;
  description?: string | null | undefined;
}

export interface AccountUpdateInput {
  version: number;
  name?: string | undefined;
  code?: string | null | undefined;
  parentId?: string | null | undefined;
  description?: string | null | undefined;
  isActive?: boolean | undefined;
  subtype?: AccountSubtype | undefined;
}

/** Chart of accounts management (Module 5). */
export class AccountService {
  constructor(private readonly repo = new AccountRepository()) {}

  /** Creates the default chart of a new organisation (idempotent). */
  async seedDefaults(db: TenantDb, organisationId: number): Promise<void> {
    await this.repo.createMany(
      db,
      DEFAULT_CHART.map((a) => ({
        organisationId,
        code: a.code,
        name: a.name,
        nameKey: nameKey(a.name),
        type: TYPE_OF_SUBTYPE[a.subtype],
        subtype: a.subtype,
        systemKey: a.systemKey ?? null,
        description: a.description ?? null,
      })),
    );
  }

  list(ctx: ServiceContext, filter: AccountFilter): Promise<Account[]> {
    return this.repo.list(ctx.db, ctx.organisationId, filter);
  }

  async get(db: TenantDb, organisationId: number, id: string): Promise<Account> {
    const a = await this.repo.find(db, organisationId, id);
    if (!a) throw notFound('Account');
    return a;
  }

  async bySystemKey(db: TenantDb, organisationId: number, key: SystemAccountKey): Promise<Account> {
    const a = await this.repo.bySystemKey(db, organisationId, key);
    if (!a) throw new Error(`system account ${key} missing`);
    return a;
  }

  /**
   * Checks that an account can be used for a purpose (e.g. an invoice line's
   * income account, a payment's deposit account). Returns it.
   */
  async requireUsable(db: TenantDb, organisationId: number, id: string, purpose: 'income' | 'expense_or_asset' | 'payment', label: string): Promise<Account> {
    const a = await this.repo.find(db, organisationId, id);
    if (!a) throw businessRule('account_unknown', `${label}: the account does not exist.`);
    if (!a.isActive) throw businessRule('account_inactive', `${label}: account "${a.name}" is inactive.`);
    const ok =
      purpose === 'income'
        ? a.type === 'income'
        : purpose === 'payment'
          ? PAYMENT_ACCOUNT_SUBTYPES.has(a.subtype) && !(a.systemKey !== null && NOT_FOR_PAYMENT_KEYS.has(a.systemKey))
          : (a.type === 'expense' || a.type === 'asset') && !SYSTEM_ONLY_SUBTYPES.has(a.subtype) && !(a.systemKey !== null && INPUT_TAX_KEYS.has(a.systemKey));
    if (!ok) throw businessRule('account_not_allowed', `${label}: account "${a.name}" cannot be used here.`);
    return a;
  }

  async create(ctx: ServiceContext, input: AccountInput): Promise<Account> {
    return inTransaction(ctx.db, (tx) => this.createIn({ ...ctx, db: tx }, input));
  }

  /** Creates an account inside the caller's transaction (e.g. a bank account with its details). */
  async createIn(ctx: TxContext, input: AccountInput): Promise<Account> {
    if (SYSTEM_ONLY_SUBTYPES.has(input.subtype)) {
      throw businessRule('system_subtype', 'Receivable and payable accounts are maintained by the system.');
    }
    const tx = ctx.db;
    if (input.parentId) await this.checkParent(tx, ctx.organisationId, input.parentId, input.subtype, null);
    const account = await this.repo.create(tx, {
      organisationId: ctx.organisationId,
      name: input.name.trim(),
      nameKey: nameKey(input.name),
      code: input.code ?? null,
      type: TYPE_OF_SUBTYPE[input.subtype],
      subtype: input.subtype,
      parentId: input.parentId ?? null,
      description: input.description ?? null,
    });
    await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'account.created', entityType: 'account', entityId: account.id, metadata: { name: account.name, subtype: account.subtype } });
    return account;
  }

  async update(ctx: ServiceContext, id: string, input: AccountUpdateInput): Promise<Account> {
    return inTransaction(ctx.db, async (tx) => {
      const before = await this.get(tx, ctx.organisationId, id);
      if (input.isActive === false && before.systemKey) throw businessRule('system_account', 'System accounts cannot be deactivated.');
      if (input.subtype && input.subtype !== before.subtype) {
        if (before.systemKey) throw businessRule('system_account', 'The type of a system account cannot change.');
        if (SYSTEM_ONLY_SUBTYPES.has(input.subtype)) throw businessRule('system_subtype', 'Receivable and payable accounts are maintained by the system.');
        if (TYPE_OF_SUBTYPE[input.subtype] !== before.type && (await this.repo.hasPostings(tx, ctx.organisationId, id))) {
          throw businessRule('account_has_postings', 'An account with transactions cannot move to another account type.');
        }
      }
      if (input.parentId) await this.checkParent(tx, ctx.organisationId, input.parentId, input.subtype ?? before.subtype, id);
      const data = {
        ...(input.name !== undefined ? { name: input.name.trim(), nameKey: nameKey(input.name) } : {}),
        ...(input.code !== undefined ? { code: input.code } : {}),
        ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.subtype !== undefined ? { subtype: input.subtype, type: TYPE_OF_SUBTYPE[input.subtype] } : {}),
      };
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, data), true, 'Account');
      const after = await this.get(tx, ctx.organisationId, id);
      const changes = diffFields(before, after, ['name', 'code', 'parentId', 'description', 'isActive', 'subtype']);
      if (changes) await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'account.updated', entityType: 'account', entityId: id, changes });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const account = await this.get(tx, ctx.organisationId, id);
      if (account.systemKey) throw businessRule('system_account', 'System accounts cannot be deleted.');
      if (await this.repo.hasPostings(tx, ctx.organisationId, id)) throw conflict('This account has transactions; deactivate it instead.');
      if (await this.repo.hasChildren(tx, ctx.organisationId, id)) throw conflict('This account has sub-accounts; move or delete them first.');
      await this.repo.delete(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'account.deleted', entityType: 'account', entityId: id, metadata: { name: account.name } });
    });
  }

  /** A parent must exist, have the same account type, and not create a cycle. */
  private async checkParent(db: TenantDb, organisationId: number, parentId: string, subtype: AccountSubtype, selfId: string | null): Promise<void> {
    let current = await this.repo.find(db, organisationId, parentId);
    if (!current) throw businessRule('parent_unknown', 'The parent account does not exist.');
    if (current.type !== TYPE_OF_SUBTYPE[subtype]) throw businessRule('parent_type', 'A sub-account must have the same account type as its parent.');
    for (let depth = 0; current && depth < 20; depth++) {
      if (current.id === selfId) throw businessRule('parent_cycle', 'An account cannot be placed under itself.');
      current = current.parentId ? await this.repo.find(db, organisationId, current.parentId) : null;
    }
  }
}

export const accountService = new AccountService();
