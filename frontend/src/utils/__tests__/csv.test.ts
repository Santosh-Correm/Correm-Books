import { describe, expect, it } from 'vitest';
import { CsvError, csvRecords, parseCsv } from '../csv';

describe('csv', () => {
  it('parses RFC 4180 quoting, embedded commas, quotes and newlines', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n"multi\nline",z\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['multi\nline', 'z'],
    ]);
  });

  it('refuses malformed input with the line number', () => {
    expect(() => parseCsv('"open')).toThrow(CsvError);
    expect(() => parseCsv('a"b,c')).toThrow(/quote/);
    expect(() => parseCsv('"a"b,c')).toThrow(/closing quote/);
  });

  it('limits the number of rows', () => {
    const text = ['h', ...Array.from({ length: 5 }, (_, i) => String(i))].join('\n');
    expect(() => csvRecords(text, 3)).toThrow(/more than 3 rows/);
    expect(csvRecords(text, 5).records).toHaveLength(5);
  });

  it('keys records by trimmed headers and strips the formula-protection quote', () => {
    const { headers, records } = csvRecords(" name , gstin\nAcme,'=SUM(A1)\n");
    expect(headers).toEqual(['name', 'gstin']);
    expect(records).toEqual([{ name: 'Acme', gstin: '=SUM(A1)' }]);
  });
});
