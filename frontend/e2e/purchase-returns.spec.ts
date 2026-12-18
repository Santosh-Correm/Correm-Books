import { expect, test, type Page } from '@playwright/test';
import { authFile, expectAccessible, field, settle, trackErrors } from './support';
import { createVendor, docAmount, moreAction, savedDoc, stamp, statusBadge, summaryFact, toast } from './trade-support';

test.use({ storageState: authFile('admin', '9001') });

/** A mutation through the API, as the app sends it (the CSRF guard needs the header). */
async function apiPost<T>(page: Page, url: string, data: unknown): Promise<T> {
  const res = await page.request.post(url, { data, headers: { 'X-App-Request': '1' } });
  expect(res.ok(), `${url} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}

/** An approved bill made through the API (bills are not under test here); returns its id. */
async function approvedBill(page: Page, vendorId: string, billNumber: string, lines: { description: string; quantity: string; rate: string }[]): Promise<string> {
  const bill = await apiPost<{ id: string; version: number }>(page, '/api/v1/bills', { vendorId, billNumber, lines });
  await apiPost(page, `/api/v1/bills/${bill.id}/approve`, { version: bill.version });
  return bill.id;
}

const qty = (page: Page, n: number) => page.getByLabel(`Line ${String(n)} return quantity`);
const lineCells = (page: Page, billNumber: string, n: number) => page.getByRole('table', { name: `Lines of bill ${billNumber}` }).getByRole('row').nth(n).getByRole('cell');

test('purchase return from a bill: returned line by line, printed, credited through a vendor credit; the bill lists it', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  const s = stamp();
  const name = `E2E Return Vendor ${s}`;
  const billNo = `E2E-PRB-${s}`;
  const vendorId = await createVendor(page, name);
  const billId = await approvedBill(page, vendorId, billNo, [
    { description: 'Steel chairs', quantity: '10', rate: '1500' },
    { description: 'Desk lamps', quantity: '4', rate: '800' },
  ]);

  // The bill offers "Return goods"; the form opens on that bill with what can be returned
  await page.goto(`/purchases/bills/${billId}`);
  await page.getByRole('button', { name: 'Return goods' }).click();
  await page.waitForURL(new RegExp(`/purchases/returns/new\\?billId=${billId}$`));
  await expect(page.getByRole('combobox', { name: /^Vendor/ })).toHaveText(name);
  await expect(page.getByRole('combobox', { name: /^Bill/ })).toHaveText(billNo);
  await expect(lineCells(page, billNo, 1)).toHaveText(['1', /Steel chairs/, '₹1,500.00', '10', '0', '10', '']);
  await expect(lineCells(page, billNo, 2)).toHaveText(['2', /Desk lamps/, '₹800.00', '4', '0', '4', '']);
  await expectAccessible(page, 'new purchase return');

  // Nothing entered, then more than was billed: refused on the form
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByText('Enter the quantity returned on at least one line.')).toBeVisible();
  await qty(page, 1).fill('11');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByText('At most 10', { exact: true })).toBeVisible();
  await expect(qty(page, 1)).toHaveAttribute('aria-invalid', 'true');

  await qty(page, 1).fill('3');
  await qty(page, 2).fill('1');
  await field(page, 'Reason').fill('E2E: damaged in transit');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  const ret = await savedDoc(page, '/purchases/returns');
  expect(ret.number).toMatch(/^PRT-\d+$/);
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(docAmount(page, 'Total')).toContainText('5,300.00');
  await expect(page.getByText('Draft return')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Journal' })).toHaveCount(0);

  // Edit the draft: its own quantities are shown and still returnable
  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(qty(page, 1)).toHaveValue('3');
  await expect(qty(page, 2)).toHaveValue('1');
  await expect(lineCells(page, billNo, 1).nth(5)).toHaveText('10');
  await qty(page, 2).fill('2');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await savedDoc(page, '/purchases/returns');
  await expect(docAmount(page, 'Total')).toContainText('6,100.00');

  // Another return on the same bill sees what this one already takes
  await page.goto(`/purchases/returns/new?billId=${billId}`);
  await expect(lineCells(page, billNo, 1)).toHaveText(['1', /Steel chairs/, '₹1,500.00', '10', '3', '7', '']);
  await expect(lineCells(page, billNo, 2)).toHaveText(['2', /Desk lamps/, '₹800.00', '4', '2', '2', '']);
  await page.goto(ret.url);

  // Goods leave: mark as returned (posts nothing)
  await page.getByRole('button', { name: 'Mark as returned' }).click();
  const mark = page.getByRole('dialog', { name: 'Mark the goods as returned?' });
  await mark.getByRole('button', { name: 'Mark as returned' }).click();
  await expect(toast(page, 'Purchase return marked as returned')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Returned');
  await expect(page.getByRole('main').getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(summaryFact(page, 'Returned')).toHaveText(/\d{4}/);
  await expect(page.getByText('Goods returned · nothing posted yet')).toBeVisible();

  // Print: the "PURCHASE RETURN" document with the bill and the reason, without the app controls
  await page.evaluate(() => {
    const w = window as unknown as { printed: number; print: () => void };
    w.printed = 0;
    w.print = () => { w.printed += 1; };
  });
  await page.getByRole('button', { name: 'Print' }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  const article = page.getByRole('article', { name: `PURCHASE RETURN ${ret.number}` });
  await expect(article).toBeVisible();
  await expect(article).toContainText('PURCHASE RETURN');
  await expect(article).toContainText('Returned to');
  await expect(article.locator('dl').filter({ hasText: 'Bill number' })).toContainText(billNo);
  await expect(article).toContainText('E2E: damaged in transit');
  await expect(article).toContainText('Steel chairs');
  await expect(page.getByRole('tablist', { name: 'Purchase return sections' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Create vendor credit' })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(page.getByRole('tablist', { name: 'Purchase return sections' })).toBeVisible();
  await expectAccessible(page, 'purchase return detail');

  // Claim it: a draft vendor credit against the bill, carrying the returned lines
  await page.getByRole('button', { name: 'Create vendor credit' }).click();
  const credit = page.getByRole('dialog', { name: 'Create a vendor credit for this return?' });
  await credit.getByRole('button', { name: 'Create vendor credit' }).click();
  const vc = await savedDoc(page, '/purchases/vendor-credits');
  await expect(toast(page, `Draft vendor credit ${vc.number} created`)).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(docAmount(page, 'Total')).toContainText('6,100.00');
  await expect(page.getByRole('article')).toContainText(`Purchase return ${ret.number}`);
  await expect(page.getByRole('main').locator('aside').getByRole('link', { name: billNo })).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(statusBadge(page)).toHaveText('Open');

  // The return is credited: no more actions, linked to its vendor credit
  await page.goto(ret.url);
  await expect(statusBadge(page)).toHaveText('Credited');
  await expect(page.getByText(`Vendor credit ${vc.number} was created from this return.`)).toBeVisible();
  await expect(page.getByRole('main').locator('aside').getByRole('link', { name: vc.number })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create vendor credit' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0);

  // The bill lists its returns next to its vendor credits
  await page.goto(`/purchases/bills/${billId}`);
  await page.getByRole('tab', { name: 'Returns and credits' }).click();
  const returns = page.getByRole('table', { name: 'Purchase returns' });
  await expect(returns.getByRole('row').nth(1).getByRole('cell')).toHaveText([ret.number, /\d{4}$/, 'Credited', vc.number, '₹6,100.00']);
  await expect(page.getByRole('table', { name: 'Vendor credits' }).getByRole('row').nth(1)).toContainText(vc.number);
  await expect(page.getByRole('table', { name: 'Vendor credits' }).getByRole('row').nth(1)).toContainText('Open');
  await returns.getByRole('link', { name: ret.number }).click();
  await page.waitForURL(ret.url);
  await expect(statusBadge(page)).toHaveText('Credited');

  // The list finds it among the credited returns, with its bill
  await page.goto(`/purchases/returns?status=credited&search=${ret.number}`);
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: ret.number }) });
  await expect(row).toContainText(billNo);
  await expect(row).toContainText('Credited');
  await expect(row).toContainText('6,100.00');
  await page.goto(`/purchases/returns?status=returned&search=${ret.number}`);
  await expect(page.getByText('No purchase returns match')).toBeVisible();
  expect(errors).toEqual([]);
});

test('purchase return: a draft is deleted, a returned one is voided with a reason, and their quantities come back', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const s = stamp();
  const name = `E2E Void Return Vendor ${s}`;
  const billNo = `E2E-PRV-${s}`;
  const vendorId = await createVendor(page, name);
  const billId = await approvedBill(page, vendorId, billNo, [{ description: 'Packing cartons', quantity: '50', rate: '40' }]);

  // Started from the list: vendor, then the bill
  await page.goto('/purchases/returns');
  await page.getByRole('main').getByRole('link', { name: 'New purchase return' }).first().click();
  await page.waitForURL(/\/purchases\/returns\/new$/);
  await settle(page);
  await expect(page.getByRole('combobox', { name: /^Bill/ })).toBeDisabled();
  await page.getByRole('combobox', { name: /^Vendor/ }).click();
  await page.getByPlaceholder('Type to search…').fill(name);
  await page.getByRole('listbox').getByRole('option').filter({ hasText: name }).first().click();
  await page.getByRole('combobox', { name: /^Bill/ }).click();
  await page.getByRole('listbox').getByRole('option').filter({ hasText: billNo }).first().click();
  await page.getByRole('button', { name: 'Return everything left' }).click();
  await expect(qty(page, 1)).toHaveValue('50');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  const draft = await savedDoc(page, '/purchases/returns');
  await expect(docAmount(page, 'Total')).toContainText('2,000.00');

  // Everything is on that draft: nothing left to return
  await page.goto(`/purchases/returns/new?billId=${billId}`);
  await expect(page.getByText(`Everything on bill ${billNo} is already on purchase returns`)).toBeVisible();
  await expect(qty(page, 1)).toBeDisabled();

  // Delete the draft: its quantity comes back
  await page.goto(draft.url);
  await moreAction(page, 'Delete');
  await page.getByRole('dialog', { name: 'Delete this draft return?' }).getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL(/\/purchases\/returns$/);
  await expect(toast(page, 'Draft purchase return deleted')).toBeVisible();

  // A return marked as returned straight from the form, then voided
  await page.goto(`/purchases/returns/new?billId=${billId}`);
  await expect(lineCells(page, billNo, 1).nth(5)).toHaveText('50');
  await qty(page, 1).fill('20');
  await page.getByRole('button', { name: 'Save and mark as returned' }).click();
  const ret = await savedDoc(page, '/purchases/returns');
  await expect(statusBadge(page)).toHaveText('Returned');
  await expect(toast(page, 'Purchase return saved · marked as returned')).toBeVisible();
  await moreAction(page, 'Void');
  const dialog = page.getByRole('dialog', { name: 'Void this purchase return?' });
  await expect(dialog.getByRole('button', { name: 'Void return' })).toBeDisabled();
  await dialog.getByLabel(/^Reason/).fill('E2E: vendor refused the goods');
  await dialog.getByRole('button', { name: 'Void return' }).click();
  await expect(statusBadge(page)).toHaveText('Void');
  await expect(summaryFact(page, 'Void reason')).toHaveText('E2E: vendor refused the goods');
  await expect(page.getByRole('button', { name: 'Create vendor credit' })).toHaveCount(0);

  await page.goto(`/purchases/returns/new?billId=${billId}`);
  await expect(lineCells(page, billNo, 1)).toHaveText(['1', /Packing cartons/, '₹40.00', '50', '0', '50', '']);
  await page.goto(`/purchases/bills/${billId}`);
  await page.getByRole('tab', { name: 'Returns and credits' }).click();
  await expect(page.getByRole('table', { name: 'Purchase returns' }).getByRole('row').filter({ hasText: ret.number })).toContainText('Void');
  await expect(page.getByText('No vendor credits are recorded against this bill.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('purchase return: a draft bill offers no "Return goods"; viewers see returns without actions', async ({ page, browser }) => {
  const s = stamp();
  const name = `E2E Viewer Return Vendor ${s}`;
  const vendorId = await createVendor(page, name);
  const draft = await apiPost<{ id: string }>(page, '/api/v1/bills', { vendorId, billNumber: `E2E-PRD-${s}`, lines: [{ description: 'Toner', quantity: '2', rate: '900' }] });
  await page.goto(`/purchases/bills/${draft.id}`);
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(page.getByRole('button', { name: 'Return goods' })).toHaveCount(0);
  // Opened by address anyway: the form says why
  await page.goto(`/purchases/returns/new?billId=${draft.id}`);
  await expect(page.getByText(`Bill E2E-PRD-${s} cannot take returns`)).toBeVisible();

  const billId = await approvedBill(page, vendorId, `E2E-PRW-${s}`, [{ description: 'Toner', quantity: '2', rate: '900' }]);
  const lines = await page.request.get(`/api/v1/bills/${billId}/returnable-quantities`);
  const lineId = ((await lines.json()) as { data: { lines: { billLineId: string }[] } }).data.lines[0]?.billLineId ?? '';
  const ret = await apiPost<{ id: string; purchaseReturnNumber: string }>(page, '/api/v1/purchase-returns', { billId, lines: [{ billLineId: lineId, quantity: '1' }] });

  const viewer = await browser.newContext({ storageState: authFile('viewer', '9001') });
  const vp = await viewer.newPage();
  await vp.goto(`/purchases/returns/${ret.id}`);
  await expect(vp.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(ret.purchaseReturnNumber);
  await expect(vp.getByRole('button', { name: 'Mark as returned' })).toHaveCount(0);
  await expect(vp.getByRole('main').getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(vp.getByRole('button', { name: 'More actions' })).toHaveCount(0);
  await vp.goto(`/purchases/bills/${billId}`);
  await expect(vp.getByRole('button', { name: 'Return goods' })).toHaveCount(0);
  await vp.goto('/purchases/returns');
  await expect(vp.getByRole('link', { name: 'New purchase return' })).toHaveCount(0);
  await viewer.close();
});
