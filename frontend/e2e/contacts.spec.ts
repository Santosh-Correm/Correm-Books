import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { authFile, field, settle, trackErrors } from './support';

/**
 * Contacts (customers and vendors) end to end against the real backend, test organisation 9001.
 * Every record gets a unique "E2E … <n>" name, so other specs running at the same time do not matter.
 */
test.use({ storageState: authFile('admin', '9001') });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const uid = () => String(Date.now() % 1_000_000);
/** A control by its label inside a fieldset or other region (labels repeat across the form's tabs). */
const inScope = (scope: Locator, name: string) => scope.getByLabel(new RegExp(`^\\s*${esc(name)}\\s*\\*?\\s*$`));
const group = (page: Page, name: string | RegExp) => page.getByRole('group', { name, exact: typeof name === 'string' });
/** A term of a <dl> description list, with its value. */
const detail = (page: Page, term: string) => page.locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${esc(term)}$`) }) }).locator('dd');

async function newCustomer(page: Page, name: string) {
  await page.goto('/customers/new');
  await field(page, 'Display name').fill(name);
  await field(page, 'GST treatment').selectOption('consumer');
  await field(page, 'Place of supply').selectOption('29');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return page.url();
}

async function searchList(page: Page, base: '/customers' | '/vendors', label: string, name: string) {
  await page.goto(base);
  await page.getByRole('searchbox', { name: label }).fill(name);
  await expect(page).toHaveURL(new RegExp(`search=`));
  await settle(page);
}

test.describe('customers', () => {
  test('a customer with every tab filled is shown on its record, edited, found in the list, deactivated and activated', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    const n = uid();
    const name = `E2E Full Customer ${n}`;

    await page.goto('/customers/new');
    await expect(page.getByRole('heading', { level: 1, name: 'New customer' })).toBeVisible();
    const primary = group(page, 'Primary contact');
    await inScope(primary, 'Salutation').selectOption('Mr.');
    await inScope(primary, 'First name').fill('Ravi');
    await inScope(primary, 'Last name').fill(`Kumar${n}`);
    await inScope(primary, 'Company name').fill(`E2E Full Co ${n} Pvt Ltd`);
    await inScope(primary, 'Display name').fill(name);
    await inScope(primary, 'Email').fill(`full${n}@example.test`);
    await inScope(primary, 'Work phone').fill('080 4000 1234');
    await inScope(primary, 'Mobile').fill('+91 98450 12345');
    await inScope(primary, 'Website').fill('https://example.test');

    // GST and terms
    await page.getByRole('tab', { name: 'GST and terms' }).click();
    await field(page, 'GST treatment').selectOption('consumer');
    await expect(field(page, 'GSTIN')).toBeDisabled();
    await field(page, 'Place of supply').selectOption('29');
    await field(page, 'PAN').fill('ABCPK1234F');
    await field(page, 'Payment terms').selectOption('custom');
    await field(page, 'Days').fill('21');
    await field(page, 'Credit limit (₹)').fill('50000');
    await field(page, 'Opening balance (₹)').fill('2500');
    await field(page, 'Opening balance date').fill('2026-04-01');

    // Addresses: billing filled, shipping copied and changed
    await page.getByRole('tab', { name: 'Address' }).click();
    const billing = group(page, /^Billing address/);
    await inScope(billing, 'Attention').fill('Accounts team');
    await inScope(billing, 'Street address').fill(`${n} MG Road`);
    await inScope(billing, 'Street address line 2').fill('Floor 3');
    await inScope(billing, 'City').fill('Bengaluru');
    await inScope(billing, 'PIN code').fill('560001');
    await inScope(billing, 'State').selectOption('29');
    await inScope(billing, 'Phone').fill('080 4000 9999');
    const shipping = group(page, /^Shipping address/);
    await shipping.getByRole('button', { name: 'Copy billing address' }).click();
    await expect(inScope(shipping, 'Street address')).toHaveValue(`${n} MG Road`);
    await inScope(shipping, 'Street address').fill(`${n} Warehouse Lane`);
    await inScope(shipping, 'City').fill('Mysuru');

    // Contact persons: the first one added is primary
    await page.getByRole('tab', { name: 'Contact persons' }).click();
    await page.getByRole('button', { name: 'Add contact person' }).click();
    await page.getByRole('button', { name: 'Add contact person' }).click();
    const cp1 = group(page, 'Contact person 1');
    const cp2 = group(page, 'Contact person 2');
    await inScope(cp1, 'First name').fill('Meera');
    await inScope(cp1, 'Last name').fill(`Rao${n}`);
    await inScope(cp1, 'Email').fill(`meera${n}@example.test`);
    await inScope(cp1, 'Designation').fill('Finance Manager');
    await inScope(cp1, 'Department').fill('Finance');
    await expect(cp1.getByRole('checkbox', { name: 'Primary contact' })).toBeChecked();
    await expect(cp2.getByRole('checkbox', { name: 'Primary contact' })).not.toBeChecked();
    await inScope(cp2, 'First name').fill('Arjun');
    await inScope(cp2, 'Mobile').fill('9845098450');
    await page.getByRole('tab', { name: 'Remarks' }).click();
    await page.getByRole('textbox', { name: 'Remarks' }).fill(`E2E remarks ${n}`);

    await page.getByRole('button', { name: 'Save customer' }).click();
    await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
    const url = page.url();
    await expect(page.getByText('Customer created')).toBeVisible();

    // Overview shows everything that was entered
    const main = page.getByRole('main');
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(main.getByText('Active', { exact: true }).first()).toBeVisible();
    await expect(main.getByText(`E2E Full Co ${n} Pvt Ltd`).first()).toBeVisible();
    await expect(main.locator('div').filter({ hasText: /^Credit limit/ }).first()).toContainText('50,000.00');
    await expect(main.locator('div').filter({ hasText: /^Opening balance/ }).first()).toContainText('2,500.00');
    await expect(main.getByText('as of 01 Apr 2026')).toBeVisible();
    await expect(main.locator('div').filter({ hasText: /^Outstanding receivables/ }).first()).toContainText('2,500.00');
    await expect(detail(page, 'Customer type')).toHaveText('Business');
    await expect(detail(page, 'Primary contact')).toHaveText(`Mr. Ravi Kumar${n}`);
    await expect(detail(page, 'Email')).toHaveText(`full${n}@example.test`);
    await expect(detail(page, 'Work phone')).toHaveText('080 4000 1234');
    await expect(detail(page, 'Mobile')).toHaveText('+91 98450 12345');
    await expect(detail(page, 'Website')).toHaveText('https://example.test');
    await expect(detail(page, 'GST treatment')).toHaveText('Consumer');
    await expect(detail(page, 'GSTIN')).toHaveText('—');
    await expect(detail(page, 'Place of supply')).toHaveText('29 · Karnataka');
    await expect(detail(page, 'PAN')).toHaveText('ABCPK1234F');
    await expect(detail(page, 'Payment terms')).toHaveText('Net 21 days');
    await expect(detail(page, 'Currency')).toHaveText('INR');
    const addresses = main.locator('address');
    await expect(addresses.nth(0)).toContainText('Accounts team');
    await expect(addresses.nth(0)).toContainText(`${n} MG Road`);
    await expect(addresses.nth(0)).toContainText('Floor 3');
    await expect(addresses.nth(0)).toContainText('Bengaluru, Karnataka, 560001');
    await expect(addresses.nth(0)).toContainText('Phone: 080 4000 9999');
    await expect(addresses.nth(1)).toContainText(`${n} Warehouse Lane`);
    await expect(addresses.nth(1)).toContainText('Mysuru, Karnataka, 560001');
    await expect(main.getByText('2 added')).toBeVisible();
    const meera = main.getByRole('listitem').filter({ hasText: `Meera Rao${n}` });
    await expect(meera).toContainText('Primary');
    await expect(meera).toContainText('Finance Manager, Finance');
    await expect(meera).toContainText(`meera${n}@example.test`);
    const arjun = main.getByRole('listitem').filter({ hasText: 'Arjun' });
    await expect(arjun).not.toContainText('Primary');
    await expect(arjun).toContainText('9845098450');
    await expect(main.getByText(`E2E remarks ${n}`)).toBeVisible();

    // The other tabs load
    await page.getByRole('tab', { name: 'Transactions' }).click();
    await expect(page.getByRole('tabpanel').getByText('No invoices', { exact: true })).toBeVisible();
    await expect(page.getByRole('tabpanel').getByText('No payments received', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Statement' }).click();
    const statement = page.getByRole('table', { name: `Statement of ${name}` });
    await expect(statement).toBeVisible();
    await expect(statement).toContainText('Opening balance');
    await expect(statement.locator('tfoot')).toContainText('2,500.00');
    await page.getByRole('tab', { name: 'Attachments' }).click();
    await expect(page.getByRole('tabpanel')).toBeVisible();
    await page.getByRole('tab', { name: 'History' }).click();
    await expect(page.getByRole('tabpanel')).toContainText(/created/i);

    // Edit: the form opens with the saved values, a change is saved
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: `Edit ${name}` })).toBeVisible();
    await expect(inScope(group(page, 'Primary contact'), 'Email')).toHaveValue(`full${n}@example.test`);
    await expect(field(page, 'Credit limit (₹)')).toHaveValue('50000.00');
    await expect(field(page, 'Days')).toHaveValue('21');
    await field(page, 'Credit limit (₹)').fill('75000');
    await inScope(group(page, 'Primary contact'), 'Work phone').fill('080 4000 5678');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForURL(url);
    await expect(page.getByText('Customer updated')).toBeVisible();
    await expect(main.locator('div').filter({ hasText: /^Credit limit/ }).first()).toContainText('75,000.00');
    await expect(detail(page, 'Work phone')).toHaveText('080 4000 5678');
    await expect(main.getByText('2 added')).toBeVisible();

    // List: search finds it; the Inactive filter does not (yet)
    await searchList(page, '/customers', 'Search customers', name);
    const row = page.getByRole('row', { name: new RegExp(esc(name)) });
    await expect(row).toBeVisible();
    await expect(row).toContainText(`full${n}@example.test`);
    await expect(row).toContainText('Consumer');
    await expect(row).toContainText('2,500.00');
    await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('inactive');
    await expect(page.getByText('No customers match')).toBeVisible();

    // Deactivate
    await page.goto(url);
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Mark as inactive' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mark inactive' }).click();
    await expect(page.getByText('Customer marked inactive')).toBeVisible();
    await expect(main.getByText('Inactive', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /New transaction/ })).toHaveCount(0);
    await searchList(page, '/customers', 'Search customers', name);
    await expect(page.getByText('No customers match')).toBeVisible();
    await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('inactive');
    await expect(page.getByRole('row', { name: new RegExp(esc(name)) })).toContainText('Inactive');

    // Activate again
    await page.goto(url);
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Mark as active' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mark active' }).click();
    await expect(page.getByText('Customer marked active')).toBeVisible();
    await expect(page.getByRole('button', { name: /New transaction/ })).toBeVisible();
    await searchList(page, '/customers', 'Search customers', name);
    await expect(page.getByRole('row', { name: new RegExp(esc(name)) })).toContainText('Active');

    // With an opening balance it cannot be deleted
    await page.goto(url);
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Could not delete this customer')).toBeVisible();
    await expect(page.getByText(/has transactions or an opening balance; deactivate it instead/)).toBeVisible();
    await expect(page).toHaveURL(url);
    // Its only expected console error is the refused DELETE (409).
    expect(errors.filter((e) => !/status of 409/.test(e))).toEqual([]);
  });

  test('an unused customer is deleted; a customer with an invoice is refused with a reason', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = trackErrors(page);
    const n = uid();

    // Unused → deleted
    const unused = `E2E Delete Me ${n}`;
    const unusedUrl = await newCustomer(page, unused);
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(page.getByRole('alertdialog')).toContainText(`Delete ${unused}?`);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await page.waitForURL(/\/customers$/);
    await expect(page.getByText('Customer deleted')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search customers' }).fill(unused);
    await expect(page.getByText('No customers match')).toBeVisible();
    await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('all');
    await expect(page.getByText('No customers match')).toBeVisible();
    await page.goto(unusedUrl);
    await expect(page.getByText('Not found', { exact: true })).toBeVisible();

    // With a draft invoice (made from the customer's "New transaction" menu) → refused
    const used = `E2E Has Invoice ${n}`;
    const usedUrl = await newCustomer(page, used);
    await page.getByRole('button', { name: /New transaction/ }).click();
    await page.getByRole('menuitem', { name: 'Invoice' }).click();
    await page.waitForURL(/\/sales\/invoices\/new\?customerId=/);
    await expect(page.getByRole('combobox', { name: /^Customer/ })).toContainText(used);
    await page.getByLabel('Line 1 description').fill('E2E consulting');
    await page.getByLabel('Line 1 rate').fill('1000');
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Draft').first()).toBeVisible();

    await page.goto(usedUrl);
    await page.getByRole('tab', { name: 'Transactions' }).click();
    await expect(page.getByRole('table', { name: 'Invoices' })).toContainText('Draft');
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Could not delete this customer')).toBeVisible();
    await expect(page.getByText('This customer has transactions or an opening balance; deactivate it instead.')).toBeVisible();
    await expect(page).toHaveURL(usedUrl);
    await expect(page.getByRole('heading', { level: 1, name: used })).toBeVisible();
    // The refused DELETE (409) and the deleted record's 404 are the only console errors.
    expect(errors.filter((e) => !/status of 409/.test(e))).toEqual([]);
  });

  test('two primary contact persons are refused and the form says why', async ({ page }) => {
    await page.goto('/customers/new');
    await field(page, 'Display name').fill(`E2E Two Primary ${uid()}`);
    await field(page, 'GST treatment').selectOption('consumer');
    await page.getByRole('tab', { name: 'Contact persons' }).click();
    await page.getByRole('button', { name: 'Add contact person' }).click();
    await page.getByRole('button', { name: 'Add contact person' }).click();
    await inScope(group(page, 'Contact person 1'), 'First name').fill('Meera');
    await inScope(group(page, 'Contact person 2'), 'First name').fill('Arjun');
    await group(page, 'Contact person 2').getByRole('checkbox', { name: 'Primary contact' }).check();
    await page.getByRole('button', { name: 'Save customer' }).click();
    await expect(page.getByText('Some details need attention. They are marked below.')).toBeVisible();
    await expect(page).toHaveURL(/\/customers\/new$/);
    await expect(page.getByRole('tab', { name: /Contact persons.*1 field needs attention/ })).toBeVisible();
    // The reason must be shown in the Contact persons tab (party-form-model.ts sets it on `contacts`).
    await expect(page.getByRole('tabpanel', { name: /Contact persons/ }).getByText('Only one contact person can be primary')).toBeVisible();
  });

  test('an invalid PAN is shown at the PAN field, even when saving from another tab', async ({ page }) => {
    await page.goto('/customers/new');
    await field(page, 'Display name').fill(`E2E Bad PAN ${uid()}`);
    await field(page, 'GST treatment').selectOption('consumer');
    // "D" is not a PAN holder type (4th letter), so the PAN is refused; the form must open the tab that holds the error.
    await field(page, 'PAN').fill('ABCDE1234F');
    await page.getByRole('tab', { name: 'Remarks' }).click();
    await page.getByRole('button', { name: 'Save customer' }).click();
    await expect(page.getByText('Some details need attention. They are marked below.')).toBeVisible();
    await expect(page).toHaveURL(/\/customers\/new$/);
    await expect(page.getByText(/PAN must be 5 letters, 4 digits and a letter/)).toBeVisible();
  });

  test('the form applies the GST rules: GSTIN required, GSTIN state must match, overseas is 96', async ({ page }) => {
    const n = uid();
    await page.goto('/customers/new');
    await field(page, 'Display name').fill(`E2E GST Rules ${n}`);

    // Registered business without a GSTIN is refused
    await field(page, 'GST treatment').selectOption('registered_business');
    await expect(field(page, 'GSTIN')).toBeEnabled();
    await page.getByRole('button', { name: 'Save customer' }).click();
    await expect(page.getByText('Some details need attention. They are marked below.')).toBeVisible();
    await expect(page.getByText('A GSTIN is required for this GST treatment')).toBeVisible();
    await expect(field(page, 'GSTIN')).toHaveAttribute('aria-invalid', 'true');
    await expect(page).toHaveURL(/\/customers\/new$/);

    // A GSTIN of Maharashtra (27) with Karnataka (29) chosen is refused
    await field(page, 'Place of supply').selectOption('29');
    await field(page, 'GSTIN').fill('27AAPFU0939F1ZV');
    await expect(page.getByText(/Format checked offline · Maharashtra/)).toBeVisible();
    await page.getByRole('button', { name: 'Save customer' }).click();
    await expect(page.getByText('The state must match the GSTIN (its first two digits)')).toBeVisible();
    await expect(page).toHaveURL(/\/customers\/new$/);

    // A malformed GSTIN is refused
    await field(page, 'GSTIN').fill('27AAPFU0939F1Z');
    await page.getByRole('button', { name: 'Save customer' }).click();
    await expect(page.getByText('A GSTIN has 15 characters, e.g. 27AAPFU0939F1ZV')).toBeVisible();

    // Overseas forces 96 and takes no GSTIN; another state is refused
    await field(page, 'GST treatment').selectOption('overseas');
    await expect(field(page, 'Place of supply')).toHaveValue('96');
    await expect(field(page, 'GSTIN')).toBeDisabled();
    await expect(field(page, 'GSTIN')).toHaveValue('');
    await field(page, 'Place of supply').selectOption('29');
    await page.getByRole('button', { name: 'Save customer' }).click();
    await expect(page.getByText('Overseas parties use 96 · Other countries')).toBeVisible();
    await field(page, 'Place of supply').selectOption('96');

    // A registered business with a matching GSTIN is accepted: state and PAN are filled from the GSTIN
    await field(page, 'GST treatment').selectOption('registered_business');
    await field(page, 'Place of supply').selectOption('');
    await field(page, 'GSTIN').fill('27AAPFU0939F1ZV');
    await expect(field(page, 'Place of supply')).toHaveValue('27');
    await expect(field(page, 'PAN')).toHaveValue('AAPFU0939F');
    await page.getByRole('button', { name: 'Save customer' }).click();
    await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
    await expect(detail(page, 'GST treatment')).toHaveText('Registered business – regular');
    await expect(detail(page, 'GSTIN')).toHaveText('27AAPFU0939F1ZV');
    await expect(detail(page, 'Place of supply')).toHaveText('27 · Maharashtra');
  });

  test('CSV import creates two customers, a bad file imports nothing, and the export (admin) has the header row and the new rows', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = trackErrors(page);
    const n = uid();
    const a = `E2E Import A ${n}`;
    const b = `E2E Import B ${n}`;
    const bad = `E2E Import Bad ${n}`;

    await page.goto('/customers');
    const openImport = async () => {
      await page.getByRole('button', { name: 'More customers actions' }).click();
      await page.getByRole('menuitem', { name: 'Import from CSV' }).click();
      await expect(page.getByRole('dialog', { name: 'Import customers' })).toBeVisible();
    };

    // A file with an invalid row imports nothing
    await openImport();
    const badCsv = ['displayName,gstTreatment,placeOfSupply', `${bad},consumer,29`, `${bad} 2,registered_business,29`].join('\r\n');
    await page.getByLabel('CSV file').setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from(badCsv) });
    await expect(page.getByText('bad.csv: 2 rows ready to import.')).toBeVisible();
    await page.getByRole('button', { name: 'Import 2 rows' }).click();
    await expect(page.getByRole('dialog').getByText(/Nothing was imported\. A GSTIN is required for this GST treatment/)).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('searchbox', { name: 'Search customers' }).fill(bad);
    await expect(page.getByText('No customers match')).toBeVisible();

    // A good file with two rows
    await page.goto('/customers');
    await openImport();
    const csv = [
      'displayName,gstTreatment,companyName,email,phone,placeOfSupply,paymentTermDays,creditLimit,billingLine1,billingCity,billingState,billingPostalCode',
      `${a},consumer,,importa${n}@example.test,080 1111 2222,29,30,10000,"12, MG Road",Bengaluru,29,560001`,
      `${b},unregistered_business,E2E Import B Traders ${n},,,27,,,,,,`,
    ].join('\r\n');
    await page.getByLabel('CSV file').setInputFiles({ name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await expect(page.getByText('customers.csv: 2 rows ready to import.')).toBeVisible();
    await page.getByRole('button', { name: 'Import 2 rows' }).click();
    await expect(page.getByText('2 customers imported')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('searchbox', { name: 'Search customers' }).fill(n);
    await expect(page.getByRole('row', { name: new RegExp(esc(a)) })).toContainText('Consumer');
    await expect(page.getByRole('row', { name: new RegExp(esc(b)) })).toContainText('Unregistered business');
    await page.getByRole('link', { name: a }).click();
    await expect(detail(page, 'Place of supply')).toHaveText('29 · Karnataka');
    await expect(detail(page, 'Payment terms')).toHaveText('Net 30');
    await expect(page.getByRole('main').locator('address').first()).toContainText('12, MG Road');
    await expect(page.getByRole('main').locator('div').filter({ hasText: /^Credit limit/ }).first()).toContainText('10,000.00');

    // Export: the downloaded file starts with the import/export header row and holds the new rows
    await page.goto('/customers');
    await page.getByRole('button', { name: 'More customers actions' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Export all as CSV' }).click()]);
    expect(download.suggestedFilename()).toBe('customers.csv');
    const text = readFileSync(await download.path(), 'utf8');
    const lines = text.split(/\r?\n/);
    expect(lines[0]).toBe(
      'displayName,customerType,companyName,email,phone,mobile,gstTreatment,gstin,pan,placeOfSupply,paymentTermDays,creditLimit,openingBalance,openingBalanceDate,status,billingLine1,billingCity,billingState,billingPostalCode',
    );
    expect(lines.find((l) => l.startsWith(`${a},`))).toBe(`${a},business,,importa${n}@example.test,080 1111 2222,,consumer,,,29,30,10000.00,0.00,,active,"12, MG Road",Bengaluru,29,560001`);
    expect(lines.some((l) => l.startsWith(`${b},`))).toBe(true);
    // The refused bad file (400) is the only expected console error.
    expect(errors.filter((e) => !/status of 400/.test(e))).toEqual([]);
  });
});

test.describe('vendors', () => {
  test('a vendor with bank details shows the account number masked, is edited, and its statement loads', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = trackErrors(page);
    const n = uid();
    const name = `E2E Vendor ${n}`;
    const account = `5010${n.padStart(6, '0')}77`;
    const last4 = account.slice(-4);

    await page.goto('/vendors/new');
    await expect(page.getByRole('heading', { level: 1, name: 'New vendor' })).toBeVisible();
    await field(page, 'Display name').fill(name);
    await inScope(group(page, 'Primary contact'), 'Email').fill(`vendor${n}@example.test`);
    await field(page, 'GST treatment').selectOption('unregistered_business');
    await field(page, 'Source of supply').selectOption('29');
    await field(page, 'Payment terms').selectOption({ label: 'Net 15' });
    await page.getByRole('tab', { name: 'Bank details' }).click();
    await page.getByRole('button', { name: 'Add bank account' }).click();
    const bank = group(page, 'Bank account 1');
    await inScope(bank, 'Account holder name').fill(`E2E Vendor ${n} LLP`);
    await inScope(bank, 'Bank name').fill('HDFC Bank');
    // A bad IFSC is refused before saving.
    await inScope(bank, 'IFSC').fill('HDFC123');
    await inScope(bank, 'Account number').fill(account);
    await page.getByRole('button', { name: 'Save vendor' }).click();
    await expect(page.getByText('IFSC is 4 letters, 0, then 6 letters or digits')).toBeVisible();
    await inScope(bank, 'IFSC').fill('HDFC0001234');
    await page.getByRole('button', { name: 'Save vendor' }).click();
    await page.waitForURL(/\/vendors\/[0-9a-f-]{36}$/);
    const url = page.url();
    await expect(page.getByText('Vendor created')).toBeVisible();

    const main = page.getByRole('main');
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(detail(page, 'Source of supply')).toHaveText('29 · Karnataka');
    await expect(detail(page, 'GST treatment')).toHaveText('Unregistered business');
    await expect(detail(page, 'Payment terms')).toHaveText('Net 15');
    const bankRow = main.getByRole('listitem').filter({ hasText: 'HDFC Bank' });
    await expect(bankRow).toContainText(`XXXXXX${last4} · HDFC0001234`);
    await expect(bankRow).toContainText('Primary');
    await expect(main).not.toContainText(account);

    // Edit: the saved number is kept masked; the bank name changes
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: `Edit ${name}` })).toBeVisible();
    await page.getByRole('tab', { name: 'Bank details' }).click();
    const editBank = group(page, 'Bank account 1');
    await expect(inScope(editBank, 'Account number')).toHaveValue('');
    await expect(editBank.getByText(`Saved: XXXXXX${last4}`)).toBeVisible();
    await inScope(editBank, 'Bank name').fill('ICICI Bank');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForURL(url);
    await expect(page.getByText('Vendor updated')).toBeVisible();
    await expect(main.getByRole('listitem').filter({ hasText: 'ICICI Bank' })).toContainText(`XXXXXX${last4} · HDFC0001234`);
    await expect(main).not.toContainText('HDFC Bank');

    // Statement and transactions tabs
    await page.getByRole('tab', { name: 'Statement' }).click();
    await expect(page.getByText('Statement of account')).toBeVisible();
    const statement = page.getByRole('table', { name: `Statement of ${name}` });
    await expect(statement).toContainText('Opening balance');
    await expect(statement).toContainText('No transactions in this period.');
    await expect(statement.locator('tfoot')).toContainText('Balance payable on');
    await expect(statement.locator('tfoot')).toContainText('0.00');
    // An inverted period is refused in the page.
    await page.getByLabel('From', { exact: true }).fill('2026-12-31');
    await page.getByLabel('To', { exact: true }).fill('2026-04-01');
    await expect(page.getByText('The start date must be on or before the end date.')).toBeVisible();
    await page.getByRole('tab', { name: 'Transactions' }).click();
    await expect(page.getByRole('tabpanel').getByText('No bills', { exact: true })).toBeVisible();

    // The list finds it
    await searchList(page, '/vendors', 'Search vendors', name);
    await expect(page.getByRole('row', { name: new RegExp(esc(name)) })).toContainText('Unregistered business');
    expect(errors).toEqual([]);
  });
});

test.describe('vendor bank accounts', () => {
  test('two primary bank accounts are refused and the form says why', async ({ page }) => {
    await page.goto('/vendors/new');
    await field(page, 'Display name').fill(`E2E Two Banks ${uid()}`);
    await field(page, 'GST treatment').selectOption('unregistered_business');
    await page.getByRole('tab', { name: 'Bank details' }).click();
    for (const i of [1, 2]) {
      await page.getByRole('button', { name: 'Add bank account' }).click();
      const bank = group(page, `Bank account ${String(i)}`);
      await inScope(bank, 'Account holder name').fill('E2E Holder');
      await inScope(bank, 'Bank name').fill('HDFC Bank');
      await inScope(bank, 'Account number').fill(`12345678${String(i)}`);
      await inScope(bank, 'IFSC').fill('HDFC0001234');
    }
    await group(page, 'Bank account 2').getByRole('checkbox', { name: 'Primary account' }).check();
    await page.getByRole('button', { name: 'Save vendor' }).click();
    await expect(page.getByText('Some details need attention. They are marked below.')).toBeVisible();
    await expect(page).toHaveURL(/\/vendors\/new$/);
    await expect(page.getByRole('tabpanel', { name: /Bank details/ }).getByText('Only one bank account can be primary')).toBeVisible();
  });
});

test.describe('roles', () => {
  test.describe('viewer', () => {
    test.use({ storageState: authFile('viewer', '9001') });

    test('a viewer opens customer and vendor lists and records but has no New, Edit, Delete or Import', async ({ page }) => {
      const errors = trackErrors(page);
      for (const [base, plural, singular] of [['/customers', 'Customers', 'customer'], ['/vendors', 'Vendors', 'vendor']] as const) {
        await page.goto(base);
        await expect(page.getByRole('heading', { level: 1, name: plural })).toBeVisible();
        const table = page.getByRole('table', { name: `${plural} list` });
        await expect(table.getByRole('link').first()).toBeVisible();
        await expect(page.getByRole('link', { name: `New ${singular}` })).toHaveCount(0);
        await expect(page.getByRole('button', { name: `More ${plural.toLowerCase()} actions` })).toHaveCount(0);

        await table.getByRole('link').first().click();
        await page.waitForURL(new RegExp(`${base}/[0-9a-f-]{36}$`));
        await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'More actions', exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: /New transaction/ })).toHaveCount(0);
        await page.getByRole('tab', { name: 'Statement' }).click();
        await expect(page.getByText('Statement of account')).toBeVisible();

        // Deep links to the forms are refused
        await page.goto(`${base}/new`);
        await expect(page.getByText('You do not have access to this')).toBeVisible();
      }
      expect(errors).toEqual([]);
    });
  });

  test.describe('staff', () => {
    test.use({ storageState: authFile('staff', '9001') });

    test('staff may create and edit customers but not delete, export or open reports', async ({ page }) => {
      const errors = trackErrors(page);
      const n = uid();
      const name = `E2E Staff Customer ${n}`;

      // Allowed: create and edit
      await page.goto('/customers');
      await expect(page.getByRole('link', { name: 'New customer' })).toBeVisible();
      await page.getByRole('button', { name: 'More customers actions' }).click();
      await expect(page.getByRole('menuitem', { name: 'Import from CSV' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Export all as CSV' })).toHaveCount(0);
      await page.keyboard.press('Escape');

      const url = await newCustomer(page, name);
      await page.getByRole('link', { name: 'Edit', exact: true }).click();
      await inScope(group(page, 'Primary contact'), 'Email').fill(`staff${n}@example.test`);
      await page.getByRole('button', { name: 'Save changes' }).click();
      await page.waitForURL(url);
      await expect(detail(page, 'Email')).toHaveText(`staff${n}@example.test`);

      // Refused: delete (no menu item, and the backend says 403), CSV export, reports
      await page.getByRole('button', { name: 'More actions', exact: true }).click();
      await expect(page.getByRole('menuitem', { name: 'Mark as inactive' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      const id = url.split('/').pop() ?? '';
      const del = await page.request.delete(`/api/v1/customers/${id}`, { headers: { 'X-App-Request': '1' } });
      expect(del.status()).toBe(403);
      expect(await del.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
      const exp = await page.request.get('/api/v1/customers/export');
      expect(exp.status()).toBe(403);
      expect(await exp.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
      await page.goto('/reports');
      await expect(page.getByText('You do not have access to this')).toBeVisible();
      await page.goto(url);
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
});
