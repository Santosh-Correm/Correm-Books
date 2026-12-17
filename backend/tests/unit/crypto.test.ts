import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FieldEncryptor, randomToken, safeEqual } from '../../src/common/security/crypto.js';

const key = (id: string) => `${id}:${randomBytes(32).toString('base64')}`;

describe('field encryption', () => {
  const k1 = key('k1');
  const enc = new FieldEncryptor(k1);

  it('round-trips and never stores plaintext', () => {
    const envelope = enc.encrypt('123456789012', 'vendor_bank:1');
    expect(envelope).toMatch(/^enc:v1:k1:/);
    expect(envelope).not.toContain('123456789012');
    expect(enc.decrypt(envelope, 'vendor_bank:1')).toBe('123456789012');
  });

  it('uses a fresh IV each time', () => {
    expect(enc.encrypt('same')).not.toBe(enc.encrypt('same'));
  });

  it('fails when the ciphertext is moved to another record (associated data)', () => {
    const envelope = enc.encrypt('123456789012', 'vendor_bank:1');
    expect(() => enc.decrypt(envelope, 'vendor_bank:2')).toThrow();
  });

  it('detects tampering', () => {
    const parts = enc.encrypt('123456789012').split(':');
    const ct = Buffer.from(parts[5] ?? '', 'base64url');
    ct[0] = (ct[0] ?? 0) ^ 1;
    parts[5] = ct.toString('base64url');
    expect(() => enc.decrypt(parts.join(':'))).toThrow();
  });

  it('decrypts values written with a previous key and flags them for rotation', () => {
    const old = new FieldEncryptor(k1);
    const envelope = old.encrypt('secret');
    const rotated = new FieldEncryptor(key('k2'), [k1]);
    expect(rotated.decrypt(envelope)).toBe('secret');
    expect(rotated.needsRotation(envelope)).toBe(true);
    expect(rotated.needsRotation(rotated.encrypt('secret'))).toBe(false);
  });

  it('produces stable, normalised blind indexes for duplicate detection', () => {
    expect(enc.blindIndex('1234 5678', 'acct')).toBe(enc.blindIndex('12345678', 'acct'));
    expect(enc.blindIndex('abcd', 'acct')).toBe(enc.blindIndex('ABCD', 'acct'));
    expect(enc.blindIndex('12345678', 'acct')).not.toBe(enc.blindIndex('12345678', 'pan'));
  });

  it('rejects malformed keys', () => {
    expect(() => new FieldEncryptor('k1:short')).toThrow();
    expect(() => new FieldEncryptor(randomBytes(32).toString('base64'))).toThrow();
    expect(() => new FieldEncryptor(k1, [k1])).toThrow(/unique/);
  });

  it('masks for display', () => {
    expect(FieldEncryptor.mask('123456789012')).toBe('XXXXXXXX9012');
  });
});

describe('tokens', () => {
  it('are 256-bit URL-safe strings', () => {
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('compare in constant time semantics', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
