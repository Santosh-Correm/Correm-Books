import type { LucideIcon } from 'lucide-react';
import { CalendarIcon, DocumentIcon, LockIcon, OrganisationIcon, SettingsIcon } from '@/constants/icons';
import type { Permission } from '@/utils/permissions';

export interface SettingsSection {
  label: string;
  to: string;
  description: string;
  icon: LucideIcon;
  permission?: Permission;
}

/** The settings sections that have a backend API (others are listed as not available on the index). */
export const SETTINGS_SECTIONS: SettingsSection[] = [
  { label: 'Organisation profile', to: '/settings/organisation', description: 'Legal name, GST registration, address, financial year, formats and invoice defaults.', icon: OrganisationIcon, permission: ['settings', 'view'] },
  { label: 'Numbering', to: '/settings/numbering', description: 'Prefix, next number and digits of each document series.', icon: DocumentIcon, permission: ['settings', 'view'] },
  { label: 'Payment terms', to: '/settings/payment-terms', description: 'Credit periods offered on invoices and accepted on bills.', icon: CalendarIcon, permission: ['settings', 'view'] },
  { label: 'Transaction lock', to: '/settings/lock-date', description: 'Close the books up to a date so nothing before it can change.', icon: LockIcon, permission: ['settings', 'view'] },
  { label: 'My preferences', to: '/settings/preferences', description: 'Theme and report defaults; they follow you to any browser.', icon: SettingsIcon },
];

export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  invoice: 'Invoice',
  credit_note: 'Credit note',
  customer_payment: 'Payment received',
  estimate: 'Estimate',
  sales_order: 'Sales order',
  delivery_challan: 'Delivery challan',
  purchase_order: 'Purchase order',
  vendor_payment: 'Payment made',
  vendor_credit: 'Vendor credit',
  expense: 'Expense',
  manual_journal: 'Manual journal',
};

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
