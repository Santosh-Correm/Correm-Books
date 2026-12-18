import type { TenantDb } from '../../../database/prisma-client.js';
import type { AttachmentEntity } from '../../../generated/tenant/client.js';
import type { Resource } from '../../../platform/permissions/permissions.js';

/**
 * What a file can be attached to: the permission resource that guards the
 * record (seeing or changing its files needs the same permission as the
 * record itself) and how to tell that the record exists in this organisation.
 */
interface Target {
  resource: Resource;
  label: string;
  exists: (db: TenantDb, organisationId: number, id: string) => Promise<boolean>;
}

const found = (n: number) => n > 0;

export const ATTACHMENT_TARGETS: Record<AttachmentEntity, Target> = {
  customer: { resource: 'customers', label: 'Customer', exists: (db, o, id) => db.customer.count({ where: { id, organisationId: o } }).then(found) },
  vendor: { resource: 'vendors', label: 'Vendor', exists: (db, o, id) => db.vendor.count({ where: { id, organisationId: o } }).then(found) },
  item: { resource: 'items', label: 'Item', exists: (db, o, id) => db.item.count({ where: { id, organisationId: o } }).then(found) },
  estimate: { resource: 'sales', label: 'Estimate', exists: (db, o, id) => db.estimate.count({ where: { id, organisationId: o } }).then(found) },
  sales_order: { resource: 'sales', label: 'Sales order', exists: (db, o, id) => db.salesOrder.count({ where: { id, organisationId: o } }).then(found) },
  invoice: { resource: 'sales', label: 'Invoice', exists: (db, o, id) => db.invoice.count({ where: { id, organisationId: o } }).then(found) },
  credit_note: { resource: 'sales', label: 'Credit note', exists: (db, o, id) => db.creditNote.count({ where: { id, organisationId: o } }).then(found) },
  customer_payment: { resource: 'sales', label: 'Payment', exists: (db, o, id) => db.customerPayment.count({ where: { id, organisationId: o } }).then(found) },
  purchase_order: { resource: 'purchases', label: 'Purchase order', exists: (db, o, id) => db.purchaseOrder.count({ where: { id, organisationId: o } }).then(found) },
  bill: { resource: 'purchases', label: 'Bill', exists: (db, o, id) => db.bill.count({ where: { id, organisationId: o } }).then(found) },
  vendor_credit: { resource: 'purchases', label: 'Vendor credit', exists: (db, o, id) => db.vendorCredit.count({ where: { id, organisationId: o } }).then(found) },
  vendor_payment: { resource: 'purchases', label: 'Vendor payment', exists: (db, o, id) => db.vendorPayment.count({ where: { id, organisationId: o } }).then(found) },
  delivery_challan: { resource: 'sales', label: 'Delivery challan', exists: (db, o, id) => db.deliveryChallan.count({ where: { id, organisationId: o } }).then(found) },
  purchase_return: { resource: 'purchases', label: 'Purchase return', exists: (db, o, id) => db.purchaseReturn.count({ where: { id, organisationId: o } }).then(found) },
  inventory_adjustment: { resource: 'items', label: 'Inventory adjustment', exists: (db, o, id) => db.inventoryAdjustment.count({ where: { id, organisationId: o } }).then(found) },
  transfer_order: { resource: 'items', label: 'Transfer order', exists: (db, o, id) => db.transferOrder.count({ where: { id, organisationId: o } }).then(found) },
  expense: { resource: 'expenses', label: 'Expense', exists: (db, o, id) => db.expense.count({ where: { id, organisationId: o } }).then(found) },
  manual_journal: {
    resource: 'accounting',
    label: 'Journal',
    exists: (db, o, id) => db.journalEntry.count({ where: { id, organisationId: o, sourceType: 'manual_journal' } }).then(found),
  },
};

export const ATTACHMENT_ENTITIES = Object.keys(ATTACHMENT_TARGETS) as AttachmentEntity[];
