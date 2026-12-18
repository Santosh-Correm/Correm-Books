/**
 * Rules of delivery challans that need no database (Module 3).
 *
 * A challan moves goods to a customer without a sale, so nothing is posted.
 * "Invoiced" is never stored: a challan is invoiced while the invoice it was
 * converted into exists and is not void. Voiding that invoice frees the
 * challan again; deleting the draft invoice clears the link (ON DELETE SET NULL).
 *
 *   draft → open ("Mark as open") → delivered → returned
 *   open | delivered (not invoiced) → returned | void;  drafts are deleted instead
 *   open | delivered (not invoiced) → converted into a draft invoice
 *   delivered | returned (not invoiced) → open again ("Convert to Open")
 */

export const CHALLAN_TYPES = ['job_work', 'supply_on_approval', 'supply_of_liquid_gas', 'others'] as const;
export type ChallanType = (typeof CHALLAN_TYPES)[number];

export const CHALLAN_TYPE_LABELS: Record<ChallanType, string> = {
  job_work: 'Job work',
  supply_on_approval: 'Supply on approval',
  supply_of_liquid_gas: 'Supply of liquid gas',
  others: 'Others',
};

export type ChallanStatus = 'draft' | 'open' | 'delivered' | 'returned' | 'void';

/** Whether the linked invoice (if any) still counts: it exists and is not void. */
export function isInvoiced(invoice: { status: string } | null | undefined): boolean {
  return !!invoice && invoice.status !== 'void';
}

/** The status shown to people: "invoiced" replaces open / delivered while a live invoice is linked. */
export function displayStatus(status: ChallanStatus, invoiced: boolean): ChallanStatus | 'invoiced' {
  return invoiced && (status === 'open' || status === 'delivered') ? 'invoiced' : status;
}

/** Drafts are edited freely; open or delivered challans only until they are invoiced. */
export function isEditable(status: ChallanStatus, invoiced: boolean): boolean {
  return status === 'draft' || ((status === 'open' || status === 'delivered') && !invoiced);
}

/** Open or delivered challans that no live invoice refers to can be invoiced, returned or voided. */
export function isReleasable(status: ChallanStatus, invoiced: boolean): boolean {
  return (status === 'open' || status === 'delivered') && !invoiced;
}
