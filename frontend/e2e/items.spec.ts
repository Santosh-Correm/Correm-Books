import { expect, test, type Page } from '@playwright/test';
import { authFile, field, settle, trackErrors } from './support';

/** Items (goods and services) end to end against the real backend, test organisation 9001. */
test.use({ storageState: authFile('admin', '9001') });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const uid = () => String(Date.now() % 1_000_000);
/** A term of a <dl> description list, with its value. */
const detail = (page: Page, term: string) => page.locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${esc(term)}$`) }) }).locator('dd');

/** Picks an option in a server-searched combobox found by its accessible name. */
async function pick(page: Page, combobox: string, search: string, option: RegExp) {
  await page.getByRole('combobox', { name: combobox, exact: true }).click();
  await page.getByPlaceholder('Type to search…').fill(search);
  await page.getByRole('listbox').getByRole('option', { name: option }).first().click();
}

interface ItemInput {
  type: 'Goods' | 'Service';
  name: string;
  sku: string;
  unit: string;
  code: string;
  description: string;
  sellingPrice: string;
  salesAccount: [search: string, option: RegExp];
  purchasePrice: string;
  purchaseAccount: [search: string, option: RegExp];
  reorderLevel?: string;
}

async function createItem(page: Page, i: ItemInput) {
  await page.goto('/inventory/items/new');
  await expect(page.getByRole('heading', { level: 1, name: 'New item' })).toBeVisible();
  await page.getByRole('radio', { name: i.type }).check();
  await field(page, 'Name').fill(i.name);
  await field(page, 'SKU').fill(i.sku);
  await field(page, 'Unit').fill(i.unit);
  await field(page, i.type === 'Service' ? 'SAC code' : 'HSN code').fill(i.code);
  await field(page, 'Description').fill(i.description);
  await field(page, 'Selling price (₹)').fill(i.sellingPrice);
  await pick(page, 'Sales account', ...i.salesAccount);
  await field(page, 'Purchase price (₹)').fill(i.purchasePrice);
  await pick(page, 'Purchase account', ...i.purchaseAccount);
  if (i.reorderLevel) {
    // The reorder level belongs to stock tracking, which goods turn on with this box.
    await page.getByRole('checkbox', { name: 'Track inventory for this item' }).check();
    await field(page, 'Reorder level').fill(i.reorderLevel);
  }
  await page.getByRole('button', { name: 'Save item' }).click();
  await page.waitForURL(/\/inventory\/items\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Item created')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: i.name })).toBeVisible();
  return page.url();
}

async function searchItems(page: Page, text: string) {
  await page.goto('/inventory/items');
  await page.getByRole('searchbox', { name: 'Search items' }).fill(text);
  await expect(page).toHaveURL(/search=/);
  await settle(page);
}

test('a service item and a goods item are created with accounts and prices, edited, deactivated and activated', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const n = uid();
  const service: ItemInput = {
    type: 'Service', name: `E2E Service ${n}`, sku: `E2E-SVC-${n}`, unit: 'hrs', code: '998314', description: `E2E implementation services ${n}`,
    sellingPrice: '1500', salesAccount: ['Service Income', /Service Income/], purchasePrice: '900.5', purchaseAccount: ['Professional', /Professional Fees/],
  };
  const goods: ItemInput = {
    type: 'Goods', name: `E2E Goods ${n}`, sku: `E2E-GDS-${n}`, unit: 'pcs', code: '8471', description: `E2E laptop ${n}`,
    sellingPrice: '45000', salesAccount: ['Sales', /^4000 · Sales/], purchasePrice: '38000.25', purchaseAccount: ['Cost of Goods', /Cost of Goods Sold/], reorderLevel: '10',
  };

  // The form refuses a SAC that does not start with 99, and an item that is neither sold nor bought.
  await page.goto('/inventory/items/new');
  await page.getByRole('radio', { name: 'Service' }).check();
  await expect(field(page, 'SAC code')).toBeVisible();
  await field(page, 'Name').fill(`E2E Invalid ${n}`);
  await field(page, 'SAC code').fill('8471');
  await page.getByRole('checkbox', { name: 'Sales information' }).uncheck();
  await page.getByRole('checkbox', { name: 'Purchase information' }).uncheck();
  await page.getByRole('button', { name: 'Save item' }).click();
  await expect(page.getByText('Some details need attention. They are marked below.')).toBeVisible();
  await expect(page.getByText('A SAC code starts with 99')).toBeVisible();
  await expect(page.getByText('An item must be sellable, purchasable or both')).toBeVisible();
  await expect(page).toHaveURL(/\/inventory\/items\/new$/);

  // Service item
  const serviceUrl = await createItem(page, service);
  await expect(page.getByRole('main').getByText('Service', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(`SKU ${service.sku}`)).toBeVisible();
  await expect(detail(page, 'Type')).toHaveText('Service');
  await expect(detail(page, 'SKU')).toHaveText(service.sku);
  await expect(detail(page, 'Unit')).toHaveText('hrs');
  await expect(detail(page, 'SAC code')).toHaveText('998314');
  await expect(detail(page, 'GST rate')).toHaveText('No GST');
  await expect(detail(page, 'Description')).toHaveText(service.description);
  await expect(detail(page, 'Selling price')).toHaveText('₹1,500.00');
  await expect(detail(page, 'Sales account')).toHaveText('4100 · Service Income');
  await expect(detail(page, 'Purchase price')).toHaveText('₹900.50');
  await expect(detail(page, 'Purchase account')).toHaveText('6090 · Professional Fees');

  // Goods item
  const goodsUrl = await createItem(page, goods);
  await expect(detail(page, 'Type')).toHaveText('Goods');
  await expect(detail(page, 'HSN code')).toHaveText('8471');
  await expect(detail(page, 'Selling price')).toHaveText('₹45,000.00');
  await expect(detail(page, 'Sales account')).toHaveText('4000 · Sales');
  await expect(detail(page, 'Purchase price')).toHaveText('₹38,000.25');
  await expect(detail(page, 'Purchase account')).toHaveText('5000 · Cost of Goods Sold');
  await expect(detail(page, 'Reorder level')).toHaveText('10 pcs');

  // Both are in the list with their prices
  await searchItems(page, n);
  await expect(page.getByRole('row', { name: new RegExp(esc(service.name)) })).toContainText('1,500.00');
  await expect(page.getByRole('row', { name: new RegExp(esc(service.name)) })).toContainText('Service');
  await expect(page.getByRole('row', { name: new RegExp(esc(goods.name)) })).toContainText('45,000.00');
  await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption('goods');
  await expect(page.getByRole('row', { name: new RegExp(esc(goods.name)) })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(esc(service.name)) })).toHaveCount(0);

  // Edit the service item: the form opens with the saved values and the accounts named
  await page.goto(serviceUrl);
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: `Edit ${service.name}` })).toBeVisible();
  await expect(field(page, 'Selling price (₹)')).toHaveValue('1500');
  await expect(page.getByRole('combobox', { name: 'Sales account', exact: true })).toContainText('4100 · Service Income');
  await expect(page.getByRole('radio', { name: 'Service' })).toBeChecked();
  await field(page, 'Selling price (₹)').fill('1750.75');
  await field(page, 'Name').fill(`${service.name} v2`);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForURL(serviceUrl);
  await expect(page.getByText('Item updated')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: `${service.name} v2` })).toBeVisible();
  await expect(detail(page, 'Selling price')).toHaveText('₹1,750.75');
  await expect(detail(page, 'Sales account')).toHaveText('4100 · Service Income');
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByRole('tabpanel')).toContainText(/Updated/);

  // Deactivate the goods item: it leaves the active list and shows under Inactive
  await page.goto(goodsUrl);
  await page.getByRole('button', { name: 'More item actions' }).click();
  await page.getByRole('menuitem', { name: 'Mark as inactive' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Mark inactive' }).click();
  await expect(page.getByText('Item marked inactive')).toBeVisible();
  await expect(page.getByRole('main').getByText('Inactive', { exact: true }).first()).toBeVisible();
  await searchItems(page, goods.sku);
  await expect(page.getByText('No items match')).toBeVisible();
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('inactive');
  await expect(page.getByRole('row', { name: new RegExp(esc(goods.name)) })).toContainText('Inactive');

  // Activate again
  await page.goto(goodsUrl);
  await page.getByRole('button', { name: 'More item actions' }).click();
  await page.getByRole('menuitem', { name: 'Mark as active' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Mark active' }).click();
  await expect(page.getByText('Item marked active')).toBeVisible();
  await searchItems(page, goods.sku);
  await expect(page.getByRole('row', { name: new RegExp(esc(goods.name)) })).toContainText('Active');
  expect(errors).toEqual([]);
});

test('an unused item is deleted; an item picked on an invoice fills the line and then cannot be deleted', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const n = uid();

  // Unused → deleted
  const unused = `E2E Unused Item ${n}`;
  await page.goto('/inventory/items/new');
  await page.getByRole('radio', { name: 'Service' }).check();
  await field(page, 'Name').fill(unused);
  await field(page, 'Selling price (₹)').fill('10');
  await page.getByRole('button', { name: 'Save item' }).click();
  await page.waitForURL(/\/inventory\/items\/[0-9a-f-]{36}$/);
  const unusedUrl = page.url();
  // Defaults are named when no account is chosen.
  await page.getByRole('button', { name: 'More item actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByRole('alertdialog')).toContainText(`Delete ${unused}?`);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL(/\/inventory\/items$/);
  await expect(page.getByText('Item deleted')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search items' }).fill(unused);
  await expect(page.getByText('No items match')).toBeVisible();
  await page.goto(unusedUrl);
  await expect(page.getByText('Not found', { exact: true })).toBeVisible();

  // An item and a customer of our own
  const itemName = `E2E Picker Item ${n}`;
  const itemUrl = await createItem(page, {
    type: 'Service', name: itemName, sku: `E2E-PCK-${n}`, unit: 'hrs', code: '998313', description: `E2E picker description ${n}`,
    sellingPrice: '2499.5', salesAccount: ['Service Income', /Service Income/], purchasePrice: '1000', purchaseAccount: ['General', /General Expenses/],
  });
  const customer = `E2E Picker Customer ${n}`;
  await page.goto('/customers/new');
  await field(page, 'Display name').fill(customer);
  await field(page, 'GST treatment').selectOption('consumer');
  await field(page, 'Place of supply').selectOption('29');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  const customerId = page.url().split('/').pop() ?? '';

  // Picking the item on an invoice line fills description, HSN/SAC, unit and rate
  await page.goto(`/sales/invoices/new?customerId=${customerId}`);
  await settle(page);
  await expect(page.getByRole('combobox', { name: /^Customer/ })).toContainText(customer);
  await page.getByRole('combobox', { name: 'Line 1 item' }).click();
  await page.getByPlaceholder('Type to search…').fill(itemName);
  await page.getByRole('listbox').getByRole('option', { name: new RegExp(esc(itemName)) }).click();
  await expect(page.getByRole('combobox', { name: 'Line 1 item' })).toContainText(itemName);
  await expect(page.getByLabel('Line 1 description')).toHaveValue(`E2E picker description ${n}`);
  await expect(page.getByLabel('Line 1 rate')).toHaveValue('2499.5');
  await expect(page.getByLabel('Line 1 HSN or SAC code')).toHaveValue('998313');
  await expect(page.getByLabel('Line 1 unit')).toHaveValue('hrs');
  await page.getByLabel('Line 1 quantity').fill('2');
  await expect(page.getByLabel('Totals preview')).toContainText('4,999.00');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Draft').first()).toBeVisible();
  await expect(page.getByRole('main')).toContainText(`E2E picker description ${n}`);
  await expect(page.getByRole('main')).toContainText('4,999.00');

  // Now used on a document → delete is refused with the backend's reason, kept on the page
  await page.goto(itemUrl);
  await page.getByRole('button', { name: 'More item actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('This item was not deleted')).toBeVisible();
  await expect(page.getByRole('main')).toContainText('This item is used on documents; deactivate it instead.');
  await expect(page).toHaveURL(itemUrl);

  // An inactive item is not offered on new documents
  await page.getByRole('button', { name: 'More item actions' }).click();
  await page.getByRole('menuitem', { name: 'Mark as inactive' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Mark inactive' }).click();
  await expect(page.getByText('Item marked inactive')).toBeVisible();
  await page.goto('/sales/invoices/new');
  await settle(page);
  await page.getByRole('combobox', { name: 'Line 1 item' }).click();
  await page.getByPlaceholder('Type to search…').fill(itemName);
  await expect(page.getByRole('listbox').getByText('No matches.')).toBeVisible();
  // Only the refused DELETE (409) and the deleted item's 404 reach the console.
  expect(errors.filter((e) => !/status of 409/.test(e))).toEqual([]);
});

test.describe('roles', () => {
  test.describe('viewer', () => {
    test.use({ storageState: authFile('viewer', '9001') });

    test('a viewer opens the items list and a record but has no New, Edit or Delete', async ({ page }) => {
      const errors = trackErrors(page);
      await page.goto('/inventory/items');
      await expect(page.getByRole('heading', { level: 1, name: 'Items' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'New item' })).toHaveCount(0);
      const table = page.getByRole('table', { name: 'Items list' });
      await table.getByRole('link').first().click();
      await page.waitForURL(/\/inventory\/items\/[0-9a-f-]{36}$/);
      await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible();
      await expect(page.getByText('Sales information').first()).toBeVisible();
      await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'More item actions' })).toHaveCount(0);
      await page.goto('/inventory/items/new');
      await expect(page.getByText('You do not have access to this')).toBeVisible();
      expect(errors).toEqual([]);
    });
  });

  test.describe('staff', () => {
    test.use({ storageState: authFile('staff', '9001') });

    test('staff may create and edit items, but not delete them', async ({ page }) => {
      const errors = trackErrors(page);
      const n = uid();
      const name = `E2E Staff Item ${n}`;
      await page.goto('/inventory/items');
      await expect(page.getByRole('link', { name: 'New item' })).toBeVisible();
      await page.getByRole('link', { name: 'New item' }).click();
      // Staff cannot view accounting: account pickers are off and the form says so.
      await expect(page.getByText('Some choices are not available to your role')).toBeVisible();
      await page.getByRole('radio', { name: 'Service' }).check();
      await field(page, 'Name').fill(name);
      await field(page, 'Selling price (₹)').fill('120');
      await page.getByRole('button', { name: 'Save item' }).click();
      await page.waitForURL(/\/inventory\/items\/[0-9a-f-]{36}$/);
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      await expect(detail(page, 'Selling price')).toHaveText('₹120.00');

      await page.getByRole('link', { name: 'Edit', exact: true }).click();
      await field(page, 'Selling price (₹)').fill('125');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByText('Item updated')).toBeVisible();
      await expect(detail(page, 'Selling price')).toHaveText('₹125.00');

      await page.getByRole('button', { name: 'More item actions' }).click();
      await expect(page.getByRole('menuitem', { name: 'Mark as inactive' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      const id = page.url().split('/').pop() ?? '';
      const del = await page.request.delete(`/api/v1/items/${id}`, { headers: { 'X-App-Request': '1' } });
      expect(del.status()).toBe(403);
      expect(await del.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
      expect(errors).toEqual([]);
    });
  });
});
