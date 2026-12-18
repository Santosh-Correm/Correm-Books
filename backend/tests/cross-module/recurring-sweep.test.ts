/**
 * The recurring sweep job (worker): one pass over every active organisation
 * makes the invoices and bills their recurring profiles have due, as the
 * system, exactly once per occurrence; a failing organisation is skipped
 * without stopping the others. Uses test organisations 9001/9002.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIst } from '../../src/common/utils/db-values.js';
import { runRecurringSweep } from '../../src/jobs/processors/job-processors.js';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let alpha: Books;
let beta: Books;
let alphaId: number;
let betaId: number;

const today = todayIst();
/** A clock set to the given number of days from now, so tomorrow's occurrences are due. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);

interface Run { occurrenceDate: string; createdByType: string; invoice?: { id: string; status: string } | null; bill?: { id: string; status: string } | null }
interface Profile { id: string; status: string; nextRunDate: string | null; lastRunDate: string | null; runCount: number; runs: Run[] }

const warnings: { obj: unknown; msg: string }[] = [];
const captureLogger = { warn: (obj: unknown, msg: string) => warnings.push({ obj, msg }) } as unknown as TestRuntime['logger'];

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  alpha = await Books.signIn(rt, 'admin', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  await alpha.registerForGst('27');
  const { rows } = await rt.sql.query<{ id: string; platform_org_id: string }>("SELECT id, platform_org_id FROM organisations WHERE platform_org_id IN ('9001', '9002')");
  alphaId = Number(rows.find((r) => r.platform_org_id === '9001')?.id);
  betaId = Number(rows.find((r) => r.platform_org_id === '9002')?.id);
});

afterAll(async () => {
  await rt.close();
});

describe('recurring sweep job', () => {
  it('makes what is due in every organisation, as the system, once', async () => {
    const gst18 = await alpha.taxRateId('GST 18%');
    const customer = (await alpha.ok<{ id: string }>(alpha.post('/customers', { displayName: 'Sweep Customer', gstTreatment: 'registered_business', gstin: testGstin('27', 'AAACS4321K') }), 201)).id;
    const vendor = (await alpha.ok<{ id: string }>(alpha.post('/vendors', { displayName: 'Sweep Vendor', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCS1234F') }), 201)).id;
    const betaCustomer = (await beta.ok<{ id: string }>(beta.post('/customers', { displayName: 'Beta Sweep', gstTreatment: 'consumer', placeOfSupply: '29' }), 201)).id;

    const line = { description: 'Monthly service', hsnSac: '998311', quantity: '1', rate: '1000', taxRateId: gst18 };
    const inv = await alpha.ok<Profile>(alpha.post('/recurring-invoices', { profileName: 'Sweep retainer', customerId: customer, frequencyUnit: 'month', startDate: addDays(today, 1), lines: [line] }), 201);
    const bill = await alpha.ok<Profile>(alpha.post('/recurring-bills', { profileName: 'Sweep rent', vendorId: vendor, frequencyUnit: 'month', startDate: addDays(today, 1), lines: [{ description: 'Rent', quantity: '1', rate: '500', taxRateId: gst18 }] }), 201);
    const betaInv = await beta.ok<Profile>(beta.post('/recurring-invoices', { profileName: 'Beta plan', customerId: betaCustomer, frequencyUnit: 'week', startDate: addDays(today, 1), lines: [{ description: 'Plan', quantity: '1', rate: '250' }] }), 201);
    for (const p of [inv, bill, betaInv]) expect(p).toMatchObject({ status: 'active', nextRunDate: addDays(today, 1), runCount: 0 });

    // Today nothing is due yet.
    const idle = await runRecurringSweep({ organisations: rt.organisations, tenants: rt.tenants, logger: captureLogger });
    expect(idle).toMatchObject({ invoices: 0, bills: 0, failed: 0 });

    // Tomorrow: one invoice and one bill in 9001, one invoice in 9002.
    const first = await runRecurringSweep({ organisations: rt.organisations, tenants: rt.tenants, logger: captureLogger }, inDays(1));
    expect(first).toMatchObject({ invoices: 2, bills: 1, failed: 0 });
    expect(first.organisations).toBeGreaterThanOrEqual(2);

    const invAfter = await alpha.ok<Profile>(alpha.get(`/recurring-invoices/${inv.id}`));
    expect(invAfter).toMatchObject({ runCount: 1, lastRunDate: addDays(today, 1) });
    expect(invAfter.runs[0]).toMatchObject({ occurrenceDate: addDays(today, 1), createdByType: 'system', invoice: { status: 'draft' } });
    const billAfter = await alpha.ok<Profile>(alpha.get(`/recurring-bills/${bill.id}`));
    // Created by an approver without choosing: Open (approved) bills by default.
    expect(billAfter.runs[0]).toMatchObject({ occurrenceDate: addDays(today, 1), createdByType: 'system', bill: { status: 'open' } });
    // The generated bill names the profile it came from.
    const generated = await alpha.ok<{ origins: { kind: string; id: string; name: string }[] }>(alpha.get(`/bills/${billAfter.runs[0]?.bill?.id ?? ''}`));
    expect(generated.origins).toMatchObject([{ kind: 'recurring_bill', id: bill.id, name: 'Sweep rent' }]);
    const betaAfter = await beta.ok<Profile>(beta.get(`/recurring-invoices/${betaInv.id}`));
    expect(betaAfter.runs[0]).toMatchObject({ createdByType: 'system' });

    // Each organisation sees only its own documents.
    await alpha.fails(alpha.get(`/invoices/${betaAfter.runs[0]?.invoice?.id ?? ''}`), 404);
    await beta.fails(beta.get(`/invoices/${invAfter.runs[0]?.invoice?.id ?? ''}`), 404);

    // A repeated pass (a retry, or an overlapping worker) makes nothing new.
    const again = await Promise.all([
      runRecurringSweep({ organisations: rt.organisations, tenants: rt.tenants, logger: captureLogger }, inDays(1)),
      runRecurringSweep({ organisations: rt.organisations, tenants: rt.tenants, logger: captureLogger }, inDays(1)),
    ]);
    expect(again.map((r) => r.invoices + r.bills)).toEqual([0, 0]);
    expect((await alpha.ok<Profile>(alpha.get(`/recurring-invoices/${inv.id}`))).runCount).toBe(1);
    expect((await beta.ok<Profile>(beta.get(`/recurring-invoices/${betaInv.id}`))).runCount).toBe(1);
    expect(warnings).toEqual([]);
  });

  it('skips an organisation whose database cannot be reached, logs it, and still serves the others', async () => {
    const realGet = rt.tenants.get.bind(rt.tenants);
    const tenants = {
      get: (id: number) => (id === alphaId ? Promise.reject(new Error('tenant database unavailable')) : realGet(id)),
    } as unknown as TestRuntime['tenants'];
    warnings.length = 0;
    // A week on: the 9002 weekly profile is due again; 9001 is unreachable.
    const result = await runRecurringSweep({ organisations: rt.organisations, tenants, logger: captureLogger }, inDays(8));
    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect(result.invoices).toBeGreaterThanOrEqual(1);
    expect(warnings).toContainEqual({ obj: { organisationId: alphaId, err: { message: 'tenant database unavailable' } }, msg: 'recurring sweep skipped organisation' });
    expect(warnings.some((w) => (w.obj as { organisationId?: number }).organisationId === betaId)).toBe(false);
  });
});
