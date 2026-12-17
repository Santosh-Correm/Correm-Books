import { describe, expect, it } from 'vitest';
import { detectFileType, safeFileName } from '../../src/modules/documents/domain/file-type.js';

const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...Buffer.from(p, 'latin1')] : p)));

function zipWithFirstEntry(name: string): Uint8Array {
  const header = new Uint8Array(30);
  header.set([0x50, 0x4b, 0x03, 0x04]);
  header[26] = name.length & 0xff;
  header[27] = name.length >> 8;
  return bytes([...header], name, [0, 0, 0]);
}

describe('detectFileType (from bytes, not names)', () => {
  it('recognises the accepted binary types by their signatures', () => {
    expect(detectFileType(bytes('%PDF-1.7\n'), 'x.png')?.mime).toBe('application/pdf');
    expect(detectFileType(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'scan.pdf')?.mime).toBe('image/png');
    expect(detectFileType(bytes([0xff, 0xd8, 0xff, 0xe0]), 'photo')?.extension).toBe('jpg');
    expect(detectFileType(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '), 'a.webp')?.mime).toBe('image/webp');
  });

  it('accepts Office files only when the container really is an OOXML package', () => {
    expect(detectFileType(zipWithFirstEntry('[Content_Types].xml'), 'ledger.xlsx')?.extension).toBe('xlsx');
    expect(detectFileType(zipWithFirstEntry('[Content_Types].xml'), 'letter.docx')?.extension).toBe('docx');
    expect(detectFileType(zipWithFirstEntry('[Content_Types].xml'), 'archive.zip')).toBeNull();
    expect(detectFileType(zipWithFirstEntry('payload.exe'), 'ledger.xlsx')).toBeNull();
  });

  it('accepts UTF-8 text and CSV, refuses markup, binaries and executables', () => {
    expect(detectFileType(bytes('Date,Amount\r\n01/11/2026,100\r\n'), 'statement.csv')?.mime).toBe('text/csv; charset=utf-8');
    expect(detectFileType(Buffer.from('नमस्ते — receipt notes', 'utf8'), 'notes.txt')?.extension).toBe('txt');
    expect(detectFileType(bytes('<!DOCTYPE html><script>alert(1)</script>'), 'invoice.pdf')).toBeNull();
    expect(detectFileType(bytes('  <svg onload="x()"/>'), 'logo.txt')).toBeNull();
    expect(detectFileType(bytes('MZ', [0x90, 0, 3, 0]), 'invoice.pdf')).toBeNull();
    expect(detectFileType(bytes([0xc3, 0x28]), 'bad.txt')).toBeNull(); // invalid UTF-8
    expect(detectFileType(new Uint8Array(0), 'empty.txt')).toBeNull();
  });
});

describe('safeFileName', () => {
  const pdf = { mime: 'application/pdf', extension: 'pdf' };
  it('drops paths and unsafe characters and uses the detected extension', () => {
    expect(safeFileName('C:\\Users\\me\\Invoice 42.exe', pdf)).toBe('Invoice 42.pdf');
    expect(safeFileName('../../etc/passwd', pdf)).toBe('passwd.pdf');
    expect(safeFileName('a"b<c>|d.pdf', pdf)).toBe('abcd.pdf');
    expect(safeFileName('', pdf)).toBe('attachment.pdf');
    expect(safeFileName(`${'x'.repeat(300)}.pdf`, pdf)).toHaveLength(194);
  });
});
