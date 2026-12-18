import type { TenantDb } from '../../../database/prisma-client.js';
import type { GstReturnFiling, GstReturnType, Prisma } from '../../../generated/tenant/client.js';

/**
 * Read-only queries over the documents of a return period (sales, purchases,
 * expenses and the GST ledger accounts), and the filing records the user
 * enters. Sales and purchase tables are only read here, never written.
 */

const LINE_INCLUDE = { taxRate: { select: { kind: true } }, item: { select: { itemType: true } } } as const;

const INVOICE_INCLUDE = {
  customer: { select: { displayName: true, companyName: true } },
  lines: { orderBy: { lineNumber: 'asc' as const }, include: LINE_INCLUDE },
} satisfies Prisma.InvoiceInclude;

const CREDIT_NOTE_INCLUDE = {
  customer: { select: { displayName: true, companyName: true } },
  invoice: { select: { invoiceNumber: true, invoiceDate: true, total: true, supplyType: true } },
  lines: { orderBy: { lineNumber: 'asc' as const }, include: LINE_INCLUDE },
} satisfies Prisma.CreditNoteInclude;

export type ReturnInvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;
export type ReturnCreditNoteRow = Prisma.CreditNoteGetPayload<{ include: typeof CREDIT_NOTE_INCLUDE }>;

const PURCHASE_LINE_INCLUDE = { taxRate: { select: { kind: true } } } as const;

/** GST system accounts whose movements the return is reconciled with. */
export const GST_LEDGER_KEYS = ['output_cgst', 'output_sgst', 'output_igst', 'input_cgst', 'input_sgst', 'input_igst', 'reverse_charge_payable'] as const;

export interface TaxLedgerRow {
  systemKey: string;
  component: string | null;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
}

export class GstReturnRepository {
  /** Approved (not void) invoices dated in the period. */
  invoices(db: TenantDb, organisationId: number, from: Date, to: Date): Promise<ReturnInvoiceRow[]> {
    return db.invoice.findMany({
      where: { organisationId, invoiceDate: { gte: from, lte: to }, status: { notIn: ['draft', 'void'] } },
      include: INVOICE_INCLUDE,
      orderBy: [{ invoiceDate: 'asc' }, { invoiceNumber: 'asc' }],
    });
  }

  /** Approved (not void) credit notes dated in the period. */
  creditNotes(db: TenantDb, organisationId: number, from: Date, to: Date): Promise<ReturnCreditNoteRow[]> {
    return db.creditNote.findMany({
      where: { organisationId, creditNoteDate: { gte: from, lte: to }, status: { notIn: ['draft', 'void'] } },
      include: CREDIT_NOTE_INCLUDE,
      orderBy: [{ creditNoteDate: 'asc' }, { creditNoteNumber: 'asc' }],
    });
  }

  /** Numbers of invoices and credit notes issued in the period (approved or void; drafts are not issued). */
  async issued(db: TenantDb, organisationId: number, from: Date, to: Date) {
    const invoices = await db.invoice.findMany({ where: { organisationId, invoiceDate: { gte: from, lte: to }, status: { not: 'draft' } }, select: { invoiceNumber: true, status: true } });
    const notes = await db.creditNote.findMany({ where: { organisationId, creditNoteDate: { gte: from, lte: to }, status: { not: 'draft' } }, select: { creditNoteNumber: true, status: true } });
    return [
      ...invoices.map((i) => ({ type: 'invoice' as const, number: i.invoiceNumber, void: i.status === 'void' })),
      ...notes.map((n) => ({ type: 'credit_note' as const, number: n.creditNoteNumber, void: n.status === 'void' })),
    ];
  }

  async drafts(db: TenantDb, organisationId: number, from: Date, to: Date) {
    const invoices = await db.invoice.count({ where: { organisationId, invoiceDate: { gte: from, lte: to }, status: 'draft' } });
    const creditNotes = await db.creditNote.count({ where: { organisationId, creditNoteDate: { gte: from, lte: to }, status: 'draft' } });
    return { invoices, creditNotes };
  }

  bills(db: TenantDb, organisationId: number, from: Date, to: Date) {
    return db.bill.findMany({
      where: { organisationId, billDate: { gte: from, lte: to }, status: { notIn: ['draft', 'void'] } },
      include: { lines: { orderBy: { lineNumber: 'asc' }, include: PURCHASE_LINE_INCLUDE } },
      orderBy: [{ billDate: 'asc' }, { billNumber: 'asc' }],
    });
  }

  vendorCredits(db: TenantDb, organisationId: number, from: Date, to: Date) {
    return db.vendorCredit.findMany({
      where: { organisationId, vendorCreditDate: { gte: from, lte: to }, status: { notIn: ['draft', 'void'] } },
      include: { lines: { orderBy: { lineNumber: 'asc' }, include: PURCHASE_LINE_INCLUDE } },
      orderBy: [{ vendorCreditDate: 'asc' }, { vendorCreditNumber: 'asc' }],
    });
  }

  /** Approved (posted) expenses: approved or already reimbursed. */
  expenses(db: TenantDb, organisationId: number, from: Date, to: Date) {
    return db.expense.findMany({
      where: { organisationId, expenseDate: { gte: from, lte: to }, status: { in: ['approved', 'reimbursed'] } },
      include: { vendor: { select: { gstTreatment: true } }, lines: { orderBy: { lineNumber: 'asc' }, include: PURCHASE_LINE_INCLUDE } },
      orderBy: [{ expenseDate: 'asc' }, { expenseNumber: 'asc' }],
    });
  }

  /** Movements of the GST ledger accounts in the period, per account and tax component. */
  taxLedger(db: TenantDb, organisationId: number, from: Date, to: Date): Promise<TaxLedgerRow[]> {
    return db.$queryRaw<TaxLedgerRow[]>`
      SELECT a.system_key AS "systemKey", l.tax_component::text AS component, sum(l.debit) AS debit, sum(l.credit) AS credit
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id
       WHERE l.organisation_id = ${organisationId}
         AND a.system_key IN ('output_cgst', 'output_sgst', 'output_igst', 'input_cgst', 'input_sgst', 'input_igst', 'reverse_charge_payable')
         AND l.entry_date BETWEEN ${from} AND ${to}
       GROUP BY a.system_key, l.tax_component`;
  }

  // ---- filing records ---------------------------------------------------------

  filings(db: TenantDb, organisationId: number, from: Date, to: Date): Promise<GstReturnFiling[]> {
    return db.gstReturnFiling.findMany({ where: { organisationId, periodStart: { gte: from, lte: to } }, orderBy: [{ periodStart: 'asc' }, { returnType: 'asc' }] });
  }

  filing(db: TenantDb, organisationId: number, returnType: GstReturnType, periodStart: Date): Promise<GstReturnFiling | null> {
    return db.gstReturnFiling.findFirst({ where: { organisationId, returnType, periodStart } });
  }

  findFiling(db: TenantDb, organisationId: number, id: string): Promise<GstReturnFiling | null> {
    return db.gstReturnFiling.findFirst({ where: { organisationId, id } });
  }

  /** A filing of this return type whose period overlaps from..to (or contains a date when from = to). */
  filingOverlapping(db: TenantDb, organisationId: number, returnType: GstReturnType, from: Date, to: Date): Promise<GstReturnFiling | null> {
    return db.gstReturnFiling.findFirst({ where: { organisationId, returnType, periodStart: { lte: to }, periodEnd: { gte: from } }, orderBy: { periodStart: 'asc' } });
  }

  createFiling(db: TenantDb, data: Prisma.GstReturnFilingUncheckedCreateInput): Promise<GstReturnFiling> {
    return db.gstReturnFiling.create({ data });
  }

  async deleteFiling(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.gstReturnFiling.deleteMany({ where: { organisationId, id } })).count;
  }

  /** Serialises filing records against document approvals and voids (transaction-scoped advisory lock). */
  async lockFilings(db: TenantDb, mode: 'shared' | 'exclusive'): Promise<void> {
    if (mode === 'shared') await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext('correm:gst_return_filings'))`;
    else await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('correm:gst_return_filings'))`;
  }
}
