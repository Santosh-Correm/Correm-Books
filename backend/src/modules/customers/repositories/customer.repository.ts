import type { TenantDb } from '../../../database/prisma-client.js';
import type { Customer, CustomerAddress, CustomerContactPerson, Prisma, RecordStatus } from '../../../generated/tenant/client.js';
import type { AddressInput, ContactPersonInput } from '../../../common/validation/party.js';

export type CustomerFull = Customer & { addresses: CustomerAddress[]; contactPersons: CustomerContactPerson[] };

export interface CustomerFilter {
  status?: RecordStatus | undefined;
  search?: string | undefined;
  gstTreatment?: Customer['gstTreatment'] | undefined;
}

const FULL = { addresses: { orderBy: [{ kind: 'asc' as const }, { isDefault: 'desc' as const }] }, contactPersons: { orderBy: { isPrimary: 'desc' as const } } };

/** Database access of the Customers module (its own tables only). */
export class CustomerRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<CustomerFull | null> {
    return db.customer.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async list(
    db: TenantDb,
    organisationId: number,
    f: CustomerFilter,
    sort: { field: 'displayName' | 'createdAt'; direction: 'asc' | 'desc' },
    skip: number,
    take: number,
  ): Promise<{ rows: Customer[]; total: number }> {
    const where: Prisma.CustomerWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.gstTreatment ? { gstTreatment: f.gstTreatment } : {}),
      ...(f.search
        ? {
            OR: [
              { displayName: { contains: f.search, mode: 'insensitive' } },
              { companyName: { contains: f.search, mode: 'insensitive' } },
              { email: { contains: f.search, mode: 'insensitive' } },
              { gstin: { startsWith: f.search.toUpperCase() } },
              { phone: { contains: f.search } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      db.customer.findMany({ where, orderBy: [{ [sort.field]: sort.direction }, { id: 'asc' }], skip, take }),
      db.customer.count({ where }),
    ]);
    return { rows, total };
  }

  /** Customers sharing a name, GSTIN, PAN or e-mail with the given values. */
  possibleDuplicates(db: TenantDb, organisationId: number, q: { nameKey?: string; gstin?: string; pan?: string; email?: string }, excludeId?: string): Promise<Customer[]> {
    const or: Prisma.CustomerWhereInput[] = [];
    if (q.nameKey) or.push({ nameKey: q.nameKey });
    if (q.gstin) or.push({ gstin: q.gstin });
    if (q.pan) or.push({ pan: q.pan });
    if (q.email) or.push({ email: { equals: q.email, mode: 'insensitive' } });
    if (or.length === 0) return Promise.resolve([]);
    return db.customer.findMany({ where: { organisationId, OR: or, ...(excludeId ? { NOT: { id: excludeId } } : {}) }, take: 20 });
  }

  create(db: TenantDb, data: Omit<Prisma.CustomerUncheckedCreateInput, 'addresses' | 'contactPersons'>, addresses: AddressInput[], contacts: ContactPersonInput[]): Promise<CustomerFull> {
    const organisationId = data.organisationId;
    return db.customer.create({
      data: {
        ...data,
        addresses: { createMany: { data: addresses.map((a) => ({ ...a, organisationId })) } },
        contactPersons: { createMany: { data: contacts.map((c) => ({ ...c, organisationId })) } },
      },
      include: FULL,
    });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.CustomerUncheckedUpdateManyInput): Promise<number> {
    return (await db.customer.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceAddresses(db: TenantDb, organisationId: number, customerId: string, addresses: AddressInput[]): Promise<void> {
    await db.customerAddress.deleteMany({ where: { organisationId, customerId } });
    if (addresses.length > 0) await db.customerAddress.createMany({ data: addresses.map((a) => ({ ...a, organisationId, customerId })) });
  }

  async replaceContacts(db: TenantDb, organisationId: number, customerId: string, contacts: ContactPersonInput[]): Promise<void> {
    await db.customerContactPerson.deleteMany({ where: { organisationId, customerId } });
    if (contacts.length > 0) await db.customerContactPerson.createMany({ data: contacts.map((c) => ({ ...c, organisationId, customerId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.customer.deleteMany({ where: { id, organisationId } })).count;
  }

  /** Whether any ledger line or document refers to the customer (then it can only be deactivated). */
  async hasActivity(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    // Sequential on purpose: inside a transaction all queries share one connection.
    if (await db.journalLine.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) return true;
    if (await db.invoice.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) return true;
    if (await db.customerPayment.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) return true;
    // Documents that do not post but still refer to the customer (the database refuses the delete anyway).
    if (await db.creditNote.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) return true;
    if (await db.estimate.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) return true;
    if (await db.salesOrder.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) return true;
    if (await db.deliveryChallan.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) return true;
    if (await db.recurringInvoice.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) return true;
    if (await db.project.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) return true;
    return (await db.expense.findFirst({ where: { organisationId, customerId: id }, select: { id: true } })) !== null;
  }

  all(db: TenantDb, organisationId: number): Promise<CustomerFull[]> {
    return db.customer.findMany({ where: { organisationId }, include: FULL, orderBy: { displayName: 'asc' }, take: 50_000 });
  }
}
