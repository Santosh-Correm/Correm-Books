import { expect, test, type Locator, type Page } from '@playwright/test';
import { authFile, field, pickFromCombobox, settle, trackErrors } from './support';

test.use({ storageState: authFile('admin', '9001') });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newStamp = () => String(Date.now() % 1_000_000).padStart(6, '0');
const labelIn = (scope: Locator, name: string) => scope.getByLabel(new RegExp(`^\\s*${esc(name)}\\s*\\*?\\s*$`));
const headerOf = (page: Page) => page.getByRole('heading', { level: 1 }).locator('xpath=..');
/** The value under a stat tile's label. */
const tile = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('xpath=..');
/** Today as the statement file writes it (DD/MM/YYYY, local time like the app). */
const statementDate = () => {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear())}`;
};

/** Adds a bank account (never the primary one) and returns its id; the app opens the account's page. */
async function addBankAccount(page: Page, name: string, accountNumber: string): Promise<string> {
  await page.goto('/banking');
  await page.getByRole('button', { name: 'Add account' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Add a bank or credit card account' });
  await expect(labelIn(dlg, 'Bank account')).toBeChecked();
  await labelIn(dlg, 'Account name').fill(name);
  await labelIn(dlg, 'Bank name').fill('E2E Test Bank');
  await labelIn(dlg, 'Account holder').fill('E2E Holder');
  await labelIn(dlg, 'Account number').fill(accountNumber);
  await labelIn(dlg, 'IFSC').fill('HDFC0001234');
  await labelIn(dlg, 'Branch').fill('E2E Branch');
  await expect(labelIn(dlg, 'Primary account of the organisation')).not.toBeChecked();
  await dlg.getByRole('button', { name: 'Add account' }).click();
  await page.waitForURL(/\/banking\/accounts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(tile(page, 'Balance in CORREM BOOKS')).toContainText('₹0.00');
  return page.url().split('/').pop() ?? '';
}

/** Records a transfer between two of the accounts and returns the transfer's page address. */
async function recordTransfer(page: Page, fromId: string, toName: string, amount: string, reference: string): Promise<string> {
  await page.goto(`/banking/transfers/new?fromAccountId=${fromId}`);
  await settle(page);
  await expect(field(page, 'From account')).toHaveValue(fromId);
  await field(page, 'To account').selectOption({ label: toName });
  await field(page, 'Amount (₹)').fill(amount);
  await field(page, 'Reference').fill(reference);
  await field(page, 'Description').fill('E2E transfer between test accounts');
  await page.getByRole('button', { name: 'Record transfer' }).click();
  await page.waitForURL(/\/banking\/transfers\/[0-9a-f-]{36}$/);
  return page.url();
}

/** Balance cell of an account on the banking overview. */
const overviewBalance = (page: Page, name: string) =>
  page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) }).getByRole('cell').nth(4);

test('bank accounts are added with their balance; a transfer moves both balances and voiding it restores them', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const nameA = `E2E Bank A ${stamp}`;
  const nameB = `E2E Bank B ${stamp}`;
  const idA = await addBankAccount(page, nameA, `5100${stamp}`);
  // Bank details are shown with the account number masked (last four digits only)
  const details = page.getByText('IFSC HDFC0001234');
  await expect(details).toContainText(`${stamp.slice(-4)} · IFSC HDFC0001234 · E2E Branch`);
  await expect(details).toContainText('E2E Test Bank');
  await expect(page.getByRole('main')).not.toContainText(`5100${stamp}`);
  const idB = await addBankAccount(page, nameB, `5200${stamp}`);

  // Both appear on the overview with a zero balance
  await page.goto('/banking');
  await expect(overviewBalance(page, nameA)).toHaveText('₹0.00');
  await expect(overviewBalance(page, nameB)).toHaveText('₹0.00');
  // ...and in the chart of accounts as bank accounts
  await page.goto(`/accounting/chart-of-accounts/${idA}`);
  await expect(page.getByRole('heading', { level: 1, name: nameA })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Asset · Bank');

  // Transfer 2,500 from A to B
  const reference = `E2E-TR-${stamp}`;
  const transferUrl = await recordTransfer(page, idA, nameB, '2500', reference);
  await expect(page.getByRole('heading', { level: 1, name: 'Transfer of ₹2,500.00' })).toBeVisible();
  await expect(headerOf(page)).toContainText('Posted');
  await expect(page.getByRole('main')).toContainText(`${nameA} → ${nameB}`);

  await page.goto('/banking');
  await expect(overviewBalance(page, nameA)).toHaveText('-₹2,500.00');
  await expect(overviewBalance(page, nameB)).toHaveText('₹2,500.00');
  await page.goto(`/banking/accounts/${idB}`);
  await expect(tile(page, 'Balance in CORREM BOOKS')).toContainText('₹2,500.00');
  await page.goto(`/banking/transfers?accountId=${idA}`);
  await expect(page.getByRole('row').filter({ hasText: reference })).toContainText('Posted');

  // Void the transfer: both balances go back to zero
  await page.goto(transferUrl);
  await page.getByRole('button', { name: 'Void', exact: true }).click();
  const dlg = page.getByRole('alertdialog', { name: 'Void this transfer?' });
  await dlg.getByRole('button', { name: 'Void transfer' }).click();
  await expect(dlg.getByText('Give a reason of at least 3 characters.')).toBeVisible();
  await labelIn(dlg, 'Reason').fill('E2E: recorded against the wrong account');
  await dlg.getByRole('button', { name: 'Void transfer' }).click();
  await expect(page.getByText('This transfer is void')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Void', exact: true })).toHaveCount(0);

  await page.goto('/banking');
  await expect(overviewBalance(page, nameA)).toHaveText('₹0.00');
  await expect(overviewBalance(page, nameB)).toHaveText('₹0.00');
  await page.goto(`/banking/transfers?accountId=${idA}`);
  await expect(page.getByRole('row').filter({ hasText: reference })).toContainText('Void');
  expect(errors).toEqual([]);
});

test('a CSV statement is imported; lines are matched, categorised, excluded and restored; the account is reconciled and the reconciliation undone', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const source = `E2E Bank S ${stamp}`;
  const target = `E2E Bank R ${stamp}`;
  const idS = await addBankAccount(page, source, `5300${stamp}`);
  const idR = await addBankAccount(page, target, `5400${stamp}`);

  // A transfer of 1,234.56 into R is already in the books (the statement's deposit will match it)
  await recordTransfer(page, idS, target, '1234.56', `E2E-UTR-${stamp}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Transfer of ₹1,234.56' })).toBeVisible();

  // Import a three-line statement into R
  const date = statementDate();
  const csv = [
    'Date,Narration,Ref No,Withdrawal,Deposit',
    `${date},E2E transfer in ${stamp},UTR${stamp},,"1,234.56"`,
    `${date},E2E bank charges ${stamp},CHG${stamp},450.00,`,
    `${date},E2E duplicate debit ${stamp},DUP${stamp},99.00,`,
    `${date},Closing balance,,,`,
  ].join('\r\n');
  await page.goto(`/banking/accounts/${idR}`);
  await page.getByRole('button', { name: 'Import statement' }).first().click();
  const imp = page.getByRole('dialog', { name: `Import a statement · ${target}` });
  await labelIn(imp, 'Statement file (CSV)').setInputFiles({ name: `e2e-statement-${stamp}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(labelIn(imp, 'Date')).toHaveValue('Date');
  await expect(labelIn(imp, 'Date format')).toHaveValue('DD/MM/YYYY');
  await expect(labelIn(imp, 'Description')).toHaveValue('Narration');
  await expect(labelIn(imp, 'Reference')).toHaveValue('Ref No');
  await expect(labelIn(imp, 'Withdrawal (debit)')).toHaveValue('Withdrawal');
  await expect(labelIn(imp, 'Deposit (credit)')).toHaveValue('Deposit');
  await expect(imp.getByText('3 rows ready · 1 without an amount')).toBeVisible();
  await imp.getByRole('button', { name: 'Import 3 lines' }).click();
  const done = page.getByRole('dialog', { name: 'Statement imported' });
  await expect(done.getByText('Imported', { exact: true }).locator('xpath=..')).toContainText('3');
  await expect(done.getByText('Rows in the file').locator('xpath=..')).toContainText('4');
  await done.getByRole('button', { name: 'Review lines' }).click();
  await expect(done).toBeHidden();

  const review = page.getByRole('table', { name: `Statement lines to review, ${target}` });
  const line = (text: string) => review.getByRole('row').filter({ hasText: text });
  await expect(line(`E2E transfer in ${stamp}`)).toContainText('₹1,234.56');
  await expect(line(`E2E bank charges ${stamp}`)).toContainText('₹450.00');
  await expect(line(`E2E duplicate debit ${stamp}`)).toContainText('₹99.00');
  await expect(tile(page, 'Lines to review')).toContainText('3');

  // Match the deposit to the transfer already in the books
  await line(`E2E transfer in ${stamp}`).getByRole('button', { name: /^Review/ }).click();
  const rv = page.getByRole('dialog', { name: 'Review statement line' });
  await expect(rv.getByRole('tab', { name: 'Match a transaction (1 found)' })).toHaveAttribute('aria-selected', 'true');
  const candidates = rv.getByRole('table', { name: 'Ledger entries that could match this statement line' });
  await expect(candidates.getByRole('row').filter({ hasText: 'Bank transfer' })).toContainText('₹1,234.56');
  await candidates.getByRole('radio').first().check();
  await rv.getByRole('button', { name: /^Match to / }).click();
  await expect(rv).toBeHidden();
  await expect(page.getByText('Statement line matched').first()).toBeVisible();
  await expect(line(`E2E transfer in ${stamp}`)).toHaveCount(0);

  // Categorise the bank charge to an expense account (a posting is made)
  await line(`E2E bank charges ${stamp}`).getByRole('button', { name: /^Review/ }).click();
  await expect(rv).toBeVisible();
  await rv.getByRole('tab', { name: 'Categorise' }).click();
  await expect(rv.getByRole('radio', { name: 'Expense or other account' })).toBeChecked();
  await rv.getByRole('button', { name: 'Categorise' }).click();
  await expect(rv.getByText('Choose the account')).toBeVisible();
  await pickFromCombobox(page, /^Account/, 'Bank Fees and Charges');
  await labelIn(rv, 'Notes').fill('E2E: monthly bank charge');
  await rv.getByRole('button', { name: 'Categorise' }).click();
  await expect(rv).toBeHidden();
  await expect(page.getByText('Statement line categorised').first()).toBeVisible();
  await expect(line(`E2E bank charges ${stamp}`)).toHaveCount(0);

  // Exclude the duplicate, then restore it to review
  await line(`E2E duplicate debit ${stamp}`).getByRole('button', { name: /^More actions for line/ }).click();
  await page.getByRole('menuitem', { name: 'Exclude (not a real movement)' }).click();
  await expect(page.getByText('Line excluded').first()).toBeVisible();
  await expect(line(`E2E duplicate debit ${stamp}`)).toHaveCount(0);
  await expect(page.getByText('Every imported line is explained.')).toBeVisible();

  await page.goto(`/banking/accounts/${idR}?tab=transactions`);
  const all = page.getByRole('table', { name: `All statement lines, ${target}` });
  const anyLine = (text: string) => all.getByRole('row').filter({ hasText: text });
  await expect(anyLine(`E2E transfer in ${stamp}`)).toContainText('Matched');
  await expect(anyLine(`E2E transfer in ${stamp}`).getByRole('link', { name: 'Matched ledger entry' })).toBeVisible();
  await expect(anyLine(`E2E bank charges ${stamp}`)).toContainText('Categorised');
  await expect(anyLine(`E2E bank charges ${stamp}`)).toContainText('Posted to an account');
  await expect(anyLine(`E2E bank charges ${stamp}`)).toContainText('Bank Fees and Charges');
  await expect(anyLine(`E2E duplicate debit ${stamp}`)).toContainText('Excluded');
  await anyLine(`E2E duplicate debit ${stamp}`).getByRole('button', { name: /^More actions for line/ }).click();
  await page.getByRole('menuitem', { name: 'Restore to review' }).click();
  await expect(page.getByText('Line restored to review').first()).toBeVisible();
  await expect(anyLine(`E2E duplicate debit ${stamp}`)).toContainText('Uncategorised');
  await page.goto(`/banking/accounts/${idR}`);
  await expect(review.getByRole('row').filter({ hasText: `E2E duplicate debit ${stamp}` })).toContainText('₹99.00');

  // Balance and journal: 1,234.56 in − 450.00 charge = 784.56; the charge is posted against R
  await expect(tile(page, 'Balance in CORREM BOOKS')).toContainText('₹784.56');
  await page.goto(`/accounting/journals?accountId=${idR}`);
  const journals = page.getByRole('table', { name: 'Journal entries' });
  await expect(journals.getByRole('row').filter({ hasText: '₹450.00' })).toHaveCount(1);
  await expect(journals.getByRole('row').filter({ hasText: '₹1,234.56' })).toHaveCount(1);

  // Reconcile R against a statement closing at 784.56
  await page.goto(`/banking/accounts/${idR}?tab=reconciliations`);
  await page.getByRole('button', { name: 'Reconcile', exact: true }).first().click();
  const start = page.getByRole('dialog', { name: `Reconcile ${target}` });
  await labelIn(start, 'Closing balance (₹)').fill('784.56');
  await start.getByRole('button', { name: 'Start reconciling' }).click();
  await page.waitForURL(/\/banking\/reconciliations\/[0-9a-f-]{36}$/);
  await expect(headerOf(page)).toContainText('In progress');
  const complete = page.getByRole('button', { name: 'Complete reconciliation' });
  await expect(complete).toBeDisabled();
  const txns = page.getByRole('table', { name: new RegExp(`^Transactions for the reconciliation of ${esc(target)}`) });
  await expect(txns.getByRole('row')).toHaveCount(3);
  await page.getByRole('checkbox', { name: 'Tick all shown transactions' }).click();
  await expect(page.getByText('Balanced: statement closing balance equals the cleared balance.')).toBeVisible();
  await expect(tile(page, 'Cleared balance (preview)')).toContainText('₹784.56');
  await complete.click();
  await page.getByRole('alertdialog', { name: 'Complete this reconciliation?' }).getByRole('button', { name: 'Complete' }).click();
  await expect(headerOf(page)).toContainText('Reconciled');
  await expect(page.getByRole('table', { name: /^Transactions for the reconciliation/ }).getByRole('row')).toHaveCount(3);

  // The account shows it as last reconciled
  await page.goto(`/banking/accounts/${idR}?tab=reconciliations`);
  await expect(tile(page, 'Last reconciled')).not.toContainText('Never');
  await expect(page.getByRole('table', { name: `Reconciliations of ${target}` })).toContainText('Reconciled');

  // Undo it: back in progress with its ticks kept
  await page.getByRole('link', { name: /^View/ }).first().click();
  await page.waitForURL(/\/banking\/reconciliations\/[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: 'Undo reconciliation' }).click();
  await page.getByRole('alertdialog', { name: 'Undo this reconciliation?' }).getByRole('button', { name: 'Undo reconciliation' }).click();
  await expect(headerOf(page)).toContainText('In progress');
  await expect(page.getByText('Reconciliation reopened').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Complete reconciliation' })).toBeEnabled();
  await page.goto(`/banking/accounts/${idR}`);
  await expect(tile(page, 'Last reconciled')).toContainText('Never');
  expect(errors).toEqual([]);
});

test.describe('staff role', () => {
  test.use({ storageState: authFile('staff', '9001') });

  test('staff have no Banking in the navigation and a direct address is refused by the app and the server', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/dashboard');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Expenses' })).toBeVisible();
    await expect(nav.getByRole('link', { name: /^Banking/ })).toHaveCount(0);

    for (const path of ['/banking', '/banking/transfers', '/banking/transfers/new']) {
      await page.goto(path);
      await expect(page.getByText('You do not have access to this')).toBeVisible();
      await expect(page.getByRole('button', { name: /Add account|Record transfer/ })).toHaveCount(0);
    }
    const res = await page.request.get('/api/v1/bank-accounts');
    expect(res.status()).toBe(403);
    expect(errors).toEqual([]);
  });
});
