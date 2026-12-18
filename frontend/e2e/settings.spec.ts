import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { authFile, field, pickFromCombobox, trackErrors } from './support';

/**
 * Organisation settings and my preferences, end to end against the backend.
 * Every change is made in test organisation 9002 and restored in a `finally` (through the UI, then checked
 * and, if needed, put back exactly through the API).
 */
test.use({ storageState: authFile('admin', '9002') });

const WRITE = { 'X-App-Request': '1' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A local calendar date `n` days before today, as YYYY-MM-DD. */
function isoDaysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** YYYY-MM-DD → "16 Dec 2026" (the app's display format). */
function shown(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return `${String(d)} ${MONTHS[m - 1] ?? ''} ${String(y)}`;
}

async function getData<T>(req: APIRequestContext, path: string): Promise<T> {
  const res = await req.get(path);
  expect(res.status(), `GET ${path}`).toBe(200);
  return ((await res.json()) as { data: T }).data;
}

/** Browser-logged HTTP errors that a test provokes on purpose (409 conflict, 422 business rule). */
const unexpected = (errors: string[], ...statuses: number[]) =>
  errors.filter((e) => !statuses.some((s) => e.includes(`the server responded with a status of ${String(s)}`)));

// ---- organisation settings (restore helpers) ---------------------------------------------------

type Org = Record<string, unknown> & { version: number; lockDate: string | null };
const ORG_FIELDS = [
  'legalName', 'tradeName', 'gstRegistered', 'compositionScheme', 'gstin', 'pan', 'stateCode', 'addressLine1', 'addressLine2', 'city', 'postalCode',
  'email', 'phone', 'website', 'fiscalYearStartMonth', 'dateFormat', 'numberLocale', 'timezone', 'pricesIncludeTax', 'roundOffTotals', 'inventoryEnabled',
  'defaultPaymentTermId', 'invoiceNotes', 'invoiceTerms',
] as const;

async function restoreOrganisation(req: APIRequestContext, original: Org) {
  const current = await getData<Org>(req, '/api/v1/settings/organisation');
  if (ORG_FIELDS.every((k) => current[k] === original[k])) return;
  const body = { version: current.version, ...Object.fromEntries(ORG_FIELDS.map((k) => [k, original[k]])) };
  const res = await req.put('/api/v1/settings/organisation', { data: body, headers: WRITE });
  expect(res.status(), 'restoring the organisation profile').toBe(200);
}

async function restoreLockDate(req: APIRequestContext, original: string | null) {
  const current = await getData<Org>(req, '/api/v1/settings/organisation');
  if (current.lockDate === original) return;
  const res = await req.put('/api/v1/settings/lock-date', { data: { lockDate: original, reason: 'E2E test clean-up: restore the lock date' }, headers: WRITE });
  expect(res.status(), 'restoring the lock date').toBe(200);
}

test.describe('settings index', () => {
  test('lists every settings section and each opens its page; "managed elsewhere" links lead to real pages', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    const main = page.getByRole('main');
    const sections: [string, string, string][] = [
      ['Organisation profile', '/settings/organisation', 'Organisation profile'],
      ['Numbering', '/settings/numbering', 'Numbering'],
      ['Payment terms', '/settings/payment-terms', 'Payment terms'],
      ['Transaction lock', '/settings/lock-date', 'Transaction lock'],
      ['My preferences', '/settings/preferences', 'My preferences'],
    ];
    for (const [link, path, heading] of sections) {
      if (new URL(page.url()).pathname !== '/settings') await page.goBack();
      await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
      await main.getByRole('link', { name: new RegExp(`^${link}`) }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      // The settings section list on the left marks the current section.
      await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: link })).toHaveAttribute('aria-current', 'page');
    }
    // Sections without a backend are marked, not faked; the others link to real pages.
    await page.goBack();
    const elsewhere = main.locator('li', { hasText: 'Users and roles' });
    await elsewhere.getByRole('link', { name: 'Open' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Security & Users' })).toBeVisible();
    await page.goBack();
    await main.locator('li', { hasText: 'GST rates and the GST summary' }).getByRole('link', { name: 'Open' }).click();
    await expect(page).toHaveURL(/\/gst\/tax-rates$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Tax rates' })).toBeVisible();
    await page.goBack();
    for (const label of ['Currencies and exchange rates', 'PDF templates and branding', 'Email templates and reminders']) {
      const row = main.locator('li', { hasText: label });
      await expect(row.getByText('Not available yet')).toBeVisible();
      await expect(row.getByRole('link')).toHaveCount(0);
      await expect(row.getByRole('button')).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });
});

test.describe('organisation profile', () => {
  test('a changed trade name and phone are saved, shown after a reload, and restored', async ({ page }) => {
    const errors = trackErrors(page);
    const original = await getData<Org>(page.request, '/api/v1/settings/organisation');
    const tradeName = `E2E Trade ${String(Date.now()).slice(-6)}`;
    const phone = '+91 80 4000 1234';
    try {
      await page.goto('/settings/organisation');
      await expect(page.getByRole('heading', { level: 1, name: 'Organisation profile' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
      await field(page, 'Trade name').fill(tradeName);
      await field(page, 'Phone').fill(phone);
      const [put] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/v1/settings/organisation') && r.request().method() === 'PUT'),
        page.getByRole('button', { name: 'Save changes' }).click(),
      ]);
      expect(put.status()).toBe(200);
      await expect(page.getByText('Organisation profile saved')).toBeVisible();
      await expect(page.getByText('No unsaved changes')).toBeVisible();

      await page.reload();
      await expect(field(page, 'Trade name')).toHaveValue(tradeName);
      await expect(field(page, 'Phone')).toHaveValue(phone);
      const saved = await getData<Org>(page.request, '/api/v1/settings/organisation');
      expect(saved.tradeName).toBe(tradeName);
      expect(saved.phone).toBe(phone);
      expect(saved.version).toBeGreaterThan(original.version);

      // Restore through the UI.
      await field(page, 'Trade name').fill(typeof original.tradeName === 'string' ? original.tradeName : '');
      await field(page, 'Phone').fill(typeof original.phone === 'string' ? original.phone : '');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByText('No unsaved changes')).toBeVisible();
      await page.reload();
      await expect(field(page, 'Trade name')).toHaveValue(typeof original.tradeName === 'string' ? original.tradeName : '');
      await expect(field(page, 'Phone')).toHaveValue(typeof original.phone === 'string' ? original.phone : '');
      expect(errors).toEqual([]);
    } finally {
      await restoreOrganisation(page.request, original);
    }
  });

  test('invalid values are marked on their fields and nothing is saved; the server refuses a GSTIN with a wrong check character', async ({ page }) => {
    const errors = trackErrors(page);
    const original = await getData<Org>(page.request, '/api/v1/settings/organisation');
    const puts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes('/settings/organisation')) puts.push(r.url()); });
    try {
      await page.goto('/settings/organisation');
      await expect(page.getByRole('heading', { level: 1, name: 'Organisation profile' })).toBeVisible();

      // Client-side checks, shown on the field and linked to it for assistive technology.
      await field(page, 'PIN code').fill('012345');
      await field(page, 'PIN code').blur();
      await expect(field(page, 'PIN code')).toHaveAttribute('aria-invalid', 'true');
      await expect(field(page, 'PIN code')).toHaveAccessibleDescription(/A PIN code has 6 digits and does not start with 0/);
      await field(page, 'GSTIN').fill('27ABC');
      await field(page, 'GSTIN').blur();
      await expect(field(page, 'GSTIN')).toHaveAccessibleDescription(/A GSTIN has 15 characters/);
      await field(page, 'Website').fill('not a web address');
      await field(page, 'Website').blur();
      await expect(field(page, 'Website')).toHaveAccessibleDescription(/Enter a full web address/);
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toContainText('Some details need attention');
      expect(puts).toEqual([]);

      // Discard brings back the stored values.
      await page.getByRole('button', { name: 'Discard changes' }).click();
      await expect(field(page, 'PIN code')).toHaveValue(typeof original.postalCode === 'string' ? original.postalCode : '');
      await expect(field(page, 'GSTIN')).toHaveValue(typeof original.gstin === 'string' ? original.gstin : '');
      await expect(page.getByText('No unsaved changes')).toBeVisible();

      // A well-formed GSTIN with a wrong check character: the offline check says so, and the server refuses to save it.
      await field(page, 'GSTIN').fill('27AAPFU0939F1ZA');
      await expect(field(page, 'GSTIN')).toHaveAccessibleDescription(/check character does not match/i);
      const [put] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/v1/settings/organisation') && r.request().method() === 'PUT'),
        page.getByRole('button', { name: 'Save changes' }).click(),
      ]);
      expect(put.status()).toBe(422);
      await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toContainText(/check character/i);
      const after = await getData<Org>(page.request, '/api/v1/settings/organisation');
      expect(after.gstin).toBe(original.gstin);
      await page.getByRole('button', { name: 'Discard changes' }).click();
      expect(unexpected(errors, 422)).toEqual([]);
    } finally {
      await restoreOrganisation(page.request, original);
    }
  });

  test('a save over someone else’s newer change is refused as a conflict and offers to reload', async ({ page, context }) => {
    const errors = trackErrors(page);
    const original = await getData<Org>(page.request, '/api/v1/settings/organisation');
    const other = await context.newPage();
    try {
      await page.goto('/settings/organisation');
      await other.goto('/settings/organisation');
      await expect(field(page, 'Trade name')).toBeVisible();
      await expect(field(other, 'Trade name')).toBeVisible();

      // The other tab saves first.
      await field(other, 'City').fill('E2E Pune');
      await other.getByRole('button', { name: 'Save changes' }).click();
      await expect(other.getByText('Organisation profile saved')).toBeVisible();

      // This tab still edits the old version: the backend refuses, nothing is overwritten.
      await field(page, 'Phone').fill('+91 20 1111 2222');
      const [put] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/v1/settings/organisation') && r.request().method() === 'PUT'),
        page.getByRole('button', { name: 'Save changes' }).click(),
      ]);
      expect(put.status()).toBe(409);
      await expect(page.getByRole('alert').filter({ hasText: 'Not saved: someone else changed these settings' })).toBeVisible();
      const stored = await getData<Org>(page.request, '/api/v1/settings/organisation');
      expect(stored.city).toBe('E2E Pune');
      expect(stored.phone).toBe(original.phone);
      await page.getByRole('button', { name: 'Reload settings' }).click();
      await expect(field(page, 'City')).toHaveValue('E2E Pune');
      expect(unexpected(errors, 409)).toEqual([]);
    } finally {
      await other.close();
      await restoreOrganisation(page.request, original);
    }
  });
});

test.describe('numbering', () => {
  type Series = { documentType: string; prefix: string; nextNumber: number; padding: number; preview: string };
  const invoiceSeries = async (page: Page) => (await getData<Series[]>(page.request, '/api/v1/settings/number-series')).find((s) => s.documentType === 'invoice');

  test('the invoice prefix and digits are saved, shown after a reload, and restored', async ({ page }) => {
    const errors = trackErrors(page);
    const original = await invoiceSeries(page);
    expect(original, 'the invoice series exists in 9002').toBeDefined();
    if (!original) return;
    const next = String(original.nextNumber);
    try {
      await page.goto('/settings/numbering');
      const table = page.getByRole('table', { name: 'Document number series' });
      const row = table.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Invoice', exact: true }) });
      await expect(row).toContainText(original.preview);

      await page.getByRole('button', { name: 'Edit the invoice series' }).click();
      const dialog = page.getByRole('dialog', { name: 'Invoice numbering' });
      await expect(field(page, 'Next number')).toHaveValue(next);
      // Validation: a prefix with a space is refused before anything is sent.
      await field(page, 'Prefix').fill('BAD PREFIX');
      await field(page, 'Prefix').blur();
      await expect(field(page, 'Prefix')).toHaveAccessibleDescription(/Up to 20 letters, digits/);
      await field(page, 'Prefix').fill('E2E/');
      await field(page, 'Digits').fill('4');
      await expect(dialog).toContainText(`E2E/${next.padStart(4, '0')}`);
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Invoice numbering saved')).toBeVisible();
      await expect(row).toContainText(`E2E/${next.padStart(4, '0')}`);

      await page.reload();
      await expect(row).toContainText(`E2E/${next.padStart(4, '0')}`);
      const saved = await invoiceSeries(page);
      expect(saved).toMatchObject({ prefix: 'E2E/', padding: 4, nextNumber: original.nextNumber });

      // Restore through the UI.
      await page.getByRole('button', { name: 'Edit the invoice series' }).click();
      await field(page, 'Prefix').fill(original.prefix);
      await field(page, 'Digits').fill(String(original.padding));
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(dialog).toBeHidden();
      await page.reload();
      await expect(row).toContainText(original.preview);
      expect(errors).toEqual([]);
    } finally {
      const now = await invoiceSeries(page);
      if (now && (now.prefix !== original.prefix || now.padding !== original.padding)) {
        const res = await page.request.put('/api/v1/settings/number-series/invoice', { data: { prefix: original.prefix, nextNumber: now.nextNumber, padding: original.padding }, headers: WRITE });
        expect(res.status(), 'restoring the invoice series').toBe(200);
      }
    }
  });
});

test.describe('payment terms', () => {
  type Term = { id: string; name: string; days: number };

  test('a new term is offered on the customer form, a duplicate name is refused, and removing it takes it away', async ({ page }) => {
    const errors = trackErrors(page);
    const name = `E2E term ${String(Date.now()).slice(-6)}`;
    try {
      await page.goto('/settings/payment-terms');
      await page.getByRole('button', { name: 'New payment term' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'New payment term' });
      // Validation before anything is sent.
      await dialog.getByRole('button', { name: 'Add term' }).click();
      await expect(field(page, 'Name')).toHaveAccessibleDescription(/Enter a name/);
      await expect(field(page, 'Days')).toHaveAccessibleDescription(/number of days/);
      await field(page, 'Name').fill(name);
      await field(page, 'Days').fill('37');
      await dialog.getByRole('button', { name: 'Add term' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Payment term added')).toBeVisible();
      const table = page.getByRole('table', { name: 'Payment terms' });
      await expect(table.getByRole('row').filter({ hasText: name })).toContainText('37');

      // A name already in use (names are unique, case-insensitive) is refused with a clear message.
      await page.getByRole('button', { name: 'New payment term' }).first().click();
      await field(page, 'Name').fill(name.toUpperCase());
      await field(page, 'Days').fill('38');
      await dialog.getByRole('button', { name: 'Add term' }).click();
      await expect(dialog.getByRole('alert')).toContainText(/already exists.*Choose another name/);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();

      // The customer form offers the new term.
      await page.goto('/customers/new');
      await expect(field(page, 'Payment terms').locator('option', { hasText: name })).toHaveCount(1);
      await expect(field(page, 'Payment terms').locator('option', { hasText: name })).toHaveAttribute('value', '37');

      // Remove it (with confirmation); it is no longer offered.
      await page.goto('/settings/payment-terms');
      await page.getByRole('button', { name: `Remove ${name}` }).click();
      const confirm = page.getByRole('alertdialog', { name: `Remove ${name}?` });
      await confirm.getByRole('button', { name: 'Remove term' }).click();
      await expect(confirm).toBeHidden();
      await expect(page.getByText('Payment term removed')).toBeVisible();
      await expect(table.getByRole('row').filter({ hasText: name })).toHaveCount(0);
      await page.reload();
      await expect(table).toBeVisible();
      await expect(table.getByRole('row').filter({ hasText: name })).toHaveCount(0);
      await page.goto('/customers/new');
      await expect(field(page, 'Payment terms').locator('option', { hasText: 'Net 30' })).toHaveCount(1);
      await expect(field(page, 'Payment terms').locator('option', { hasText: name })).toHaveCount(0);
      expect(unexpected(errors, 409)).toEqual([]);
    } finally {
      const terms = await getData<Term[]>(page.request, '/api/v1/settings/payment-terms');
      for (const t of terms.filter((x) => x.name.toLowerCase() === name.toLowerCase())) {
        const res = await page.request.delete(`/api/v1/settings/payment-terms/${t.id}`, { headers: WRITE });
        expect(res.ok(), 'removing the test payment term').toBe(true);
      }
    }
  });
});

test.describe('transaction lock', () => {
  async function fillJournal(page: Page, date: string) {
    await field(page, 'Date').fill(date);
    await field(page, 'Reference').fill('E2E lock-date check');
    await pickFromCombobox(page, /^Line 1 account/, 'General Expenses');
    await page.getByLabel('Line 1 debit').fill('100');
    await pickFromCombobox(page, /^Line 2 account/, 'Petty Cash');
    await page.getByLabel('Line 2 credit').fill('100');
    await expect(page.getByRole('button', { name: 'Post journal' })).toBeEnabled();
  }

  test('locking the books refuses an earlier journal (server and form), and reopening clears the lock', async ({ page, context }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    const original = await getData<Org>(page.request, '/api/v1/settings/organisation');
    expect(original.lockDate, 'organisation 9002 starts with open books').toBeNull();
    const lockDate = isoDaysAgo(1);
    const before = isoDaysAgo(2);
    const journalPosts: number[] = [];
    const journal = await context.newPage();
    const journalErrors = trackErrors(journal);
    journal.on('response', (r) => { if (r.url().endsWith('/api/v1/journals') && r.request().method() === 'POST') journalPosts.push(r.status()); });
    try {
      // A journal form opened while the books are still open (it does not know about the lock yet).
      await journal.goto('/accounting/journals/new');
      await expect(journal.getByRole('heading', { level: 1, name: 'New manual journal' })).toBeVisible();
      await fillJournal(journal, before);

      // Lock the books up to yesterday (the form checks its own fields first).
      await page.goto('/settings/lock-date');
      await expect(page.getByText('Books are open')).toBeVisible();
      await page.getByRole('button', { name: 'Lock books' }).click();
      await expect(page.getByRole('alert').filter({ hasText: 'Choose the date to lock the books up to.' })).toBeVisible();
      await field(page, 'Lock up to').fill(lockDate);
      await page.getByRole('button', { name: 'Lock books' }).click();
      await expect(page.getByRole('alert').filter({ hasText: 'Give a reason of at least 3 characters' })).toBeVisible();
      await field(page, 'Reason').fill('E2E test: lock-date check');
      await page.getByRole('button', { name: 'Lock books' }).click();
      const confirm = page.getByRole('alertdialog', { name: `Lock the books up to ${shown(lockDate)}?` });
      await confirm.getByRole('button', { name: 'Lock books' }).click();
      await expect(confirm).toBeHidden();
      await expect(page.getByText(`Books locked up to ${shown(lockDate)}`)).toBeVisible();
      await expect(page.getByText(`Books are locked up to and including ${shown(lockDate)}`)).toBeVisible();
      expect((await getData<Org>(page.request, '/api/v1/settings/organisation')).lockDate).toBe(lockDate);

      // The stale form posts: the server refuses and the form says why, on the date field too.
      await journal.getByRole('button', { name: 'Post journal' }).click();
      const notPosted = journal.getByRole('alert').filter({ hasText: 'Not posted' });
      await expect(notPosted).toContainText(`The books are locked up to ${lockDate}`);
      await expect(field(journal, 'Date')).toHaveAccessibleDescription(new RegExp(`The books are locked up to ${lockDate}`));
      expect(journalPosts).toEqual([422]);
      await expect(journal).toHaveURL(/\/accounting\/journals\/new$/);

      // A fresh form knows the lock date: it explains it and refuses the date without calling the server.
      journal.on('dialog', (d) => void d.accept());
      await journal.goto('/accounting/journals/new');
      await expect(field(journal, 'Date')).toHaveAccessibleDescription(new RegExp(`^The books are locked up to ${shown(lockDate)}\\.$`));
      await fillJournal(journal, before);
      await journal.getByRole('button', { name: 'Post journal' }).click();
      await expect(field(journal, 'Date')).toHaveAccessibleDescription(new RegExp(`^The books are locked up to ${shown(lockDate)}\\. Choose a later date\\.$`));
      expect(journalPosts).toEqual([422]);

      // Reopen the books.
      await page.getByRole('button', { name: 'Reopen books' }).click();
      await expect(page.getByRole('alert').filter({ hasText: 'Give a reason of at least 3 characters' })).toBeVisible();
      await page.getByRole('textbox', { name: 'Reason' }).last().fill('E2E test: reopen after the lock-date check');
      await page.getByRole('button', { name: 'Reopen books' }).click();
      const reopen = page.getByRole('alertdialog', { name: 'Reopen the books?' });
      await reopen.getByRole('button', { name: 'Reopen books' }).click();
      await expect(reopen).toBeHidden();
      await expect(page.getByText('Books reopened')).toBeVisible();
      await expect(page.getByText('Books are open')).toBeVisible();
      expect((await getData<Org>(page.request, '/api/v1/settings/organisation')).lockDate).toBeNull();
      // The history (from the audit log) shows both events with their reasons.
      const history = page.locator('ol').filter({ hasText: 'Reason: E2E test: lock-date check' });
      await expect(history).toContainText(`Locked up to ${shown(lockDate)}`);
      await expect(history).toContainText('Reopened');
      await expect(history).toContainText('Reason: E2E test: reopen after the lock-date check');
      expect(unexpected(errors, 422)).toEqual([]);
      expect(unexpected(journalErrors, 422)).toEqual([]);
    } finally {
      await journal.close();
      await restoreLockDate(page.request, original.lockDate);
    }
  });
});

test.describe('my preferences and the account menu', () => {
  type Prefs = { theme: string; preferences: Record<string, unknown> };
  const isDark = (page: Page) => page.evaluate(() => document.documentElement.classList.contains('dark'));
  const storedPrefs = (page: Page) => getData<Prefs>(page.request, '/api/v1/settings/preferences/me');
  const restorePrefs = async (page: Page, original: Prefs) => {
    const res = await page.request.put('/api/v1/settings/preferences/me', { data: { theme: original.theme, preferences: original.preferences }, headers: WRITE });
    expect(res.status(), 'restoring my preferences').toBe(200);
  };
  /** First and last day of last month as YYYY-MM-DD. */
  const lastMonth = () => {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    const iso = (d: Date) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { from: iso(first), to: iso(last) };
  };

  test('the theme radio is saved to my account (another browser gets it) and the default report period is used by reports', async ({ page, browser }) => {
    const errors = trackErrors(page);
    const original = await storedPrefs(page);
    try {
      await page.goto('/settings/preferences');
      await expect(page.getByRole('heading', { level: 1, name: 'My preferences' })).toBeVisible();

      // Theme: Dark applies at once and is stored in the account.
      await page.getByText('Dark background').click();
      await expect(page.getByRole('radio', { name: /^Dark/ })).toBeChecked();
      await expect(page.getByText('Theme saved')).toBeVisible();
      await expect.poll(() => isDark(page)).toBe(true);
      await expect.poll(async () => (await storedPrefs(page)).theme).toBe('dark');
      await page.reload();
      await expect(page.getByRole('radio', { name: /^Dark/ })).toBeChecked();
      expect(await isDark(page)).toBe(true);

      // Another browser (no local copy) gets the theme from the account.
      const fresh = await browser.newContext({ storageState: authFile('admin', '9002') });
      try {
        const p2 = await fresh.newPage();
        await p2.goto('/settings/preferences');
        await expect(p2.getByRole('radio', { name: /^Dark/ })).toBeChecked();
        await expect.poll(() => isDark(p2)).toBe(true);
      } finally {
        await fresh.close();
      }

      // Back to Light.
      await page.getByText('Light background').click();
      await expect(page.getByRole('radio', { name: /^Light/ })).toBeChecked();
      await expect.poll(() => isDark(page)).toBe(false);
      await expect.poll(async () => (await storedPrefs(page)).theme).toBe('light');

      // Default report period: saved, and a period report opened from the Reports centre uses it.
      await field(page, 'Default period').selectOption('last_month');
      await expect(page.getByText('Default report period saved')).toBeVisible();
      await expect.poll(async () => (await storedPrefs(page)).preferences['reports.defaultPeriod']).toBe('last_month');
      const { from, to } = lastMonth();
      await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: 'Reports', exact: true }).click();
      await page.getByRole('main').getByRole('link', { name: /^Profit and loss/ }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Profit and loss' })).toBeVisible();
      await expect(field(page, 'Period')).toHaveValue('last_month');
      await expect(field(page, 'From')).toHaveValue(from);
      await expect(field(page, 'To')).toHaveValue(to);
      await expect(page.getByRole('main')).toContainText(`From ${shown(from)} to ${shown(to)}`);
      await page.goto('/settings/preferences');
      await expect(field(page, 'Default period')).toHaveValue('last_month');
      await field(page, 'Default period').selectOption('fy_to_date');
      await expect(page.getByText('Default report period saved')).toBeVisible();
      await expect.poll(async () => (await storedPrefs(page)).preferences['reports.defaultPeriod']).toBe('fy_to_date');
      expect(errors).toEqual([]);
    } finally {
      await restorePrefs(page, original);
    }
  });

  test('a report opened directly (bookmark or reload) shows my default period in its filters, matching the figures', async ({ page }) => {
    const original = await storedPrefs(page);
    try {
      const res = await page.request.put('/api/v1/settings/preferences/me', { data: { theme: original.theme, preferences: { ...original.preferences, 'reports.defaultPeriod': 'last_month' } }, headers: WRITE });
      expect(res.status()).toBe(200);
      const { from, to } = lastMonth();
      await page.goto('/reports/profit-and-loss');
      // The report runs for last month …
      await expect(page.getByRole('main')).toContainText(`From ${shown(from)} to ${shown(to)}`);
      // … and the filter bar must say so too (not "Financial year to date").
      await expect(field(page, 'Period')).toHaveValue('last_month');
      await expect(field(page, 'From')).toHaveValue(from);
      await expect(field(page, 'To')).toHaveValue(to);
    } finally {
      await restorePrefs(page, original);
    }
  });

  test('the account menu at the bottom of the sidebar switches Light / Dark / System, keeps it after a reload, and opens its pages', async ({ page }) => {
    const errors = trackErrors(page);
    const original = await storedPrefs(page);
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' });
    const openMenu = async () => {
      await sidebar.getByRole('button', { name: /^Account menu/ }).click();
      await expect(page.getByRole('menu')).toBeVisible();
    };
    try {
      await page.emulateMedia({ colorScheme: 'light' });
      await page.goto('/dashboard');
      // The header has no theme switch and no account menu; both live in the sidebar's account menu.
      await expect(page.locator('header').getByRole('button', { name: /theme|dark|light|account menu/i })).toHaveCount(0);

      await openMenu();
      await expect(page.getByRole('menu')).toContainText('Asha Admin');
      await expect(page.getByRole('menu')).toContainText('Admin · Beta Services (test organisation)');
      await page.getByRole('menuitem', { name: /^Dark/ }).click();
      await expect.poll(() => isDark(page)).toBe(true);
      await expect.poll(async () => (await storedPrefs(page)).theme).toBe('dark');
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await isDark(page)).toBe(true);
      await openMenu();
      await expect(page.getByRole('menuitem', { name: /^Dark/ }).getByLabel('selected')).toBeVisible();

      // System follows the device: dark device → dark, light device → light.
      await page.getByRole('menuitem', { name: /^System/ }).click();
      await expect.poll(async () => (await storedPrefs(page)).theme).toBe('system');
      await expect.poll(() => isDark(page)).toBe(false);
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect.poll(() => isDark(page)).toBe(true);
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await isDark(page)).toBe(true);
      await page.emulateMedia({ colorScheme: 'light' });
      await expect.poll(() => isDark(page)).toBe(false);

      // Light, kept after a reload even on a dark device.
      await openMenu();
      await page.getByRole('menuitem', { name: /^Light/ }).click();
      await expect.poll(async () => (await storedPrefs(page)).theme).toBe('light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await isDark(page)).toBe(false);
      await page.emulateMedia({ colorScheme: 'light' });

      // The menu's links lead to real pages.
      for (const [item, heading] of [['My preferences', 'My preferences'], ['Organisation profile', 'Organisation profile'], ['Sessions and permissions', 'Security & Users']] as const) {
        await openMenu();
        await page.getByRole('menuitem', { name: item }).click();
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      }
      expect(errors).toEqual([]);
    } finally {
      await restorePrefs(page, original);
    }
  });
});

test.afterAll(async ({ browser }) => {
  // Safety net: the books of 9002 are never left locked by this file.
  const ctx = await browser.newContext({ storageState: authFile('admin', '9002') });
  try {
    const org = await getData<Org>(ctx.request, '/api/v1/settings/organisation');
    expect(org.lockDate, 'organisation 9002 must not be left with a lock date').toBeNull();
  } finally {
    await ctx.close();
  }
});
