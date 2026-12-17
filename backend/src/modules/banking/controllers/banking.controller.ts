import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { idempotentCreate } from '../../../common/http/idempotent.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import {
  toBankAccountDto,
  toImportSummaryDto,
  toLedgerLineDto,
  toReconciliationDto,
  toReconciliationSummaryDto,
  toStatementLineDto,
  toTransferDto,
} from '../dto/banking.dto.js';
import type { BankAccountService } from '../services/bank-account.service.js';
import type { ReconciliationService } from '../services/reconciliation.service.js';
import type { StatementService } from '../services/statement.service.js';
import type { TransferService } from '../services/transfer.service.js';
import type {
  BankAccountCreateBody,
  BankDetailsUpdateBody,
  CategorizeBody,
  ReconciliationLinesBody,
  ReconciliationStartBody,
  ReconciliationUpdateBody,
  StatementImportBody,
  StatementLineQuery,
  TransferCreateBody,
  TransferListQuery,
} from '../validators/banking.schema.js';

/** HTTP layer of banking (Module 6). */
export class BankingController {
  constructor(
    private readonly accounts: BankAccountService,
    private readonly statements: StatementService,
    private readonly transfers: TransferService,
    private readonly reconciliations: ReconciliationService,
  ) {}

  // ---- accounts ----

  async listAccounts(req: Request, asOf: string | undefined): Promise<EndpointResult> {
    return { data: (await this.accounts.list(contextOf(req), asOf)).map(toBankAccountDto) };
  }

  async getAccount(req: Request, accountId: string, asOf: string | undefined): Promise<EndpointResult> {
    return { data: toBankAccountDto(await this.accounts.get(contextOf(req), accountId, asOf)) };
  }

  async createAccount(req: Request, body: z.output<typeof BankAccountCreateBody>): Promise<EndpointResult> {
    return { data: toBankAccountDto(await this.accounts.create(contextOf(req), body)) };
  }

  async updateDetails(req: Request, accountId: string, body: z.output<typeof BankDetailsUpdateBody>): Promise<EndpointResult> {
    return { data: toBankAccountDto(await this.accounts.updateDetails(contextOf(req), accountId, body)) };
  }

  // ---- statements ----

  async importStatement(req: Request, accountId: string, body: z.output<typeof StatementImportBody>): Promise<EndpointResult> {
    return { data: await this.statements.import(contextOf(req), accountId, body) };
  }

  async imports(req: Request, accountId: string): Promise<EndpointResult> {
    return { data: (await this.statements.imports(contextOf(req), accountId)).map(toImportSummaryDto) };
  }

  async lines(req: Request, accountId: string, q: z.output<typeof StatementLineQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.statements.list(
      contextOf(req),
      accountId,
      { status: q.status, direction: q.direction, search: q.search, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined },
      q,
    );
    return { data: rows.map(toStatementLineDto), meta: pageMeta(q, total) };
  }

  async line(req: Request, id: string): Promise<EndpointResult> {
    return { data: toStatementLineDto(await this.statements.get(contextOf(req), id)) };
  }

  async suggestions(req: Request, id: string, windowDays: number): Promise<EndpointResult> {
    return { data: (await this.statements.suggestions(contextOf(req), id, windowDays)).map(toLedgerLineDto) };
  }

  async match(req: Request, id: string, version: number, journalEntryId: string): Promise<EndpointResult> {
    return { data: toStatementLineDto(await this.statements.match(contextOf(req), id, version, journalEntryId)) };
  }

  categorize(req: Request, res: Response, id: string, body: z.output<typeof CategorizeBody>): Promise<EndpointResult> {
    return idempotentCreate(req, res, `bank-statement-lines.categorize:${id}`, body, async (txc) => toStatementLineDto(await this.statements.categorizeIn(txc, id, body)));
  }

  async uncategorize(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toStatementLineDto(await this.statements.uncategorize(contextOf(req), id, version)) };
  }

  async setExcluded(req: Request, id: string, version: number, excluded: boolean): Promise<EndpointResult> {
    return { data: toStatementLineDto(await this.statements.setExcluded(contextOf(req), id, version, excluded)) };
  }

  async deleteLine(req: Request, id: string): Promise<EndpointResult> {
    await this.statements.delete(contextOf(req), id);
    return undefined;
  }

  // ---- transfers ----

  async listTransfers(req: Request, q: z.output<typeof TransferListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.transfers.list(contextOf(req), { accountId: q.accountId, from: q.from, to: q.to }, q);
    return { data: rows.map(toTransferDto), meta: pageMeta(q, total) };
  }

  async getTransfer(req: Request, id: string): Promise<EndpointResult> {
    return { data: toTransferDto(await this.transfers.get(contextOf(req), id)) };
  }

  createTransfer(req: Request, res: Response, body: z.output<typeof TransferCreateBody>): Promise<EndpointResult> {
    return idempotentCreate(req, res, 'bank-transfers.create', body, async (txc) => toTransferDto(await this.transfers.createIn(txc, body)));
  }

  async voidTransfer(req: Request, id: string, reason: string): Promise<EndpointResult> {
    return { data: toTransferDto(await this.transfers.void(contextOf(req), id, reason)) };
  }

  // ---- reconciliations ----

  async listReconciliations(req: Request, accountId: string): Promise<EndpointResult> {
    return { data: (await this.reconciliations.list(contextOf(req), accountId)).map(toReconciliationSummaryDto) };
  }

  async startReconciliation(req: Request, accountId: string, body: z.output<typeof ReconciliationStartBody>): Promise<EndpointResult> {
    return { data: toReconciliationDto(await this.reconciliations.start(contextOf(req), accountId, body)) };
  }

  async getReconciliation(req: Request, id: string): Promise<EndpointResult> {
    return { data: toReconciliationDto(await this.reconciliations.view(contextOf(req), id)) };
  }

  async updateReconciliation(req: Request, id: string, body: z.output<typeof ReconciliationUpdateBody>): Promise<EndpointResult> {
    return { data: toReconciliationDto(await this.reconciliations.update(contextOf(req), id, body)) };
  }

  async setCleared(req: Request, id: string, body: z.output<typeof ReconciliationLinesBody>): Promise<EndpointResult> {
    return { data: toReconciliationDto(await this.reconciliations.setCleared(contextOf(req), id, body)) };
  }

  async completeReconciliation(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toReconciliationDto(await this.reconciliations.complete(contextOf(req), id, version)) };
  }

  async undoReconciliation(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toReconciliationDto(await this.reconciliations.undo(contextOf(req), id, version)) };
  }

  async deleteReconciliation(req: Request, id: string): Promise<EndpointResult> {
    await this.reconciliations.delete(contextOf(req), id);
    return undefined;
  }
}
