import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/** Random URL-safe token (default 32 bytes = 256 bits). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function hmacSha256Hex(key: string | Buffer, value: string | Buffer): string {
  return createHmac('sha256', key).update(value).digest('hex');
}

/** Constant-time comparison of two strings (false on any length difference). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Field-level encryption for sensitive values (bank account numbers, PAN where
 * required, integration credentials). AES-256-GCM, random 96-bit IV, key id in
 * the envelope so keys can be rotated:
 *
 *   enc:v1:<keyId>:<iv b64url>:<tag b64url>:<ciphertext b64url>
 */
export interface FieldKey {
  id: string;
  /** AES-256-GCM key, derived from the master key with HKDF (never the master key itself). */
  key: Buffer;
  /** HMAC key for blind indexes, derived separately so the two uses never share key material. */
  indexKey: Buffer;
}

const derive = (master: Buffer, info: string) => Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), info, 32));

export class FieldEncryptor {
  private readonly active: FieldKey;
  private readonly byId: Map<string, FieldKey>;

  constructor(activeKeySpec: string, previousKeySpecs: readonly string[] = []) {
    this.active = FieldEncryptor.parseKey(activeKeySpec);
    const all = [this.active, ...previousKeySpecs.map((s) => FieldEncryptor.parseKey(s))];
    this.byId = new Map(all.map((k) => [k.id, k]));
    if (this.byId.size !== all.length) throw new Error('Encryption key ids must be unique');
  }

  static parseKey(spec: string): FieldKey {
    const idx = spec.indexOf(':');
    const id = spec.slice(0, idx);
    const master = Buffer.from(spec.slice(idx + 1), 'base64');
    if (idx < 1 || !/^[a-z0-9]{1,16}$/.test(id) || master.length !== 32) {
      throw new Error('Encryption key must be "<id>:<base64 of 32 bytes>"');
    }
    return {
      id,
      key: derive(master, 'correm-books/field-encryption/v1'),
      indexKey: derive(master, 'correm-books/blind-index/v1'),
    };
  }

  encrypt(plaintext: string, associatedData = ''): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.active.key, iv);
    cipher.setAAD(Buffer.from(associatedData, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return ['enc', 'v1', this.active.id, iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join(':');
  }

  /**
   * @param associatedData binds the ciphertext to its context (e.g. "vendor_bank:<id>")
   *        so a value copied into another record fails to decrypt.
   */
  decrypt(envelope: string, associatedData = ''): string {
    const parts = envelope.split(':');
    if (parts.length !== 6 || parts[0] !== 'enc' || parts[1] !== 'v1') throw new Error('Not an encrypted field value');
    const [, , keyId, ivText, tagText, ctText] = parts as [string, string, string, string, string, string];
    const key = this.byId.get(keyId);
    if (!key) throw new Error(`Unknown encryption key id: ${keyId}`);
    const decipher = createDecipheriv('aes-256-gcm', key.key, Buffer.from(ivText, 'base64url'));
    decipher.setAAD(Buffer.from(associatedData, 'utf8'));
    decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ctText, 'base64url')), decipher.final()]).toString('utf8');
  }

  /** True when a value was encrypted with an older key and should be re-encrypted. */
  needsRotation(envelope: string): boolean {
    return envelope.split(':')[2] !== this.active.id;
  }

  /**
   * Deterministic keyed hash for equality search / duplicate detection on an
   * encrypted field without decrypting (e.g. "is this account number already used?").
   * Blind indexes change when the active key rotates; the rotation job that
   * re-encrypts values recomputes them in the same transaction.
   */
  blindIndex(value: string, purpose: string): string {
    const normalized = value.replace(/\s+/g, '').toUpperCase();
    return hmacSha256Hex(this.active.indexKey, `${purpose}\u0000${normalized}`);
  }

  /** Masks for display: "XXXXXX1234". */
  static mask(value: string, visible = 4): string {
    const clean = value.replace(/\s+/g, '');
    if (clean.length <= visible) return 'X'.repeat(clean.length);
    return 'X'.repeat(clean.length - visible) + clean.slice(-visible);
  }
}
