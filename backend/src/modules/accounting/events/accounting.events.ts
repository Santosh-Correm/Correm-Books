import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

export const AccountingEvents = {
  journalPosted: defineEvent({
    eventType: 'accounting.journal.posted',
    eventVersion: 1,
    aggregateType: 'journal_entry',
    description: 'A journal entry was posted to the general ledger (including reversals, which carry reversalOfId).',
    payload: z.object({
      journalEntryId: z.uuid(),
      entryNumber: z.string(),
      entryDate: z.string(),
      sourceModule: z.string(),
      sourceType: z.string(),
      sourceId: z.string().nullable(),
      totalAmount: z.string(),
      reversalOfId: z.uuid().nullable(),
    }),
  }),
};
