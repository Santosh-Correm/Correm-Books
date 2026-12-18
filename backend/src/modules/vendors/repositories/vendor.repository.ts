import type { TenantDb } from '../../../database/prisma-client.js';
import type { Vendor, VendorAddress, VendorBankAccount, VendorContactPerson, Prisma, RecordStatus } from '../../../generated/tenant/client.js';
import type { AddressInput, ContactPersonInput } from '../../../common/validation/party.js';

export type VendorFull = Vendor & { addresses: VendorAddress[]; contactPersons: VendorContactPerson[]; bankAccounts: VendorBankAccount[] };

/** A bank account as stored: number encrypted, last four digits in clear. */
export interface StoredBankAccount {
  accountHolderName: string;
  bankName: string;
  ifsc: string;
  accountNumberEncrypted: string;
  accountNumberLast4: string;
  isPrimary: boolean;
}

export interface VendorFilter {
  status?: RecordStatus | undefined;
  search?: string | undefined;
  gstTreatment?: Vendor['gstTreatment'] | undefined;
}

const FULL = { addresses: { orderBy: [{ kind: 'asc' as const }, { isDefault: 'desc' as const }] }, contactPersons: { orderBy: { isPrimary: 'desc' as const } }, bankAccounts: { orderBy: { isPrimary: 'desc' as const } } };

/** Database access of the Vendors module (its own tables only). */
export class VendorRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<VendorFull | null> {
    return db.vendor.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async list(
    db: TenantDb,
    organisationId: number,
    f: VendorFilter,
    sort: { field: 'displayName' | 'createdAt'; direction: 'asc' | 'desc' },
    skip: number,
    take: number,
  ): Promise<{ rows: Vendor[]; total: number }> {
    const where: Prisma.VendorWhereInput = {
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
      db.vendor.findMany({ where, orderBy: [{ [sort.field]: sort.direction }, { id: 'asc' }], skip, take }),
      db.vendor.count({ where }),
    ]);
    return { rows, total };
  }

  /** Vendors sharing a name, GSTIN, PAN or e-mail with the given values. */
  possibleDuplicates(db: TenantDb, organisationId: number, q: { nameKey?: string; gstin?: string; pan?: string; email?: string }, excludeId?: string): Promise<Vendor[]> {
    const or: Prisma.VendorWhereInput[] = [];
    if (q.nameKey) or.push({ nameKey: q.nameKey });
    if (q.gstin) or.push({ gstin: q.gstin });
    if (q.pan) or.push({ pan: q.pan });
    if (q.email) or.push({ email: { equals: q.email, mode: 'insensitive' } });
    if (or.length === 0) return Promise.resolve([]);
    return db.vendor.findMany({ where: { organisationId, OR: or, ...(excludeId ? { NOT: { id: excludeId } } : {}) }, take: 20 });
  }

  create(db: TenantDb, data: Omit<Prisma.VendorUncheckedCreateInput, 'addresses' | 'contactPersons' | 'bankAccounts'>, addresses: AddressInput[], contacts: ContactPersonInput[], banks: StoredBankAccount[]): Promise<VendorFull> {
    const organisationId = data.organisationId;
    return db.vendor.create({
      data: {
        ...data,
        addresses: { createMany: { data: addresses.map((a) => ({ ...a, organisationId })) } },
        contactPersons: { createMany: { data: contacts.map((c) => ({ ...c, organisationId })) } },
        bankAccounts: { createMany: { data: banks.map((b) => ({ ...b, organisationId })) } },
      },
      include: FULL,
    });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.VendorUncheckedUpdateManyInput): Promise<number> {
    return (await db.vendor.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceAddresses(db: TenantDb, organisationId: number, vendorId: string, addresses: AddressInput[]): Promise<void> {
    await db.vendorAddress.deleteMany({ where: { organisationId, vendorId } });
    if (addresses.length > 0) await db.vendorAddress.createMany({ data: addresses.map((a) => ({ ...a, organisationId, vendorId })) });
  }

  async replaceContacts(db: TenantDb, organisationId: number, vendorId: string, contacts: ContactPersonInput[]): Promise<void> {
    await db.vendorContactPerson.deleteMany({ where: { organisationId, vendorId } });
    if (contacts.length > 0) await db.vendorContactPerson.createMany({ data: contacts.map((c) => ({ ...c, organisationId, vendorId })) });
  }

  async replaceBankAccounts(db: TenantDb, organisationId: number, vendorId: string, banks: StoredBankAccount[]): Promise<void> {
    await db.vendorBankAccount.deleteMany({ where: { organisationId, vendorId } });
    if (banks.length > 0) await db.vendorBankAccount.createMany({ data: banks.map((b) => ({ ...b, organisationId, vendorId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.vendor.deleteMany({ where: { id, organisationId } })).count;
  }

  /** Whether any ledger line or document refers to the vendor (then it can only be deactivated). */
  async hasActivity(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    // Sequential on purpose: inside a transaction all queries share one connection.
    if (await db.journalLine.findFirst({ where: { organisationId, vendorId: id }, select: { id: true } })) return true;
    if (await db.bill.findFirst({ where: { organisationId, vendorId: id }, select: { id: true } })) return true;
    if (await db.vendorPayment.findFirst({ where: { organisationId, vendorId: id }, select: { id: true } })) return true;
    // Documents that do not post but still refer to the vendor (the database refuses the delete anyway).
    if (await db.vendorCredit.findFirst({ where: { organisationId, vendorId: id }, select: { id: true } })) return true;
    if (await db.purchaseOrder.findFirst({ where: { organisationId, vendorId: id }, select: { id: true } })) return true;
    if (await db.purchaseReturn.findFirst({ where: { organisationId, vendorId: id }, select: { id: true } })) return true;
    if (await db.recurringBill.findFirst({ where: { organisationId, vendorId: id }, select: { id: true } })) return true;
    return (await db.expense.findFirst({ where: { organisationId, vendorId: id }, select: { id: true } })) !== null;
  }

  all(db: TenantDb, organisationId: number): Promise<VendorFull[]> {
    return db.vendor.findMany({ where: { organisationId }, include: FULL, orderBy: { displayName: 'asc' }, take: 50_000 });
  }
}
