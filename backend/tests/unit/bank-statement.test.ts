import { describe, expect, it } from 'vitest';
import { CsvParseError, parseCsv } from '../../src/common/utils/csv.js';
import { dedupeHashes, locateColumns, parseStatementAmount, parseStatementDate, readStatementRow, type StatementColumns } from '../../src/modules/banking/domain/statement.js';

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, embedded commas and newlines, CRLF, BOM and blank lines', () => {
    const text = '\uFEFFDate,Narration,Amount\r\n01/11/2026,"NEFT, ACME ""LTD""",100\r\n\r\n02/11/2026,"multi\nline",-5\n';
    expect(parseCsv(text)).toEqual([
      ['Date', 'Narration', 'Amount'],
      ['01/11/2026', 'NEFT, ACME "LTD"', '100'],
      ['02/11/2026', 'multi\nline', '-5'],
    ]);
  });

  it('keeps empty fields and a last line without a line end', () => {
    expect(parseCsv('a,,c\n,,')).toEqual([['a', '', 'c'], ['', '', '']]);
  });

  it('refuses malformed quoting and too many rows', () => {
    expect(() => parseCsv('a,"b')).toThrow(CsvParseError);
    expect(() => parseCsv('a,"b"x')).toThrow(CsvParseError);
    expect(() => parseCsv('a,b"c"')).toThrow(CsvParseError);
    expect(() => parseCsv('1\n2\n3', { maxRows: 2 })).toThrow(/more than 2 rows/);
  });
});

describe('statement dates', () => {
  it.each([
    ['2026-11-05', 'YYYY-MM-DD', '2026-11-05'],
    ['5/11/2026', 'DD/MM/YYYY', '2026-11-05'],
    ['05-11-2026', 'DD-MM-YYYY', '2026-11-05'],
    ['05.11.2026', 'DD.MM.YYYY', '2026-11-05'],
    ['05/11/26', 'DD/MM/YY', '2026-11-05'],
    ['05-Nov-2026', 'DD-MMM-YYYY', '2026-11-05'],
    ['05 NOV 2026', 'DD MMM YYYY', '2026-11-05'],
    ['11/05/2026', 'MM/DD/YYYY', '2026-11-05'],
  ] as const)('%s as %s', (raw, format, iso) => {
    expect(parseStatementDate(raw, format)).toBe(iso);
  });

  it('refuses impossible dates and the wrong layout', () => {
    expect(parseStatementDate('31/02/2026', 'DD/MM/YYYY')).toBeNull();
    expect(parseStatementDate('2026-11-05', 'DD/MM/YYYY')).toBeNull();
    expect(parseStatementDate('05-Foo-2026', 'DD-MMM-YYYY')).toBeNull();
  });
});

describe('statement amounts', () => {
  it.each([
    ['1,23,456.78', '123456.78'],
    ['1,234.5', '1234.50'],
    ['₹ 500', '500.00'],
    ['INR 75.10', '75.10'],
    ['(250.00)', '-250.00'],
    ['250.00 Dr', '-250.00'],
    ['250.00 Cr', '250.00'],
    ['-75', '-75.00'],
    ['10.500', '10.50'],
    ['', ''],
    ['-', ''],
  ])('%s → %s', (raw, value) => {
    expect(parseStatementAmount(raw)).toBe(value);
  });

  it('refuses text, misplaced separators and sub-paise amounts', () => {
    for (const raw of ['abc', '12,34,5', '1.2.3', '10.555', '1e5']) expect(parseStatementAmount(raw)).toBeNull();
  });
});

describe('statement rows', () => {
  const twoColumns: StatementColumns = { date: 'Date', description: 'Narration', reference: 'Chq/Ref No', withdrawal: 'Withdrawal Amt', deposit: 'Deposit Amt', dateFormat: 'DD/MM/YYYY' };
  const header = ['Date', 'Narration', 'Chq/Ref No', 'Withdrawal Amt', 'Deposit Amt', 'Closing Balance'];

  it('locates columns case-insensitively and reports missing ones', () => {
    expect(locateColumns(header.map((h) => h.toUpperCase()), twoColumns).missing).toEqual([]);
    expect(locateColumns(['Date', 'Narration'], twoColumns).missing).toEqual(['reference ("Chq/Ref No")', 'withdrawal ("Withdrawal Amt")', 'deposit ("Deposit Amt")']);
    expect(locateColumns(['Date'], { date: 'Date', description: 'X', dateFormat: 'YYYY-MM-DD' }).missing).toEqual(['description ("X")']);
  });

  it('reads withdrawals, deposits and skips balance-only rows', () => {
    const { index } = locateColumns(header, twoColumns);
    expect(readStatementRow(['03/11/2026', 'UPI  TEA   STALL', 'UPI123', '120.00', '', '9880'], index, 'DD/MM/YYYY')).toEqual({
      ok: true,
      row: { date: '2026-11-03', description: 'UPI TEA STALL', reference: 'UPI123', direction: 'withdrawal', amount: '120.00' },
    });
    expect(readStatementRow(['04/11/2026', 'NEFT IN', '', '', '1,000', '10880'], index, 'DD/MM/YYYY')).toMatchObject({ ok: true, row: { direction: 'deposit', amount: '1000.00', reference: null } });
    expect(readStatementRow(['01/11/2026', 'Opening balance', '', '', '', '10000'], index, 'DD/MM/YYYY')).toEqual({ ok: 'skip' });
  });

  it('explains invalid rows', () => {
    const { index } = locateColumns(header, twoColumns);
    expect(readStatementRow(['32/11/2026', 'X', '', '1', '', ''], index, 'DD/MM/YYYY')).toMatchObject({ ok: false, error: expect.stringMatching(/Date/) });
    expect(readStatementRow(['01/11/2026', 'X', '', '1', '2', ''], index, 'DD/MM/YYYY')).toMatchObject({ ok: false, error: expect.stringMatching(/both/) });
    expect(readStatementRow(['01/11/2026', '', '', '1', '', ''], index, 'DD/MM/YYYY')).toMatchObject({ ok: false, error: expect.stringMatching(/description/) });
    expect(readStatementRow(['01/11/2026', 'X', '', 'abc', '', ''], index, 'DD/MM/YYYY')).toMatchObject({ ok: false, error: expect.stringMatching(/Withdrawal/) });
  });

  it('reads a single signed amount column', () => {
    const { index } = locateColumns(['Txn Date', 'Details', 'Amount'], { date: 'Txn Date', description: 'Details', amount: 'Amount', dateFormat: 'YYYY-MM-DD' });
    expect(readStatementRow(['2026-11-05', 'Card charge', '450.00 Dr'], index, 'YYYY-MM-DD')).toMatchObject({ ok: true, row: { direction: 'withdrawal', amount: '450.00' } });
  });
});

describe('dedupeHashes', () => {
  const row = { date: '2026-11-03', description: 'UPI TEA STALL', reference: null, direction: 'withdrawal' as const, amount: '20.00' };

  it('tells identical rows of one file apart and gives the same hashes on re-import', () => {
    const first = dedupeHashes([row, row, { ...row, amount: '30.00' }]);
    expect(new Set(first).size).toBe(3);
    expect(dedupeHashes([row, row, { ...row, amount: '30.00' }])).toEqual(first);
    // An overlapping statement holding one of the two identical rows matches the first occurrence only.
    expect(dedupeHashes([row])[0]).toBe(first[0]);
  });

  it('ignores letter case in the description and reference', () => {
    expect(dedupeHashes([{ ...row, description: 'upi tea stall' }])).toEqual(dedupeHashes([row]));
  });
});
