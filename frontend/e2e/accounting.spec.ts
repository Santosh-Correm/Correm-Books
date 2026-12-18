import { expect, test, type Locator, type Page } from '@playwright/test';
import { authFile, field, pickFromCombobox, settle, trackErrors } from './support';

test.use({ storageState: authFile('admin', '9001') });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newStamp = () => String(Date.now() % 1_000_000).padStart(6, '0');
/** A control by its visible label inside a dialog (the page behind a modal is not searched). */
const labelIn = (scope: Locator, name: string) => scope.getByLabel(new RegExp(`^\\s*${esc(name)}\\s*\\*?\\s*$`));
/** The page title and the status badges beside it. */
const headerOf = (page: Page) => page.getByRole('heading', { level: 1 }).locator('xpath=..');
/** A table row holding a link with exactly this text. */
const rowWithLink = (page: Page, text: string) => page.getByRole('row').filter({ has: page.getByRole('link', { name: text, exact: true }) });

/** Adds an expense account from the chart of accounts and returns its detail-page id. */
async function createExpenseAccount(page: Page, name: string, code: string): Promise<string> {
  await page.goto('/accounting/chart-of-accounts');
  await page.getByRole('button', { name: 'New account' }).click();
  const dlg = page.getByRole('dialog', { name: 'New account' });
  await labelIn(dlg, 'Account type').selectOption('expense');
  await labelIn(dlg, 'Account code').fill(code);
  await labelIn(dlg, 'Account name').fill(name);
  await labelIn(dlg, 'Description').fill('Made by the accounting end-to-end test');
  await dlg.getByRole('button', { name: 'Save account' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText('Account created').first()).toBeVisible();
  const row = rowWithLink(page, name);
  await expect(row).toContainText(code);
  await expect(row).toContainText('Expense');
  await expect(row).toContainText('₹0.00');
  await row.getByRole('link', { name, exact: true }).click();
  await page.waitForURL(/\/accounting\/chart-of-accounts\/[0-9a-f-]{36}$/);
  return page.url().split('/').pop() ?? '';
}

/** The trial balance is balanced and the full ledger check finds no unbalanced entry (both from the backend). */
async function expectLedgerBalanced(page: Page) {
  await page.goto('/accounting/trial-balance');
  await settle(page);
  await expect(headerOf(page)).toContainText('Balanced');
  await expect(headerOf(page)).not.toContainText('Not balanced');
  await page.getByRole('button', { name: /^(Run check|Check again)$/ }).click();
  await expect(page.getByText('Ledger balances', { exact: true })).toBeVisible();
  await expect(page.getByText(/^0$/).locator('xpath=..').filter({ hasText: 'unbalanced' })).toBeVisible();
}

test('an account is created, renamed, opened, deactivated and reactivated; an unused account is deleted; a system account offers no deactivate or delete', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const name = `E2E Exp ${stamp}`;
  const renamed = `E2E Exp ${stamp} renamed`;
  const code = `E${stamp}`;

  const id = await createExpenseAccount(page, name, code);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

  // Rename from the chart of accounts row menu
  await page.goto('/accounting/chart-of-accounts');
  await page.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: `Edit ${name}` });
  await expect(labelIn(edit, 'Account name')).toHaveValue(name);
  await labelIn(edit, 'Account name').fill(renamed);
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole('link', { name: renamed, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);

  // Detail page: details, balance, active
  await page.getByRole('link', { name: renamed, exact: true }).click();
  await page.waitForURL(`**/accounting/chart-of-accounts/${id}`);
  await expect(page.getByRole('heading', { level: 1, name: renamed })).toBeVisible();
  await expect(page.getByText(`${code} · Expense · Expense`)).toBeVisible();
  await expect(headerOf(page)).toContainText('Active');
  await expect(page.getByText('Balance as of today').locator('xpath=..')).toContainText('₹0.00');
  await expect(page.getByRole('main')).toContainText('Made by the accounting end-to-end test');

  // Deactivate, then activate again
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Mark as inactive' }).click();
  await page.getByRole('alertdialog', { name: `Mark ${renamed} as inactive?` }).getByRole('button', { name: 'Mark inactive' }).click();
  await expect(headerOf(page)).toContainText('Inactive');
  // An inactive account is listed only under the inactive filter
  await page.goto('/accounting/chart-of-accounts?status=inactive');
  await expect(rowWithLink(page, renamed)).toContainText('Inactive');
  await page.goto('/accounting/chart-of-accounts');
  await settle(page);
  await expect(page.getByRole('link', { name: renamed, exact: true })).toHaveCount(0);
  await page.goto(`/accounting/chart-of-accounts/${id}`);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Mark as active' }).click();
  await page.getByRole('alertdialog', { name: `Mark ${renamed} as active?` }).getByRole('button', { name: 'Mark active' }).click();
  await expect(headerOf(page)).not.toContainText('Inactive');
  await expect(headerOf(page)).toContainText('Active');

  // An unused account is deleted
  const temp = `E2E Temp ${stamp}`;
  await createExpenseAccount(page, temp, `T${stamp}`);
  await page.goto('/accounting/chart-of-accounts');
  await page.getByRole('button', { name: `Actions for ${temp}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog', { name: `Delete ${temp}?` }).getByRole('button', { name: 'Delete account' }).click();
  await expect(page.getByText('Account deleted').first()).toBeVisible();
  await expect(page.getByRole('link', { name: temp, exact: true })).toHaveCount(0);
  await page.goto('/accounting/chart-of-accounts?status=all');
  await settle(page);
  await expect(page.getByRole('link', { name: temp, exact: true })).toHaveCount(0);

  // A system account offers no deactivate or delete
  await page.getByRole('button', { name: 'Actions for Petty Cash' }).click();
  await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Mark as|Delete/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});

test('a balanced manual journal posts, appears in the list and the general ledger with a running balance, its account cannot be deleted, and it can be reversed only once', async ({ page, context }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const name = `E2E JV Exp ${stamp}`;
  const accountId = await createExpenseAccount(page, name, `J${stamp}`);
  const reference = `E2E-JV-${stamp}`;

  // Dr the new expense account 1,500 / Cr Petty Cash 1,500
  await page.goto('/accounting/journals/new');
  await settle(page);
  await field(page, 'Reference').fill(reference);
  await field(page, 'Notes').fill('E2E: monthly accrual');
  await pickFromCombobox(page, /^Line 1 account/, name);
  await page.getByLabel('Line 1 description').fill('Accrued cost');
  await page.getByLabel('Line 1 debit').fill('1500');
  await pickFromCombobox(page, /^Line 2 account/, 'Petty Cash');
  await page.getByLabel('Line 2 credit').fill('1500');
  await expect(page.getByText('Debits equal credits.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Post journal' }).click();
  await page.waitForURL(/\/accounting\/journals\/[0-9a-f-]{36}$/);
  const journalUrl = page.url();
  const heading = page.getByRole('heading', { level: 1, name: /^Journal #/ });
  await expect(heading).toBeVisible();
  const entryNo = ((await heading.textContent()) ?? '').replace(/^Journal #/, '').trim();
  expect(entryNo).not.toBe('');
  await expect(headerOf(page)).toContainText('Posted');
  await expect(page.getByRole('main')).toContainText(reference);
  const lines = page.getByRole('table', { name: `Lines of journal #${entryNo}` });
  await expect(lines.getByRole('row').filter({ hasText: name })).toContainText('₹1,500.00');
  await expect(lines.getByRole('row').filter({ hasText: 'Petty Cash' })).toContainText('₹1,500.00');
  await expect(lines.getByRole('row', { name: /Total/ })).toContainText('₹1,500.00');

  // The journal list (filtered by the new account) shows it
  await page.goto(`/accounting/journals?accountId=${accountId}`);
  const listRow = rowWithLink(page, `#${entryNo}`);
  await expect(listRow).toContainText(reference);
  await expect(listRow).toContainText('₹1,500.00');
  await expect(listRow).toContainText('Posted');
  await expect(listRow).toContainText('Manual journal');

  // A used account cannot be deleted (the backend refuses; it stays in the chart)
  await page.goto(`/accounting/chart-of-accounts/${accountId}`);
  await expect(page.getByText('Balance as of today').locator('xpath=..')).toContainText('₹1,500.00');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog', { name: `Delete ${name}?` }).getByRole('button', { name: 'Delete account' }).click();
  await expect(page.getByText('Could not delete this account').first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

  // A second tab opens the journal before it is reversed (used below to try a second reversal)
  const stale = await context.newPage();
  await stale.goto(journalUrl);
  await expect(stale.getByRole('button', { name: 'Reverse', exact: true })).toBeVisible();

  // Reverse it
  await page.goto(journalUrl);
  await page.getByRole('button', { name: 'Reverse', exact: true }).click();
  const rev = page.getByRole('alertdialog', { name: `Reverse journal #${entryNo}?` });
  await rev.getByRole('button', { name: 'Post reversal' }).click();
  await expect(rev.getByText('Enter a reason of at least 3 characters.')).toBeVisible();
  await labelIn(rev, 'Reason').fill('E2E: accrual no longer needed');
  await rev.getByRole('button', { name: 'Post reversal' }).click();
  await expect(rev).toBeHidden();
  const reversedNote = page.getByText('This entry has been reversed');
  await expect(reversedNote).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reverse', exact: true })).toHaveCount(0);
  const reversalLink = page.getByRole('link', { name: /^journal #/ });
  const reversalNo = ((await reversalLink.textContent()) ?? '').replace(/^journal #/, '').trim();
  expect(reversalNo).not.toBe(entryNo);

  // The server refuses a second reversal (from the tab still showing the button)
  await stale.getByRole('button', { name: 'Reverse', exact: true }).click();
  const again = stale.getByRole('alertdialog', { name: `Reverse journal #${entryNo}?` });
  await labelIn(again, 'Reason').fill('E2E: second attempt must be refused');
  await again.getByRole('button', { name: 'Post reversal' }).click();
  await expect(again.getByText('Not reversed')).toBeVisible();
  await expect(again).toContainText('This journal entry has already been reversed.');
  await again.getByRole('link', { name: 'View the reversal' }).click();
  await stale.waitForURL(/\/accounting\/journals\/[0-9a-f-]{36}$/);
  await expect(stale.getByRole('heading', { level: 1, name: `Journal #${reversalNo}` })).toBeVisible();
  await expect(headerOf(stale)).toContainText('Reversal entry');
  await expect(stale.getByRole('link', { name: `Journal #${entryNo}` })).toBeVisible();
  await expect(stale.getByRole('button', { name: 'Reverse', exact: true })).toHaveCount(0);
  await stale.close();

  // General ledger of the account: opening 0, +1,500 then −1,500, with the running balance
  await page.goto(`/accounting/general-ledger?accountId=${accountId}`);
  const gl = page.getByRole('table', { name: new RegExp(`^General ledger of ${esc(name)}`) });
  await expect(gl).toBeVisible();
  await expect(gl.getByRole('row').filter({ hasText: 'Opening balance' })).toContainText('₹0.00');
  const posted = gl.getByRole('row').filter({ has: page.getByRole('link', { name: `#${entryNo}`, exact: true }) });
  const reversal = gl.getByRole('row').filter({ has: page.getByRole('link', { name: `#${reversalNo}`, exact: true }) });
  await expect(posted.getByRole('cell').nth(4)).toHaveText('₹1,500.00');
  await expect(posted.getByRole('cell').nth(6)).toHaveText('₹1,500.00');
  await expect(reversal.getByRole('cell').nth(5)).toHaveText('₹1,500.00');
  await expect(reversal.getByRole('cell').nth(6)).toHaveText('₹0.00');
  await expect(gl.getByRole('row').filter({ hasText: 'Closing balance' })).toContainText('₹0.00');
  await expect(page.getByText('Postings in the period').locator('xpath=..')).toContainText('2');

  // Every posting balances
  await expectLedgerBalanced(page);

  // The refused second reversal (409) and refused delete are expected; nothing else may fail.
  expect(errors.filter((e) => !/status of 409/.test(e))).toEqual([]);
});

test('an unbalanced journal is refused before anything is sent to the server', async ({ page }) => {
  const errors = trackErrors(page);
  let journalPosts = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/journals') journalPosts++;
  });
  await page.goto('/accounting/journals/new');
  await settle(page);
  const post = page.getByRole('button', { name: 'Post journal' });
  await expect(post).toBeDisabled();
  await expect(page.getByText('Enter amounts on at least two lines.')).toBeVisible();

  await pickFromCombobox(page, /^Line 1 account/, 'Petty Cash');
  await page.getByLabel('Line 1 debit').fill('1000');
  await pickFromCombobox(page, /^Line 2 account/, 'General Expenses');
  await page.getByLabel('Line 2 credit').fill('900');
  await expect(post).toBeDisabled();
  await expect(page.getByText('Debits must equal credits before the journal can be posted.')).toBeVisible();
  await expect(page.getByText('Out of balance: debits are higher by the difference shown.')).toBeVisible();
  const check = page.getByRole('region', { name: 'Balance check' });
  await expect(check).toContainText('₹1,000.00');
  await expect(check).toContainText('₹900.00');
  await expect(check).toContainText('₹100.00');
  // Enter in a field does not submit a disabled form either
  await page.getByLabel('Line 2 credit').press('Enter');

  // A line with both a debit and a credit is refused too
  await page.getByLabel('Line 2 credit').fill('1000');
  await page.getByLabel('Line 1 credit').fill('5');
  await expect(page.getByText('A line cannot have both a debit and a credit.')).toBeVisible();
  await expect(post).toBeDisabled();

  // Balanced again: the button becomes available (not pressed: nothing is posted by this test)
  await page.getByLabel('Line 1 credit').fill('');
  await expect(page.getByText('Debits equal credits.', { exact: true })).toBeVisible();
  await expect(post).toBeEnabled();
  expect(journalPosts).toBe(0);
  await expect(page).toHaveURL(/\/accounting\/journals\/new$/);
  expect(errors).toEqual([]);
});

test('trial balance is balanced and the ledger check reports that the ledger balances', async ({ page }) => {
  const errors = trackErrors(page);
  await expectLedgerBalanced(page);
  const tb = page.getByRole('table', { name: /^Trial balance as of / });
  await expect(tb).toBeVisible();
  // The totals row has equal debits and credits
  const totals = tb.getByRole('row').filter({ hasText: 'Total' }).last();
  const [debit, credit] = await Promise.all([totals.getByRole('cell').nth(1).textContent(), totals.getByRole('cell').nth(2).textContent()]);
  expect(debit).toBe(credit);
  // An account name opens its general ledger
  await tb.getByRole('link', { name: 'Petty Cash', exact: true }).click();
  await page.waitForURL(/\/accounting\/general-ledger\?accountId=/);
  await expect(page.getByRole('table', { name: /^General ledger of Petty Cash/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe('viewer role', () => {
  test.use({ storageState: authFile('viewer', '9001') });

  test('a viewer sees the accounting lists and reports but no create, edit or reverse action', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/accounting/chart-of-accounts');
    await expect(page.getByRole('heading', { level: 1, name: 'Chart of accounts' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Petty Cash', exact: true })).toBeVisible();
    await settle(page);
    await expect(page.getByRole('button', { name: 'New account' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Actions for Petty Cash' }).click();
    await expect(page.getByRole('menuitem', { name: 'View transactions' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Edit|Mark as|Delete/ })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'View transactions' }).click();
    await page.waitForURL(/\/accounting\/chart-of-accounts\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Petty Cash' })).toBeVisible();
    await settle(page);
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0);

    // Manual journals are listed; none can be created or reversed
    await page.goto('/accounting/journals?sourceModule=accounting');
    await expect(page.getByRole('table', { name: 'Journal entries' })).toBeVisible();
    await settle(page);
    await expect(page.getByRole('link', { name: 'New manual journal' })).toHaveCount(0);
    const first = page.getByRole('table', { name: 'Journal entries' }).getByRole('link', { name: /^#/ }).first();
    await first.click();
    await expect(page.getByRole('heading', { level: 1, name: /^Journal #/ })).toBeVisible();
    await settle(page);
    await expect(page.getByRole('button', { name: 'Reverse', exact: true })).toHaveCount(0);

    // A deep link to the create page is refused
    await page.goto('/accounting/journals/new');
    await expect(page.getByText('You do not have access to this')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Post journal' })).toHaveCount(0);

    // Reports are readable
    await page.goto('/accounting/trial-balance');
    await expect(headerOf(page)).toContainText('Balanced');
    expect(errors).toEqual([]);
  });
});
