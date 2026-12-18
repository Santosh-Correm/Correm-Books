import { expect, test, type Page } from '@playwright/test';
import { authFile, field, pickFromCombobox, settle, trackErrors } from './support';
import { createVendor, docAmount, fillLine, fulfilmentCells, heading, moreAction, moreActionLabels, pickFirstAccount, savedDoc, stamp, statusBadge, summaryFact, toast } from './trade-support';

test.use({ storageState: authFile('admin', '9001') });

/** Opens a new purchase document, picks the vendor and waits for their source of supply (29) to be filled. */
async function startDoc(page: Page, base: string, vendor: string) {
  await page.goto(`${base}/new`);
  await settle(page);
  await pickFromCombobox(page, /^Vendor/, vendor);
  await expect(field(page, 'Source of supply')).toHaveValue('29');
}

/** An approved (open) bill of one line; returns its URL and number. */
async function approvedBill(page: Page, vendor: string, billNumber: string, line: { description: string; quantity: string; rate: string }) {
  await startDoc(page, '/purchases/bills', vendor);
  await field(page, 'Bill number').fill(billNumber);
  await fillLine(page, 1, line);
  await page.getByRole('button', { name: 'Save and approve' }).click();
  const bill = await savedDoc(page, '/purchases/bills');
  await expect(statusBadge(page)).toHaveText('Open');
  expect(bill.number).toBe(billNumber);
  return bill;
}

/** From a bill page: records a payment of `amount` against it, paid through the first cash / bank account. */
async function payBill(page: Page, billNumber: string, amount: string, expectedPreset: string) {
  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.waitForURL(/\/purchases\/payments\/new\?/);
  await expect(field(page, 'Amount (₹)')).toHaveValue(expectedPreset);
  await expect(page.getByLabel(`Amount to apply to ${billNumber}`)).toHaveValue(expectedPreset);
  await field(page, 'Amount (₹)').fill(amount);
  await page.getByLabel(`Amount to apply to ${billNumber}`).fill(amount);
  await pickFirstAccount(page, /^Paid through/);
  await page.getByRole('button', { name: 'Record payment' }).click();
  const pay = await savedDoc(page, '/purchases/payments');
  await expect(statusBadge(page)).toHaveText('Recorded');
  await expect(page.getByRole('table', { name: 'Allocations' })).toContainText(billNumber);
  return pay;
}

test('purchase order: issued, billed in part, closed, reopened, then billed in full (it closes itself)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const s = stamp();
  const name = `E2E PO Vendor ${s}`;
  await createVendor(page, name);

  await startDoc(page, '/purchases/orders', name);
  await fillLine(page, 1, { description: 'Steel shelving units', quantity: '8', rate: '3500' });
  await expect(page.getByLabel('Totals preview')).toContainText('28,000.00');
  await page.getByRole('button', { name: 'Save and issue' }).click();
  const po = await savedDoc(page, '/purchases/orders');
  await expect(statusBadge(page)).toHaveText('Issued');
  await expect(summaryFact(page, 'Billing')).toHaveText('Not billed');

  // A draft bill for everything not yet billed; the vendor's bill number is required
  await page.getByRole('button', { name: 'Create bill' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create a bill for this order?' });
  await expect(dialog.getByRole('button', { name: 'Create bill' })).toBeDisabled();
  await dialog.getByLabel(/^Vendor.s bill number/).fill(`E2E-POB1-${s}`);
  await dialog.getByRole('button', { name: 'Create bill' }).click();
  const bill1 = await savedDoc(page, '/purchases/bills');
  expect(bill1.number).toBe(`E2E-POB1-${s}`);
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(docAmount(page, 'Total')).toContainText('28,000.00');

  // Only 5 units arrived: the bill is cut down and approved
  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Line 1 quantity')).toHaveValue('8');
  await page.getByLabel('Line 1 quantity').fill('5');
  await page.getByRole('button', { name: 'Save and approve' }).click();
  await savedDoc(page, '/purchases/bills');
  await expect(statusBadge(page)).toHaveText('Open');
  await expect(docAmount(page, 'Total')).toContainText('17,500.00');

  await page.goto(po.url);
  await expect(statusBadge(page)).toHaveText('Issued');
  await expect(summaryFact(page, 'Billing')).toHaveText('Partly billed');
  await page.getByRole('tab', { name: 'Payments and links' }).click();
  await expect(fulfilmentCells(page)).toHaveText(['1', 'Steel shelving units', '8', '5', '5', '3']);

  await moreAction(page, 'Close order');
  await expect(statusBadge(page)).toHaveText('Closed');
  await expect(page.getByRole('button', { name: 'Create bill' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Purchase order' }).click();
  await expect(summaryFact(page, 'Closed')).toHaveText(/^\d{1,2} \w{3} \d{4}, \d{1,2}:\d{2} [AP]M$/);
  await moreAction(page, 'Reopen');
  await expect(statusBadge(page)).toHaveText('Issued');

  // Bill the rest: the new draft takes the remaining 3
  await page.getByRole('button', { name: 'Create bill' }).click();
  await dialog.getByLabel(/^Vendor.s bill number/).fill(`E2E-POB2-${s}`);
  await dialog.getByRole('button', { name: 'Create bill' }).click();
  await savedDoc(page, '/purchases/bills');
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(docAmount(page, 'Total')).toContainText('10,500.00');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(statusBadge(page)).toHaveText('Open');

  await page.goto(po.url);
  await expect(statusBadge(page)).toHaveText('Closed');
  await expect(summaryFact(page, 'Billing')).toHaveText('Billed');
  await expect(summaryFact(page, 'Closed')).toHaveText(/^\d{1,2} \w{3} \d{4}, \d{1,2}:\d{2} [AP]M \(fully billed\)$/);
  await expect(page.getByRole('main').locator('aside').getByRole('link', { name: `E2E-POB1-${s}` })).toBeVisible();
  await expect(page.getByRole('main').locator('aside').getByRole('link', { name: `E2E-POB2-${s}` })).toBeVisible();
  await page.getByRole('tab', { name: 'Payments and links' }).click();
  await expect(fulfilmentCells(page)).toHaveText(['1', 'Steel shelving units', '8', '8', '8', '0']);
  await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('bill: draft edited, approved, paid in part (partially paid), paid in full (paid); voiding a payment reopens the balance', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const s = stamp();
  const name = `E2E Bill Vendor ${s}`;
  const billNo = `E2E-B-${s}`;
  await createVendor(page, name);

  await startDoc(page, '/purchases/bills', name);
  await field(page, 'Bill number').fill(billNo);
  await fillLine(page, 1, { description: 'Laser printers', quantity: '2', rate: '12500' });
  await page.getByRole('button', { name: 'Save as draft' }).click();
  const bill = await savedDoc(page, '/purchases/bills');
  expect(bill.number).toBe(billNo);
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(docAmount(page, 'Total')).toContainText('25,000.00');

  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(heading(page)).toHaveText(`Edit ${billNo}`);
  await page.getByLabel('Line 1 quantity').fill('4');
  await expect(page.getByLabel('Totals preview')).toContainText('50,000.00');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await savedDoc(page, '/purchases/bills');
  await expect(docAmount(page, 'Total')).toContainText('50,000.00');

  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(statusBadge(page)).toHaveText('Open');
  await expect(toast(page, 'Bill approved and posted to the ledger')).toBeVisible();
  await expect(docAmount(page, 'Balance due')).toContainText('50,000.00');

  // 20,000 now …
  await payBill(page, billNo, '20000', '50000.00');
  await page.goto(bill.url);
  await expect(statusBadge(page)).toHaveText('Partially paid');
  await expect(docAmount(page, 'Payments made')).toContainText('20,000.00');
  await expect(docAmount(page, 'Balance due')).toContainText('30,000.00');
  // A bill with payments can no longer be voided
  expect(await moreActionLabels(page)).toEqual(['Create vendor credit']);

  // … and the rest
  const second = await payBill(page, billNo, '30000.00', '30000.00');
  await page.goto(bill.url);
  await expect(statusBadge(page)).toHaveText('Paid');
  await expect(docAmount(page, 'Payments made')).toContainText('50,000.00');
  await expect(docAmount(page, 'Balance due')).toContainText('0.00');
  await expect(page.getByRole('button', { name: 'Record payment' })).toHaveCount(0);

  // Voiding the second payment puts its 30,000 back on the bill
  await page.goto(second.url);
  await page.getByRole('button', { name: 'Void', exact: true }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Void this payment?' });
  await expect(confirm.getByRole('button', { name: 'Void payment' })).toBeDisabled();
  await confirm.getByLabel(/^Reason/).fill('E2E: transfer reversed by the bank');
  await confirm.getByRole('button', { name: 'Void payment' }).click();
  await expect(page.getByText('This payment is void')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Void');
  await expect(page.getByRole('button', { name: 'Void', exact: true })).toHaveCount(0);

  await page.goto(bill.url);
  await expect(statusBadge(page)).toHaveText('Partially paid');
  await expect(docAmount(page, 'Payments made')).toContainText('20,000.00');
  await expect(docAmount(page, 'Balance due')).toContainText('30,000.00');
  expect(errors).toEqual([]);
});

test('bill: an open bill without payments is voided only with a reason', async ({ page }) => {
  const errors = trackErrors(page);
  const s = stamp();
  const name = `E2E Void Bill Vendor ${s}`;
  await createVendor(page, name);
  await approvedBill(page, name, `E2E-VB-${s}`, { description: 'Courier charges', quantity: '1', rate: '1800' });

  await moreAction(page, 'Void');
  const dialog = page.getByRole('dialog', { name: 'Void this bill?' });
  await expect(dialog.getByRole('button', { name: 'Void bill' })).toBeDisabled();
  await dialog.getByLabel(/^Reason/).fill('E2E: duplicate of an earlier bill');
  await dialog.getByRole('button', { name: 'Void bill' }).click();
  await expect(statusBadge(page)).toHaveText('Void');
  await expect(toast(page, 'Bill voided')).toBeVisible();
  await expect(summaryFact(page, 'Void reason')).toHaveText('E2E: duplicate of an earlier bill');
  await expect(docAmount(page, 'Balance due')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Record payment' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('vendor credit: approved and applied to an open bill, whose balance drops', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  const s = stamp();
  const name = `E2E Credit Vendor ${s}`;
  await createVendor(page, name);
  const bill = await approvedBill(page, name, `E2E-VCB-${s}`, { description: 'Office chairs', quantity: '6', rate: '2500' });
  await expect(docAmount(page, 'Balance due')).toContainText('15,000.00');

  await moreAction(page, 'Create vendor credit');
  await page.waitForURL(/\/purchases\/vendor-credits\/new\?/);
  await expect(page.getByRole('combobox', { name: /^Vendor/ })).toHaveText(name);
  await expect(field(page, 'Source of supply')).toHaveValue('29');
  await field(page, 'Reason').fill('E2E: 2 chairs returned damaged');
  await fillLine(page, 1, { description: 'Returned chairs', quantity: '2', rate: '2500' });
  await page.getByRole('button', { name: 'Save and approve' }).click();
  await savedDoc(page, '/purchases/vendor-credits');
  await expect(statusBadge(page)).toHaveText('Open');
  await expect(docAmount(page, 'Credit remaining')).toContainText('5,000.00');

  await page.getByRole('tab', { name: 'Payments and links' }).click();
  await page.getByRole('button', { name: 'Apply to bills' }).click();
  const apply = page.getByRole('dialog', { name: 'Apply credit to bills' });
  await apply.getByLabel(`Amount to apply to ${bill.number}`).fill('5000');
  await apply.getByRole('button', { name: 'Apply credit' }).click();
  await expect(toast(page, 'Credit applied')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Credit applications' })).toContainText(bill.number);
  await expect(statusBadge(page)).toHaveText('Closed');
  await expect(page.getByRole('button', { name: 'Apply to bills' })).toHaveCount(0);

  // The bill's balance went down by the credit applied (part-settled, as with a payment)
  await page.goto(bill.url);
  await expect(statusBadge(page)).toHaveText('Partially paid');
  await expect(docAmount(page, 'Credits applied')).toContainText('5,000.00');
  await expect(docAmount(page, 'Payments made')).toHaveCount(0);
  await expect(docAmount(page, 'Balance due')).toContainText('10,000.00');
  expect(errors).toEqual([]);
});

test('a vendor credit started from a bill names that bill under "Against bill"', async ({ page }) => {
  const s = stamp();
  const name = `E2E Against Vendor ${s}`;
  await createVendor(page, name);
  const bill = await approvedBill(page, name, `E2E-AGB-${s}`, { description: 'Packing material', quantity: '1', rate: '1500' });
  await moreAction(page, 'Create vendor credit');
  await page.waitForURL(/\/purchases\/vendor-credits\/new\?/);
  await expect(page.getByRole('combobox', { name: /^Vendor/ })).toHaveText(name);
  // The bill is preset: the field should say which one, not a placeholder word.
  await expect(page.getByRole('combobox', { name: /^Against bill/ })).toHaveText(bill.number);
});

test.describe('a viewer', () => {
  test.use({ storageState: authFile('viewer', '9001') });

  test('sees bills and purchase orders but is offered no New, Edit, Approve, Payment, Void or Delete action', async ({ page, browser }) => {
    const errors = trackErrors(page);
    const admin = await browser.newContext({ storageState: authFile('admin', '9001') });
    const ap = await admin.newPage();
    const s = stamp();
    const name = `E2E Viewer Vendor ${s}`;
    await createVendor(ap, name);
    const bill = await approvedBill(ap, name, `E2E-VWB-${s}`, { description: 'Stationery', quantity: '10', rate: '45' });
    await startDoc(ap, '/purchases/orders', name);
    await fillLine(ap, 1, { description: 'Toner', quantity: '3', rate: '2200' });
    await ap.getByRole('button', { name: 'Save as draft' }).click();
    const po = await savedDoc(ap, '/purchases/orders');
    await admin.close();

    await page.goto('/purchases/bills');
    await expect(heading(page)).toHaveText('Bills');
    await settle(page);
    await expect(page.getByRole('link', { name: 'New bill' })).toHaveCount(0);

    await page.goto(bill.url);
    await expect(statusBadge(page)).toHaveText('Open');
    await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
    for (const name of ['Record payment', 'Void', 'More actions', 'Approve']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);

    await page.goto(po.url);
    await expect(statusBadge(page)).toHaveText('Draft');
    for (const name of ['Issue', 'Delete', 'More actions']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);

    await page.goto('/purchases/payments/new');
    await expect(page.getByText('You do not have access to this')).toBeVisible();
    expect(errors).toEqual([]);
  });
});
