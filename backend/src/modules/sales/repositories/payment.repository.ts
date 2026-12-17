import type { TenantDb } from '../../../database/prisma-client.js';
import type { CustomerPayment, CustomerPaymentAllocation, Prisma } from '../../../generated/tenant/client.js';

export type PaymentFull = CustomerPayment & {
  allocations: (CustomerPaymentAllocation & { invoice: { id: string; invoiceNumber: string } })[];
  customer: { id: string; displayName: string };
};

const FULL = {
  allocations: { include: { invoice: { select: { id: true, invoiceNumber: true } } }, orderBy: { createdAt: 'asc' as const } },
  customer: { select: { id: true, displayName: true } },
};

export class CustomerPaymentRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<PaymentFull | null> {
    return db.customerPayment.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM customer_payments WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  create(db: TenantDb, data: Prisma.CustomerPaymentUncheckedCreateInput): Promise<CustomerPayment> {
    return db.customerPayment.create({ data });
  }

  async update(db: TenantDb, organisationId: number, id: string, data: Prisma.CustomerPaymentUncheckedUpdateManyInput): Promise<void> {
    await db.customerPayment.updateMany({ where: { id, organisationId }, data: { ...data, version: { increment: 1 } } });
  }

  async addAllocation(db: TenantDb, organisationId: number, paymentId: string, invoiceId: string, amount: string): Promise<void> {
    await db.customerPaymentAllocation.upsert({
      where: { paymentId_invoiceId: { paymentId, invoiceId } },
      create: { organisationId, paymentId, invoiceId, amount },
      update: { amount: { increment: amount } },
    });
  }

  async deleteAllocations(db: TenantDb, organisationId: number, paymentId: string): Promise<void> {
    await db.customerPaymentAllocation.deleteMany({ where: { organisationId, paymentId } });
  }

  async list(db: TenantDb, organisationId: number, f: { customerId?: string | undefined; from?: Date | undefined; to?: Date | undefined; status?: 'recorded' | 'void' | undefined }, skip: number, take: number) {
    const where: Prisma.CustomerPaymentWhereInput = {
      organisationId,
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.status ? { status: f.status } : {}),
      ...(f.from || f.to ? { paymentDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      db.customerPayment.findMany({ where, include: FULL, orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }], skip, take }),
      db.customerPayment.count({ where }),
    ]);
    return { rows, total };
  }
}
