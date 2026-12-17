/**
 * File type from the file's bytes, never from its name or the client's
 * Content-Type. Only types an accounting attachment needs are accepted:
 * PDF, PNG, JPEG, WebP, Office Open XML (xlsx / docx) and plain text / CSV.
 * Everything else — including HTML, SVG and scripts, which a browser could
 * run — is refused.
 */

export interface DetectedType {
  /** MIME type served on download. */
  mime: string;
  /** Extension used for the download name. */
  extension: string;
}

const PDF: DetectedType = { mime: 'application/pdf', extension: 'pdf' };
const PNG: DetectedType = { mime: 'image/png', extension: 'png' };
const JPEG: DetectedType = { mime: 'image/jpeg', extension: 'jpg' };
const WEBP: DetectedType = { mime: 'image/webp', extension: 'webp' };
const XLSX: DetectedType = { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: 'xlsx' };
const DOCX: DetectedType = { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extension: 'docx' };
const CSV: DetectedType = { mime: 'text/csv; charset=utf-8', extension: 'csv' };
const TEXT: DetectedType = { mime: 'text/plain; charset=utf-8', extension: 'txt' };

const startsWith = (buf: Uint8Array, bytes: readonly number[], at = 0) => buf.length >= at + bytes.length && bytes.every((b, i) => buf[at + i] === b);
const ascii = (s: string): number[] => Array.from(Buffer.from(s, 'latin1'));

/** Text that a browser might treat as markup or script, even when served as text. */
const MARKUP_RE = /^\s*(<!doctype|<html|<svg|<\?xml|<script|<head|<body|<iframe)/i;

function isPlainUtf8Text(buf: Uint8Array): boolean {
  if (buf.includes(0)) return false;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return false;
  }
  if (MARKUP_RE.test(text.slice(0, 1024).replace(/^\uFEFF/, ''))) return false;
  // Control characters other than tab, CR, LF and form feed mean binary data.
  // eslint-disable-next-line no-control-regex
  return !/[\u0001-\u0008\u000B\u000E-\u001F\u007F]/.test(text);
}

/**
 * An OOXML package is a ZIP whose first entry is `[Content_Types].xml` (Office
 * and the common libraries write it first); the extension the user gave
 * decides between workbook and document, since both share the container.
 */
function officeType(buf: Uint8Array, nameExtension: string): DetectedType | null {
  if (!startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) return null;
  const nameLength = (buf[26] ?? 0) | ((buf[27] ?? 0) << 8);
  const firstEntry = new TextDecoder('latin1').decode(buf.subarray(30, 30 + nameLength));
  if (firstEntry !== '[Content_Types].xml') return null;
  if (nameExtension === 'xlsx') return XLSX;
  if (nameExtension === 'docx') return DOCX;
  return null;
}

/** The detected type, or null when the bytes are not an accepted type. */
export function detectFileType(buf: Uint8Array, fileName: string): DetectedType | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (startsWith(buf, ascii('%PDF-'))) return PDF;
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return PNG;
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return JPEG;
  if (startsWith(buf, ascii('RIFF')) && startsWith(buf, ascii('WEBP'), 8)) return WEBP;
  const office = officeType(buf, ext);
  if (office) return office;
  if (buf.length > 0 && isPlainUtf8Text(buf)) return ext === 'csv' ? CSV : TEXT;
  return null;
}

/**
 * A safe display name: no path, no control characters, at most 200
 * characters, and the extension of the detected type.
 */
export function safeFileName(original: string, type: DetectedType): string {
  const base = (original.split(/[\\/]/).pop() ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F"<>|:*?]/g, '')
    .trim();
  const stem = (base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base).slice(0, 190).trim() || 'attachment';
  return `${stem}.${type.extension}`;
}
