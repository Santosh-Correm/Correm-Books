import type { TxContext } from '../../common/http/context.js';

/** Records that other modules may hang data on (attachments today). Same values as the attachment entity types. */
export type RecordKind =
  | 'customer'
  | 'vendor'
  | 'item'
  | 'estimate'
  | 'sales_order'
  | 'invoice'
  | 'credit_note'
  | 'customer_payment'
  | 'purchase_order'
  | 'bill'
  | 'vendor_credit'
  | 'vendor_payment'
  | 'expense'
  | 'manual_journal'
  | 'inventory_adjustment'
  | 'transfer_order'
  | 'delivery_challan'
  | 'purchase_return';

export type RecordDeletedHook = (ctx: TxContext, kind: RecordKind, id: string) => Promise<void>;

/**
 * Lets a module react, inside the deleting transaction, when a record of
 * another module is deleted — without the owning module depending on it
 * (as accounting's reversal hooks do). Documents registers here to remove
 * the record's attachments.
 */
class RecordLifecycle {
  private readonly deletedHooks = new Map<string, RecordDeletedHook>();

  onDeleted(name: string, hook: RecordDeletedHook): void {
    this.deletedHooks.set(name, hook);
  }

  /** Called by every service that deletes a record, in its transaction, after the delete. */
  async deleted(ctx: TxContext, kind: RecordKind, id: string): Promise<void> {
    for (const hook of this.deletedHooks.values()) await hook(ctx, kind, id);
  }
}

export const recordLifecycle = new RecordLifecycle();
