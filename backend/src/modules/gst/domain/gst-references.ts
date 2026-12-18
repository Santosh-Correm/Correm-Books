import { isValidIsoDate } from '../../../common/utils/dates.js';

/**
 * References the user copies from the GST portal or the Invoice Registration
 * Portal (IRP). They are checked for shape only: CORREM BOOKS is not connected
 * to either portal and cannot verify that a reference exists.
 */

/** Invoice Reference Number: a SHA-256 hash, 64 hexadecimal characters (stored lower-case). */
export const IRN_RE = /^[0-9a-f]{64}$/;

/** Normalises an IRN as typed (spaces removed, lower-case); null when it is not 64 hex characters. */
export function normaliseIrn(value: string): string | null {
  const v = value.replace(/\s+/g, '').toLowerCase();
  return IRN_RE.test(v) ? v : null;
}

/** IRP acknowledgement number: digits only. */
export const ACK_NUMBER_RE = /^[0-9]{1,20}$/;

/** Acknowledgement reference number of a filed return: 15 letters and digits. */
export const ARN_RE = /^[A-Z0-9]{15}$/;

export function normaliseArn(value: string): string | null {
  const v = value.replace(/\s+/g, '').toUpperCase();
  return ARN_RE.test(v) ? v : null;
}

/** IRP cancellation reason codes. */
export const IRN_CANCEL_REASONS = {
  '1': 'Duplicate',
  '2': 'Data entry mistake',
  '3': 'Order cancelled',
  '4': 'Others',
} as const;
export type IrnCancelReason = keyof typeof IRN_CANCEL_REASONS;

/** Signed QR code text from the IRP (a signed JWT): base64url segments separated by dots. */
export const SIGNED_QR_RE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){1,4}$/;

/** Parses an acknowledgement date: YYYY-MM-DD, or with a time (India time unless a zone is given). */
export function parseAckDate(value: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})?)?$/.exec(value.trim());
  if (!m?.[1] || !isValidIsoDate(m[1])) return null;
  const time = m[2] ? `${m[2]}:${m[3] ?? '00'}:${m[4] ?? '00'}` : '00:00:00';
  const d = new Date(`${m[1]}T${time}${m[5] ?? '+05:30'}`);
  return Number.isNaN(d.getTime()) ? null : d;
}
