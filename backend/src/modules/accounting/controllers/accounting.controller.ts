import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { todayIst } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toAccountDto, toJournalDto } from '../dto/accounting.dto.js';
import type { AccountService } from '../services/account.service.js';
import type { JournalService } from '../services/journal.service.js';
import type { LedgerService } from '../services/ledger.service.js';
import type { AccountCreateBody, AccountListQuery, AccountUpdateBody, JournalListQuery, ManualJournalBody, ReverseJournalBody } from '../validators/accounting.schema.js';

/** HTTP layer of Module 5. */
export class AccountingController {
  constructor(
    private readonly accounts: AccountService,
    private readonly journals: JournalService,
    private readonly ledger: LedgerService,
  ) {}

  async listAccounts(req: Request, q: z.output<typeof AccountListQuery>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const [rows, balances] = await Promise.all([
      this.accounts.list(ctx, { type: q.type, subtype: q.subtype, isActive: q.active, search: q.search }),
      this.ledger.accountBalances(ctx.db, ctx.organisationId, { to: todayIst() }),
    ]);
    const byId = new Map(balances.map((b) => [b.accountId, b.balance]));
    return { data: rows.map((a) => toAccountDto(a, byId.get(a.id) ?? '0.00')) };
  }

  async getAccount(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const account = await this.accounts.get(ctx.db, ctx.organisationId, id);
    const balance = (await this.ledger.accountBalances(ctx.db, ctx.organisationId, { to: todayIst() })).find((b) => b.accountId === id)?.balance ?? '0.00';
    return { data: toAccountDto(account, balance) };
  }

  async createAccount(req: Request, body: z.output<typeof AccountCreateBody>): Promise<EndpointResult> {
    return { data: toAccountDto(await this.accounts.create(contextOf(req), body)) };
  }

  async updateAccount(req: Request, id: string, body: z.output<typeof AccountUpdateBody>): Promise<EndpointResult> {
    return { data: toAccountDto(await this.accounts.update(contextOf(req), id, body)) };
  }

  async deleteAccount(req: Request, id: string): Promise<EndpointResult> {
    await this.accounts.delete(contextOf(req), id);
    return undefined;
  }

  async listJournals(req: Request, q: z.output<typeof JournalListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.journals.list(contextOf(req), q, q);
    return { data: rows.map(toJournalDto), meta: pageMeta(q, total) };
  }

  async getJournal(req: Request, id: string): Promise<EndpointResult> {
    return { data: toJournalDto(await this.journals.get(contextOf(req), id)) };
  }

  async createManualJournal(req: Request, body: z.output<typeof ManualJournalBody>): Promise<EndpointResult> {
    return { data: toJournalDto(await this.journals.createManual(contextOf(req), body)) };
  }

  async reverseJournal(req: Request, id: string, body: z.output<typeof ReverseJournalBody>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const result = await this.journals.reverseManual(ctx, id, body.date, body.reason);
    return { data: toJournalDto(await this.journals.get(ctx, result.journalEntryId)) };
  }

  async integrity(req: Request): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return { data: await this.ledger.integrity(ctx.db, ctx.organisationId) };
  }
}
