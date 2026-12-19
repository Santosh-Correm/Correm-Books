import { expect, test, type Locator, type Page } from '@playwright/test';
import { authFile, settle, trackErrors } from './support';

test.use({ storageState: authFile('admin', '9001') });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newStamp = () => String(Date.now() % 1_000_000).padStart(6, '0');
const labelIn = (scope: Locator | Page, name: string) => scope.getByLabel(new RegExp(`^\\s*${esc(name)}\\s*\\*?\\s*$`));

test('the GST summary loads its period, figures by component, filing note, GSTIN checker and link to tax rates', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/gst');
  await expect(page.getByRole('heading', { level: 1, name: 'GST summary' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('GST returns are not filed from CORREM BOOKS');

  // Default period: this financial year; the figures come by component
  await expect(page.getByLabel('Period')).toHaveValue('this-fy');
  for (const label of ['Output tax', 'Reverse charge', 'Input tax credit', 'Net payable']) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  }
  const table = page.getByRole('table', { name: /^GST summary by component, / });
  await expect(table).toBeVisible();
  for (const component of ['CGST', 'SGST', 'IGST']) {
    await expect(table.getByRole('rowheader', { name: component, exact: true })).toBeVisible();
  }
  await expect(table.getByRole('row').filter({ hasText: 'Total' })).toBeVisible();

  // Another preset changes the period in the address and the report
  await page.getByLabel('Period').selectOption('last-month');
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}/);
  const from = new URL(page.url()).searchParams.get('from') ?? '';
  await expect(page.getByLabel('From', { exact: true })).toHaveValue(from);
  await expect(page.getByRole('table', { name: /^GST summary by component, / })).toBeVisible();
  await settle(page);

  // A reversed range is refused on the page
  await page.getByLabel('From', { exact: true }).fill('2099-01-01');
  await expect(page.getByText('The start date must be on or before the end date.')).toBeVisible();

  await expect(page.getByText('GSTIN checker')).toBeVisible();
  await page.getByRole('link', { name: 'Manage tax rates' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tax rates' })).toBeVisible();

  // The former "not available" address now leads to the GST returns (prepared here, filed by the user on the portal)
  await page.goto('/gst/filing');
  await expect(page).toHaveURL(/\/gst\/returns$/);
  await expect(page.getByRole('heading', { level: 1, name: 'GST returns' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('not filed from CORREM BOOKS');
  expect(errors).toEqual([]);
});

test('the GSTIN checker accepts a well-formed GSTIN and explains why others are invalid', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/gst');
  const input = labelIn(page, 'GSTIN');
  const check = page.getByRole('button', { name: 'Check', exact: true });

  await check.click();
  await expect(page.getByText('Enter a GSTIN to check')).toBeVisible();

  // Valid: PAN ABCPE1234F (4th letter P = individual) and the right check character
  // (base-36 weighted sum, as the backend computes it). Typed in lower case on purpose.
  await input.fill('29abcpe1234f1z7');
  await check.click();
  const ok = page.getByText('The format is valid').locator('xpath=..');
  await expect(ok).toBeVisible();
  await expect(ok).toContainText('29ABCPE1234F1Z7');
  await expect(ok).toContainText('29 Karnataka');
  await expect(ok).toContainText('PAN ABCPE1234F');

  // Same number with a wrong check character
  await input.fill('29ABCPE1234F1Z5');
  await expect(page.getByText('The format is valid')).toHaveCount(0);
  await check.click();
  await expect(page.getByText('This is not a valid GSTIN')).toBeVisible();
  await expect(page.getByText('GSTIN check character does not match; please re-check the number.')).toBeVisible();

  // A correct check character cannot rescue an impossible PAN (4th letter D is not an entity type)
  await input.fill('29ABCDE1234F1ZW');
  await check.click();
  await expect(page.getByText('GSTIN does not contain a valid PAN (characters 3–12).')).toBeVisible();

  // Wrong length / structure
  await input.fill('29ABCPE1234');
  await check.click();
  await expect(page.getByText('GSTIN must be 15 characters: state code, PAN, entity number, a letter or digit, and a check character.')).toBeVisible();

  // Unknown state code
  await input.fill('99ABCPE1234F1Z5');
  await check.click();
  await expect(page.getByText('GSTIN starts with an unknown state code.')).toBeVisible();

  // A well-known real-format example from the hint is valid too
  await input.fill('27AAPFU0939F1ZV');
  await check.click();
  await expect(page.getByText('The format is valid').locator('xpath=..')).toContainText('27 Maharashtra');
  expect(errors).toEqual([]);
});

test('a tax rate is created, edited and deactivated (rates are never deleted)', async ({ page }) => {
  const errors = trackErrors(page);
  const stamp = newStamp();
  const name = `E2E GST ${stamp}`;
  const renamed = `E2E GST ${stamp} edited`;
  const row = (n: string) => page.getByRole('table', { name: 'Tax rates' }).getByRole('row').filter({ has: page.getByRole('cell', { name: n, exact: true }) });

  await page.goto('/gst/tax-rates');
  await expect(page.getByRole('heading', { level: 1, name: 'Tax rates' })).toBeVisible();
  await page.getByRole('button', { name: 'New tax rate' }).click();
  const dlg = page.getByRole('dialog', { name: 'New tax rate' });
  await labelIn(dlg, 'Name').fill(name);
  await expect(labelIn(dlg, 'Kind')).toHaveValue('gst');
  await labelIn(dlg, 'Rate (%)').fill('150');
  await dlg.getByRole('button', { name: 'Save tax rate' }).click();
  await expect(dlg.getByText('Enter a rate from 0 to 100, up to 4 decimals')).toBeVisible();
  await labelIn(dlg, 'Rate (%)').fill('7.5');
  await dlg.getByRole('button', { name: 'Save tax rate' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText('Tax rate created').first()).toBeVisible();
  await expect(row(name)).toContainText('GST');
  await expect(row(name)).toContainText('7.5%');
  await expect(row(name)).toContainText('Active');

  // Rename it and correct the unused rate
  await page.getByRole('button', { name: `Actions for ${name}` }).click();
  await expect(page.getByRole('menuitem', { name: /Delete/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: `Edit ${name}` });
  await expect(labelIn(edit, 'Kind')).toHaveValue('GST');
  await labelIn(edit, 'Name').fill(renamed);
  await labelIn(edit, 'Rate (%)').fill('8');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();
  await expect(row(renamed)).toContainText('8%');
  await expect(row(name)).toHaveCount(0);

  // While active, the rate is offered on new documents
  await page.goto('/expenses/new');
  await settle(page);
  await expect(page.getByLabel('Line 1 GST rate').locator('option', { hasText: `${renamed} (8%)` })).toHaveCount(1);
  await page.goto('/gst/tax-rates');

  // Deactivate it (left inactive: rates cannot be deleted)
  await page.getByRole('button', { name: `Actions for ${renamed}` }).click();
  await page.getByRole('menuitem', { name: 'Mark as inactive' }).click();
  await page.getByRole('alertdialog', { name: `Mark ${renamed} as inactive?` }).getByRole('button', { name: 'Mark inactive' }).click();
  await expect(page.getByText('Tax rate marked inactive').first()).toBeVisible();
  await expect(row(renamed)).toContainText('Inactive');
  await page.getByLabel('Status').selectOption('active');
  await expect(row(renamed)).toHaveCount(0);
  await page.getByLabel('Status').selectOption('inactive');
  await expect(row(renamed)).toContainText('Inactive');

  // An inactive rate is no longer offered on new documents (other active rates still are)
  await page.goto('/expenses/new');
  await settle(page);
  const offered = () => page.getByLabel('Line 1 GST rate').locator('option').allTextContents();
  await expect.poll(async () => (await offered()).filter((t) => t.includes('%')).length).toBeGreaterThan(0);
  expect((await offered()).some((t) => t.includes(renamed))).toBe(false);
  expect(errors).toEqual([]);
});
