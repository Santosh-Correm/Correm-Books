import { fromDbDate, money } from '../../../common/utils/db-values.js';
import type { Account } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import type { JournalWithLines } from '../repositories/journal.repository.js';

export const AccountDto = z
  .object({
    id: z.string(),
    code: z.string().nullable(),
    name: z.string(),
    type: z.string(),
    subtype: z.string(),
    parentId: z.string().nullable(),
    description: z.string().nullable(),
    systemKey: z.string().nullable(),
    isActive: z.boolean(),
    currency: z.string(),
    balance: z.string().optional().openapi({ description: 'Balance in the normal direction of the account (from the ledger)' }),
    version: z.number(),
  })
  .openapi('Account');

export function toAccountDto(a: Account, balance?: string): z.output<typeof AccountDto> {
  return {
    id: a.id,
    code: a.code,
    name: a.name,
    type: a.type,
    subtype: a.subtype,
    parentId: a.parentId,
    description: a.description,
    systemKey: a.systemKey,
    isActive: a.isActive,
    currency: a.currency,
    ...(balance === undefined ? {} : { balance }),
    version: a.version,
  };
}

export const JournalDto = z
  .object({
    id: z.string(),
    entryNumber: z.string(),
    date: z.string(),
    source: z.object({ module: z.string(), type: z.string(), id: z.string().nullable(), number: z.string().nullable() }),
    description: z.string().nullable(),
    reference: z.string().nullable(),
    reversalOfId: z.string().nullable(),
    total: z.string(),
    postedAt: z.string(),
    postedBy: z.string().nullable(),
    lines: z.array(
      z.object({
        lineNumber: z.number(),
        account: z.object({ id: z.string(), code: z.string().nullable(), name: z.string() }),
        debit: z.string(),
        credit: z.string(),
        description: z.string().nullable(),
        customerId: z.string().nullable(),
        vendorId: z.string().nullable(),
        taxComponent: z.string().nullable(),
      }),
    ),
  })
  .openapi('JournalEntry');

export function toJournalDto(e: JournalWithLines): z.output<typeof JournalDto> {
  return {
    id: e.id,
    entryNumber: e.entryNumber.toString(),
    date: fromDbDate(e.entryDate),
    source: { module: e.sourceModule, type: e.sourceType, id: e.sourceId, number: e.sourceNumber },
    description: e.description,
    reference: e.reference,
    reversalOfId: e.reversalOfId,
    total: money(e.totalAmount),
    postedAt: e.postedAt.toISOString(),
    postedBy: e.postedByName,
    lines: e.lines.map((l) => ({
      lineNumber: l.lineNumber,
      account: l.account,
      debit: money(l.debit),
      credit: money(l.credit),
      description: l.description,
      customerId: l.customerId,
      vendorId: l.vendorId,
      taxComponent: l.taxComponent,
    })),
  };
}

export const PostingResultDto = z
  .object({ journalEntryId: z.string(), entryNumber: z.string(), totalAmount: z.string(), replayed: z.boolean() })
  .openapi('PostingResult');

export const IntegrityDto = z
  .object({ entries: z.number(), unbalancedEntries: z.number(), totalDebit: z.string(), totalCredit: z.string(), balanced: z.boolean() })
  .openapi('LedgerIntegrity');
