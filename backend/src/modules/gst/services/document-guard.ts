import type { TxContext } from '../../../common/http/context.js';
import { fromDbDate } from '../../../common/utils/db-values.js';
import { eInvoiceService } from './e-invoice.service.js';
import { gstReturnService } from './gst-return.service.js';

/**
 * The GST checks Sales runs before approving or voiding an invoice or credit
 * note, inside the document's transaction and after locking its row:
 * - a document dated in a period with a recorded GSTR-1 filing cannot be
 *   approved or voided (422 gst_period_filed);
 * - a document with an active IRN cannot be voided until the IRN's
 *   cancellation on the IRP is recorded (422 e_invoice_active).
 */
export async function assertGstAllowsDocumentChange(
  ctx: TxContext,
  doc: { type: 'invoice' | 'credit_note'; id: string; date: Date; action: 'approve' | 'void' },
): Promise<void> {
  await gstReturnService.assertPeriodOpen(ctx, fromDbDate(doc.date), doc.type === 'invoice' ? 'invoices' : 'credit notes');
  if (doc.action === 'void') await eInvoiceService.assertNoActiveIrn(ctx, doc.type, doc.id);
}
