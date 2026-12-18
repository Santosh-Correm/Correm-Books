/**
 * Recurring bills (Module 4) across modules: profile â†’ bills made on each
 * occurrence (draft, or approved and posted) â†’ schedule moves on; idempotent
 * under repeated and concurrent generation; failures recorded on the profile;
 * stop / resume / expiry; the scheduler entry point with the system actor.
 * Test organisations 9001/9002 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, toDbDate, todayIst } from '../../src/common/utils/db-values.js';
import type { TenantClient } from '../../src/database/prisma-client.js';
import { SYSTEM_ACTOR } from '../../src/database/tenant-context.js';
import { recurringBillService } from '../../src/modules/purchases/index.js';
import { occurrenceAt } from '../../src/modules/shared/recurrence.js';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let db: TenantClient;
let orgId: number;
let gst18: string;
let vendor: string;
const today = todayIst();
const compact = (d: string) => d.replaceAll('-', '');

interface Profile {
  id: string;
  profileNumber: string;
  profileName: string;
  status: string;
  version: number;
  schedule: string;
  startDate: string;
  endDate: string | null;
  nextRunDate: string | null;
  lastRunDate: string | null;
  autoApprove: boolean;
  paymentTermDays: number | null;
  total: string;
  taxTotal: string;
  lastError: string | null;
  lastErrorAt: string | null;
  stoppedAt: string | null;
  runs: { occurrenceDate: string; createdByType: string; bill: { id: string; billNumber: string; billDate: string; status: string; total: string } | null }[];
  runCount: number;
}
interface Generation {
  created: number;
  bills: { id: string; billNumber: string; occurrenceDate: string; status: string }[];
  error: string | null;
  profile: Profile;
}
interface Bill {
  id: string;
  billNumber: string;
  billDate: string;
  dueDate: string;
  paymentTermDays: number;
  status: string;
  total: string;
}

const rent = (rate: string) => ({ description: 'Office rent', quantity: '1', rate, taxRateId: gst18 });
let seq = 0;
const profile = (extra: Record<string, unknown> = {}) => ({ profileName: `Profile ${String(++seq)}`, vendorId: vendor, frequencyUnit: 'week', startDate: addDays(today, 1), lines: [rent('1000')], ...extra });
const create = (body: Record<string, unknown>, as: Books = admin) => as.ok<Profile>(as.post('/recurring-bills', body), 201);
const get = (id: string) => admin.ok<Profile>(admin.get(`/recurring-bills/${id}`));

/** Moves a profile's schedule into the past (the API only accepts today or later), so occurrences are due. */
async function backdate(id: string, start: string): Promise<void> {
  await db.recurringBill.update({ where: { id }, data: { startDate: toDbDate(start), nextRunDate: toDbDate(start) } });
}

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  await admin.registerForGst('27');
  const { rows } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
  orgId = Number(rows[0]?.id);
  db = await rt.tenants.get(orgId);
  gst18 = await admin.taxRateId('GST 18%');
  vendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Pune Estates', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCE1234F') }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('profiles', () => {
  it('a profile starting today makes its first bill right away, numbered <profile>/<date>; an approver\'s profile makes Open bills by default', async () => {
    const p = await create({ profileName: 'Office rent', vendorId: vendor, frequencyUnit: 'month', startDate: today, paymentTermDays: 15, orderNumber: 'LEASE-7', lines: [rent('25000')] });
    expect(p.profileNumber).toMatch(/^RB-\d+$/);
    expect(p).toMatchObject({ status: 'active', schedule: 'Every month', total: '29500.00', taxTotal: '4500.00', lastRunDate: today, lastError: null, runCount: 1, autoApprove: true });
    expect(p.nextRunDate).toBe(occurrenceAt({ start: today, unit: 'month', interval: 1 }, 1));
    const run = p.runs[0];
    expect(run).toMatchObject({ occurrenceDate: today, createdByType: 'user', bill: { billNumber: `${p.profileNumber}/${compact(today)}`, billDate: today, status: 'open', total: '29500.00' } });
    const bill = await admin.ok<Bill>(admin.get(`/bills/${run?.bill?.id ?? ''}`));
    expect(bill).toMatchObject({ paymentTermDays: 15, dueDate: addDays(today, 15), status: 'open' });
    const journals = await admin.ok<unknown[]>(admin.get(`/journals?sourceType=bill&sourceId=${bill.id}`));
    expect(journals).toHaveLength(1);
  });

  it('approvers may choose drafts; without the approve permission profiles make drafts by default and cannot make Open bills', async () => {
    const drafts = await create(profile({ profileName: 'Draft rent', startDate: today, autoApprove: false }));
    expect(drafts.autoApprove).toBe(false);
    expect(drafts.runs[0]?.bill).toMatchObject({ billNumber: `${drafts.profileNumber}/${compact(today)}`, status: 'draft' });
    expect(await admin.ok<unknown[]>(admin.get(`/journals?sourceType=bill&sourceId=${drafts.runs[0]?.bill?.id ?? ''}`))).toHaveLength(0);
    const accountant = await Books.signIn(rt, 'accountant', '9001');
    expect((await create(profile(), accountant)).autoApprove).toBe(true);
    const staff = await Books.signIn(rt, 'staff', '9001');
    const own = await create(profile({ startDate: today }), staff);
    expect(own.autoApprove).toBe(false);
    expect(own.runs[0]?.bill?.status).toBe('draft');
    expect((await create(profile({ autoApprove: false }), staff)).autoApprove).toBe(false);
    await staff.fails(staff.post('/recurring-bills', profile({ autoApprove: true })), 403, 'FORBIDDEN');
  });

  it('names are unique regardless of case; the start date is today or later; the end date not before it', async () => {
    const e = await admin.fails(admin.post('/recurring-bills', profile({ profileName: '  OFFICE   rent ' })), 409, 'DUPLICATE_RECORD');
    expect(e.message).toMatch(/already exists/);
    await admin.fails(admin.post('/recurring-bills', profile({ startDate: addDays(today, -1) })), 422, 'invalid_date');
    await admin.fails(admin.post('/recurring-bills', profile({ endDate: today })), 422, 'invalid_date');
    await admin.fails(admin.post('/recurring-bills', profile({ frequencyInterval: 100 })), 400, 'VALIDATION_FAILED');
  });

  it('a future profile makes nothing yet; "create now" says so', async () => {
    const p = await create(profile());
    expect(p).toMatchObject({ status: 'active', nextRunDate: addDays(today, 1), lastRunDate: null, runCount: 0 });
    await admin.fails(admin.post(`/recurring-bills/${p.id}/generate`), 422, 'nothing_due');
  });

  it('a schedule change sets the next date from today; the start date cannot move into the past; versions are checked', async () => {
    let p = await create(profile({ frequencyUnit: 'month', startDate: addDays(today, 10) }));
    p = await admin.ok<Profile>(admin.put(`/recurring-bills/${p.id}`, { version: p.version, startDate: addDays(today, 3), frequencyUnit: 'week', frequencyInterval: 2 }));
    expect(p).toMatchObject({ schedule: 'Every 2 weeks', startDate: addDays(today, 3), nextRunDate: addDays(today, 3) });
    await admin.fails(admin.put(`/recurring-bills/${p.id}`, { version: p.version, startDate: addDays(today, -2) }), 422, 'invalid_date');
    await admin.fails(admin.put(`/recurring-bills/${p.id}`, { version: 1, notes: 'stale' }), 409, 'CONCURRENT_UPDATE');
    const renamed = await admin.ok<Profile>(admin.put(`/recurring-bills/${p.id}`, { version: p.version, profileName: 'Fortnightly cleaning', lines: [rent('2000')] }));
    expect(renamed).toMatchObject({ profileName: 'Fortnightly cleaning', total: '2360.00', nextRunDate: addDays(today, 3) });
    // Moving the start to today makes today's bill right away, as on create.
    const moved = await admin.ok<Profile>(admin.put(`/recurring-bills/${p.id}`, { version: renamed.version, startDate: today }));
    expect(moved).toMatchObject({ lastRunDate: today, nextRunDate: addDays(today, 14), runCount: 1 });
    expect(moved.runs[0]?.bill).toMatchObject({ billDate: today, total: '2360.00', status: 'open' });
  });
});

describe('generation', () => {
  it('makes every missed occurrence once, oldest first, then moves the schedule on', async () => {
    const p = await create(profile({ profileName: 'Cleaning services' }));
    await backdate(p.id, addDays(today, -21));
    const g = await admin.ok<Generation>(admin.post(`/recurring-bills/${p.id}/generate`));
    const dates = [-21, -14, -7, 0].map((n) => addDays(today, n));
    expect(g.created).toBe(4);
    expect(g.error).toBeNull();
    expect(g.bills.map((b) => [b.occurrenceDate, b.billNumber, b.status])).toEqual(dates.map((d) => [d, `${p.profileNumber}/${compact(d)}`, 'open']));
    expect(g.profile).toMatchObject({ lastRunDate: today, nextRunDate: addDays(today, 7), runCount: 4, status: 'active' });
    // The same occurrences are never made twice.
    await admin.fails(admin.post(`/recurring-bills/${p.id}/generate`), 422, 'nothing_due');
    const runs = await db.recurringBillRun.count({ where: { recurringBillId: p.id } });
    expect(runs).toBe(4);
  });

  it('concurrent "create now" requests make one bill per occurrence', async () => {
    const p = await create(profile({ profileName: 'Security services' }));
    await backdate(p.id, today);
    const results = await Promise.all([admin.post(`/recurring-bills/${p.id}/generate`), admin.post(`/recurring-bills/${p.id}/generate`), admin.post(`/recurring-bills/${p.id}/generate`)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 422, 422]);
    const after = await get(p.id);
    expect(after.runs).toHaveLength(1);
    expect(await db.bill.count({ where: { billNumber: `${p.profileNumber}/${compact(today)}` } })).toBe(1);
  });

  it('auto-approve posts each bill to the ledger; only approvers may set it', async () => {
    const p = await create({ profileName: 'Software subscription', vendorId: vendor, frequencyUnit: 'year', startDate: today, autoApprove: true, lines: [rent('12000')] });
    const bill = p.runs[0]?.bill;
    expect(bill).toMatchObject({ status: 'open', total: '14160.00' });
    const journals = await admin.ok<{ reversalOfId: string | null }[]>(admin.get(`/journals?sourceType=bill&sourceId=${bill?.id ?? ''}`));
    expect(journals).toHaveLength(1);
    const staff = await Books.signIn(rt, 'staff', '9001');
    await staff.fails(staff.post('/recurring-bills', profile({ autoApprove: true })), 403, 'FORBIDDEN');
    // Staff may keep the profile's other details up to date only on profiles that do not approve automatically.
    await staff.fails(staff.put(`/recurring-bills/${p.id}`, { version: p.version, notes: 'x' }), 403, 'FORBIDDEN');
    const own = await create(profile(), staff);
    expect(own.autoApprove).toBe(false);

    // Resuming restarts automatic approval, so it too is for approvers only.
    const fresh = await create(profile({ autoApprove: true }));
    const stopped = await admin.ok<Profile>(admin.post(`/recurring-bills/${fresh.id}/stop`, { version: fresh.version }));
    const e = await staff.fails(staff.post(`/recurring-bills/${fresh.id}/resume`, { version: stopped.version }), 403, 'FORBIDDEN');
    expect(e.message).toMatch(/resume a profile that approves its bills automatically/);
    expect((await get(fresh.id)).status).toBe('stopped');
    expect((await admin.ok<Profile>(admin.post(`/recurring-bills/${fresh.id}/resume`, { version: stopped.version }))).status).toBe('active');
    // A profile that makes drafts can still be resumed by staff.
    const ownStopped = await staff.ok<Profile>(staff.post(`/recurring-bills/${own.id}/stop`, { version: own.version }));
    expect((await staff.ok<Profile>(staff.post(`/recurring-bills/${own.id}/resume`, { version: ownStopped.version }))).status).toBe('active');
  });

  it('a bill that cannot be approved stays a draft and the profile says why', async () => {
    const p = await create(profile({ profileName: 'Courier contract', autoApprove: true }));
    await backdate(p.id, addDays(today, -7));
    await admin.ok(admin.put('/settings/lock-date', { lockDate: addDays(today, -1), reason: 'Last week closed' }));
    let g: Generation;
    try {
      g = await admin.ok<Generation>(admin.post(`/recurring-bills/${p.id}/generate`));
    } finally {
      await admin.ok(admin.put('/settings/lock-date', { lockDate: null, reason: 'reopen for test' }));
    }
    expect(g.bills.map((b) => [b.occurrenceDate, b.status])).toEqual([[addDays(today, -7), 'draft'], [today, 'open']]);
    expect(g.error).toMatch(new RegExp(`^Bill ${p.profileNumber}/${compact(addDays(today, -7))} was created as a draft: `));
    expect(g.profile.lastError).toBe(g.error);
    expect(g.profile.lastErrorAt).not.toBeNull();
  });

  it('a bill that cannot be created is recorded and retried; the profile is saved even when its first bill fails', async () => {
    const mover = (await admin.ok<{ id: string; version: number }>(admin.post('/vendors', { displayName: 'Pune Movers', gstTreatment: 'unregistered_business', sourceOfSupply: '27' }), 201));
    const lines = [{ description: 'Monthly transport', quantity: '1', rate: '5000' }];
    const p = await create(profile({ profileName: 'Transport', vendorId: mover.id, lines }));
    await backdate(p.id, today);
    const v = await admin.ok<{ version: number }>(admin.get(`/vendors/${mover.id}`));
    const inactive = await admin.ok<{ version: number }>(admin.post(`/vendors/${mover.id}/status`, { version: v.version, status: 'inactive' }));
    const failed = await admin.ok<Generation>(admin.post(`/recurring-bills/${p.id}/generate`));
    expect(failed).toMatchObject({ created: 0, error: 'Vendor "Pune Movers" is inactive.' });
    expect(failed.profile).toMatchObject({ lastError: 'Vendor "Pune Movers" is inactive.', nextRunDate: today, lastRunDate: null, runCount: 0 });
    await admin.ok(admin.post(`/vendors/${mover.id}/status`, { version: inactive.version, status: 'active' }));
    const retried = await admin.ok<Generation>(admin.post(`/recurring-bills/${p.id}/generate`));
    expect(retried).toMatchObject({ created: 1, error: null, profile: { lastError: null, lastErrorAt: null, lastRunDate: today } });

    // The next profile number is known: a bill already carrying today's generated number makes the first bill fail.
    const series = await admin.ok<{ documentType: string; preview: string }[]>(admin.get('/settings/number-series'));
    const next = series.find((s) => s.documentType === 'recurring_bill')?.preview ?? '';
    await admin.ok(admin.post('/bills', { vendorId: mover.id, billNumber: `${next}/${compact(today)}`, lines }), 201);
    const saved = await create(profile({ profileName: 'Transport (second)', vendorId: mover.id, startDate: today, lines }));
    expect(saved.profileNumber).toBe(next);
    expect(saved).toMatchObject({ status: 'active', runCount: 0, nextRunDate: today });
    expect(saved.lastError).toMatch(/already has a bill with this number/);
    // Out of the way of the scheduler tests below (it would fail on every pass).
    await admin.ok(admin.delete(`/recurring-bills/${saved.id}`), 204);
  });
});

describe('stop, resume and expiry', () => {
  it('a stopped profile makes nothing; resuming skips what was missed', async () => {
    let p = await create(profile({ profileName: 'Gardening' }));
    await backdate(p.id, addDays(today, -14));
    p = await get(p.id);
    p = await admin.ok<Profile>(admin.post(`/recurring-bills/${p.id}/stop`, { version: p.version }));
    expect(p.status).toBe('stopped');
    expect(p.stoppedAt).not.toBeNull();
    await admin.fails(admin.post(`/recurring-bills/${p.id}/generate`), 422, 'recurring_bill_stopped');
    await admin.fails(admin.post(`/recurring-bills/${p.id}/stop`, { version: p.version }), 409, 'INVALID_STATE_TRANSITION');
    await recurringBillService.generateAllDue({ db, organisationId: orgId, actor: SYSTEM_ACTOR }, today);
    expect(await db.recurringBillRun.count({ where: { recurringBillId: p.id } })).toBe(0);
    // Occurrences on day -14 and -7 were missed while stopped; today's is made when resuming.
    p = await admin.ok<Profile>(admin.post(`/recurring-bills/${p.id}/resume`, { version: p.version }));
    expect(p).toMatchObject({ status: 'active', stoppedAt: null, lastRunDate: today, nextRunDate: addDays(today, 7), runCount: 1 });
    expect(p.runs.map((r) => r.occurrenceDate)).toEqual([today]);
  });

  it('a profile with no occurrences left expires; extending the end date brings it back', async () => {
    let p = await create(profile({ profileName: 'One-off audit fee', frequencyUnit: 'month', startDate: today, endDate: today }));
    expect(p).toMatchObject({ status: 'expired', nextRunDate: null, lastRunDate: today, runCount: 1 });
    await admin.fails(admin.post(`/recurring-bills/${p.id}/generate`), 422, 'nothing_due');
    await admin.fails(admin.post(`/recurring-bills/${p.id}/stop`, { version: p.version }), 409, 'INVALID_STATE_TRANSITION');
    const end = occurrenceAt({ start: today, unit: 'month', interval: 1 }, 2);
    p = await admin.ok<Profile>(admin.put(`/recurring-bills/${p.id}`, { version: p.version, endDate: end }));
    expect(p).toMatchObject({ status: 'active', endDate: end, nextRunDate: occurrenceAt({ start: today, unit: 'month', interval: 1 }, 1) });
  });

  it('deleting a profile keeps the bills it made', async () => {
    const p = await create(profile({ profileName: 'Water supply', startDate: today }));
    const billId = p.runs[0]?.bill?.id ?? '';
    await admin.ok(admin.delete(`/recurring-bills/${p.id}`), 204);
    await admin.fails(admin.get(`/recurring-bills/${p.id}`), 404, 'RESOURCE_NOT_FOUND');
    expect((await admin.ok<Bill>(admin.get(`/bills/${billId}`))).status).toBe('open');
  });
});

describe('the scheduler', () => {
  it('generateAllDue makes what is due with the system actor, once', async () => {
    const a = await create(profile({ profileName: 'Internet' }));
    const b = await create(profile({ profileName: 'Electricity', autoApprove: true }));
    await backdate(a.id, addDays(today, -7));
    await backdate(b.id, today);
    const ctx = { db, organisationId: orgId, actor: SYSTEM_ACTOR };
    const first = await recurringBillService.generateAllDue(ctx, today);
    expect(first.created).toBeGreaterThanOrEqual(3);
    const pa = await get(a.id);
    const pb = await get(b.id);
    expect(pa.runs.map((r) => [r.occurrenceDate, r.createdByType])).toEqual([[today, 'system'], [addDays(today, -7), 'system']]);
    expect(pb.runs[0]).toMatchObject({ createdByType: 'system', bill: { status: 'open' } });
    const second = await recurringBillService.generateAllDue(ctx, today);
    expect(second).toMatchObject({ created: 0 });
    expect((await get(a.id)).runCount).toBe(2);
    const audit = await db.auditLog.findFirst({ where: { entityType: 'recurring_bill', entityId: a.id, action: 'recurring_bill.bill_created' } });
    expect(audit?.actorType).toBe('system');
  });

  it('counts profiles that failed without stopping the others', async () => {
    const quitter = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Nashik Couriers', gstTreatment: 'unregistered_business', sourceOfSupply: '27' }), 201)).id;
    const lines = [{ description: 'Courier pickups', quantity: '1', rate: '800' }];
    const bad = await create(profile({ profileName: 'Couriers', vendorId: quitter, lines }));
    const good = await create(profile({ profileName: 'Newspapers', lines }));
    await backdate(bad.id, today);
    await backdate(good.id, today);
    const v = await admin.ok<{ version: number }>(admin.get(`/vendors/${quitter}`));
    await admin.ok(admin.post(`/vendors/${quitter}/status`, { version: v.version, status: 'inactive' }));
    const pass = await recurringBillService.generateAllDue({ db, organisationId: orgId, actor: SYSTEM_ACTOR }, today);
    expect(pass.failed).toBe(1);
    expect(pass.created).toBeGreaterThanOrEqual(1);
    expect((await get(bad.id)).lastError).toBe('Vendor "Nashik Couriers" is inactive.');
    expect((await get(good.id)).runCount).toBe(1);
  });
});

describe('access', () => {
  it('viewers read but cannot create; another organisation sees none of it', async () => {
    const p = await create(profile({ profileName: 'Tenant check' }));
    const viewer = await Books.signIn(rt, 'viewer', '9001');
    await viewer.fails(viewer.post('/recurring-bills', profile()), 403, 'FORBIDDEN');
    await viewer.fails(viewer.post(`/recurring-bills/${p.id}/generate`), 403, 'FORBIDDEN');
    expect((await viewer.get(`/recurring-bills/${p.id}`)).status).toBe(200);
    const beta = await Books.signIn(rt, 'beta-admin', '9002');
    await beta.fails(beta.get(`/recurring-bills/${p.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post(`/recurring-bills/${p.id}/stop`, { version: p.version }), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post(`/recurring-bills/${p.id}/generate`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.delete(`/recurring-bills/${p.id}`), 404, 'RESOURCE_NOT_FOUND');
    expect(await beta.ok<Profile[]>(beta.get('/recurring-bills'))).toEqual([]);
  });
});
