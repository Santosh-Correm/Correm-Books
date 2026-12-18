/**
 * Recurring invoices (Module 3): profiles that make invoices on a schedule.
 * Validation, immediate first invoice, auto-approval (posted to the ledger),
 * idempotent generation (an occurrence is never invoiced twice, also under
 * concurrent passes), failure recording, stop / resume / expiry / end date,
 * schedule edits, delete, the scheduler entry point (generateAllDue as the
 * system actor), permissions and organisation isolation.
 * Uses test organisations 9001/9002.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../../src/common/http/context.js';
import { addDays, todayIst } from '../../src/common/utils/db-values.js';
import type { TenantClient } from '../../src/database/prisma-client.js';
import { SYSTEM_ACTOR } from '../../src/database/tenant-context.js';
import { recurringInvoiceService } from '../../src/modules/sales/index.js';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let db: TenantClient;
let betaDb: TenantClient;
let alpha: ServiceContext;
let betaCtx: ServiceContext;
let admin: Books;
let staff: Books;
let viewer: Books;
let beta: Books;
let gst18: string;
let customer: string;
let betaCustomer: string;

const today = todayIst();
const day = (n: number) => addDays(today, n);
let seq = 0;

interface Run {
  id: string;
  occurrenceDate: string;
  createdByType: string;
  invoice: { id: string; invoiceNumber: string; invoiceDate: string; status: string; total: string } | null;
}
interface Profile {
  id: string;
  profileName: string;
  status: string;
  frequency: string;
  frequencyUnit: string;
  frequencyInterval: number;
  startDate: string;
  endDate: string | null;
  nextRunDate: string | null;
  lastRunDate: string | null;
  autoApprove: boolean;
  paymentTermDays: number | null;
  total: string;
  lastError: string | null;
  lastErrorAt: string | null;
  stoppedAt: string | null;
  version: number;
  runCount: number;
  runs: Run[];
}
interface Invoice {
  id: string;
  invoiceNumber: string;
  status: string;
  invoiceDate: string;
  dueDate: string;
  total: string;
  orderNumber: string | null;
  notes: string | null;
}

const retainer = () => ({ description: 'Monthly retainer', hsnSac: '998311', quantity: '1', rate: '10000', taxRateId: gst18 });
const body = (over: Record<string, unknown> = {}) => ({
  profileName: `Retainer ${String(++seq)}`,
  customerId: customer,
  frequencyUnit: 'month',
  startDate: day(1),
  lines: [retainer()],
  ...over,
});
const create = (over: Record<string, unknown> = {}, as: Books = admin) => as.ok<Profile>(as.post('/recurring-invoices', body(over)), 201);
const get = (id: string) => admin.ok<Profile>(admin.get(`/recurring-invoices/${id}`));

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  staff = await Books.signIn(rt, 'staff', '9001');
  viewer = await Books.signIn(rt, 'viewer', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  await admin.registerForGst('27');
  const { rows } = await rt.sql.query<{ id: string; platform_org_id: string }>("SELECT id, platform_org_id FROM organisations WHERE platform_org_id IN ('9001', '9002')");
  const alphaId = Number(rows.find((r) => r.platform_org_id === '9001')?.id);
  const betaId = Number(rows.find((r) => r.platform_org_id === '9002')?.id);
  db = await rt.tenants.get(alphaId);
  betaDb = await rt.tenants.get(betaId);
  alpha = { db, organisationId: alphaId, actor: SYSTEM_ACTOR };
  betaCtx = { db: betaDb, organisationId: betaId, actor: SYSTEM_ACTOR };
  gst18 = await admin.taxRateId('GST 18%');
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Pune Retail Pvt Ltd', gstTreatment: 'registered_business', gstin: testGstin('27', 'AAACP4321K'), paymentTermDays: 15 }), 201)).id;
  betaCustomer = (await beta.ok<{ id: string }>(beta.post('/customers', { displayName: 'Beta Subscriber', gstTreatment: 'consumer', placeOfSupply: '29' }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('recurring invoice profiles', () => {
  it('creates an active profile with server-computed amounts and validates name, dates and interval', async () => {
    const p = await create({ profileName: 'Office Rent Pune', frequencyInterval: 3, endDate: day(400), orderNumber: 'AGR-2026' });
    expect(p).toMatchObject({ status: 'active', frequency: 'Every 3 months', startDate: day(1), nextRunDate: day(1), lastRunDate: null, total: '11800.00', autoApprove: false, lastError: null, runCount: 0, runs: [] });
    const dup = await admin.fails(admin.post('/recurring-invoices', body({ profileName: '  office RENT pune ' })), 409, 'DUPLICATE_RECORD');
    expect(dup.message).toMatch(/already exists/);
    await admin.fails(admin.post('/recurring-invoices', body({ startDate: day(-1) })), 422, 'start_date_past');
    await admin.fails(admin.post('/recurring-invoices', body({ startDate: day(10), endDate: day(5) })), 422, 'invalid_date');
    await admin.fails(admin.post('/recurring-invoices', body({ frequencyInterval: 100 })), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/recurring-invoices', body({ frequencyUnit: 'day' })), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/recurring-invoices', body({ lines: [] })), 400, 'VALIDATION_FAILED');
    // Nothing is invoiced before the start date.
    expect(await admin.ok<unknown[]>(admin.get(`/invoices?customerId=${customer}`))).toEqual([]);

    const listed = await admin.ok<Profile[]>(admin.get('/recurring-invoices?search=rent'));
    expect(listed.map((x) => x.id)).toEqual([p.id]);
    expect(listed[0]).toMatchObject({ frequency: 'Every 3 months', nextRunDate: day(1), total: '11800.00' });
  });

  it('makes the first invoice right away when it starts today — a draft with the customer’s terms — and nothing more is due', async () => {
    const p = await create({ frequencyUnit: 'week', startDate: today, orderNumber: 'WK-1', notes: 'Weekly service' });
    expect(p).toMatchObject({ status: 'active', lastRunDate: today, nextRunDate: day(7), runCount: 1, lastError: null });
    expect(p.runs).toHaveLength(1);
    expect(p.runs[0]).toMatchObject({ occurrenceDate: today, createdByType: 'user', invoice: { invoiceDate: today, status: 'draft', total: '11800.00' } });
    const inv = await admin.ok<Invoice>(admin.get(`/invoices/${p.runs[0]?.invoice?.id ?? ''}`));
    expect(inv).toMatchObject({ status: 'draft', invoiceDate: today, dueDate: day(15), orderNumber: 'WK-1', notes: 'Weekly service', total: '11800.00' });
    await admin.fails(admin.post(`/recurring-invoices/${p.id}/generate`), 422, 'nothing_due');
  });

  it('uses the profile’s own payment terms when set', async () => {
    const p = await create({ startDate: today, paymentTermDays: 30 });
    const inv = await admin.ok<Invoice>(admin.get(`/invoices/${p.runs[0]?.invoice?.id ?? ''}`));
    expect(inv.dueDate).toBe(day(30));
  });

  it('approves automatically when asked: the invoice is posted to the ledger', async () => {
    const p = await create({ startDate: today, autoApprove: true });
    expect(p.runs[0]?.invoice?.status).toBe('approved');
    const journals = await admin.ok<{ id: string }[]>(admin.get(`/journals?sourceType=invoice&sourceId=${p.runs[0]?.invoice?.id ?? ''}`));
    expect(journals.length).toBeGreaterThan(0);
  });

  it('keeps the draft and says why when automatic approval fails (never shows it as approved)', async () => {
    const limited = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Tight Credit Co', gstTreatment: 'consumer', placeOfSupply: '27', creditLimit: '100' }), 201)).id;
    const p = await create({ customerId: limited, startDate: day(1), autoApprove: true });
    const outcome = await recurringInvoiceService.generateDue(alpha, p.id, day(1), 'system');
    expect(outcome.failure).toBeNull();
    expect(outcome.created).toHaveLength(1);
    expect(outcome.created[0]?.status).toBe('draft');
    const after = await get(p.id);
    expect(after.runs[0]?.invoice?.status).toBe('draft');
    expect(after.lastError).toMatch(new RegExp(`^Invoice ${after.runs[0]?.invoice?.invoiceNumber ?? 'x'} was created as a draft: .*credit limit`));
    expect(after).toMatchObject({ status: 'active', lastRunDate: day(1) });
    expect(after.nextRunDate && after.nextRunDate > day(1)).toBe(true);
  });
});

describe('generation is idempotent', () => {
  it('never makes the same occurrence twice, also when passes run at the same time', async () => {
    const p = await create({ frequencyUnit: 'week', startDate: day(1) });
    const first = await recurringInvoiceService.generateDue(alpha, p.id, day(15), 'system');
    expect(first.created.map((c) => c.occurrenceDate)).toEqual([day(1), day(8), day(15)]);
    const again = await recurringInvoiceService.generateDue(alpha, p.id, day(15), 'system');
    expect(again.created).toEqual([]);

    const [a, b] = await Promise.all([
      recurringInvoiceService.generateDue(alpha, p.id, day(29), 'system'),
      recurringInvoiceService.generateDue(alpha, p.id, day(29), 'system'),
    ]);
    const dates = [...a.created, ...b.created].map((c) => c.occurrenceDate).sort();
    expect(dates).toEqual([day(22), day(29)]);
    const runs = await db.recurringInvoiceRun.findMany({ where: { recurringInvoiceId: p.id }, select: { occurrenceDate: true, invoiceId: true, createdByType: true } });
    expect(runs).toHaveLength(5);
    expect(new Set(runs.map((r) => r.invoiceId)).size).toBe(5);
    expect(runs.every((r) => r.createdByType === 'system')).toBe(true);
    const after = await get(p.id);
    expect(after).toMatchObject({ lastRunDate: day(29), nextRunDate: day(36), runCount: 5 });
    const events = await db.outboxEvent.count({ where: { aggregateId: p.id, eventType: 'sales.recurring_invoice.invoice_created' } });
    expect(events).toBe(5);
  });

  it('"Create due invoices now" makes past-due occurrences once, skips one already invoiced, and is safe to click twice at once', async () => {
    const p = await create({ frequencyUnit: 'week', startDate: today });
    expect(p.runCount).toBe(1); // today's invoice, made at creation
    // Pretend the profile started three weeks ago and its invoices were never made.
    await db.$executeRaw`UPDATE recurring_invoices SET start_date = ${new Date(`${day(-21)}T00:00:00Z`)}, next_run_date = ${new Date(`${day(-21)}T00:00:00Z`)}, last_run_date = NULL WHERE id = ${p.id}::uuid`;
    const [r1, r2] = await Promise.all([admin.post(`/recurring-invoices/${p.id}/generate`), admin.post(`/recurring-invoices/${p.id}/generate`)]);
    expect([r1.status, r2.status].every((s) => s === 201 || s === 422)).toBe(true);
    const made = [r1, r2].flatMap((r) => (r.status === 201 ? (r.body as { data: { created: { occurrenceDate: string }[] } }).data.created : []));
    expect(made.map((m) => m.occurrenceDate).sort()).toEqual([day(-21), day(-14), day(-7)]);
    const after = await get(p.id);
    expect(after.runCount).toBe(4);
    expect(new Set(after.runs.map((r) => r.occurrenceDate)).size).toBe(4);
    expect(after).toMatchObject({ lastRunDate: today, nextRunDate: day(7) });
    await admin.fails(admin.post(`/recurring-invoices/${p.id}/generate`), 422, 'nothing_due');
  });

  it('keeps the run when its draft invoice is deleted, so the occurrence is not made again', async () => {
    const p = await create({ startDate: today });
    const invoiceId = p.runs[0]?.invoice?.id ?? '';
    expect((await admin.delete(`/invoices/${invoiceId}`)).status).toBe(204);
    const after = await get(p.id);
    expect(after.runs).toHaveLength(1);
    expect(after.runs[0]).toMatchObject({ occurrenceDate: today, invoice: null });
    await admin.fails(admin.post(`/recurring-invoices/${p.id}/generate`), 422, 'nothing_due');
  });
});

describe('failures', () => {
  it('records why an invoice could not be made, keeps the occurrence due, and succeeds on a later pass', async () => {
    const c = await admin.ok<{ id: string; version: number }>(admin.post('/customers', { displayName: 'Paused Subscriber', gstTreatment: 'consumer', placeOfSupply: '27' }), 201);
    const p = await create({ customerId: c.id, startDate: day(1) });
    const off = await admin.ok<{ version: number }>(admin.post(`/customers/${c.id}/status`, { version: c.version, status: 'inactive' }));
    const failed = await recurringInvoiceService.generateDue(alpha, p.id, day(1), 'system');
    expect(failed.created).toEqual([]);
    expect(failed.failure).not.toBeNull();
    let after = await get(p.id);
    expect(after).toMatchObject({ status: 'active', nextRunDate: day(1), lastRunDate: null, runCount: 0 });
    expect(after.lastError).toMatch(/inactive/);
    expect(after.lastErrorAt).not.toBeNull();
    const audit = await db.auditLog.findMany({ where: { entityType: 'recurring_invoice', entityId: p.id, action: 'recurring_invoice.generation_failed' }, select: { actorType: true } });
    expect(audit).toEqual([{ actorType: 'system' }]);

    await admin.ok(admin.post(`/customers/${c.id}/status`, { version: off.version, status: 'active' }));
    const ok = await recurringInvoiceService.generateDue(alpha, p.id, day(1), 'system');
    expect(ok.created).toHaveLength(1);
    after = await get(p.id);
    expect(after).toMatchObject({ lastError: null, lastErrorAt: null, lastRunDate: day(1), runCount: 1 });
  });

  it('never fails the profile save because the first invoice failed', async () => {
    const c = await admin.ok<{ id: string; version: number }>(admin.post('/customers', { displayName: 'Strict Approver Ltd', gstTreatment: 'consumer', placeOfSupply: '27', creditLimit: '1' }), 201);
    const p = await create({ customerId: c.id, startDate: today, autoApprove: true });
    expect(p.runs[0]?.invoice?.status).toBe('draft');
    expect(p.lastError).toMatch(/was created as a draft/);
  });
});

describe('stop, resume, end date and schedule edits', () => {
  it('stops, refuses to generate while stopped, resumes from today and expires after its end date', async () => {
    let p = await create({ frequencyUnit: 'week', startDate: day(1), endDate: day(8) });
    p = await admin.ok<Profile>(admin.post(`/recurring-invoices/${p.id}/stop`, { version: p.version }));
    expect(p.status).toBe('stopped');
    expect(p.stoppedAt).not.toBeNull();
    await admin.fails(admin.post(`/recurring-invoices/${p.id}/stop`, { version: p.version }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/recurring-invoices/${p.id}/generate`), 422, 'recurring_stopped');
    expect((await recurringInvoiceService.generateDue(alpha, p.id, day(30), 'system')).created).toEqual([]);

    p = await admin.ok<Profile>(admin.post(`/recurring-invoices/${p.id}/resume`, { version: p.version }));
    expect(p).toMatchObject({ status: 'active', stoppedAt: null, nextRunDate: day(1) });
    await admin.fails(admin.post(`/recurring-invoices/${p.id}/resume`, { version: p.version }), 409, 'INVALID_STATE_TRANSITION');

    const made = await recurringInvoiceService.generateDue(alpha, p.id, day(30), 'system');
    expect(made.created.map((c) => c.occurrenceDate)).toEqual([day(1), day(8)]);
    p = await get(p.id);
    expect(p).toMatchObject({ status: 'expired', nextRunDate: null, lastRunDate: day(8) });
    await admin.fails(admin.post(`/recurring-invoices/${p.id}/stop`, { version: p.version }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/recurring-invoices/${p.id}/resume`, { version: p.version }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.post(`/recurring-invoices/${p.id}/generate`), 422, 'nothing_due');
    const expired = await db.outboxEvent.count({ where: { aggregateId: p.id, eventType: 'sales.recurring_invoice.expired' } });
    expect(expired).toBe(1);

    // A later end date brings it back: the next occurrence after the last invoice.
    p = await admin.ok<Profile>(admin.put(`/recurring-invoices/${p.id}`, { version: p.version, endDate: day(22) }));
    expect(p).toMatchObject({ status: 'active', nextRunDate: day(15) });
    p = await admin.ok<Profile>(admin.put(`/recurring-invoices/${p.id}`, { version: p.version, endDate: null }));
    expect(p).toMatchObject({ status: 'active', endDate: null, nextRunDate: day(15) });
  });

  it('expires after its only occurrence when it starts and ends on the same day', async () => {
    let p = await create({ frequencyUnit: 'week', startDate: day(1), endDate: day(1) });
    await recurringInvoiceService.generateDue(alpha, p.id, day(1), 'system');
    p = await get(p.id);
    expect(p.status).toBe('expired');
  });

  it('recomputes the next run date when the schedule changes, and the start date may only move to today or later', async () => {
    let p = await create({ startDate: day(3) });
    await admin.fails(admin.put(`/recurring-invoices/${p.id}`, { version: p.version, startDate: day(-1) }), 422, 'start_date_past');
    await admin.fails(admin.put(`/recurring-invoices/${p.id}`, { version: p.version + 1, notes: 'x' }), 409, 'CONCURRENT_UPDATE');
    p = await admin.ok<Profile>(admin.put(`/recurring-invoices/${p.id}`, { version: p.version, frequencyUnit: 'week', frequencyInterval: 2 }));
    expect(p).toMatchObject({ frequency: 'Every 2 weeks', nextRunDate: day(3) });
    p = await admin.ok<Profile>(admin.put(`/recurring-invoices/${p.id}`, { version: p.version, startDate: day(5) }));
    expect(p).toMatchObject({ startDate: day(5), nextRunDate: day(5) });
    p = await admin.ok<Profile>(admin.put(`/recurring-invoices/${p.id}`, { version: p.version, lines: [{ ...retainer(), quantity: '2' }] }));
    expect(p.total).toBe('23600.00');
    const other = await create();
    await admin.fails(admin.put(`/recurring-invoices/${p.id}`, { version: p.version, profileName: other.profileName.toUpperCase() }), 409, 'DUPLICATE_RECORD');
    // A stopped profile stays stopped when its schedule changes.
    p = await admin.ok<Profile>(admin.post(`/recurring-invoices/${p.id}/stop`, { version: p.version }));
    p = await admin.ok<Profile>(admin.put(`/recurring-invoices/${p.id}`, { version: p.version, startDate: day(9) }));
    expect(p).toMatchObject({ status: 'stopped', nextRunDate: day(9) });
  });

  it('deletes a profile but keeps the invoices it made', async () => {
    const p = await create({ startDate: today });
    const invoiceId = p.runs[0]?.invoice?.id ?? '';
    expect((await admin.delete(`/recurring-invoices/${p.id}`)).status).toBe(204);
    await admin.fails(admin.get(`/recurring-invoices/${p.id}`), 404, 'RESOURCE_NOT_FOUND');
    expect((await admin.ok<Invoice>(admin.get(`/invoices/${invoiceId}`))).id).toBe(invoiceId);
    expect(await db.recurringInvoiceRun.count({ where: { recurringInvoiceId: p.id } })).toBe(0);
  });
});

describe('scheduler entry point', () => {
  it('generateAllDue makes every due invoice of an organisation as the system, once', async () => {
    const mk = (name: string, start: string) =>
      beta.ok<Profile>(beta.post('/recurring-invoices', { profileName: name, customerId: betaCustomer, frequencyUnit: 'month', startDate: start, lines: [{ description: 'Subscription', quantity: '1', rate: '999' }] }), 201);
    const a = await mk('Beta monthly A', day(1));
    const b = await mk('Beta monthly B', day(2));
    const stopped = await mk('Beta stopped', day(1));
    await beta.ok(beta.post(`/recurring-invoices/${stopped.id}/stop`, { version: stopped.version }));
    await mk('Beta later', day(40));

    expect(await recurringInvoiceService.generateAllDue(betaCtx, day(2))).toEqual({ profiles: 2, created: 2, failed: 0 });
    expect(await recurringInvoiceService.generateAllDue(betaCtx, day(2))).toEqual({ profiles: 0, created: 0, failed: 0 });
    for (const id of [a.id, b.id]) {
      const p = await beta.ok<Profile>(beta.get(`/recurring-invoices/${id}`));
      expect(p.runs).toHaveLength(1);
      expect(p.runs[0]).toMatchObject({ createdByType: 'system', invoice: { status: 'draft', total: '999.00' } });
      const audit = await betaDb.auditLog.findMany({ where: { entityType: 'invoice', entityId: p.runs[0]?.invoice?.id ?? '' }, select: { action: true, actorType: true } });
      expect(audit).toEqual([{ action: 'invoice.created', actorType: 'system' }]);
    }
    // The other organisation's profiles were not touched by this pass.
    expect(await db.recurringInvoiceRun.count({ where: { createdByType: 'system', occurrenceDate: new Date(`${day(2)}T00:00:00Z`) } })).toBe(0);
  });
});

describe('access', () => {
  it('keeps organisations apart', async () => {
    const p = await create();
    await beta.fails(beta.get(`/recurring-invoices/${p.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post(`/recurring-invoices/${p.id}/generate`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post(`/recurring-invoices/${p.id}/stop`, { version: p.version }), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.put(`/recurring-invoices/${p.id}`, { version: p.version, notes: 'x' }), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.delete(`/recurring-invoices/${p.id}`), 404, 'RESOURCE_NOT_FOUND');
    expect((await beta.ok<Profile[]>(beta.get('/recurring-invoices'))).map((x) => x.id)).not.toContain(p.id);
    await beta.fails(beta.post('/recurring-invoices', { ...body(), customerId: customer, lines: [{ description: 'x', quantity: '1', rate: '1' }] }), 422, 'customer_unknown');
    expect((await recurringInvoiceService.generateDue(betaCtx, p.id, day(1), 'system')).created).toEqual([]);
    expect((await get(p.id)).runCount).toBe(0);
  });

  it('lets a viewer only read; staff may make draft profiles but not ones that approve automatically', async () => {
    await viewer.fails(viewer.post('/recurring-invoices', body()), 403, 'FORBIDDEN');
    expect(Array.isArray(await viewer.ok<Profile[]>(viewer.get('/recurring-invoices')))).toBe(true);
    await staff.fails(staff.post('/recurring-invoices', body({ autoApprove: true })), 403, 'FORBIDDEN');
    const p = await create({}, staff);
    await staff.fails(staff.put(`/recurring-invoices/${p.id}`, { version: p.version, autoApprove: true }), 403, 'FORBIDDEN');
    await staff.fails(staff.delete(`/recurring-invoices/${p.id}`), 403, 'FORBIDDEN');
    const stopped = await staff.ok<Profile>(staff.post(`/recurring-invoices/${p.id}/stop`, { version: p.version }));
    expect(stopped.status).toBe('stopped');
  });

  it('"Create due invoices now" by someone who may not approve leaves drafts and says why; the scheduler still approves', async () => {
    const p = await create({ autoApprove: true, frequencyUnit: 'week', startDate: day(1) });
    // Two past occurrences were never made.
    await db.$executeRaw`UPDATE recurring_invoices SET start_date = ${new Date(`${day(-7)}T00:00:00Z`)}, next_run_date = ${new Date(`${day(-7)}T00:00:00Z`)} WHERE id = ${p.id}::uuid`;
    const r = await staff.ok<{ created: { status: string; occurrenceDate: string }[] }>(staff.post(`/recurring-invoices/${p.id}/generate`), 201);
    expect(r.created.map((c) => [c.occurrenceDate, c.status])).toEqual([[day(-7), 'draft'], [today, 'draft']]);
    const after = await get(p.id);
    // The reason survives the later occurrence of the same pass.
    expect(after.lastError).toMatch(/was created as a draft: approving invoices needs the approve permission/);
    expect(await db.journalEntry.count({ where: { sourceType: 'invoice', sourceId: { in: after.runs.map((x) => x.invoice?.id ?? '') } } })).toBe(0);

    // The scheduler may approve: the next occurrence is approved and posted.
    const next = await recurringInvoiceService.generateDue(alpha, p.id, day(7), 'system');
    expect(next.created.map((c) => c.status)).toEqual(['approved']);
    expect((await get(p.id)).lastError).toBeNull();
  });

  it('only an approver may resume a profile that approves its invoices automatically', async () => {
    const p = await create({ autoApprove: true });
    const stopped = await admin.ok<Profile>(admin.post(`/recurring-invoices/${p.id}/stop`, { version: p.version }));
    await staff.fails(staff.post(`/recurring-invoices/${p.id}/resume`, { version: stopped.version }), 403, 'FORBIDDEN');
    expect((await get(p.id)).status).toBe('stopped');
    const resumed = await admin.ok<Profile>(admin.post(`/recurring-invoices/${p.id}/resume`, { version: stopped.version }));
    expect(resumed.status).toBe('active');
  });
});
