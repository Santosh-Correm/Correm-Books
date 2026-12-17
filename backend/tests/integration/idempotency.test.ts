import type { Request } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../../src/common/errors/app-error.js';
import { readIdempotencyKey, requestFingerprint, runIdempotent } from '../../src/common/idempotency/idempotency.js';
import type { TenantClient } from '../../src/database/prisma-client.js';
import { TestClient, resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let db: TenantClient;
let orgId: number;

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  await new TestClient(rt.app).loginAs('admin', '9001');
  const { rows } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
  orgId = Number(rows[0]?.id);
  db = await rt.tenants.get(orgId);
});

afterAll(async () => {
  await rt.close();
});

const scope = (key: string, body: unknown = { amount: '59000.00' }) => ({
  organisationId: orgId,
  userId: 'dev-user-admin',
  key,
  operation: 'customer-payments.create',
  requestHash: requestFingerprint('customer-payments.create', body),
});

describe('idempotent financial operations', () => {
  it('runs the work once; a retry replays the stored response', async () => {
    let runs = 0;
    const work = async () => {
      runs += 1;
      await Promise.resolve();
      return { status: 201, body: { paymentId: 'PAY-0001', amount: '59000.00' } };
    };
    const first = await runIdempotent(db, scope('retry-key-0001'), work);
    const second = await runIdempotent(db, scope('retry-key-0001'), work);
    expect(runs).toBe(1);
    expect(first).toEqual({ status: 201, body: { paymentId: 'PAY-0001', amount: '59000.00' }, replayed: false });
    expect(second).toEqual({ ...first, replayed: true });
  });

  it('serialises concurrent duplicates: the work runs once and both callers get the same answer', async () => {
    let runs = 0;
    const work = async (tx: Parameters<Parameters<typeof runIdempotent>[2]>[0]) => {
      runs += 1;
      await tx.$executeRaw`SELECT pg_sleep(0.3)`;
      return { status: 201, body: { paymentId: `PAY-${String(runs)}` } };
    };
    const [a, b] = await Promise.all([runIdempotent(db, scope('concurrent-key-01'), work), runIdempotent(db, scope('concurrent-key-01'), work)]);
    expect(runs).toBe(1);
    expect(a.body).toEqual(b.body);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
  });

  it('rejects reusing a key for a different request with 422', async () => {
    await runIdempotent(db, scope('reuse-key-00001', { amount: '100.00' }), () => Promise.resolve({ status: 201, body: { ok: true } }));
    await expect(
      runIdempotent(db, scope('reuse-key-00001', { amount: '999.00' }), () => Promise.resolve({ status: 201, body: { ok: true } })),
    ).rejects.toMatchObject({ status: 422, code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('releases the key if the work fails, so the client can retry', async () => {
    await expect(runIdempotent(db, scope('fail-key-000001'), () => Promise.reject(new Error('bank timeout')))).rejects.toThrow('bank timeout');
    const retry = await runIdempotent(db, scope('fail-key-000001'), () => Promise.resolve({ status: 201, body: { ok: true } }));
    expect(retry.replayed).toBe(false);
  });

  it('hashes request bodies independent of key order', () => {
    expect(requestFingerprint('op', { a: 1, b: { c: 2, d: 3 } })).toBe(requestFingerprint('op', { b: { d: 3, c: 2 }, a: 1 }));
    expect(requestFingerprint('op', { a: 1 })).not.toBe(requestFingerprint('other', { a: 1 }));
  });

  it('requires a well-formed Idempotency-Key header', () => {
    const req = (value?: string) => ({ get: () => value }) as unknown as Request;
    expect(() => readIdempotencyKey(req())).toThrow(AppError);
    expect(() => readIdempotencyKey(req('short'))).toThrow(/8-128/);
    expect(readIdempotencyKey(req('7f3c9a1e-2b4d-4e8f-9a6b-1c2d3e4f5a6b'))).toBe('7f3c9a1e-2b4d-4e8f-9a6b-1c2d3e4f5a6b');
  });
});
