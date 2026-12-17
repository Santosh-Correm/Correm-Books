/**
 * Banking (Module 6) across modules: bank account (encrypted number) →
 * transfers → statement import (duplicates skipped) → matching to payments
 * recorded in Sales → categorising as postings, transfers and customer /
 * vendor payments (which settle invoices and bills) → reconciliation, with
 * the reversal guard protecting reconciled transactions.
 * Uses the dedicated test organisations 9001/9002 only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let staff: Books;
let gst18: string;
let hdfc: string;
let pettyCash: string;
let equity: string;
let bankCharges: string;
let customer: string;
let otherCustomer: string;
let vendor: string;

interface Line {
  id: string;
  status: string;
  version: number;
  direction: string;
  amount: string;
  description: string;
  journalEntryId: string | null;
  categorization: string | null;
  documentId: string | null;
}
interface Doc {
  id: string;
  status: string;
  version: number;
  total: string;
  balanceDue: string;
}
interface Recon {
  id: string;
  status: string;
  version: number;
  openingBalance: string;
  clearedBalance: string;
  difference: string;
  cleared: { journalLineId: string; amount: string }[];
  uncleared: { journalLineId: string; amount: string; date: string }[];
}
interface JournalLine {
  account: { name: string };
  debit: string;
  credit: string;
}

let keySeq = 0;
const idem = () => ({ 'Idempotency-Key': `bank-test-${String(Date.now())}-${String(++keySeq)}` });

const HDFC_COLUMNS = { date: 'Date', description: 'Narration', reference: 'Chq/Ref No', withdrawal: 'Withdrawal Amt', deposit: 'Deposit Amt', dateFormat: 'DD/MM/YYYY' };
const STATEMENT = [
  'Date,Narration,Chq/Ref No,Withdrawal Amt,Deposit Amt,Closing Balance',
  '01/11/2026,Opening Balance,,,,0.00',
  '01/11/2026,CAPITAL INTRODUCED BY PROMOTER,CAP001,,"1,00,000.00",100000.00',
  '03/11/2026,TRF TO PETTY CASH,TRF01,5000.00,,95000.00',
  '05/11/2026,NEFT CR THANE TRADERS,N123,,"11,800.00",106800.00',
  '07/11/2026,BANK CHARGES,,118.00,,106682.00',
  '08/11/2026,UPI PUNE SUPPLIES,UPI555,"5,900.00",,100782.00',
  '09/11/2026,NEFT CR NASHIK FOODS,N777,,"2,360.00",103142.00',
].join('\r\n');

async function linesOf(account = hdfc): Promise<Line[]> {
  return admin.ok<Line[]>(admin.get(`/bank-accounts/${account}/transactions?pageSize=100`));
}
async function lineByText(text: string): Promise<Line> {
  const line = (await linesOf()).find((l) => l.description.includes(text));
  if (!line) throw new Error(`no statement line ${text}`);
  return line;
}
async function entryLines(journalEntryId: string): Promise<[string, string, string][]> {
  const j = await admin.ok<{ lines: JournalLine[] }>(admin.get(`/journals/${journalEntryId}`));
  return j.lines.map((l) => [l.account.name, l.debit, l.credit]);
}
async function approved(path: string, body: Record<string, unknown>): Promise<Doc> {
  const d = await admin.ok<Doc>(admin.post(path, body), 201);
  return admin.ok<Doc>(admin.post(`${path}/${d.id}/approve`, { version: d.version }));
}

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  staff = await Books.signIn(rt, 'staff', '9001');
  await admin.registerForGst('27');
  gst18 = await admin.taxRateId('GST 18%');
  pettyCash = await admin.accountId('petty_cash');
  equity = await admin.accountId('owners_equity');
  bankCharges = await admin.accountId('bank_charges');
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Thane Traders', gstTreatment: 'registered_business', gstin: testGstin('27', 'AAACT1234Q') }), 201)).id;
  otherCustomer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Nashik Foods', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
  vendor = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Pune Supplies', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCS1234E') }), 201)).id;
});

afterAll(async () => {
  await rt.close();
});

describe('bank accounts', () => {
  it('creates the ledger account with encrypted bank details (only the last four digits are ever returned)', async () => {
    const res = await admin.post('/bank-accounts', { name: 'HDFC Current', kind: 'bank', bankName: 'HDFC Bank', accountHolderName: 'Test Org', accountNumber: '50100012345678', ifsc: 'hdfc0001234', isPrimary: true });
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toContain('50100012345678');
    const account = (res.body as { data: { accountId: string; kind: string; balance: string; details: { accountNumberMasked: string; ifsc: string; isPrimary: boolean } } }).data;
    expect(account).toMatchObject({ kind: 'bank', balance: '0.00', details: { accountNumberMasked: 'XXXX5678', ifsc: 'HDFC0001234', isPrimary: true } });
    hdfc = account.accountId;
    const chart = await admin.ok<{ id: string; subtype: string }[]>(admin.get('/accounts'));
    expect(chart.find((a) => a.id === hdfc)?.subtype).toBe('bank');
    const list = await admin.ok<{ accountId: string; kind: string }[]>(admin.get('/bank-accounts'));
    expect(list.map((a) => a.accountId)).toEqual(expect.arrayContaining([hdfc, pettyCash]));
  });

  it('refuses invalid details and a duplicate account name', async () => {
    await admin.fails(admin.post('/bank-accounts', { name: 'SBI', kind: 'bank', ifsc: 'SBIN123' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/bank-accounts', { name: 'SBI', kind: 'bank', accountNumber: '12AB' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/bank-accounts', { name: 'hdfc current', kind: 'bank' }), 409, 'DUPLICATE_RECORD');
    await admin.fails(admin.get(`/bank-accounts/${bankCharges}`), 404, 'RESOURCE_NOT_FOUND');
  });

  it('updates details with optimistic concurrency', async () => {
    const before = await admin.ok<{ details: { version: number } }>(admin.get(`/bank-accounts/${hdfc}`));
    const after = await admin.ok<{ details: { branch: string; version: number; accountNumberMasked: string } }>(admin.put(`/bank-accounts/${hdfc}/details`, { version: before.details.version, branch: 'Thane West' }));
    expect(after.details).toMatchObject({ branch: 'Thane West', accountNumberMasked: 'XXXX5678' });
    await admin.fails(admin.put(`/bank-accounts/${hdfc}/details`, { version: before.details.version, branch: 'Stale' }), 409, 'CONCURRENT_UPDATE');
  });
});

describe('transfers', () => {
  let transferId: string;

  it('posts Dr receiving / Cr paying account, once per Idempotency-Key', async () => {
    const body = { fromAccountId: hdfc, toAccountId: pettyCash, transferDate: '2026-11-03', amount: '5000.00', reference: 'TRF01' };
    await admin.fails(admin.post('/bank-transfers', body), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    const key = idem();
    const first = await admin.ok<{ id: string; status: string }>(admin.post('/bank-transfers', body, key), 201);
    const replay = await admin.ok<{ id: string }>(admin.post('/bank-transfers', body, key), 201);
    expect(replay.id).toBe(first.id);
    transferId = first.id;
    const journals = await admin.ok<{ id: string }[]>(admin.get(`/journals?sourceType=bank_transfer&sourceId=${transferId}`));
    expect(journals).toHaveLength(1);
    expect(await entryLines(journals[0]?.id as string)).toEqual(expect.arrayContaining([['Petty Cash', '5000.00', '0.00'], ['HDFC Current', '0.00', '5000.00']]));
    await admin.fails(admin.post('/bank-transfers', { ...body, toAccountId: hdfc }, idem()), 422, 'same_account');
    await admin.fails(admin.post('/bank-transfers', { ...body, toAccountId: bankCharges }, idem()), 422, 'account_not_allowed');
  });

  it('can be voided by an approver only', async () => {
    const t = await admin.ok<{ id: string }>(admin.post('/bank-transfers', { fromAccountId: pettyCash, toAccountId: hdfc, transferDate: '2026-11-04', amount: '10.00' }, idem()), 201);
    await staff.fails(staff.post(`/bank-transfers/${t.id}/void`, { reason: 'Entered twice' }), 403, 'FORBIDDEN');
    const voided = await admin.ok<{ status: string }>(admin.post(`/bank-transfers/${t.id}/void`, { reason: 'Entered twice' }));
    expect(voided.status).toBe('void');
    await admin.fails(admin.post(`/bank-transfers/${t.id}/void`, { reason: 'again' }), 409, 'INVALID_STATE_TRANSITION');
  });
});

describe('statement import', () => {
  let invoice: Doc;

  beforeAll(async () => {
    // A payment received in Sales before the statement arrives.
    invoice = await approved('/invoices', { customerId: customer, invoiceDate: '2026-11-02', lines: [{ description: 'Consulting', hsnSac: '998311', quantity: '1', rate: '10000', taxRateId: gst18 }] });
    await admin.ok(admin.post('/customer-payments', { customerId: customer, paymentDate: '2026-11-06', amount: '11800.00', mode: 'bank_transfer', depositAccountId: hdfc, reference: 'N123', allocations: [{ invoiceId: invoice.id, amount: '11800.00' }] }, idem()), 201);
  });

  it('refuses the whole file when a row is unreadable', async () => {
    const bad = `${STATEMENT}\r\n31/02/2026,BAD DATE,,1.00,,0`;
    const err = await admin.fails(admin.post(`/bank-accounts/${hdfc}/statements`, { fileName: 'bad.csv', csv: bad, columns: HDFC_COLUMNS }), 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(err.details)).toContain('rows.8');
    await admin.fails(admin.post(`/bank-accounts/${hdfc}/statements`, { csv: STATEMENT, columns: { ...HDFC_COLUMNS, deposit: 'Credit' } }), 400, 'VALIDATION_FAILED');
    expect(await linesOf()).toHaveLength(0);
  });

  it('imports rows, skips balance-only rows, and skips duplicates on re-import', async () => {
    const first = await admin.ok<{ totalRows: number; importedRows: number; duplicateRows: number; skippedRows: number }>(
      admin.post(`/bank-accounts/${hdfc}/statements`, { fileName: 'hdfc-nov.csv', csv: STATEMENT, columns: HDFC_COLUMNS }),
      201,
    );
    expect(first).toMatchObject({ totalRows: 7, importedRows: 6, duplicateRows: 0, skippedRows: 1 });
    const again = await admin.ok<{ importedRows: number; duplicateRows: number }>(admin.post(`/bank-accounts/${hdfc}/statements`, { fileName: 'hdfc-nov.csv', csv: STATEMENT, columns: HDFC_COLUMNS }), 201);
    expect(again).toMatchObject({ importedRows: 0, duplicateRows: 6 });
    const lines = await linesOf();
    expect(lines).toHaveLength(6);
    expect(lines.every((l) => l.status === 'uncategorized')).toBe(true);
    expect((await lineByText('CAPITAL')).amount).toBe('100000.00');
    const history = await admin.ok<unknown[]>(admin.get(`/bank-accounts/${hdfc}/statements`));
    expect(history).toHaveLength(2);
    const account = await admin.ok<{ uncategorizedLines: number }>(admin.get(`/bank-accounts/${hdfc}`));
    expect(account.uncategorizedLines).toBe(6);
  });

  it('suggests and matches the payment already recorded in Sales, and the transfer', async () => {
    const neft = await lineByText('THANE TRADERS');
    const suggestions = await admin.ok<{ journalEntryId: string; source: { type: string } }[]>(admin.get(`/bank-statement-lines/${neft.id}/suggestions`));
    expect(suggestions.map((s) => s.source.type)).toEqual(['customer_payment']);
    const matched = await admin.ok<Line>(admin.post(`/bank-statement-lines/${neft.id}/match`, { version: neft.version, journalEntryId: suggestions[0]?.journalEntryId }));
    expect(matched.status).toBe('matched');

    const trf = await lineByText('PETTY CASH');
    const [transfer] = await admin.ok<{ journalEntryId: string; source: { type: string } }[]>(admin.get(`/bank-statement-lines/${trf.id}/suggestions`));
    expect(transfer?.source.type).toBe('bank_transfer');
    // An entry explains at most one line, and only a line of the same amount and direction.
    const capital = await lineByText('CAPITAL');
    await admin.fails(admin.post(`/bank-statement-lines/${capital.id}/match`, { version: capital.version, journalEntryId: transfer?.journalEntryId }), 422, 'match_mismatch');
    await admin.ok(admin.post(`/bank-statement-lines/${trf.id}/match`, { version: trf.version, journalEntryId: transfer?.journalEntryId }));
  });
});

describe('categorising statement lines', () => {
  let bill: Doc;
  let smallInvoice: Doc;

  beforeAll(async () => {
    bill = await approved('/bills', { vendorId: vendor, billNumber: 'PS-77', billDate: '2026-11-04', lines: [{ description: 'Stationery', quantity: '1', rate: '5000', taxRateId: gst18 }] });
    smallInvoice = await approved('/invoices', { customerId: otherCustomer, invoiceDate: '2026-11-04', lines: [{ description: 'Catering', quantity: '1', rate: '2000', taxRateId: gst18 }] });
    expect([bill.total, smallInvoice.total]).toEqual(['5900.00', '2360.00']);
  });

  it('posts a deposit against an account (owner capital), once per Idempotency-Key', async () => {
    const capital = await lineByText('CAPITAL');
    await admin.fails(admin.post(`/bank-statement-lines/${capital.id}/categorize`, { type: 'account', version: capital.version, accountId: equity }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    const line = await admin.ok<Line>(admin.post(`/bank-statement-lines/${capital.id}/categorize`, { type: 'account', version: capital.version, accountId: equity }, idem()), 201);
    expect(line).toMatchObject({ status: 'categorized', categorization: 'account' });
    expect(await entryLines(line.journalEntryId as string)).toEqual([
      ['HDFC Current', '100000.00', '0.00'],
      ["Owner's Equity", '0.00', '100000.00'],
    ]);
  });

  it('refuses receivable/payable accounts, GST accounts and payments in the wrong direction', async () => {
    const charges = await lineByText('BANK CHARGES');
    await admin.fails(admin.post(`/bank-statement-lines/${charges.id}/categorize`, { type: 'account', version: charges.version, accountId: await admin.accountId('accounts_payable') }, idem()), 422, 'use_payment');
    await admin.fails(admin.post(`/bank-statement-lines/${charges.id}/categorize`, { type: 'account', version: charges.version, accountId: await admin.accountId('input_igst') }, idem()), 422, 'account_not_allowed');
    await admin.fails(admin.post(`/bank-statement-lines/${charges.id}/categorize`, { type: 'account', version: charges.version, accountId: hdfc }, idem()), 422, 'account_not_allowed');
    await admin.fails(admin.post(`/bank-statement-lines/${charges.id}/categorize`, { type: 'customer_payment', version: charges.version, customerId: customer }, idem()), 422, 'direction_mismatch');
  });

  it('categorises, uncategorises (reversal) and re-categorises a withdrawal', async () => {
    let charges = await lineByText('BANK CHARGES');
    charges = await admin.ok<Line>(admin.post(`/bank-statement-lines/${charges.id}/categorize`, { type: 'account', version: charges.version, accountId: bankCharges }, idem()), 201);
    expect(await entryLines(charges.journalEntryId as string)).toEqual([
      ['Bank Fees and Charges', '118.00', '0.00'],
      ['HDFC Current', '0.00', '118.00'],
    ]);
    const original = charges.journalEntryId as string;
    charges = await admin.ok<Line>(admin.post(`/bank-statement-lines/${charges.id}/uncategorize`, { version: charges.version }));
    expect(charges).toMatchObject({ status: 'uncategorized', journalEntryId: null, categorization: null });
    const journals = await admin.ok<{ id: string; reversalOfId: string | null }[]>(admin.get(`/journals?sourceType=bank_statement_line&sourceId=${charges.id}`));
    expect(journals.find((j) => j.reversalOfId === original)).toBeDefined();
    charges = await admin.ok<Line>(admin.post(`/bank-statement-lines/${charges.id}/categorize`, { type: 'account', version: charges.version, accountId: bankCharges }, idem()), 201);
    expect(charges.status).toBe('categorized');
  });

  it('records a vendor payment in Purchases that pays the bill', async () => {
    const upi = await lineByText('PUNE SUPPLIES');
    const line = await admin.ok<Line>(
      admin.post(`/bank-statement-lines/${upi.id}/categorize`, { type: 'vendor_payment', version: upi.version, vendorId: vendor, mode: 'upi', allocations: [{ billId: bill.id, amount: '5900.00' }] }, idem()),
      201,
    );
    expect(line).toMatchObject({ status: 'categorized', categorization: 'vendor_payment' });
    const payment = await admin.ok<{ amount: string; paidThroughAccountId: string; reference: string }>(admin.get(`/vendor-payments/${line.documentId as string}`));
    expect(payment).toMatchObject({ amount: '5900.00', paidThroughAccountId: hdfc, reference: 'UPI555' });
    expect(await admin.ok<Doc>(admin.get(`/bills/${bill.id}`))).toMatchObject({ status: 'paid', balanceDue: '0.00' });
  });

  it('records a customer payment in Sales; voiding that payment releases the line and reopens the invoice', async () => {
    let neft = await lineByText('NASHIK FOODS');
    neft = await admin.ok<Line>(
      admin.post(`/bank-statement-lines/${neft.id}/categorize`, { type: 'customer_payment', version: neft.version, customerId: otherCustomer, allocations: [{ invoiceId: smallInvoice.id, amount: '2360.00' }] }, idem()),
      201,
    );
    expect(await admin.ok<Doc>(admin.get(`/invoices/${smallInvoice.id}`))).toMatchObject({ status: 'paid' });
    await admin.fails(admin.post(`/bank-statement-lines/${neft.id}/uncategorize`, { version: neft.version }), 422, 'void_payment_first');

    await admin.ok(admin.post(`/customer-payments/${neft.documentId as string}/void`, { reason: 'Customer paid the wrong account' }));
    neft = await admin.ok<Line>(admin.get(`/bank-statement-lines/${neft.id}`));
    expect(neft).toMatchObject({ status: 'uncategorized', journalEntryId: null, documentId: null });
    expect(await admin.ok<Doc>(admin.get(`/invoices/${smallInvoice.id}`))).toMatchObject({ balanceDue: '2360.00' });

    neft = await admin.ok<Line>(
      admin.post(`/bank-statement-lines/${neft.id}/categorize`, { type: 'customer_payment', version: neft.version, customerId: otherCustomer, allocations: [{ invoiceId: smallInvoice.id, amount: '2360.00' }] }, idem()),
      201,
    );
    expect(neft.status).toBe('categorized');
  });

  it('serialises concurrent categorisations of one line', async () => {
    await admin.ok(admin.post(`/bank-accounts/${hdfc}/statements`, { csv: 'Date,Narration,Chq/Ref No,Withdrawal Amt,Deposit Amt\r\n10/11/2026,ATM CASH,,500.00,', columns: HDFC_COLUMNS }), 201);
    const atm = await lineByText('ATM CASH');
    const results = await Promise.all([1, 2].map(() => admin.post(`/bank-statement-lines/${atm.id}/categorize`, { type: 'transfer', version: atm.version, accountId: pettyCash }, idem())));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await admin.ok<unknown[]>(admin.get(`/bank-transfers?accountId=${pettyCash}&from=2026-11-10&to=2026-11-10`))).toHaveLength(1);
  });

  it('excludes, restores and deletes open lines', async () => {
    await admin.ok(admin.post(`/bank-accounts/${hdfc}/statements`, { csv: 'Date,Narration,Chq/Ref No,Withdrawal Amt,Deposit Amt\r\n10/11/2026,DUPLICATE BANK ROW,,1.00,', columns: HDFC_COLUMNS }), 201);
    let dup = await lineByText('DUPLICATE BANK ROW');
    dup = await admin.ok<Line>(admin.post(`/bank-statement-lines/${dup.id}/exclude`, { version: dup.version }));
    expect(dup.status).toBe('excluded');
    await admin.fails(admin.post(`/bank-statement-lines/${dup.id}/exclude`, { version: dup.version }), 409, 'INVALID_STATE_TRANSITION');
    dup = await admin.ok<Line>(admin.post(`/bank-statement-lines/${dup.id}/restore`, { version: dup.version }));
    expect(dup.status).toBe('uncategorized');
    const capital = await lineByText('CAPITAL');
    await admin.fails(admin.delete(`/bank-statement-lines/${capital.id}`), 409, 'INVALID_STATE_TRANSITION');
    await admin.ok(admin.delete(`/bank-statement-lines/${dup.id}`), 204);
  });
});

describe('reconciliation', () => {
  let rec: Recon;

  it('completes only when opening + cleared lines equal the statement balance', async () => {
    // Staff have no banking access (ADR-009 role matrix).
    await staff.fails(staff.get(`/bank-accounts/${hdfc}/reconciliations`), 403, 'FORBIDDEN');
    rec = await admin.ok<Recon>(admin.post(`/bank-accounts/${hdfc}/reconciliations`, { statementDate: '2026-11-09', statementEndingBalance: '103142.00' }), 201);
    expect(rec).toMatchObject({ status: 'in_progress', openingBalance: '0.00', clearedBalance: '0.00', difference: '103142.00' });
    await admin.fails(admin.post(`/bank-accounts/${hdfc}/reconciliations`, { statementDate: '2026-11-30', statementEndingBalance: '0' }), 422, 'reconciliation_in_progress');
    // Lines after the statement date (the 10 Nov ATM transfer) are not offered.
    expect(rec.uncleared.every((l) => l.date <= '2026-11-09')).toBe(true);

    const some = rec.uncleared.slice(0, 2).map((l) => l.journalLineId);
    rec = await admin.ok<Recon>(admin.put(`/bank-reconciliations/${rec.id}/lines`, { version: rec.version, clear: some }));
    expect(rec.cleared).toHaveLength(2);
    await admin.fails(admin.post(`/bank-reconciliations/${rec.id}/complete`, { version: rec.version }), 422, 'reconciliation_difference');
    await staff.fails(staff.post(`/bank-reconciliations/${rec.id}/complete`, { version: rec.version }), 403, 'FORBIDDEN');

    rec = await admin.ok<Recon>(admin.put(`/bank-reconciliations/${rec.id}/lines`, { version: rec.version, clear: rec.uncleared.map((l) => l.journalLineId) }));
    expect(rec).toMatchObject({ clearedBalance: '103142.00', difference: '0.00' });
    expect(rec.uncleared).toHaveLength(0);
    rec = await admin.ok<Recon>(admin.post(`/bank-reconciliations/${rec.id}/complete`, { version: rec.version }));
    expect(rec.status).toBe('completed');
    expect((await admin.ok<{ lastReconciled: { statementDate: string; balance: string } }>(admin.get(`/bank-accounts/${hdfc}`))).lastReconciled).toEqual({ statementDate: '2026-11-09', balance: '103142.00' });
  });

  it('protects reconciled transactions in every module until the reconciliation is undone', async () => {
    const upi = await lineByText('PUNE SUPPLIES');
    await admin.fails(admin.post(`/vendor-payments/${upi.documentId as string}/void`, { reason: 'test' }), 422, 'reconciled_transaction');
    const transfers = await admin.ok<{ id: string; reference: string | null; status: string }[]>(admin.get(`/bank-transfers?accountId=${hdfc}`));
    const trf01 = transfers.find((t) => t.reference === 'TRF01' && t.status === 'posted');
    await admin.fails(admin.post(`/bank-transfers/${trf01?.id as string}/void`, { reason: 'test' }), 422, 'reconciled_transaction');
    const charges = await lineByText('BANK CHARGES');
    await admin.fails(admin.post(`/bank-statement-lines/${charges.id}/uncategorize`, { version: charges.version }), 422, 'reconciled_transaction');
    const neft = await lineByText('THANE TRADERS');
    await admin.fails(admin.post(`/bank-statement-lines/${neft.id}/uncategorize`, { version: neft.version }), 422, 'reconciled_transaction');
    // The next statement must be later, and starts from this one's closing balance.
    const next = await admin.ok<Recon>(admin.post(`/bank-accounts/${hdfc}/reconciliations`, { statementDate: '2026-11-30', statementEndingBalance: '102642.00' }), 201);
    expect(next.openingBalance).toBe('103142.00');
    expect(next.uncleared.map((l) => l.amount)).toContain('-500.00');
    await admin.fails(admin.post(`/bank-reconciliations/${rec.id}/undo`, { version: rec.version }), 422, 'reconciliation_in_progress');
    await admin.ok(admin.delete(`/bank-reconciliations/${next.id}`), 204);

    rec = await admin.ok<Recon>(admin.post(`/bank-reconciliations/${rec.id}/undo`, { version: rec.version }));
    expect(rec.status).toBe('in_progress');
    // Voiding a cleared transfer now removes its tick from the reconciliation in progress.
    await admin.ok(admin.post(`/bank-transfers/${trf01?.id as string}/void`, { reason: 'Recorded in error' }));
    rec = await admin.ok<Recon>(admin.get(`/bank-reconciliations/${rec.id}`));
    expect(rec.difference).toBe('-5000.00');
    const trfLine = await lineByText('PETTY CASH');
    expect(trfLine.status).toBe('uncategorized');
    await admin.ok(admin.delete(`/bank-reconciliations/${rec.id}`), 204);
  });

  it('keeps the books balanced and the bank balance equal to the ledger', async () => {
    const tb = await admin.ok<{ balanced: boolean; rows: { name: string; debit: string }[] }>(admin.get('/reports/trial-balance?asOf=2026-11-30'));
    expect(tb.balanced).toBe(true);
    // 100000 − 118 − 5900 + 11800 + 2360 − 500 (ATM) − 5000 transfer (voided) = 107642
    expect(tb.rows.find((r) => r.name === 'HDFC Current')?.debit).toBe('107642.00');
    const account = await admin.ok<{ balance: string }>(admin.get(`/bank-accounts/${hdfc}?asOf=2026-11-30`));
    expect(account.balance).toBe('107642.00');
  });
});

describe('isolation', () => {
  it('never shows another organisation its statement lines or accounts', async () => {
    const beta = await Books.signIn(rt, 'beta-admin', '9002');
    const line = await lineByText('CAPITAL');
    await beta.fails(beta.get(`/bank-statement-lines/${line.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.get(`/bank-accounts/${hdfc}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post(`/bank-statement-lines/${line.id}/match`, { version: line.version, journalEntryId: line.journalEntryId ?? line.id }), 404, 'RESOURCE_NOT_FOUND');
  });
});
