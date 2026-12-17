/**
 * Module 5 accounting engine, Module 16 settings and party opening balances:
 * service-level rules AND the database guards that hold even if application
 * code is bypassed (append-only journals, balanced entries, lock date).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantClient } from '../../src/database/prisma-client.js';
import { Books } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let db: TenantClient;
let orgId: number;
let expense: string;
let cash: string;
let receivable: string;

interface Journal {
  id: string;
  entryNumber: string;
  total: string;
  reversalOfId: string | null;
  source: { type: string; id: string | null; number: string | null };
}

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  const { rows } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
  orgId = Number(rows[0]?.id);
  db = await rt.tenants.get(orgId);
  expense = await admin.accountId('general_expense');
  cash = await admin.accountId('petty_cash');
  receivable = await admin.accountId('accounts_receivable');
});

afterAll(async () => {
  await rt.close();
});

describe('manual journals (posting service)', () => {
  it('posts a balanced journal with an MJ number', async () => {
    const j = await admin.ok<Journal>(admin.post('/journals', { date: '2026-11-01', reference: 'Petty cash top-up', lines: [{ accountId: expense, debit: '500.00' }, { accountId: cash, credit: '500.00' }] }), 201);
    expect(j.total).toBe('500.00');
    expect(j.source.number).toMatch(/^MJ-\d{6}$/);
  });

  it('refuses unbalanced, one-sided, two-sided and sub-paise lines', async () => {
    await admin.fails(admin.post('/journals', { date: '2026-11-01', lines: [{ accountId: expense, debit: '500.00' }, { accountId: cash, credit: '499.99' }] }), 422, 'unbalanced');
    await admin.fails(admin.post('/journals', { date: '2026-11-01', lines: [{ accountId: expense, debit: '5', credit: '5' }, { accountId: cash, credit: '0' }] }), 422);
    await admin.fails(admin.post('/journals', { date: '2026-11-01', lines: [{ accountId: expense, debit: '1.005' }, { accountId: cash, credit: '1.005' }] }), 400);
  });

  it('requires a customer on receivable lines (sub-ledger integrity)', async () => {
    await admin.fails(admin.post('/journals', { date: '2026-11-01', lines: [{ accountId: receivable, debit: '10' }, { accountId: cash, credit: '10' }] }), 422);
  });

  it('reverses a manual journal once; a second reversal is refused', async () => {
    const j = await admin.ok<Journal>(admin.post('/journals', { date: '2026-11-02', lines: [{ accountId: expense, debit: '80.00' }, { accountId: cash, credit: '80.00' }] }), 201);
    const r = await admin.ok<Journal>(admin.post(`/journals/${j.id}/reverse`, { date: '2026-11-03', reason: 'posted to the wrong account' }), 201);
    expect(r.reversalOfId).toBe(j.id);
    await admin.fails(admin.post(`/journals/${j.id}/reverse`, { date: '2026-11-03', reason: 'again' }), 409);
  });

  it('a journal posted by a document cannot be reversed directly', async () => {
    const c = await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Opening Balance Co', gstTreatment: 'consumer', placeOfSupply: '27', openingBalance: '5000.00', openingBalanceDate: '2026-03-31' }), 201);
    const entries = await admin.ok<Journal[]>(admin.get(`/journals?sourceType=customer_opening_balance&sourceId=${c.id}`));
    expect(entries).toHaveLength(1);
    await admin.fails(admin.post(`/journals/${entries[0]?.id ?? ''}/reverse`, { date: '2026-04-01', reason: 'not allowed' }), 422, 'document_journal');
  });
});

describe('customer opening balances and statements', () => {
  it('posts the opening balance, re-posts it when changed, and blocks deleting a customer with postings', async () => {
    const c = await admin.ok<{ id: string; version: number; receivable: string }>(
      admin.post('/customers', { displayName: 'Carry Forward Traders', gstTreatment: 'consumer', placeOfSupply: '27', openingBalance: '7500.00', openingBalanceDate: '2026-03-31' }),
      201,
    );
    expect(c.receivable).toBe('7500.00');
    const changed = await admin.ok<{ receivable: string }>(admin.put(`/customers/${c.id}`, { version: c.version, openingBalance: '8000.00' }));
    expect(changed.receivable).toBe('8000.00');
    const entries = await admin.ok<Journal[]>(admin.get(`/journals?sourceType=customer_opening_balance&sourceId=${c.id}`));
    expect(entries).toHaveLength(3); // original, its reversal, the new posting
    const statement = await admin.ok<{ openingBalance: string; closingBalance: string }>(admin.get(`/customers/${c.id}/statement?from=2026-04-01&to=2026-12-31`));
    expect(statement).toMatchObject({ openingBalance: '8000.00', closingBalance: '8000.00' });
    await admin.fails(admin.delete(`/customers/${c.id}`), 409);
  });
});

describe('number series (settings → documents)', () => {
  it('a changed series is used by the next document', async () => {
    await admin.ok(admin.put('/settings/number-series/manual_journal', { prefix: 'JV/26-27/', nextNumber: 500, padding: 4 }));
    const j = await admin.ok<Journal>(admin.post('/journals', { date: '2026-11-05', lines: [{ accountId: expense, debit: '1.00' }, { accountId: cash, credit: '1.00' }] }), 201);
    expect(j.source.number).toBe('JV/26-27/0500');
  });
});

describe('database guards (hold even if application code is bypassed)', () => {
  it('journal entries and lines are append-only', async () => {
    await expect(db.$executeRaw`UPDATE journal_lines SET description = 'tampered'`).rejects.toThrow(/not allowed|append-only/i);
    await expect(db.$executeRaw`DELETE FROM journal_entries`).rejects.toThrow(/not allowed|append-only/i);
  });

  it('an unbalanced entry cannot be committed', async () => {
    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `INSERT INTO journal_entries (id, organisation_id, entry_date, source_module, source_type, idempotency_key, request_hash, total_amount, posted_by_type)
           VALUES ('0193a000-0000-7000-8000-000000000001', ${String(orgId)}, '2026-11-10', 'test', 'raw_sql', 'raw-sql-1', 'x', 100, 'system')`,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO journal_lines (id, organisation_id, journal_entry_id, line_number, entry_date, account_id, debit, credit)
           VALUES (gen_random_uuid(), ${String(orgId)}, '0193a000-0000-7000-8000-000000000001', 1, '2026-11-10', '${expense}', 100, 0)`,
        );
      }),
    ).rejects.toThrow(/not balanced/);
    expect(await db.journalEntry.count({ where: { sourceType: 'raw_sql' } })).toBe(0);
  });

  it('nothing can be posted on or before the lock date — through the API or directly', async () => {
    await admin.ok(admin.put('/settings/lock-date', { lockDate: '2026-10-31', reason: 'October filed' }));
    try {
      await admin.fails(admin.post('/journals', { date: '2026-10-31', lines: [{ accountId: expense, debit: '1.00' }, { accountId: cash, credit: '1.00' }] }), 422, 'period_locked');
      await expect(
        db.$executeRawUnsafe(
          `INSERT INTO journal_entries (id, organisation_id, entry_date, source_module, source_type, idempotency_key, request_hash, total_amount, posted_by_type)
           VALUES (gen_random_uuid(), ${String(orgId)}, '2026-10-15', 'test', 'raw_sql', 'raw-sql-2', 'x', 1, 'system')`,
        ),
      ).rejects.toThrow(/lock/i);
      const viewer = await Books.signIn(rt, 'staff', '9001');
      await viewer.fails(viewer.put('/settings/lock-date', { lockDate: null, reason: 'staff cannot reopen' }), 403);
    } finally {
      await admin.ok(admin.put('/settings/lock-date', { lockDate: null, reason: 'reopen after test' }));
    }
  });

  it('the books stay balanced', async () => {
    const integrity = await admin.ok<{ balanced: boolean; unbalancedEntries: number }>(admin.get('/accounting/integrity'));
    expect(integrity).toMatchObject({ balanced: true, unbalancedEntries: 0 });
    const tb = await admin.ok<{ balanced: boolean }>(admin.get('/reports/trial-balance?asOf=2026-12-31'));
    expect(tb.balanced).toBe(true);
  });
});
