import { describe, expect, it } from 'vitest';
import { Prisma } from '../../src/generated/tenant/client.js';
import { serializeError } from '../../src/common/logging/logger.js';
import { toCsv } from '../../src/common/utils/csv.js';
import { money, plain } from '../../src/common/utils/db-values.js';
import { toJsonObject } from '../../src/common/utils/json.js';

describe('database value conversion', () => {
  it('formats Prisma decimals exactly (half-up, never -0.00)', () => {
    expect(money(new Prisma.Decimal('59000'))).toBe('59000.00');
    expect(money(new Prisma.Decimal('0.005'))).toBe('0.01');
    expect(money(new Prisma.Decimal('-0.001'))).toBe('0.00');
    expect(money(new Prisma.Decimal('123456789012345.67'))).toBe('123456789012345.67');
    expect(plain(new Prisma.Decimal('1.500000'))).toBe('1.5');
    expect(plain(new Prisma.Decimal('18'))).toBe('18');
  });
});

describe('CSV export', () => {
  it('neutralises formula injection but keeps negative numbers numeric', () => {
    const csv = toCsv([{ name: '=HYPERLINK("x")', amount: '-100.50', note: '-cmd', other: '@SUM(A1)', plain: 'a,b' }]);
    expect(csv.split('\r\n')[1]).toBe(`"'=HYPERLINK(""x"")",-100.50,'-cmd,'@SUM(A1),"a,b"`);
  });
});

describe('JSON column values', () => {
  it('drops undefined, converts bigint and Decimal to strings', () => {
    expect(toJsonObject({ a: undefined, b: 10n, c: new Prisma.Decimal('1.50'), d: { e: null } })).toEqual({ b: '10', c: '1.5', d: { e: null } });
  });
});

describe('error serialisation for logs', () => {
  it('keeps the message and code but never the error object graph (which can hold credentials)', () => {
    const err = Object.assign(new Error('connection failed'), { code: 'ECONNREFUSED', client: { password: 'secret-pw' }, connectionString: 'postgres://u:secret-pw@h/db' });
    const out = JSON.stringify(serializeError(err));
    expect(out).toContain('connection failed');
    expect(out).toContain('ECONNREFUSED');
    expect(out).not.toContain('secret-pw');
  });

  it('serialises the cause chain', () => {
    const out = serializeError(new Error('outer', { cause: new Error('inner') }));
    expect((out.cause as { message: string }).message).toBe('inner');
  });
});
