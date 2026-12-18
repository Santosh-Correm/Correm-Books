/**
 * A customer or vendor that any document refers to (also ones that never
 * post: delivery challans, recurring profiles, projects) is refused deletion
 * with the plain "deactivate it instead" message, never a generic database
 * conflict, and stays in place. An unused one is still deleted. Uses test
 * organisation 9001.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIst } from '../../src/common/utils/db-values.js';
import { Books } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let seq = 0;
const today = todayIst();
const IN_USE = /has transactions or an opening balance; deactivate it instead/;

const newCustomer = async () => (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: `In-use customer ${String(++seq)}`, gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
const newVendor = async () => (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: `In-use vendor ${String(++seq)}`, gstTreatment: 'unregistered_business', sourceOfSupply: '27' }), 201)).id;
const line = { description: 'Service', quantity: '1', rate: '100' };

async function expectInUse(path: string): Promise<void> {
  const e = await admin.fails(admin.delete(path), 409, 'CONFLICT');
  expect(e.message).toMatch(IN_USE);
  await admin.ok(admin.get(path));
}

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
});

afterAll(async () => {
  await rt.close();
});

describe('deleting a customer or vendor that is still referred to', () => {
  it('refuses a customer with only a project, a delivery challan, a recurring invoice or an estimate', async () => {
    const withProject = await newCustomer();
    await admin.ok(admin.post('/projects', { projectName: `Project ${String(++seq)}`, customerId: withProject, billingMethod: 'task_hours' }), 201);
    await expectInUse(`/customers/${withProject}`);

    const withChallan = await newCustomer();
    await admin.ok(admin.post('/delivery-challans', { customerId: withChallan, challanDate: today, challanType: 'others', lines: [line] }), 201);
    await expectInUse(`/customers/${withChallan}`);

    const withProfile = await newCustomer();
    await admin.ok(admin.post('/recurring-invoices', { profileName: `Profile ${String(++seq)}`, customerId: withProfile, frequencyUnit: 'month', startDate: addDays(today, 5), lines: [line] }), 201);
    await expectInUse(`/customers/${withProfile}`);

    const withEstimate = await newCustomer();
    await admin.ok(admin.post('/estimates', { customerId: withEstimate, estimateDate: today, lines: [line] }), 201);
    await expectInUse(`/customers/${withEstimate}`);
  });

  it('refuses a vendor with only a recurring bill or a purchase order', async () => {
    const withProfile = await newVendor();
    await admin.ok(admin.post('/recurring-bills', { profileName: `Bill profile ${String(++seq)}`, vendorId: withProfile, frequencyUnit: 'month', startDate: addDays(today, 5), lines: [line] }), 201);
    await expectInUse(`/vendors/${withProfile}`);

    const withOrder = await newVendor();
    await admin.ok(admin.post('/purchase-orders', { vendorId: withOrder, orderDate: today, lines: [line] }), 201);
    await expectInUse(`/vendors/${withOrder}`);
  });

  it('still deletes a customer and a vendor nothing refers to', async () => {
    const c = await newCustomer();
    await admin.ok(admin.delete(`/customers/${c}`), 204);
    await admin.fails(admin.get(`/customers/${c}`), 404);
    const v = await newVendor();
    await admin.ok(admin.delete(`/vendors/${v}`), 204);
    await admin.fails(admin.get(`/vendors/${v}`), 404);
  });
});
