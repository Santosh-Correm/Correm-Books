import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const transfer = z.object({ transferId: z.uuid(), fromAccountId: z.uuid(), toAccountId: z.uuid(), amount: z.string(), transferDate: z.string(), status: z.string() });
const statementLine = z.object({ statementLineId: z.uuid(), accountId: z.uuid(), transactionDate: z.string(), direction: z.string(), amount: z.string(), status: z.string(), journalEntryId: z.uuid().nullable(), categorization: z.string().nullable() });
const reconciliation = z.object({ reconciliationId: z.uuid(), accountId: z.uuid(), statementDate: z.string(), statementEndingBalance: z.string(), status: z.string() });

export const BankingEvents = {
  transferRecorded: defineEvent({ eventType: 'banking.transfer.recorded', eventVersion: 1, aggregateType: 'bank_transfer', description: 'Money was transferred between two of the organisation\'s accounts and posted.', payload: transfer }),
  transferVoided: defineEvent({ eventType: 'banking.transfer.voided', eventVersion: 1, aggregateType: 'bank_transfer', description: 'A transfer was voided and its posting reversed.', payload: transfer }),
  statementImported: defineEvent({
    eventType: 'banking.statement.imported',
    eventVersion: 1,
    aggregateType: 'bank_statement_import',
    description: 'A bank statement file was imported (duplicates of earlier imports skipped).',
    payload: z.object({ importId: z.uuid(), accountId: z.uuid(), totalRows: z.number(), importedRows: z.number(), duplicateRows: z.number(), skippedRows: z.number() }),
  }),
  statementLineExplained: defineEvent({ eventType: 'banking.statement_line.explained', eventVersion: 1, aggregateType: 'bank_statement_line', description: 'A statement line was matched to a ledger entry or categorised (an entry or document was created for it).', payload: statementLine }),
  statementLineReleased: defineEvent({ eventType: 'banking.statement_line.released', eventVersion: 1, aggregateType: 'bank_statement_line', description: 'A statement line was unmatched or uncategorised (or its entry was reversed elsewhere) and is open again.', payload: statementLine }),
  reconciliationCompleted: defineEvent({ eventType: 'banking.reconciliation.completed', eventVersion: 1, aggregateType: 'bank_reconciliation', description: 'A bank reconciliation was completed: the cleared ledger lines agree with the statement balance.', payload: reconciliation }),
  reconciliationUndone: defineEvent({ eventType: 'banking.reconciliation.undone', eventVersion: 1, aggregateType: 'bank_reconciliation', description: 'The latest completed reconciliation of an account was reopened.', payload: reconciliation }),
};
