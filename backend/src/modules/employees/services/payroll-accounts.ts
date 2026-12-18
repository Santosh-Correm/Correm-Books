import { AppError, businessRule } from '../../../common/errors/app-error.js';
import type { TxContext } from '../../../common/http/context.js';
import type { Account } from '../../../generated/tenant/client.js';
import { accountService } from '../../accounting/index.js';

/** Liability subtypes that may hold net pay owed and deductions withheld. */
const PAYROLL_LIABILITY_SUBTYPES: ReadonlySet<string> = new Set(['other_current_liability', 'other_liability']);
/** System liabilities that other modules compute (GST, expense reimbursements): never a payroll account. */
const NOT_FOR_PAYROLL_KEYS: ReadonlySet<string> = new Set(['output_cgst', 'output_sgst', 'output_igst', 'reverse_charge_payable', 'employee_reimbursements']);

export const isPayrollExpenseAccount = (a: Pick<Account, 'type'>) => a.type === 'expense';
export const isPayrollLiabilityAccount = (a: Pick<Account, 'type' | 'subtype' | 'systemKey'>) =>
  a.type === 'liability' && PAYROLL_LIABILITY_SUBTYPES.has(a.subtype) && !(a.systemKey !== null && NOT_FOR_PAYROLL_KEYS.has(a.systemKey));
/** PF, ESI, professional tax and TDS owed to the government: other current liabilities only. */
export const isStatutoryPayableAccount = (a: Pick<Account, 'type' | 'subtype' | 'systemKey'>) => isPayrollLiabilityAccount(a) && a.subtype === 'other_current_liability';

export type PayrollAccountKind = 'expense' | 'liability' | 'statutory_liability';

/** An account chosen for payroll: exists in this organisation, active, and of the right kind. */
export async function requirePayrollAccount(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string, kind: PayrollAccountKind, label: string, field: string): Promise<Account> {
  let a: Account;
  try {
    a = await accountService.get(ctx.db, ctx.organisationId, id);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) throw businessRule('account_unknown', `${label}: the account does not exist.`, { field });
    throw err;
  }
  if (!a.isActive) throw businessRule('account_inactive', `${label}: account "${a.name}" is inactive.`, { field });
  if (kind === 'expense' && !isPayrollExpenseAccount(a)) throw businessRule('account_not_allowed', `${label}: "${a.name}" is not an expense account. Choose an expense account such as Salaries and Employee Wages.`, { field });
  if (kind === 'liability' && !isPayrollLiabilityAccount(a)) {
    throw businessRule('account_not_allowed', `${label}: "${a.name}" cannot hold amounts owed to employees. Choose an other current liability account (create one in the Chart of Accounts if needed).`, { field });
  }
  if (kind === 'statutory_liability' && !isStatutoryPayableAccount(a)) {
    throw businessRule('account_not_allowed', `${label}: "${a.name}" is not an other current liability account. Choose one (or use "Create default accounts").`, { field });
  }
  return a;
}
