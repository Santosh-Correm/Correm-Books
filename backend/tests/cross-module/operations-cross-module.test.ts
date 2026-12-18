/**
 * How the modules built on 2026-12-18 work together, checked end to end
 * against the ledger in one organisation:
 *  - a recurring invoice makes an approved invoice that a payment settles;
 *  - a delivery challan becomes an invoice, is freed when that invoice is
 *    voided, and is invoiced again;
 *  - a purchase return becomes a vendor credit that lowers what the bill owes;
 *  - a payroll run's posting shows up as the actual in Budget vs Actuals and
 *    disappears again when it is voided;
 *  - project time becomes a draft invoice and is unbilled again when that
 *    invoice is voided;
 *  - the trial balance stays balanced throughout, and organisation 9002
 *    sees none of it.
 * Uses test organisations 9001/9002.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIst } from '../../src/common/utils/db-values.js';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let beta: Books;
let gst18: string;
let customer: string;
let vendor: string;
let keySeq = 0;
const today = todayIst();
const idem = () => ({ 'Idempotency-Key': `ops-${String(Date.now())}-${String(++keySeq)}` });
/** Ids made in 9001, checked from 9002 at the end. */
const made: string[] = [];

interface Doc { id: string; status: string; version: number; total: string; balanceDue?: string; origins?: { kind: string; id: string; number: string }[]; lines?: { description: string; quantity: string; rate: string }[] }
interface Tb { balanced: boolean; totalDebit: string; totalCredit: string }

async function trialBalanceIsBalanced(): Promise<void> {
  const tb = await admin.ok<Tb>(admin.get(`/reports/trial-balance?asOf=${today}`));
  expect(tb.balanced, `trial balance ${tb.totalDebit} / ${tb.totalCredit}`).toBe(true);
  expect(tb.totalDebit).toBe(tb.totalCredit);
}

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  await admin.registerForGst('27');
  gst18 = await admin.taxRateId('GST 18%');
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Ops Customer', gstTreatment: 'registered_business', gstin: testGstin('27', 'AAACO4321K') }), 201)).id;
  vendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Ops Vendor', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCO1234F') }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('modules working together', () => {
  it('recurring invoice → approved invoice → payment settles it', async () => {
    const profile = await admin.ok<{ id: string; runs: { invoice: { id: string; status: string } | null }[] }>(
      admin.post('/recurring-invoices', { profileName: 'Ops retainer', customerId: customer, frequencyUnit: 'month', startDate: today, autoApprove: true, lines: [{ description: 'Retainer', hsnSac: '998311', quantity: '1', rate: '10000', taxRateId: gst18 }] }),
      201,
    );
    made.push(profile.id);
    const invoiceId = profile.runs[0]?.invoice?.id ?? '';
    const inv = await admin.ok<Doc>(admin.get(`/invoices/${invoiceId}`));
    expect(inv).toMatchObject({ status: 'approved', total: '11800.00' });
    // The invoice names the profile it came from.
    expect(inv.origins).toEqual([{ kind: 'recurring_invoice', id: profile.id, number: 'Ops retainer' }]);

    await admin.ok(admin.post('/customer-payments', { customerId: customer, paymentDate: today, amount: '11800.00', mode: 'bank_transfer', allocations: [{ invoiceId, amount: '11800.00' }] }, idem()), 201);
    expect((await admin.ok<Doc>(admin.get(`/invoices/${invoiceId}`))).status).toBe('paid');
    await trialBalanceIsBalanced();
  });

  it('delivery challan → invoice → invoice voided frees the challan → invoiced again', async () => {
    let challan = await admin.ok<Doc>(admin.post('/delivery-challans', { customerId: customer, challanDate: today, challanType: 'job_work', lines: [{ description: 'Steel widgets', quantity: '3', rate: '500', taxRateId: gst18 }] }), 201);
    made.push(challan.id);
    challan = await admin.ok<Doc>(admin.post(`/delivery-challans/${challan.id}/issue`, { version: challan.version }));
    const first = await admin.ok<Doc>(admin.post(`/delivery-challans/${challan.id}/invoice`, {}), 201);
    expect(first.total).toBe(challan.total);
    await admin.ok(admin.post(`/invoices/${first.id}/approve`, { version: first.version }));
    expect(await admin.ok<{ invoiced: boolean }>(admin.get(`/delivery-challans/${challan.id}`))).toMatchObject({ invoiced: true });

    await admin.ok(admin.post(`/invoices/${first.id}/void`, { reason: 'Wrong rate' }));
    expect(await admin.ok<{ invoiced: boolean; displayStatus: string }>(admin.get(`/delivery-challans/${challan.id}`))).toMatchObject({ invoiced: false, displayStatus: 'open' });
    const second = await admin.ok<Doc>(admin.post(`/delivery-challans/${challan.id}/invoice`, {}), 201);
    expect(second.status).toBe('draft');
    const { challanNumber } = await admin.ok<{ challanNumber: string }>(admin.get(`/delivery-challans/${challan.id}`));
    expect((await admin.ok<Doc>(admin.get(`/invoices/${second.id}`))).origins).toEqual([{ kind: 'delivery_challan', id: challan.id, number: challanNumber }]);
    // Voiding released the challan, so the voided invoice no longer claims it.
    expect((await admin.ok<Doc>(admin.get(`/invoices/${first.id}`))).origins).toEqual([]);
    await trialBalanceIsBalanced();
  });

  it('bill → purchase return → vendor credit applied → the bill owes less', async () => {
    const draft = await admin.ok<Doc>(admin.post('/bills', { vendorId: vendor, billNumber: `OPS-${String(Date.now() % 100000)}`, billDate: today, lines: [{ description: 'Steel shelving', quantity: '5', rate: '1000', taxRateId: gst18 }] }), 201);
    const bill = await admin.ok<Doc>(admin.post(`/bills/${draft.id}/approve`, { version: draft.version }));
    expect(bill).toMatchObject({ total: '5900.00', balanceDue: '5900.00' });
    const q = await admin.ok<{ lines: { billLineId: string; returnable: string }[] }>(admin.get(`/bills/${bill.id}/returnable-quantities`));
    const billLineId = q.lines[0]?.billLineId ?? '';

    let ret = await admin.ok<Doc>(admin.post('/purchase-returns', { billId: bill.id, returnDate: today, reason: 'Damaged', lines: [{ billLineId, quantity: '2' }] }), 201);
    made.push(ret.id);
    ret = await admin.ok<Doc>(admin.post(`/purchase-returns/${ret.id}/mark-returned`, { version: ret.version }));
    const vc = await admin.ok<Doc>(admin.post(`/purchase-returns/${ret.id}/vendor-credit`), 201);
    const credit = await admin.ok<Doc>(admin.post(`/vendor-credits/${vc.id}/approve`, { version: vc.version }));
    expect(credit.total).toBe('2360.00');
    await admin.ok(admin.post(`/vendor-credits/${vc.id}/applications`, { appliedDate: today, applications: [{ billId: bill.id, amount: '2360.00' }] }));

    expect((await admin.ok<Doc>(admin.get(`/bills/${bill.id}`))).balanceDue).toBe('3540.00');
    expect((await admin.ok<{ status: string }>(admin.get(`/purchase-returns/${ret.id}`))).status).toBe('credited');
    // Only 3 of the 5 can still be returned.
    expect((await admin.ok<{ lines: { returnable: string }[] }>(admin.get(`/bills/${bill.id}/returnable-quantities`))).lines[0]?.returnable).toBe('3');
    await trialBalanceIsBalanced();
  });

  it('payroll posting is the actual in Budget vs Actuals, and voiding the run removes it', async () => {
    const salaries = await admin.accountId('Salaries and Employee Wages');
    const payable = (await admin.ok<{ id: string }>(admin.post('/accounts', { name: 'Ops Salaries Payable', subtype: 'other_current_liability' }), 201)).id;
    const deductions = (await admin.ok<{ id: string }>(admin.post('/accounts', { name: 'Ops Deductions Payable', subtype: 'other_current_liability' }), 201)).id;
    const pettyCash = await admin.accountId('petty_cash');
    const employee = await admin.ok<{ id: string }>(admin.post('/employees', { firstName: 'Ops', lastName: 'Worker' }), 201);
    made.push(employee.id);

    // Financial year 2026-27 starts in April: November is period 7.
    const budget = await admin.ok<{ id: string }>(admin.post('/budgets', { name: 'Ops payroll budget', fiscalYear: 2026, period: 'monthly', lines: [{ accountId: salaries, amounts: Array.from({ length: 12 }, () => '50000') }] }), 201);
    made.push(budget.id);
    const novActual = async () => {
      const r = await admin.ok<{ accounts: { accountId: string; periods: { actual: string }[] }[] }>(admin.get(`/budgets/${budget.id}/vs-actuals`));
      return r.accounts.find((a) => a.accountId === salaries)?.periods[7]?.actual;
    };
    const before = await novActual();

    let run = await admin.ok<Doc & { netTotal: string }>(admin.post('/payroll-runs', {
      periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-11-30',
      expenseAccountId: salaries, payableAccountId: payable, deductionsAccountId: deductions,
      lines: [{ employeeId: employee.id, components: [{ kind: 'earning', name: 'Basic', amount: '40000' }, { kind: 'deduction', name: 'Advance recovery', amount: '1500' }] }],
    }), 201);
    made.push(run.id);
    expect(run.netTotal).toBe('38500.00');
    run = await admin.ok<Doc & { netTotal: string }>(admin.post(`/payroll-runs/${run.id}/approve`, { version: run.version }));
    expect(Number(await novActual()) - Number(before)).toBe(40000);
    run = await admin.ok<Doc & { netTotal: string }>(admin.post(`/payroll-runs/${run.id}/pay`, { version: run.version, paymentDate: '2026-12-01', paidThroughAccountId: pettyCash }));
    expect(run.status).toBe('paid');
    await trialBalanceIsBalanced();

    await admin.ok(admin.post(`/payroll-runs/${run.id}/void`, { version: run.version, reason: 'Wrong month' }));
    expect(await novActual()).toBe(before);
    await trialBalanceIsBalanced();
  });

  it('project time → draft invoice; voiding the invoice makes the time unbilled again', async () => {
    const employee = await admin.ok<{ id: string }>(admin.post('/employees', { firstName: 'Ops', lastName: 'Consultant' }), 201);
    const project = await admin.ok<{ id: string; tasks: { id: string; name: string }[] }>(admin.post('/projects', {
      projectName: 'Ops website', customerId: customer, billingMethod: 'project_hours', hourlyRate: '1200', taxRateId: gst18, sacCode: '998314',
      tasks: [{ name: 'Build' }], staff: [{ employeeId: employee.id }],
    }), 201);
    made.push(project.id);
    const taskId = project.tasks[0]?.id ?? '';
    await admin.ok(admin.post('/time-entries', { projectId: project.id, taskId, employeeId: employee.id, workDate: today, minutes: 150 }), 201);

    const r = await admin.ok<{ amount: string; invoice: { id: string; status: string } }>(admin.post(`/projects/${project.id}/invoice`, { invoiceDate: today }), 201);
    expect(r).toMatchObject({ amount: '3000.00', invoice: { status: 'draft' } });
    const unbilled = () => admin.ok<unknown[]>(admin.get(`/time-entries?projectId=${project.id}&billing=unbilled`));
    expect(await unbilled()).toHaveLength(0);

    const inv = await admin.ok<Doc>(admin.get(`/invoices/${r.invoice.id}`));
    expect(inv.origins).toEqual([{ kind: 'project', id: project.id, number: 'Ops website' }]);
    await admin.ok(admin.post(`/invoices/${inv.id}/approve`, { version: inv.version }));
    await admin.ok(admin.post(`/invoices/${inv.id}/void`, { reason: 'Billed too early' }));
    expect(await unbilled()).toHaveLength(1);

    // Zoho's "display line items as": one line for the whole project, at the project rate.
    await admin.ok(admin.post('/time-entries', { projectId: project.id, taskId, employeeId: employee.id, workDate: today, minutes: 30 }), 201);
    const oneLine = await admin.ok<{ amount: string; invoice: { id: string } }>(admin.post(`/projects/${project.id}/invoice`, { invoiceDate: today, lineLayout: 'project' }), 201);
    expect(oneLine.amount).toBe('3600.00');
    const lines = (await admin.ok<Doc>(admin.get(`/invoices/${oneLine.invoice.id}`))).lines ?? [];
    expect(lines.map((l) => [l.quantity, l.rate])).toEqual([['3', '1200']]);
    expect(lines[0]?.description).toMatch(/^Ops website — 3\.00 hrs/);
    await trialBalanceIsBalanced();
  });

  it('refuses a line layout that would put time billed at different rates on one line', async () => {
    const project = await admin.ok<{ id: string }>(admin.post('/projects', { projectName: 'Ops task rates', customerId: customer, billingMethod: 'task_hours', tasks: [{ name: 'Build', ratePerHour: '900' }] }), 201);
    const e = await admin.fails(admin.post(`/projects/${project.id}/invoice`, { lineLayout: 'staff' }), 422, 'line_layout_not_allowed');
    expect(e.message).toMatch(/one line per task or one line per time entry/);
    const fixed = await admin.ok<{ id: string }>(admin.post('/projects', { projectName: 'Ops fixed', customerId: customer, billingMethod: 'fixed_cost', fixedCostAmount: '5000' }), 201);
    await admin.fails(admin.post(`/projects/${fixed.id}/invoice`, { lineLayout: 'project' }), 422, 'line_layout_not_applicable');
  });

  it('organisation 9002 cannot see any of it', async () => {
    const paths = ['/recurring-invoices/', '/delivery-challans/', '/purchase-returns/', '/employees/', '/budgets/', '/payroll-runs/', '/projects/'];
    for (const id of made) {
      for (const p of paths) {
        const res = await beta.get(`${p}${id}`);
        expect([404], `GET ${p}${id} from 9002`).toContain(res.status);
      }
    }
  });
});
