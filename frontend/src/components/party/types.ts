import type { Page } from '@/api/client';
import type { AttachmentEntity } from '@/components/common/attachments-panel';

export type PartyKind = 'customer' | 'vendor';

export const GST_TREATMENTS = [
  { value: 'registered_business', label: 'Registered business – regular' },
  { value: 'registered_composition', label: 'Registered business – composition' },
  { value: 'unregistered_business', label: 'Unregistered business' },
  { value: 'consumer', label: 'Consumer' },
  { value: 'overseas', label: 'Overseas' },
  { value: 'special_economic_zone', label: 'Special economic zone' },
  { value: 'deemed_export', label: 'Deemed export' },
] as const;
export type GstTreatment = (typeof GST_TREATMENTS)[number]['value'];
export const gstTreatmentLabel = (v: string) => GST_TREATMENTS.find((t) => t.value === v)?.label ?? v;
/** Same sets as the backend's gst-treatment rules. */
export const NEEDS_GSTIN: ReadonlySet<string> = new Set(['registered_business', 'registered_composition', 'special_economic_zone', 'deemed_export']);
export const NO_GSTIN: ReadonlySet<string> = new Set(['unregistered_business', 'consumer', 'overseas']);
/** Suppliers that may charge GST on their invoice (as the backend's supplierMayChargeGst): not composition, unregistered, consumers or overseas. */
export const SUPPLIER_MAY_CHARGE_GST: ReadonlySet<string> = new Set(['registered_business', 'special_economic_zone', 'deemed_export']);
export const FOREIGN_STATE_CODE = '96';

export interface PartyAddress {
  id?: string;
  kind: 'billing' | 'shipping';
  attention: string | null;
  line1: string;
  line2: string | null;
  city: string | null;
  stateCode: string | null;
  postalCode: string | null;
  country: string;
  phone: string | null;
  isDefault: boolean;
}

export interface PartyContact {
  id?: string;
  salutation: string | null;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  designation: string | null;
  department: string | null;
  isPrimary: boolean;
}

export interface PartyBankAccount {
  id: string;
  accountHolderName: string;
  bankName: string;
  ifsc: string;
  accountNumberMasked: string;
  isPrimary: boolean;
}

/** Customer or vendor as the shared pages see it (state = place or source of supply; balance = receivable or payable). */
export interface PartySummary {
  id: string;
  displayName: string;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  gstTreatment: string;
  gstin: string | null;
  state: string | null;
  status: string;
  balance: string;
  version: number;
}

export interface Party extends PartySummary {
  customerType?: string;
  salutation: string | null;
  firstName: string | null;
  lastName: string | null;
  mobile: string | null;
  website: string | null;
  pan: string | null;
  paymentTermDays: number | null;
  creditLimit?: string | null;
  openingBalance: string;
  openingBalanceDate: string | null;
  currency: string;
  notes: string | null;
  addresses: PartyAddress[];
  contactPersons: PartyContact[];
  bankAccounts?: PartyBankAccount[];
  createdAt: string;
  updatedAt: string;
}

export interface PartyBankAccountInput {
  accountHolderName: string;
  bankName: string;
  ifsc: string;
  accountNumber?: string;
  keepAccountNumberOf?: string;
  isPrimary: boolean;
}

/** Create/update body in shared terms; each module's adapter maps it to its own API. */
export interface PartyBody {
  customerType?: 'business' | 'individual';
  displayName: string;
  salutation: string | null;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  website: string | null;
  gstTreatment: GstTreatment;
  gstin: string | null;
  pan: string | null;
  state: string | null;
  paymentTermDays: number | null;
  creditLimit?: string | null;
  openingBalance: string;
  openingBalanceDate: string | null;
  notes: string | null;
  addresses: Omit<PartyAddress, 'id'>[];
  contactPersons: Omit<PartyContact, 'id'>[];
  bankAccounts?: PartyBankAccountInput[];
}

export interface PartyDuplicate {
  id: string;
  displayName: string;
  gstin: string | null;
  pan: string | null;
  email: string | null;
  status: string;
}

export interface PartyStatement {
  from: string;
  to: string;
  openingBalance: string;
  closingBalance: string;
  total: number;
  transactions: { date: string; type: string; documentId: string | null; documentNumber: string | null; description: string | null; debit: string; credit: string; balance: string; journalEntryId: string }[];
}

export interface PartyListQuery {
  page: number;
  pageSize: number;
  search?: string;
  sort?: 'displayName' | '-displayName' | 'createdAt' | '-createdAt';
  status?: 'active' | 'inactive';
  gstTreatment?: GstTreatment;
}

export interface PartyApi {
  list(q: PartyListQuery, signal: AbortSignal): Promise<Page<PartySummary>>;
  get(id: string, signal: AbortSignal): Promise<Party>;
  create(body: PartyBody): Promise<Party>;
  update(id: string, version: number, body: PartyBody): Promise<Party>;
  setStatus(id: string, version: number, status: 'active' | 'inactive'): Promise<Party>;
  remove(id: string): Promise<void>;
  duplicates(q: { displayName?: string; gstin?: string; pan?: string; email?: string; excludeId?: string }, signal: AbortSignal): Promise<PartyDuplicate[]>;
  statement(id: string, from: string, to: string, signal: AbortSignal): Promise<PartyStatement>;
  importRows(rows: PartyBody[]): Promise<{ created: number }>;
  exportUrl: string;
}

export interface PartyConfig {
  kind: PartyKind;
  resource: 'customers' | 'vendors';
  singular: string;
  plural: string;
  basePath: string;
  stateLabel: string;
  balanceLabel: string;
  attachmentEntity: AttachmentEntity;
  /** Import file columns that map to `state` (the export's own column name). */
  stateColumn: 'placeOfSupply' | 'sourceOfSupply';
  api: PartyApi;
}
