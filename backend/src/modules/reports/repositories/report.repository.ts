import type { TenantDb } from '../../../database/prisma-client.js';
import type { Prisma } from '../../../generated/tenant/client.js';

export interface OpenDocumentRow {
  id: string;
  number: string;
  partyId: string;
  partyName: string;
  documentDate: Date;
  dueDate: Date;
  total: Prisma.Decimal;
  balance: Prisma.Decimal;
}

export interface PartyDocumentTotalsRow {
  partyId: string;
  partyName: string;
  documents: bigint;
  taxable: Prisma.Decimal;
  tax: Prisma.Decimal;
  total: Prisma.Decimal;
}

export interface TaxLedgerRow {
  systemKey: string | null;
  accountName: string;
  taxComponent: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
}

/** Read-only queries for reports that are built from documents (ageing, registers) and from tax-tagged ledger lines. */
export class ReportRepository {
  /**
   * Invoices outstanding as of a date: approved (not void) invoices dated on or
   * before it, less payments allocated from payments dated on or before it.
   */
  openInvoices(db: TenantDb, organisationId: number, asOf: Date): Promise<OpenDocumentRow[]> {
    return db.$queryRaw<OpenDocumentRow[]>`
      SELECT * FROM (
        SELECT i.id, i.invoice_number AS number, i.customer_id AS "partyId", c.display_name AS "partyName",
               i.invoice_date AS "documentDate", i.due_date AS "dueDate", i.total,
               i.total - coalesce((SELECT sum(a.amount) FROM customer_payment_allocations a
                                     JOIN customer_payments p ON p.id = a.payment_id
                                    WHERE a.invoice_id = i.id AND p.status = 'recorded' AND p.payment_date <= ${asOf}), 0)
                         - coalesce((SELECT sum(ca.amount) FROM credit_note_applications ca
                                    WHERE ca.invoice_id = i.id AND ca.applied_date <= ${asOf}), 0) AS balance
          FROM invoices i JOIN customers c ON c.id = i.customer_id
         WHERE i.organisation_id = ${organisationId} AND i.status NOT IN ('draft', 'void') AND i.invoice_date <= ${asOf}
      ) t WHERE balance > 0
      ORDER BY "partyName", "dueDate", number`;
  }

  openBills(db: TenantDb, organisationId: number, asOf: Date): Promise<OpenDocumentRow[]> {
    return db.$queryRaw<OpenDocumentRow[]>`
      SELECT * FROM (
        SELECT b.id, b.bill_number AS number, b.vendor_id AS "partyId", v.display_name AS "partyName",
               b.bill_date AS "documentDate", b.due_date AS "dueDate", b.total,
               b.total - coalesce((SELECT sum(a.amount) FROM vendor_payment_allocations a
                                     JOIN vendor_payments p ON p.id = a.payment_id
                                    WHERE a.bill_id = b.id AND p.status = 'recorded' AND p.payment_date <= ${asOf}), 0)
                         - coalesce((SELECT sum(va.amount) FROM vendor_credit_applications va
                                    WHERE va.bill_id = b.id AND va.applied_date <= ${asOf}), 0) AS balance
          FROM bills b JOIN vendors v ON v.id = b.vendor_id
         WHERE b.organisation_id = ${organisationId} AND b.status NOT IN ('draft', 'void') AND b.bill_date <= ${asOf}
      ) t WHERE balance > 0
      ORDER BY "partyName", "dueDate", number`;
  }

  salesByCustomer(db: TenantDb, organisationId: number, from: Date, to: Date): Promise<PartyDocumentTotalsRow[]> {
    return db.$queryRaw<PartyDocumentTotalsRow[]>`
      SELECT i.customer_id AS "partyId", c.display_name AS "partyName", count(*) AS documents,
             sum(i.taxable_total) AS taxable, sum(i.tax_total) AS tax, sum(i.total) AS total
        FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.organisation_id = ${organisationId} AND i.status NOT IN ('draft', 'void') AND i.invoice_date BETWEEN ${from} AND ${to}
       GROUP BY i.customer_id, c.display_name
       ORDER BY total DESC, "partyName"`;
  }

  purchasesByVendor(db: TenantDb, organisationId: number, from: Date, to: Date): Promise<PartyDocumentTotalsRow[]> {
    return db.$queryRaw<PartyDocumentTotalsRow[]>`
      SELECT b.vendor_id AS "partyId", v.display_name AS "partyName", count(*) AS documents,
             sum(b.taxable_total) AS taxable, sum(b.tax_total) AS tax, sum(b.total) AS total
        FROM bills b JOIN vendors v ON v.id = b.vendor_id
       WHERE b.organisation_id = ${organisationId} AND b.status NOT IN ('draft', 'void') AND b.bill_date BETWEEN ${from} AND ${to}
       GROUP BY b.vendor_id, v.display_name
       ORDER BY total DESC, "partyName"`;
  }

  async partyNames(db: TenantDb, organisationId: number, party: 'customer' | 'vendor', ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const where = { organisationId, id: { in: [...ids] } };
    const select = { id: true, displayName: true } as const;
    const rows = party === 'customer' ? await db.customer.findMany({ where, select }) : await db.vendor.findMany({ where, select });
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }

  /** Ledger lines tagged with a GST component, totalled per account and component. */
  taxLedger(db: TenantDb, organisationId: number, from: Date, to: Date): Promise<TaxLedgerRow[]> {
    return db.$queryRaw<TaxLedgerRow[]>`
      SELECT a.system_key AS "systemKey", a.name AS "accountName", l.tax_component::text AS "taxComponent",
             sum(l.debit) AS debit, sum(l.credit) AS credit
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id
       WHERE l.organisation_id = ${organisationId} AND l.tax_component IS NOT NULL AND l.entry_date BETWEEN ${from} AND ${to}
       GROUP BY a.system_key, a.name, l.tax_component
       ORDER BY a.system_key NULLS LAST, l.tax_component`;
  }
}
