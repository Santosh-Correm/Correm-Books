import type { TenantDb } from '../../../database/prisma-client.js';
import type { Invoice, InvoiceLine, InvoiceStatus, Prisma } from '../../../generated/tenant/client.js';

/** Documents an invoice was made from (read only, for its page): a recurring profile, a delivery challan, a project. */
export interface InvoiceOrigins {
  recurringRuns?: { recurringInvoice: { id: string; profileName: string } }[];
  deliveryChallans?: { id: string; challanNumber: string }[];
  projectInvoices?: { project: { id: string; projectName: string } }[];
}

export type InvoiceFull = Invoice & { lines: InvoiceLine[]; customer: { id: string; displayName: string } } & InvoiceOrigins;

export interface InvoiceFilter {
  status?: InvoiceStatus | undefined;
  customerId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
  overdueOn?: Date | undefined;
}

const FULL = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  customer: { select: { id: true, displayName: true } },
  recurringRuns: { select: { recurringInvoice: { select: { id: true, profileName: true } } } },
  deliveryChallans: { select: { id: true, challanNumber: true } },
  projectInvoices: { select: { project: { select: { id: true, projectName: true } } } },
};

export class InvoiceRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<InvoiceFull | null> {
    return db.invoice.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the invoice row until the transaction ends (payments, voids and edits serialise on it). */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM invoices WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: InvoiceFilter, sort: { field: 'invoiceDate' | 'dueDate' | 'invoiceNumber' | 'total'; direction: 'asc' | 'desc' }, skip: number, take: number) {
    const where: Prisma.InvoiceWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.from || f.to ? { invoiceDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.overdueOn ? { dueDate: { lt: f.overdueOn }, balanceDue: { gt: 0 }, status: { in: ['approved', 'sent', 'partially_paid'] } } : {}),
      ...(f.search ? { OR: [{ invoiceNumber: { contains: f.search, mode: 'insensitive' } }, { orderNumber: { contains: f.search, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      db.invoice.findMany({ where, include: { customer: { select: { id: true, displayName: true } } }, orderBy: [{ [sort.field]: sort.direction }, { id: 'desc' }], skip, take }),
      db.invoice.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.InvoiceUncheckedCreateInput, 'lines'>, lines: Omit<Prisma.InvoiceLineCreateManyInput, 'invoiceId'>[]): Promise<InvoiceFull> {
    return db.invoice.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.InvoiceUncheckedUpdateManyInput): Promise<number> {
    return (await db.invoice.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, invoiceId: string, lines: Omit<Prisma.InvoiceLineCreateManyInput, 'invoiceId'>[]): Promise<void> {
    await db.invoiceLine.deleteMany({ where: { organisationId, invoiceId } });
    await db.invoiceLine.createMany({ data: lines.map((l) => ({ ...l, invoiceId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.invoice.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }
}
