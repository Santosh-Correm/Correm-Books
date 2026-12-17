import { businessRule, notFound } from '../../../common/errors/app-error.js';
import type { ServiceContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { toDbDate } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import type { TaxComponent } from '../../../generated/tenant/client.js';
import { settingsService } from '../../settings/index.js';
import { JournalRepository, type JournalFilter, type JournalWithLines } from '../repositories/journal.repository.js';
import { postingService, type PostingResult } from './posting.service.js';

export interface ManualJournalInput {
  date: string;
  reference?: string | null | undefined;
  notes?: string | null | undefined;
  lines: {
    accountId: string;
    debit?: string | undefined;
    credit?: string | undefined;
    description?: string | null | undefined;
    customerId?: string | null | undefined;
    vendorId?: string | null | undefined;
    taxComponent?: TaxComponent | null | undefined;
  }[];
}

/** Manual journals and journal enquiries (Module 5). */
export class JournalService {
  constructor(private readonly journals = new JournalRepository()) {}

  /** Posts a manual journal with the next "manual_journal" number. */
  async createManual(ctx: ServiceContext, input: ManualJournalInput): Promise<JournalWithLines> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const number = await settingsService.nextNumber(txc, 'manual_journal');
      const result = await postingService.post(txc, {
        sourceModule: 'accounting',
        sourceType: 'manual_journal',
        sourceNumber: number,
        idempotencyKey: `manual_journal:${number}`,
        transactionDate: input.date,
        description: input.notes ?? null,
        reference: input.reference ?? null,
        lines: input.lines,
      });
      return this.mustFind(tx, ctx.organisationId, result.journalEntryId);
    });
  }

  /**
   * Reverses a manual journal. Journals posted by documents (invoices, bills,
   * payments…) are reversed only by voiding the document, so the document and
   * the ledger never disagree.
   */
  async reverseManual(ctx: ServiceContext, id: string, date: string, reason: string): Promise<PostingResult> {
    return inTransaction(ctx.db, async (tx) => {
      const entry = await this.mustFind(tx, ctx.organisationId, id);
      if (entry.sourceType !== 'manual_journal') {
        throw businessRule('document_journal', 'This entry was posted by a document; void or edit the document instead.', { sourceType: entry.sourceType, sourceId: entry.sourceId });
      }
      return postingService.reverse({ ...ctx, db: tx }, id, { date, reason, idempotencyKey: `journal:${id}:reverse` });
    });
  }

  async get(ctx: ServiceContext, id: string): Promise<JournalWithLines> {
    return this.mustFind(ctx.db, ctx.organisationId, id);
  }

  list(ctx: ServiceContext, f: { sourceType?: string | undefined; sourceId?: string | undefined; sourceModule?: string | undefined; from?: string | undefined; to?: string | undefined; accountId?: string | undefined }, page: PageQuery) {
    const filter: JournalFilter = {
      sourceType: f.sourceType,
      sourceId: f.sourceId,
      sourceModule: f.sourceModule,
      accountId: f.accountId,
      from: f.from ? toDbDate(f.from) : undefined,
      to: f.to ? toDbDate(f.to) : undefined,
    };
    return this.journals.list(ctx.db, ctx.organisationId, filter, offsetOf(page), page.pageSize);
  }

  /** All journal entries of a source document (posting, reversals), for drill-down. */
  bySource(ctx: ServiceContext, sourceType: string, sourceId: string): Promise<JournalWithLines[]> {
    return this.journals.bySource(ctx.db, ctx.organisationId, sourceType, sourceId);
  }

  private async mustFind(db: Parameters<JournalRepository['find']>[0], organisationId: number, id: string): Promise<JournalWithLines> {
    const e = await this.journals.find(db, organisationId, id);
    if (!e) throw notFound('Journal entry');
    return e;
  }
}

export const journalService = new JournalService();
