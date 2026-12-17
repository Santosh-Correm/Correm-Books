import { Decimal, toAmountString } from '../../../common/money/money.js';
import { fromDbDate, money } from '../../../common/utils/db-values.js';
import type { BankStatementImport, BankStatementLine, BankTransfer } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import type { LedgerLineRow } from '../repositories/banking.repository.js';
import type { BankAccountView } from '../services/bank-account.service.js';
import type { ReconciliationView } from '../services/reconciliation.service.js';

/** A numeric string from a raw query (e.g. "118.0000") as a 2-decimal amount. */
const amount = (v: string) => toAmountString(new Decimal(v));

export const BankAccountDto = z
  .object({
    accountId: z.string(),
    name: z.string(),
    code: z.string().nullable(),
    kind: z.enum(['bank', 'credit_card', 'cash']),
    isActive: z.boolean(),
    balance: z.string().openapi({ description: 'Ledger balance as of the date, in the natural direction: money held, or owed on a card' }),
    uncategorizedLines: z.number(),
    lastReconciled: z.object({ statementDate: z.string(), balance: z.string() }).nullable(),
    details: z
      .object({
        bankName: z.string().nullable(),
        accountHolderName: z.string().nullable(),
        accountNumberMasked: z.string().nullable(),
        ifsc: z.string().nullable(),
        branch: z.string().nullable(),
        isPrimary: z.boolean(),
        version: z.number(),
      })
      .nullable(),
  })
  .openapi('BankAccount');

export function toBankAccountDto(v: BankAccountView): z.output<typeof BankAccountDto> {
  const p = v.profile;
  return {
    accountId: v.row.accountId,
    name: v.row.name,
    code: v.row.code,
    kind: v.row.subtype,
    isActive: v.row.isActive,
    balance: v.balance,
    uncategorizedLines: v.row.uncategorized,
    lastReconciled: v.row.lastReconciledDate && v.row.lastReconciledBalance !== null ? { statementDate: fromDbDate(v.row.lastReconciledDate), balance: amount(v.row.lastReconciledBalance) } : null,
    details: p
      ? {
          bankName: p.bankName,
          accountHolderName: p.accountHolderName,
          accountNumberMasked: p.accountNumberLast4 ? `XXXX${p.accountNumberLast4}` : null,
          ifsc: p.ifsc,
          branch: p.branch,
          isPrimary: p.isPrimary,
          version: p.version,
        }
      : null,
  };
}

export const StatementImportDto = z
  .object({ importId: z.string(), totalRows: z.number(), importedRows: z.number(), duplicateRows: z.number(), skippedRows: z.number() })
  .openapi('StatementImportResult');

export const StatementImportSummaryDto = z
  .object({ id: z.string(), fileName: z.string().nullable(), totalRows: z.number(), importedRows: z.number(), duplicateRows: z.number(), importedBy: z.string().nullable(), createdAt: z.string() })
  .openapi('StatementImport');

export function toImportSummaryDto(i: BankStatementImport): z.output<typeof StatementImportSummaryDto> {
  return { id: i.id, fileName: i.fileName, totalRows: i.totalRows, importedRows: i.importedRows, duplicateRows: i.duplicateRows, importedBy: i.importedBy, createdAt: i.createdAt.toISOString() };
}

export const StatementLineDto = z
  .object({
    id: z.string(),
    transactionDate: z.string(),
    description: z.string(),
    reference: z.string().nullable(),
    direction: z.enum(['deposit', 'withdrawal']),
    amount: z.string(),
    status: z.enum(['uncategorized', 'matched', 'categorized', 'excluded']),
    journalEntryId: z.string().nullable(),
    categorization: z.string().nullable(),
    counterAccountId: z.string().nullable(),
    documentId: z.string().nullable().openapi({ description: 'Transfer or payment created when categorising' }),
    notes: z.string().nullable(),
    importId: z.string().nullable(),
    version: z.number(),
  })
  .openapi('BankStatementLine');

export function toStatementLineDto(l: BankStatementLine): z.output<typeof StatementLineDto> {
  return {
    id: l.id,
    transactionDate: fromDbDate(l.transactionDate),
    description: l.description,
    reference: l.reference,
    direction: l.direction,
    amount: money(l.amount),
    status: l.status,
    journalEntryId: l.journalEntryId,
    categorization: l.categorization,
    counterAccountId: l.counterAccountId,
    documentId: l.documentId,
    notes: l.notes,
    importId: l.importId,
    version: l.version,
  };
}

export const LedgerLineDto = z
  .object({
    journalLineId: z.string(),
    journalEntryId: z.string(),
    entryNumber: z.string(),
    date: z.string(),
    source: z.object({ module: z.string(), type: z.string(), id: z.string().nullable(), number: z.string().nullable() }),
    description: z.string().nullable(),
    reference: z.string().nullable(),
    debit: z.string(),
    credit: z.string(),
  })
  .openapi('BankLedgerLine');

export function toLedgerLineDto(l: LedgerLineRow): z.output<typeof LedgerLineDto> {
  return {
    journalLineId: l.journalLineId,
    journalEntryId: l.journalEntryId,
    entryNumber: l.entryNumber.toString(),
    date: fromDbDate(l.entryDate),
    source: { module: l.sourceModule, type: l.sourceType, id: l.sourceId, number: l.sourceNumber },
    description: l.description,
    reference: l.reference,
    debit: amount(l.debit),
    credit: amount(l.credit),
  };
}

export const TransferDto = z
  .object({
    id: z.string(),
    fromAccountId: z.string(),
    toAccountId: z.string(),
    transferDate: z.string(),
    amount: z.string(),
    reference: z.string().nullable(),
    description: z.string().nullable(),
    status: z.enum(['posted', 'void']),
    voidedAt: z.string().nullable(),
    voidReason: z.string().nullable(),
    version: z.number(),
  })
  .openapi('BankTransfer');

export function toTransferDto(t: BankTransfer): z.output<typeof TransferDto> {
  return {
    id: t.id,
    fromAccountId: t.fromAccountId,
    toAccountId: t.toAccountId,
    transferDate: fromDbDate(t.transferDate),
    amount: money(t.amount),
    reference: t.reference,
    description: t.description,
    status: t.status,
    voidedAt: t.voidedAt?.toISOString() ?? null,
    voidReason: t.voidReason,
    version: t.version,
  };
}

const ReconLine = LedgerLineDto.extend({ amount: z.string().openapi({ description: 'Effect on the balance (natural direction)' }) });

export const ReconciliationSummaryDto = z
  .object({
    id: z.string(),
    statementDate: z.string(),
    statementEndingBalance: z.string(),
    openingBalance: z.string(),
    status: z.enum(['in_progress', 'completed']),
    completedAt: z.string().nullable(),
    completedBy: z.string().nullable(),
    version: z.number(),
  })
  .openapi('BankReconciliationSummary');

export const ReconciliationDto = ReconciliationSummaryDto.extend({
  accountId: z.string(),
  accountName: z.string(),
  clearedBalance: z.string(),
  difference: z.string().openapi({ description: 'Statement ending balance − cleared balance; 0.00 to complete' }),
  cleared: z.array(ReconLine),
  uncleared: z.array(ReconLine),
}).openapi('BankReconciliation');

type Rec = ReconciliationView['reconciliation'];

export function toReconciliationSummaryDto(r: Omit<Rec, 'lines'>): z.output<typeof ReconciliationSummaryDto> {
  return {
    id: r.id,
    statementDate: fromDbDate(r.statementDate),
    statementEndingBalance: money(r.statementEndingBalance),
    openingBalance: money(r.openingBalance),
    status: r.status,
    completedAt: r.completedAt?.toISOString() ?? null,
    completedBy: r.completedBy,
    version: r.version,
  };
}

export function toReconciliationDto(v: ReconciliationView): z.output<typeof ReconciliationDto> {
  return {
    ...toReconciliationSummaryDto(v.reconciliation),
    accountId: v.accountId,
    accountName: v.accountName,
    clearedBalance: v.clearedBalance,
    difference: v.difference,
    cleared: v.cleared.map((l) => ({ ...toLedgerLineDto(l), amount: l.amount })),
    uncleared: v.uncleared.map((l) => ({ ...toLedgerLineDto(l), amount: l.amount })),
  };
}
