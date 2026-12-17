import { Decimal, ZERO, toAmountString } from '../../../common/money/money.js';
import { fromDbDate, money, toDbDate } from '../../../common/utils/db-values.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import type { AccountSubtype, AccountType } from '../../../generated/tenant/client.js';
import { notFound } from '../../../common/errors/app-error.js';
import { DEBIT_NORMAL } from '../constants/chart-of-accounts.js';
import { AccountRepository } from '../repositories/account.repository.js';
import { LedgerRepository } from '../repositories/ledger.repository.js';

export interface AccountBalance {
  accountId: string;
  code: string | null;
  name: string;
  type: AccountType;
  subtype: AccountSubtype;
  systemKey: string | null;
  debit: string;
  credit: string;
  /** Balance in the account's normal direction (positive = normal). */
  balance: string;
}

const dec = (v: { toString(): string }) => new Decimal(v.toString());

/** Normal-direction balance: debit − credit for assets/expenses, credit − debit otherwise. */
export function normalBalance(type: AccountType, debit: Decimal, credit: Decimal): Decimal {
  return DEBIT_NORMAL.has(type) ? debit.minus(credit) : credit.minus(debit);
}

/** Read side of the general ledger: balances, trial balance, account ledgers, sub-ledgers. */
export class LedgerService {
  constructor(
    private readonly ledger = new LedgerRepository(),
    private readonly accounts = new AccountRepository(),
  ) {}

  async accountBalances(db: TenantDb, organisationId: number, range: { from?: string; to: string }): Promise<AccountBalance[]> {
    const rows = await this.ledger.accountTotals(db, organisationId, { ...(range.from ? { from: toDbDate(range.from) } : {}), to: toDbDate(range.to) });
    return rows.map((r) => {
      const debit = dec(r.debit);
      const credit = dec(r.credit);
      return {
        accountId: r.accountId,
        code: r.code,
        name: r.name,
        type: r.type,
        subtype: r.subtype,
        systemKey: r.systemKey,
        debit: toAmountString(debit),
        credit: toAmountString(credit),
        balance: toAmountString(normalBalance(r.type, debit, credit)),
      };
    });
  }

  /** Trial balance as of a date: each account's net balance in the debit or credit column; the columns must agree. */
  async trialBalance(db: TenantDb, organisationId: number, asOf: string) {
    const balances = await this.accountBalances(db, organisationId, { to: asOf });
    let totalDebit = ZERO;
    let totalCredit = ZERO;
    const rows = balances
      .map((b) => {
        const net = new Decimal(b.debit).minus(b.credit);
        const debit = net.gt(0) ? net : ZERO;
        const credit = net.lt(0) ? net.negated() : ZERO;
        totalDebit = totalDebit.plus(debit);
        totalCredit = totalCredit.plus(credit);
        return { accountId: b.accountId, code: b.code, name: b.name, type: b.type, subtype: b.subtype, debit: toAmountString(debit), credit: toAmountString(credit) };
      })
      .filter((r) => r.debit !== '0.00' || r.credit !== '0.00');
    return { asOf, rows, totalDebit: toAmountString(totalDebit), totalCredit: toAmountString(totalCredit), balanced: totalDebit.eq(totalCredit) };
  }

  /** General ledger of one account with opening balance, running balance and closing balance. */
  async accountLedger(
    db: TenantDb,
    organisationId: number,
    q: { accountId: string; from: string; to: string; customerId?: string | undefined; vendorId?: string | undefined; skip: number; take: number },
  ) {
    const account = await this.accounts.find(db, organisationId, q.accountId);
    if (!account) throw notFound('Account');
    const range = { accountId: q.accountId, from: toDbDate(q.from), to: toDbDate(q.to), customerId: q.customerId, vendorId: q.vendorId };
    const [lines, total, opening, closing] = await Promise.all([
      this.ledger.accountLines(db, organisationId, { ...range, skip: q.skip, take: q.take }),
      this.ledger.countAccountLines(db, organisationId, range),
      this.ledger.netBefore(db, organisationId, q.accountId, toDbDate(q.from), { customerId: q.customerId, vendorId: q.vendorId }),
      this.ledger.netBefore(db, organisationId, q.accountId, new Date(toDbDate(q.to).getTime() + 86_400_000), { customerId: q.customerId, vendorId: q.vendorId }),
    ]);
    const sign = (net: Decimal) => (DEBIT_NORMAL.has(account.type) ? net : net.negated());
    return {
      account: { id: account.id, code: account.code, name: account.name, type: account.type, subtype: account.subtype },
      from: q.from,
      to: q.to,
      openingBalance: toAmountString(sign(dec(opening))),
      closingBalance: toAmountString(sign(dec(closing))),
      total,
      lines: lines.map((l) => ({
        journalEntryId: l.journalEntryId,
        entryNumber: l.entryNumber.toString(),
        date: fromDbDate(l.entryDate),
        source: { module: l.sourceModule, type: l.sourceType, id: l.sourceId, number: l.sourceNumber },
        description: l.lineDescription ?? l.description,
        debit: money(l.debit),
        credit: money(l.credit),
        balance: toAmountString(sign(dec(l.runningBalance))),
        customerId: l.customerId,
        vendorId: l.vendorId,
      })),
    };
  }

  /**
   * Receivable (per customer) or payable (per vendor) balances as of a date,
   * from the ledger. Positive = the customer owes us / we owe the vendor;
   * negative = an advance or credit in the party's favour.
   */
  async partyBalances(db: TenantDb, organisationId: number, party: 'customer' | 'vendor', asOf: string, partyIds?: string[]): Promise<Map<string, string>> {
    const rows = await this.ledger.partyBalances(db, organisationId, party, toDbDate(asOf), partyIds);
    return new Map(rows.map((r) => [r.partyId, toAmountString((party === 'customer' ? dec(r.debit).minus(dec(r.credit)) : dec(r.credit).minus(dec(r.debit))))]));
  }

  async partyBalance(db: TenantDb, organisationId: number, party: 'customer' | 'vendor', partyId: string, asOf: string): Promise<string> {
    return (await this.partyBalances(db, organisationId, party, asOf, [partyId])).get(partyId) ?? '0.00';
  }

  /** Books-level invariants: every entry balances and total debits equal total credits. */
  async integrity(db: TenantDb, organisationId: number) {
    const t = await this.ledger.grandTotals(db, organisationId);
    return { entries: t.entries, unbalancedEntries: t.unbalanced, totalDebit: money(t.debit), totalCredit: money(t.credit), balanced: t.unbalanced === 0 && dec(t.debit).eq(dec(t.credit)) };
  }
}

export const ledgerService = new LedgerService();
