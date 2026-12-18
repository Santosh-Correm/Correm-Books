import { expect, test, type Page } from '@playwright/test';
import { authFile, field, pickFromCombobox, settle, trackErrors } from './support';
import { createCustomer, docAmount, fillLine, fulfilmentCells, heading, moreAction, moreActionLabels, pickFirstAccount, savedDoc, stamp, statusBadge, summaryFact, toast } from './trade-support';

test.use({ storageState: authFile('admin', '9001') });

/** Opens a new sales document, picks the customer and waits for their place of supply (29) to be filled. */
async function startDoc(page: Page, base: string, customer: string) {
  await page.goto(`${base}/new`);
  await settle(page);
  await pickFromCombobox(page, /^Customer/, customer);
  await expect(field(page, 'Place of supply')).toHaveValue('29');
}

/** An approved invoice of one line for the customer; returns its URL and number. */
async function approvedInvoice(page: Page, customer: string, line: { description: string; quantity: string; rate: string }) {
  await startDoc(page, '/sales/invoices', customer);
  await fillLine(page, 1, line);
  await page.getByRole('button', { name: 'Save and approve' }).click();
  const inv = await savedDoc(page, '/sales/invoices');
  await expect(statusBadge(page)).toHaveText('Approved');
  return inv;
}

/** A value in a payment's description list (Amount, Applied, Unused (advance) …). */
const paymentValue = (page: Page, label: string) =>
  page.getByRole('main').locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`) }) }).locator('dd');

test('estimate: sent, accepted and converted into a draft invoice that carries its lines', async ({ page }) => {
  const errors = trackErrors(page);
  const name = `E2E Estimate Customer ${stamp()}`;
  await createCustomer(page, name);

  await startDoc(page, '/sales/estimates', name);
  await fillLine(page, 1, { description: 'Website redesign', quantity: '2', rate: '15000' });
  await fillLine(page, 2, { description: 'Hosting (annual)', quantity: '1', rate: '4999.50' });
  await expect(page.getByLabel('Totals preview')).toContainText('34,999.50');
  await page.getByRole('button', { name: 'Save and mark as sent' }).click();
  const est = await savedDoc(page, '/sales/estimates');
  await expect(statusBadge(page)).toHaveText('Sent');
  await expect(docAmount(page, 'Total')).toContainText('34,999.50');

  await page.getByRole('button', { name: 'Mark as accepted' }).click();
  await expect(statusBadge(page)).toHaveText('Accepted');
  await expect(summaryFact(page, 'Accepted')).toHaveText(/\d{4}/);

  await page.getByRole('button', { name: 'Convert to invoice' }).click();
  const dialog = page.getByRole('dialog', { name: 'Convert to an invoice?' });
  await expect(dialog.getByLabel(/^Invoice date/)).not.toHaveValue('');
  await dialog.getByRole('button', { name: 'Convert' }).click();

  // The draft invoice carries the estimate's customer, lines and prices
  const inv = await savedDoc(page, '/sales/invoices');
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(page.getByRole('main').getByRole('link', { name })).toHaveCount(2); // header and "Bill to"
  const rows = page.getByRole('table', { name: 'Line items' }).getByRole('row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText('Website redesign');
  await expect(rows.nth(1)).toContainText('15,000.00');
  await expect(rows.nth(1)).toContainText('30,000.00');
  await expect(rows.nth(2)).toContainText('Hosting (annual)');
  await expect(rows.nth(2)).toContainText('4,999.50');
  await expect(docAmount(page, 'Total')).toContainText('34,999.50');
  await expect(page.getByRole('main').locator('aside')).toContainText('From estimate');

  // The estimate is converted and links to the invoice
  await page.goto(est.url);
  await expect(statusBadge(page)).toHaveText('Converted');
  await expect(page.getByRole('main').locator('aside').getByRole('link', { name: inv.number })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Convert to invoice' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('estimate: a sent estimate can be declined and is then no longer converted', async ({ page }) => {
  const errors = trackErrors(page);
  const name = `E2E Declining Customer ${stamp()}`;
  await createCustomer(page, name);
  await startDoc(page, '/sales/estimates', name);
  await fillLine(page, 1, { description: 'Office fit-out', quantity: '1', rate: '250000' });
  await page.getByRole('button', { name: 'Save and mark as sent' }).click();
  await savedDoc(page, '/sales/estimates');
  await expect(statusBadge(page)).toHaveText('Sent');

  await moreAction(page, 'Mark as declined');
  await expect(statusBadge(page)).toHaveText('Declined');
  await expect(toast(page, 'Estimate declined')).toBeVisible();
  await expect(summaryFact(page, 'Declined')).toHaveText(/\d{4}/);
  await expect(page.getByRole('button', { name: 'Convert to invoice' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark as accepted' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('sales order: confirmed, invoiced in part, closed, reopened, then invoiced in full (it closes itself)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const name = `E2E Order Customer ${stamp()}`;
  await createCustomer(page, name);

  await startDoc(page, '/sales/orders', name);
  await fillLine(page, 1, { description: 'Desk lamps', quantity: '10', rate: '1200' });
  await page.getByRole('button', { name: 'Save and confirm' }).click();
  const order = await savedDoc(page, '/sales/orders');
  await expect(statusBadge(page)).toHaveText('Confirmed');
  await expect(summaryFact(page, 'Invoicing')).toHaveText('Not invoiced');

  // A draft invoice for everything not yet invoiced …
  await page.getByRole('button', { name: 'Create invoice' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create an invoice for this order?' });
  await dialog.getByRole('button', { name: 'Create invoice' }).click();
  await savedDoc(page, '/sales/invoices');
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(page.getByRole('table', { name: 'Line items' }).getByRole('row').nth(1)).toContainText('Desk lamps');
  await expect(docAmount(page, 'Total')).toContainText('12,000.00');

  // … cut down to the 4 lamps delivered so far, and approved
  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Line 1 quantity')).toHaveValue('10');
  await page.getByLabel('Line 1 quantity').fill('4');
  await page.getByRole('button', { name: 'Save and approve' }).click();
  await savedDoc(page, '/sales/invoices');
  await expect(statusBadge(page)).toHaveText('Approved');
  await expect(docAmount(page, 'Total')).toContainText('4,800.00');

  // The order shows what is invoiced and what remains
  await page.goto(order.url);
  await expect(statusBadge(page)).toHaveText('Confirmed');
  await expect(summaryFact(page, 'Invoicing')).toHaveText('Partly invoiced');
  await page.getByRole('tab', { name: 'Payments and links' }).click();
  await expect(fulfilmentCells(page)).toHaveText(['1', 'Desk lamps', '10', '4', '4', '6']);

  // Closed by hand, then reopened
  await moreAction(page, 'Close order');
  await expect(statusBadge(page)).toHaveText('Closed');
  await expect(page.getByRole('button', { name: 'Create invoice' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Sales order' }).click();
  await expect(summaryFact(page, 'Closed')).toHaveText(/^\d{1,2} \w{3} \d{4}, \d{1,2}:\d{2} [AP]M$/);
  await moreAction(page, 'Reopen');
  await expect(statusBadge(page)).toHaveText('Confirmed');

  // Invoice the rest: the new draft takes the remaining 6
  await page.getByRole('button', { name: 'Create invoice' }).click();
  await page.getByRole('dialog', { name: 'Create an invoice for this order?' }).getByRole('button', { name: 'Create invoice' }).click();
  await savedDoc(page, '/sales/invoices');
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(page.getByRole('table', { name: 'Line items' }).getByRole('row').nth(1)).toContainText('Desk lamps');
  await expect(docAmount(page, 'Total')).toContainText('7,200.00');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(statusBadge(page)).toHaveText('Approved');

  // Fully invoiced: the order closed itself and offers nothing more
  await page.goto(order.url);
  await expect(statusBadge(page)).toHaveText('Closed');
  await expect(summaryFact(page, 'Invoicing')).toHaveText('Invoiced');
  await expect(summaryFact(page, 'Closed')).toHaveText(/^\d{1,2} \w{3} \d{4}, \d{1,2}:\d{2} [AP]M \(fully invoiced\)$/);
  await page.getByRole('tab', { name: 'Payments and links' }).click();
  await expect(fulfilmentCells(page)).toHaveText(['1', 'Desk lamps', '10', '10', '10', '0']);
  await expect(page.getByRole('button', { name: 'Create invoice' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Sales order' }).click();
  await expect(page.getByRole('main').locator('aside').getByRole('link', { name: /^INV-/ })).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('sales order: a confirmed order without invoices is voided only with a reason', async ({ page }) => {
  const errors = trackErrors(page);
  const name = `E2E Void Order Customer ${stamp()}`;
  await createCustomer(page, name);
  await startDoc(page, '/sales/orders', name);
  await fillLine(page, 1, { description: 'Printer cartridges', quantity: '12', rate: '850' });
  await page.getByRole('button', { name: 'Save and confirm' }).click();
  await savedDoc(page, '/sales/orders');
  await expect(statusBadge(page)).toHaveText('Confirmed');

  await moreAction(page, 'Void');
  const dialog = page.getByRole('dialog', { name: 'Void this sales order?' });
  await expect(dialog.getByRole('button', { name: 'Void order' })).toBeDisabled();
  await dialog.getByLabel(/^Reason/).fill('E2E: customer cancelled the order');
  await dialog.getByRole('button', { name: 'Void order' }).click();
  await expect(statusBadge(page)).toHaveText('Void');
  await expect(summaryFact(page, 'Void reason')).toHaveText('E2E: customer cancelled the order');
  await expect(page.getByRole('button', { name: 'Create invoice' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('invoice: a draft is saved, edited and deleted', async ({ page }) => {
  const errors = trackErrors(page);
  const name = `E2E Draft Customer ${stamp()}`;
  await createCustomer(page, name);
  await startDoc(page, '/sales/invoices', name);
  await fillLine(page, 1, { description: 'Consulting hours', quantity: '5', rate: '2000' });
  await page.getByRole('button', { name: 'Save as draft' }).click();
  const inv = await savedDoc(page, '/sales/invoices');
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(docAmount(page, 'Total')).toContainText('10,000.00');
  // A draft is not posted: no journal, no balance due
  await expect(page.getByRole('tab', { name: 'Journal' })).toHaveCount(0);
  await expect(docAmount(page, 'Balance due')).toHaveCount(0);

  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(heading(page)).toHaveText(`Edit ${inv.number}`);
  await expect(page.getByLabel('Line 1 rate')).toHaveValue('2000');
  await page.getByLabel('Line 1 rate').fill('2500');
  await expect(page.getByLabel('Totals preview')).toContainText('12,500.00');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await savedDoc(page, '/sales/invoices');
  expect(page.url()).toBe(inv.url);
  await expect(docAmount(page, 'Total')).toContainText('12,500.00');

  await moreAction(page, 'Delete');
  await page.getByRole('dialog', { name: 'Delete this draft invoice?' }).getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL(/\/sales\/invoices$/);
  await expect(toast(page, 'Draft invoice deleted')).toBeVisible();
  await page.goto(inv.url);
  await expect(page.getByRole('alert').filter({ hasText: 'Not found' })).toBeVisible();
  // The 404 for the deleted draft is the expected answer here.
  expect(errors.filter((e) => !/status of 404/.test(e))).toEqual([]);
});

test('invoice: approved, marked as sent, then voided with a required reason', async ({ page }) => {
  const errors = trackErrors(page);
  const name = `E2E Void Invoice Customer ${stamp()}`;
  await createCustomer(page, name);
  await startDoc(page, '/sales/invoices', name);
  await fillLine(page, 1, { description: 'Annual maintenance', quantity: '1', rate: '18000' });
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await savedDoc(page, '/sales/invoices');
  await expect(statusBadge(page)).toHaveText('Draft');

  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(statusBadge(page)).toHaveText('Approved');
  await expect(toast(page, 'Invoice approved and posted to the ledger')).toBeVisible();
  await expect(docAmount(page, 'Balance due')).toContainText('18,000.00');
  await expect(page.getByRole('tab', { name: 'Journal' })).toBeVisible();

  await moreAction(page, 'Mark as sent');
  await expect(statusBadge(page)).toHaveText('Sent');
  await expect(summaryFact(page, 'Sent')).toHaveText(/\d{4}/);

  await moreAction(page, 'Void');
  const dialog = page.getByRole('dialog', { name: 'Void this invoice?' });
  await expect(dialog.getByRole('button', { name: 'Void invoice' })).toBeDisabled();
  await dialog.getByLabel(/^Reason/).fill('   ');
  await expect(dialog.getByRole('button', { name: 'Void invoice' })).toBeDisabled();
  await dialog.getByLabel(/^Reason/).fill('E2E: raised against the wrong customer');
  await dialog.getByRole('button', { name: 'Void invoice' }).click();
  await expect(statusBadge(page)).toHaveText('Void');
  await expect(summaryFact(page, 'Void reason')).toHaveText('E2E: raised against the wrong customer');
  await expect(docAmount(page, 'Balance due')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Record payment' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('invoice: the print view shows the document and hides the app controls', async ({ page }) => {
  const errors = trackErrors(page);
  const name = `E2E Print Customer ${stamp()}`;
  await createCustomer(page, name);
  const inv = await approvedInvoice(page, name, { description: 'Bookkeeping retainer', quantity: '1', rate: '7500' });
  await page.evaluate(() => {
    const w = window as unknown as { printed: number; print: () => void };
    w.printed = 0;
    w.print = () => { w.printed += 1; };
  });
  await page.getByRole('button', { name: 'Print' }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);

  await page.emulateMedia({ media: 'print' });
  const article = page.getByRole('article', { name: `TAX INVOICE ${inv.number}` });
  await expect(article).toBeVisible();
  await expect(article).toContainText('Bookkeeping retainer');
  await expect(article).toContainText('7,500.00');
  await expect(page.getByRole('tablist', { name: 'Invoice sections' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Record payment' })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(page.getByRole('tablist', { name: 'Invoice sections' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('credit note: approved, applied to an open invoice (its balance drops), remainder refunded', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  const name = `E2E Credit Customer ${stamp()}`;
  await createCustomer(page, name);
  const inv = await approvedInvoice(page, name, { description: 'Laptops', quantity: '5', rate: '2000' });
  await expect(docAmount(page, 'Balance due')).toContainText('10,000.00');

  // From the invoice: a credit note for the same customer, against that invoice
  await moreAction(page, 'Create credit note');
  await page.waitForURL(/\/sales\/credit-notes\/new\?/);
  await expect(page.getByRole('combobox', { name: /^Customer/ })).toHaveText(name);
  await expect(field(page, 'Place of supply')).toHaveValue('29');
  await field(page, 'Reason').fill('E2E: 3 laptops returned');
  await fillLine(page, 1, { description: 'Returned laptops', quantity: '3', rate: '1000' });
  await page.getByRole('button', { name: 'Save and approve' }).click();
  const cn = await savedDoc(page, '/sales/credit-notes');
  await expect(statusBadge(page)).toHaveText('Open');
  await expect(docAmount(page, 'Credit remaining')).toContainText('3,000.00');
  await expect(page.getByRole('main').locator('aside').getByRole('link', { name: inv.number })).toBeVisible();

  // Apply 2,000 to the invoice
  await page.getByRole('tab', { name: 'Payments and links' }).click();
  await page.getByRole('button', { name: 'Apply to invoices' }).click();
  const apply = page.getByRole('dialog', { name: 'Apply credit to invoices' });
  await apply.getByLabel(`Amount to apply to ${inv.number}`).fill('2000');
  await apply.getByRole('button', { name: 'Apply credit' }).click();
  await expect(toast(page, 'Credit applied')).toBeVisible();
  await expect(apply).toBeHidden();
  await expect(page.getByRole('table', { name: 'Credit applications' })).toContainText(inv.number);
  await expect(page.getByRole('table', { name: 'Credit applications' })).toContainText('2,000.00');
  await expect(page.getByRole('tabpanel')).toContainText(/Remaining credit\s*₹?1,000\.00/);

  // Refund the remaining 1,000
  await page.getByRole('button', { name: 'Record refund' }).click();
  const refund = page.getByRole('dialog', { name: 'Record a refund' });
  await expect(refund.getByLabel(/^Amount/)).toHaveValue('1000.00');
  await pickFirstAccount(page, /^Paid from/);
  await refund.getByRole('button', { name: 'Record refund' }).click();
  await expect(toast(page, 'Refund recorded')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Refunds' })).toContainText('1,000.00');
  await expect(statusBadge(page)).toHaveText('Closed');
  await page.getByRole('tab', { name: 'Credit note' }).click();
  await expect(docAmount(page, 'Applied to invoices')).toContainText('2,000.00');
  await expect(docAmount(page, 'Refunded')).toContainText('1,000.00');
  await expect(docAmount(page, 'Credit remaining')).toContainText('0.00');

  // The invoice's balance went down by the credit applied (part-settled, as with a payment)
  await page.goto(inv.url);
  await expect(statusBadge(page)).toHaveText('Partially paid');
  await expect(docAmount(page, 'Credits applied')).toContainText('2,000.00');
  await expect(docAmount(page, 'Payments received')).toHaveCount(0);
  await expect(docAmount(page, 'Balance due')).toContainText('8,000.00');
  expect(page.url()).not.toBe(cn.url);
  expect(errors).toEqual([]);
});

test('customer payment: recorded as an advance, applied later from the payment page, then voided', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  const name = `E2E Advance Customer ${stamp()}`;
  const customerId = await createCustomer(page, name);
  const inv = await approvedInvoice(page, name, { description: 'Training workshop', quantity: '1', rate: '8000' });

  // An advance: nothing applied to the open invoice
  await page.goto(`/sales/payments/new?customerId=${customerId}`);
  await expect(page.getByRole('combobox', { name: /^Customer/ })).toHaveText(name);
  await expect(page.getByLabel(`Amount to apply to ${inv.number}`)).toHaveValue('');
  await field(page, 'Amount (₹)').fill('5000');
  await field(page, 'Reference').fill(`E2E-UTR-${stamp()}`);
  await page.getByRole('button', { name: 'Record payment' }).click();
  const pay = await savedDoc(page, '/sales/payments');
  await expect(statusBadge(page)).toHaveText('Recorded');
  await expect(paymentValue(page, 'Applied')).toContainText('0.00');
  await expect(paymentValue(page, 'Unused (advance)')).toContainText('5,000.00');
  await expect(page.getByText('Not applied', { exact: true })).toBeVisible();

  await page.goto(inv.url);
  await expect(statusBadge(page)).toHaveText('Approved');
  await expect(docAmount(page, 'Balance due')).toContainText('8,000.00');

  // Applied later from the payment page
  await page.goto(pay.url);
  await page.getByRole('button', { name: 'Apply to invoices' }).click();
  const apply = page.getByRole('dialog', { name: 'Apply to invoices' });
  await apply.getByLabel(`Amount to apply to ${inv.number}`).fill('5000');
  await apply.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(toast(page, 'Payment applied')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Allocations' })).toContainText(inv.number);
  await expect(paymentValue(page, 'Unused (advance)')).toContainText('0.00');
  await expect(page.getByRole('button', { name: 'Apply to invoices' })).toHaveCount(0);

  await page.goto(inv.url);
  await expect(statusBadge(page)).toHaveText('Partially paid');
  await expect(docAmount(page, 'Payments received')).toContainText('5,000.00');
  await expect(docAmount(page, 'Balance due')).toContainText('3,000.00');

  // Voiding the payment makes the invoice due again
  await page.goto(pay.url);
  await page.getByRole('button', { name: 'Void', exact: true }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Void this payment?' });
  await expect(confirm.getByRole('button', { name: 'Void payment' })).toBeDisabled();
  await confirm.getByLabel(/^Reason/).fill('E2E: cheque bounced');
  await confirm.getByRole('button', { name: 'Void payment' }).click();
  await expect(page.getByText('This payment is void')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Void');

  await page.goto(inv.url);
  await expect(statusBadge(page)).toHaveText('Approved');
  await expect(docAmount(page, 'Balance due')).toContainText('8,000.00');
  await expect(docAmount(page, 'Payments received')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a credit note started from an invoice names that invoice under "Against invoice"', async ({ page }) => {
  const name = `E2E Against Customer ${stamp()}`;
  await createCustomer(page, name);
  const inv = await approvedInvoice(page, name, { description: 'Monitors', quantity: '2', rate: '9000' });
  await moreAction(page, 'Create credit note');
  await page.waitForURL(/\/sales\/credit-notes\/new\?/);
  await expect(page.getByRole('combobox', { name: /^Customer/ })).toHaveText(name);
  // The invoice is preset: the field should say which one, not a placeholder word.
  await expect(page.getByRole('combobox', { name: /^Against invoice/ })).toHaveText(inv.number);
});

test.describe('a viewer', () => {
  test.use({ storageState: authFile('viewer', '9001') });

  test('sees invoices but is offered no New, Edit, Approve, Payment, Void or Delete action', async ({ page, browser }) => {
    const errors = trackErrors(page);
    // The documents are made by an administrator in a separate browser context.
    const admin = await browser.newContext({ storageState: authFile('admin', '9001') });
    const ap = await admin.newPage();
    const name = `E2E Viewer Customer ${stamp()}`;
    await createCustomer(ap, name);
    await startDoc(ap, '/sales/invoices', name);
    await fillLine(ap, 1, { description: 'Audit support', quantity: '1', rate: '5000' });
    await ap.getByRole('button', { name: 'Save as draft' }).click();
    const draft = await savedDoc(ap, '/sales/invoices');
    const approved = await approvedInvoice(ap, name, { description: 'Audit fee', quantity: '1', rate: '9000' });
    await admin.close();

    await page.goto('/sales/invoices');
    await expect(heading(page)).toHaveText('Invoices');
    await settle(page);
    await expect(page.getByRole('link', { name: 'New invoice' })).toHaveCount(0);

    await page.goto(draft.url);
    await expect(statusBadge(page)).toHaveText('Draft');
    await expect(heading(page)).toHaveText(draft.number);
    await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
    for (const name of ['Approve', 'More actions', 'Delete']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);

    await page.goto(approved.url);
    await expect(statusBadge(page)).toHaveText('Approved');
    for (const name of ['Record payment', 'Void', 'More actions']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Journal' })).toBeVisible();

    // Going straight to the form is refused as well
    await page.goto(`${draft.url}/edit`);
    await expect(page.getByText('You do not have access to this')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test('the More menu of an approved invoice offers exactly its next steps', async ({ page }) => {
  const name = `E2E Menu Customer ${stamp()}`;
  await createCustomer(page, name);
  await approvedInvoice(page, name, { description: 'Setup fee', quantity: '1', rate: '1000' });
  await expect(page.getByRole('button', { name: 'Record payment' })).toBeVisible();
  expect(await moreActionLabels(page)).toEqual(['Mark as sent', 'Create credit note', 'Void']);
});
