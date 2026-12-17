/**
 * M13 event infrastructure: transactional outbox → dispatcher → event bus.
 * Events are written in the business transaction (none for a rolled-back
 * one), delivered at most once per consumer, retried with backoff on failure,
 * dead-lettered after OUTBOX_MAX_ATTEMPTS, and can be re-queued.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantClient } from '../../src/database/prisma-client.js';
import { OutboxRepository } from '../../src/events/outbox/outbox.repository.js';
import { Books } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let db: TenantClient;
let orgId: number;

beforeAll(async () => {
  rt = await startTestRuntime({ OUTBOX_MAX_ATTEMPTS: '2' });
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  const { rows } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
  orgId = Number(rows[0]?.id);
  db = await rt.tenants.get(orgId);
  await rt.dispatcher.dispatch(db, orgId); // drain events from provisioning
});

afterAll(async () => {
  await rt.close();
});

const makeAvailable = () => db.$executeRaw`UPDATE outbox_events SET available_at = now() WHERE status = 'failed'`;

describe('transactional outbox', () => {
  it('writes the event with the business change and delivers it once per consumer', async () => {
    const seen: string[] = [];
    rt.eventBus.subscribe('customers.customer.created', 'test.count-created', async (event) => {
      seen.push((event.payload as { customerId: string }).customerId);
      await Promise.resolve();
    });
    const c = await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Outbox Customer', gstTreatment: 'consumer', placeOfSupply: '27' }), 201);
    const pending = await db.outboxEvent.findMany({ where: { eventType: 'customers.customer.created', status: 'pending' } });
    expect(pending).toHaveLength(1);

    const first = await rt.dispatcher.dispatch(db, orgId);
    expect(first.processed).toBeGreaterThanOrEqual(1);
    expect(seen).toEqual([c.id]);

    // Even if the same event is handed out again (e.g. a lease expired), the consumer does not run twice.
    await db.$executeRaw`UPDATE outbox_events SET status = 'pending' WHERE event_type = 'customers.customer.created'`;
    await rt.dispatcher.dispatch(db, orgId);
    expect(seen).toEqual([c.id]);
    expect(await db.processedEvent.count({ where: { handler: 'test.count-created' } })).toBe(1);
  });

  it('a rolled-back business transaction leaves no event', async () => {
    const c = await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Limited', gstTreatment: 'consumer', placeOfSupply: '27', creditLimit: '1.00' }), 201);
    const inv = await admin.ok<{ id: string; version: number }>(admin.post('/invoices', { customerId: c.id, lines: [{ description: 'x', quantity: '1', rate: '100' }] }), 201);
    await admin.fails(admin.post(`/invoices/${inv.id}/approve`, { version: inv.version }), 422, 'credit_limit_exceeded');
    expect(await db.outboxEvent.count({ where: { eventType: 'sales.invoice.approved', aggregateId: inv.id } })).toBe(0);
    expect(await db.outboxEvent.count({ where: { eventType: 'accounting.journal.posted' } })).toBe(0);
  });

  it('retries a failing consumer with backoff, dead-letters it, and can re-queue it', async () => {
    let fail = true;
    let runs = 0;
    rt.eventBus.subscribe('customers.customer.updated', 'test.flaky-updated', async () => {
      runs += 1;
      await Promise.resolve();
      if (fail) throw new Error('downstream unavailable');
    });
    const c = await admin.ok<{ id: string; version: number }>(admin.post('/customers', { displayName: 'Flaky', gstTreatment: 'consumer', placeOfSupply: '27' }), 201);
    await admin.ok(admin.put(`/customers/${c.id}`, { version: c.version, notes: 'changed' }));

    const r1 = await rt.dispatcher.dispatch(db, orgId);
    expect(r1.failed).toBe(1);
    const failed = await db.outboxEvent.findFirst({ where: { eventType: 'customers.customer.updated' } });
    expect(failed).toMatchObject({ status: 'failed', attempts: 1, lastError: 'downstream unavailable' });
    expect(failed?.availableAt.getTime()).toBeGreaterThan(Date.now());
    expect((await rt.dispatcher.dispatch(db, orgId)).failed).toBe(0); // backoff not yet elapsed

    await makeAvailable();
    const r2 = await rt.dispatcher.dispatch(db, orgId);
    expect(r2.dead).toBe(1);
    expect(await db.outboxEvent.findFirst({ where: { eventType: 'customers.customer.updated' } })).toMatchObject({ status: 'dead', attempts: 2 });
    // The failed handler's transaction rolled back, so it is not marked processed.
    expect(await db.processedEvent.count({ where: { handler: 'test.flaky-updated' } })).toBe(0);

    fail = false;
    expect(await new OutboxRepository().requeueDead(db)).toBe(1);
    const r3 = await rt.dispatcher.dispatch(db, orgId);
    expect(r3.processed).toBe(1);
    expect(runs).toBe(3);
    expect(await db.processedEvent.count({ where: { handler: 'test.flaky-updated' } })).toBe(1);
  });

  it('posting events carry the journal and are dispatched like any other', async () => {
    const expense = await admin.accountId('general_expense');
    const cash = await admin.accountId('petty_cash');
    await admin.ok(admin.post('/journals', { date: '2026-11-01', lines: [{ accountId: expense, debit: '10.00' }, { accountId: cash, credit: '10.00' }] }), 201);
    const ev = await db.outboxEvent.findFirst({ where: { eventType: 'accounting.journal.posted' }, orderBy: { occurredAt: 'desc' } });
    expect(ev?.payload).toMatchObject({ totalAmount: '10.00' });
    await rt.dispatcher.dispatch(db, orgId);
    expect((await db.outboxEvent.findUnique({ where: { id: ev?.id ?? '' } }))?.status).toBe('processed');
  });
});
