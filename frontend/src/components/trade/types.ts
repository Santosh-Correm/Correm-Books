import type { ComponentType, ReactNode } from 'react';
import type { Page } from '@/api/client';
import type { AttachmentEntity } from '@/components/common/attachments-panel';
import type { SavedTotals, StoredLine } from '@/components/common/document-lines';
import type { Action, Resource } from '@/utils/permissions';
import type { DocFormValues } from './doc-form-model';

/** The line-item documents of Sales and Purchases. */
export type DocKind = 'invoice' | 'estimate' | 'sales_order' | 'credit_note' | 'bill' | 'purchase_order' | 'vendor_credit' | 'delivery_challan' | 'purchase_return';
export type Side = 'sale' | 'purchase';

export interface DocSummary {
  id: string;
  number: string;
  partyId: string;
  partyName: string;
  date: string;
  secondDate?: string | null;
  reference?: string | null;
  status: string;
  /** Status to show when it differs from the stored one (e.g. a derived "invoiced"); `status` drives the rules. */
  displayStatus?: string;
  /** Sub-type of the document (e.g. the challan type), when the config has `fields.docType`. */
  docType?: string | null;
  overdue?: boolean;
  total: string;
  balance?: string;
}

export interface LinkedDoc {
  id: string;
  number: string;
  status?: string;
  path: string;
  kind: string;
  /** The area the linked page belongs to when it is not the document's own; without view access the number shows without a link. */
  resource?: Resource;
}

/** A saved document in shared terms (each module's adapter maps its own DTO). */
export interface DocFull {
  id: string;
  number: string;
  partyId: string;
  partyName: string;
  partyGstin: string | null;
  gstTreatment: string | null;
  date: string;
  secondDate: string | null;
  paymentTermDays?: number | null;
  reference: string | null;
  reason?: string | null;
  linkedDocId?: string | null;
  status: string;
  /** Status to show when it differs from the stored one (e.g. a derived "invoiced"); `status` drives the rules. */
  displayStatus?: string;
  /** Sub-type of the document (e.g. the challan type), when the config has `fields.docType`. */
  docType?: string | null;
  overdue?: boolean;
  state: string | null;
  supplyType: string | null;
  taxInclusive: boolean;
  reverseCharge?: boolean;
  totals: SavedTotals;
  /** Rows under the total: paid, credits applied, balance … */
  settlement: { label: string; value: string; strong?: boolean }[];
  notes: string | null;
  terms?: string | null;
  /** Order lines also carry fulfilment: on documents (drafts included), on approved documents, remaining. */
  lines: (StoredLine & { id?: string; quantityOnDocuments?: string; quantityBilled?: string; quantityRemaining?: string })[];
  linked: LinkedDoc[];
  /** Extra facts for the detail page (approved at, sent at, void reason …). */
  facts: { label: string; value: string | null | undefined }[];
  /** Amount still due / unused (invoices, bills, credits). */
  balance?: string;
  /** Adapter-computed facts used by action rules (e.g. hasPayments, voidable). */
  flags?: Record<string, boolean>;
  /** Billing / shipping address snapshots as stored on the document (free-form objects). */
  addresses?: { billing?: unknown; shipping?: unknown };
  /** Warehouse the goods of tracked items move from or into (invoices, credit notes, bills, vendor credits); null = primary at approval. */
  warehouseId?: string | null;
  version: number;
}

export interface DocListQuery {
  page: number;
  pageSize: number;
  search?: string;
  sort?: string;
  status?: string;
  partyId?: string;
  from?: string;
  to?: string;
  overdue?: boolean;
  docType?: string;
}

export interface DocApi {
  list(q: DocListQuery, signal: AbortSignal): Promise<Page<DocSummary>>;
  get(id: string, signal: AbortSignal): Promise<DocFull>;
  create(v: DocFormValues): Promise<DocFull>;
  update(id: string, version: number, v: DocFormValues): Promise<DocFull>;
  remove(id: string): Promise<void>;
}

/** What an action reports: a message for the toast, and where to go next (a new document). */
export type ActionResult = { navigateTo?: string; message: string } | undefined;

export interface ActionInput {
  reason?: string;
  date?: string;
  number?: string;
}

/** A workflow action on the detail page (approve, mark sent, convert, void …). */
export interface DocAction {
  key: string;
  label: string;
  /** Shown as a button (primary) instead of in the More menu. */
  primary?: boolean;
  /** A primary action of lesser weight: drawn as an outline button. */
  outline?: boolean;
  tone?: 'primary' | 'danger';
  permission: Action;
  when: (d: DocFull) => boolean;
  /** Ask before running (with optional inputs). */
  confirm?: { title: string; description: ReactNode; confirmLabel: string; reason?: boolean; date?: string; number?: string };
  run: (d: DocFull, input: ActionInput) => Promise<ActionResult>;
}

export interface DocFields {
  /** Document number: optional (the backend numbers it) or required (vendor's bill number). */
  number: 'optional' | 'required';
  numberLabel: string;
  dateLabel: string;
  secondDate?: { label: string; required?: boolean; hint?: string };
  paymentTerms?: boolean;
  reference?: { label: string };
  reason?: boolean;
  linkedDoc?: 'invoice' | 'bill';
  reverseCharge?: boolean;
  terms?: boolean;
  /** A required sub-type chosen from a list (e.g. the challan type): form select, list column and filter, printed on the document. */
  docType?: { label: string; options: { value: string; label: string }[] };
  /** The document moves stock of tracked items: a warehouse select when there is more than one active warehouse. */
  warehouse?: { label: string; hint: string };
}

export interface DocConfig {
  kind: DocKind;
  side: Side;
  resource: Extract<Resource, 'sales' | 'purchases'>;
  singular: string;
  plural: string;
  basePath: string;
  /** Journal source type for drill-down (GET /journals?sourceType=…&sourceId=…). */
  journalSource?: string;
  /** Omitted for documents that cannot carry attachments (no Attachments tab). */
  attachmentEntity?: AttachmentEntity;
  auditEntity: string;
  description: string;
  emptyText: string;
  statuses: { value: string; label: string }[];
  /** Second date column label in the list (Due date, Expiry date …). */
  secondDateLabel?: string;
  balanceLabel?: string;
  /** The list endpoint returns the reference, so the list can show it. */
  listReference?: boolean;
  sortable?: { date: string; number: string; total: string; secondDate?: string };
  overdueFilter?: boolean;
  fields: DocFields;
  api: DocApi;
  actions: DocAction[];
  /** Whether the saved document can still be edited (drafts, or per the backend's rules). */
  editable: (d: DocFull) => boolean;
  /** Second save button that runs one of `actions` right after saving (e.g. approve). */
  saveAnd?: { action: string; label: string };
  /** Backend body field → form field, for server validation errors. */
  fieldMap: Record<string, string>;
  /** Document-specific panel on the detail page (payments, credit applications, refunds …). */
  Panel?: ComponentType<{ doc: DocFull }>;
  /** Tab label of `Panel` (default "Payments and links"). */
  panelLabel?: string;
  /** Title printed on the document (TAX INVOICE, ESTIMATE …). */
  printTitle: string;
  /** Heading of the party block on the printed document (default "Bill to" / "Vendor"). */
  partyHeading?: string;
  /** A note shown above the document's tabs (e.g. that it posts nothing). */
  notice?: (d: DocFull) => ReactNode;
  /** The New form accepts ?cloneFrom=<id>: it starts as a copy of that document (new number, today's date). */
  cloneable?: boolean;
}
