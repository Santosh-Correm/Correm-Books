import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText, PositiveMoney } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { MAX_STATEMENT_ROWS, STATEMENT_DATE_FORMATS } from '../domain/statement.js';

const Ifsc = z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC is 4 letters, a zero and 6 letters or digits.');
const AccountNumber = z.string().trim().regex(/^[0-9]{6,20}$/, 'Account number must be 6 to 20 digits.').openapi({ description: 'Stored encrypted; only the last four digits are ever returned.' });
/** Signed: an overdrawn bank, or a card in credit, has a negative balance. */
const SignedMoney = z.string().regex(/^-?(0|[1-9]\d{0,14})(\.\d{1,2})?$/, 'Use an amount with up to 2 decimals, as a string (e.g. "-1250.50").').openapi({ example: '125000.00' });
const PaymentMode = z.enum(['cash', 'bank_transfer', 'cheque', 'upi', 'card', 'other']);

export const AccountIdParam = z.object({ accountId: z.uuid() });

export const BankAccountCreateBody = z
  .object({
    name: z.string().trim().min(1).max(150),
    code: z.string().trim().max(20).optional().nullable(),
    kind: z.enum(['bank', 'credit_card']),
    description: OptionalText(500),
    bankName: OptionalText(150),
    accountHolderName: OptionalText(150),
    accountNumber: AccountNumber.optional().nullable(),
    ifsc: Ifsc.optional().nullable(),
    branch: OptionalText(150),
    isPrimary: z.boolean().optional(),
  })
  .strict();

export const BankDetailsUpdateBody = z
  .object({
    version: z.number().int().min(1).optional().openapi({ description: 'Version of the bank details (omit when the account has none yet)' }),
    bankName: OptionalText(150),
    accountHolderName: OptionalText(150),
    accountNumber: AccountNumber.optional().nullable(),
    ifsc: Ifsc.optional().nullable(),
    branch: OptionalText(150),
    isPrimary: z.boolean().optional(),
  })
  .strict();

export const AsOfQuery = z.object({ asOf: IsoDate.optional() });

export const StatementImportBody = z
  .object({
    fileName: OptionalText(200),
    csv: z.string().min(1).max(900_000).openapi({ description: `CSV text with a header row: at most ${String(MAX_STATEMENT_ROWS)} rows and 900 KB (request bodies are limited to 1 MB)` }),
    columns: z
      .object({
        date: z.string().trim().min(1).max(100),
        description: z.string().trim().min(1).max(100),
        reference: z.string().trim().min(1).max(100).optional(),
        withdrawal: z.string().trim().min(1).max(100).optional(),
        deposit: z.string().trim().min(1).max(100).optional(),
        amount: z.string().trim().min(1).max(100).optional().openapi({ description: 'One signed column instead of withdrawal/deposit' }),
        dateFormat: z.enum(STATEMENT_DATE_FORMATS),
      })
      .strict()
      .refine((c) => (c.amount === undefined) !== (c.withdrawal === undefined && c.deposit === undefined), 'Map either an amount column, or withdrawal and/or deposit columns.'),
  })
  .strict();

export const StatementLineQuery = PageQuerySchema.extend({
  status: z.enum(['uncategorized', 'matched', 'categorized', 'excluded']).optional(),
  direction: z.enum(['deposit', 'withdrawal']).optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(100).optional(),
});

export const SuggestionQuery = z.object({ windowDays: z.coerce.number().int().min(0).max(90).default(15) });

const Version = z.number().int().min(1);
export const LineVersionBody = z.object({ version: Version }).strict();
export const MatchBody = z.object({ version: Version, journalEntryId: z.uuid() }).strict();

export const CategorizeBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('account'), version: Version, accountId: z.uuid(), description: OptionalText(500), notes: OptionalText(1000) }).strict(),
  z.object({ type: z.literal('transfer'), version: Version, accountId: z.uuid().openapi({ description: 'The other bank, cash or card account' }), description: OptionalText(500), notes: OptionalText(1000) }).strict(),
  z
    .object({
      type: z.literal('customer_payment'),
      version: Version,
      customerId: z.uuid(),
      mode: PaymentMode.optional(),
      allocations: z.array(z.object({ invoiceId: z.uuid(), amount: PositiveMoney }).strict()).max(200).optional(),
      notes: OptionalText(1000),
    })
    .strict(),
  z
    .object({
      type: z.literal('vendor_payment'),
      version: Version,
      vendorId: z.uuid(),
      mode: PaymentMode.optional(),
      allocations: z.array(z.object({ billId: z.uuid(), amount: PositiveMoney }).strict()).max(200).optional(),
      notes: OptionalText(1000),
    })
    .strict(),
]);

export const TransferCreateBody = z
  .object({
    fromAccountId: z.uuid(),
    toAccountId: z.uuid(),
    transferDate: IsoDate.optional(),
    amount: PositiveMoney,
    reference: OptionalText(100),
    description: OptionalText(500),
  })
  .strict();

export const TransferListQuery = PageQuerySchema.extend({ accountId: z.uuid().optional(), from: IsoDate.optional(), to: IsoDate.optional() });
export const ReasonBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export const ReconciliationStartBody = z.object({ statementDate: IsoDate, statementEndingBalance: SignedMoney.openapi({ description: 'Closing balance on the statement (money held; for a card, amount owed)' }) }).strict();
export const ReconciliationUpdateBody = z.object({ version: Version, statementDate: IsoDate.optional(), statementEndingBalance: SignedMoney.optional() }).strict();
export const ReconciliationLinesBody = z
  .object({ version: Version, clear: z.array(z.uuid()).max(2000).optional(), unclear: z.array(z.uuid()).max(2000).optional() })
  .strict()
  .refine((b) => (b.clear?.length ?? 0) + (b.unclear?.length ?? 0) > 0, 'Give lines to clear or unclear.');
export const ReconciliationVersionBody = z.object({ version: Version }).strict();
