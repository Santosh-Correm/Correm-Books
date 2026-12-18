import { businessRule, conflict, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import type { FieldEncryptor } from '../../../common/security/crypto.js';
import { fromDbDateOrNull, toDbDate } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import type { Employee } from '../../../generated/tenant/client.js';
import { auditService, diffFields } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { componentName } from '../domain/payroll-math.js';
import { EmployeeRepository, type EmployeeFilter, type EmployeeFull, type EmployeeSort, type SalaryComponentRow } from '../repositories/employee.repository.js';
import type { EmployeeCreateInput, EmployeeUpdateInput, PayComponentInput, SalaryBankAccountInput } from '../validators/employee.schema.js';
import { employeeDisplayName } from './employee-lookup.js';

/** Associated data binding encrypted salary account numbers to their purpose. */
const BANK_AAD = 'employee_salary_account';

registerUniqueConstraint('employees_number_key', 'An employee with this number already exists.', 'employeeNumber');

/** Fields whose before/after values are written to the audit log. PAN, bank details and pay are recorded only as "changed". */
const AUDITED = ['employeeNumber', 'firstName', 'lastName', 'email', 'phone', 'department', 'designation', 'dateOfJoining', 'dateOfExit', 'workState', 'notes', 'pfApplicable', 'esiApplicable', 'ptApplicable'] as const;

interface StoredBank {
  bankAccountHolder: string | null;
  bankName: string | null;
  bankIfsc: string | null;
  accountNumberEncrypted: string | null;
  accountNumberLast4: string | null;
}

/** Most rows in one directory export. */
const EXPORT_LIMIT = 10_000;

const NO_BANK: StoredBank = { bankAccountHolder: null, bankName: null, bankIfsc: null, accountNumberEncrypted: null, accountNumberLast4: null };

/**
 * Module 11 — employee records. The salary bank account number is encrypted
 * at rest (AES-256-GCM through the FieldEncryptor) and only its last four
 * digits are ever returned or logged. Standing pay components are what the
 * user enters; nothing statutory is derived from them.
 */
export class EmployeeService {
  private encryptor: FieldEncryptor | null = null;

  constructor(private readonly repo = new EmployeeRepository()) {}

  /** Field encryption for salary account numbers (configured at start-up from DATA_ENCRYPTION_KEY). */
  useEncryptor(encryptor: FieldEncryptor): void {
    this.encryptor = encryptor;
  }

  async create(ctx: ServiceContext, input: EmployeeCreateInput): Promise<EmployeeFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      this.checkDates(input.dateOfJoining ?? null, input.dateOfExit ?? null);
      const bank = this.storeBank(input.bankAccount ?? null, NO_BANK);
      const employeeNumber = input.employeeNumber?.trim() ? input.employeeNumber.trim() : await settingsService.nextNumber(txc, 'employee');
      const e = await this.repo.create(
        tx,
        {
          organisationId: ctx.organisationId,
          employeeNumber,
          firstName: input.firstName,
          lastName: input.lastName ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          department: input.department ?? null,
          designation: input.designation ?? null,
          dateOfJoining: input.dateOfJoining ? toDbDate(input.dateOfJoining) : null,
          dateOfExit: input.dateOfExit ? toDbDate(input.dateOfExit) : null,
          pan: input.pan ?? null,
          workState: input.workState ?? null,
          notes: input.notes ?? null,
          pfApplicable: input.pfApplicable ?? false,
          uan: input.uan ?? null,
          esiApplicable: input.esiApplicable ?? false,
          esiNumber: input.esiNumber ?? null,
          ptApplicable: input.ptApplicable ?? false,
          monthlyTds: input.monthlyTds ?? null,
          status: 'active',
          ...bank,
        },
        this.componentRows(ctx.organisationId, input.salaryComponents ?? []),
      );
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'employee.created',
        entityType: 'employee',
        entityId: e.id,
        metadata: { employeeNumber, displayName: employeeDisplayName(e), bankAccount: bank.accountNumberLast4 !== null, salaryComponents: e.salaryComponents.length },
      });
      return e;
    });
  }

  /** Partial update; salary components are replaced when sent; the account number is re-encrypted only when a new one is sent. */
  async update(ctx: ServiceContext, id: string, input: EmployeeUpdateInput): Promise<EmployeeFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      /** The sent value (null clears it), or the stored one when the field was not sent. */
      const pick = (sent: string | null | undefined, current: string | null): string | null => (sent === undefined ? current : sent);
      const dateOfJoining = pick(input.dateOfJoining, fromDbDateOrNull(before.dateOfJoining));
      const dateOfExit = pick(input.dateOfExit, fromDbDateOrNull(before.dateOfExit));
      this.checkDates(dateOfJoining, dateOfExit);
      const bank: StoredBank | undefined = input.bankAccount === undefined ? undefined : this.storeBank(input.bankAccount, before);
      const employeeNumber = input.employeeNumber?.trim() ? input.employeeNumber.trim() : before.employeeNumber;
      const count = await this.repo.update(tx, ctx.organisationId, id, input.version, {
        employeeNumber,
        ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
        lastName: pick(input.lastName, before.lastName),
        email: pick(input.email, before.email),
        phone: pick(input.phone, before.phone),
        department: pick(input.department, before.department),
        designation: pick(input.designation, before.designation),
        dateOfJoining: dateOfJoining ? toDbDate(dateOfJoining) : null,
        dateOfExit: dateOfExit ? toDbDate(dateOfExit) : null,
        pan: pick(input.pan, before.pan),
        workState: pick(input.workState, before.workState),
        notes: pick(input.notes, before.notes),
        ...(input.pfApplicable !== undefined ? { pfApplicable: input.pfApplicable } : {}),
        ...(input.esiApplicable !== undefined ? { esiApplicable: input.esiApplicable } : {}),
        ...(input.ptApplicable !== undefined ? { ptApplicable: input.ptApplicable } : {}),
        uan: pick(input.uan, before.uan),
        esiNumber: pick(input.esiNumber, before.esiNumber),
        ...(input.monthlyTds !== undefined ? { monthlyTds: input.monthlyTds } : {}),
        ...(bank ?? {}),
      });
      assertVersionedUpdate(count, true, 'Employee');
      if (input.salaryComponents !== undefined) await this.repo.replaceComponents(tx, ctx.organisationId, id, this.componentRows(ctx.organisationId, input.salaryComponents));
      const after = await this.get(txc, id);
      const changes = diffFields(this.auditView(before), this.auditView(after), AUDITED);
      const panChanged = before.pan !== after.pan;
      const tdsChanged = (before.monthlyTds?.toString() ?? null) !== (after.monthlyTds?.toString() ?? null);
      const bankChanged = bank !== undefined && (before.bankAccountHolder !== after.bankAccountHolder || before.bankName !== after.bankName || before.bankIfsc !== after.bankIfsc || before.accountNumberEncrypted !== after.accountNumberEncrypted);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'employee.updated',
        entityType: 'employee',
        entityId: id,
        changes,
        metadata: {
          panChanged, bankAccountChanged: bankChanged, salaryComponentsReplaced: input.salaryComponents !== undefined,
          uanChanged: before.uan !== after.uan, esiNumberChanged: before.esiNumber !== after.esiNumber, monthlyTdsChanged: tdsChanged,
        },
      });
      return after;
    });
  }

  async setStatus(ctx: ServiceContext, id: string, version: number, status: 'active' | 'inactive'): Promise<EmployeeFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.version !== version) assertVersionedUpdate(0, true, 'Employee');
      if (before.status === status) return before;
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status }), true, 'Employee');
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: status === 'active' ? 'employee.activated' : 'employee.deactivated',
        entityType: 'employee',
        entityId: id,
        changes: { status: { from: before.status, to: status } },
      });
      return this.get(txc, id);
    });
  }

  /** Deletes an employee never used on a payroll run, as project staff or on a timesheet; otherwise deactivate them. */
  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const e = await this.locked(txc, id);
      const usage = await this.repo.usage(tx, ctx.organisationId, id);
      if (usage.payrollRuns > 0 || usage.projects > 0 || usage.timeEntries > 0) {
        const where = [
          usage.payrollRuns > 0 ? `${String(usage.payrollRuns)} payroll run${usage.payrollRuns === 1 ? '' : 's'}` : null,
          usage.projects > 0 ? `${String(usage.projects)} project${usage.projects === 1 ? '' : 's'}` : null,
          usage.timeEntries > 0 ? `${String(usage.timeEntries)} time entr${usage.timeEntries === 1 ? 'y' : 'ies'}` : null,
        ].filter(Boolean);
        throw conflict(`${employeeDisplayName(e)} is used on ${where.join(', ')}, so the record must be kept. Deactivate the employee instead.`, { rule: 'employee_in_use', ...usage });
      }
      await this.repo.delete(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'employee.deleted', entityType: 'employee', entityId: id, metadata: { employeeNumber: e.employeeNumber, displayName: employeeDisplayName(e) } });
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<EmployeeFull> {
    const e = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!e) throw notFound('Employee');
    return e;
  }

  list(ctx: ServiceContext, f: EmployeeFilter, sort: EmployeeSort, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, sort, offsetOf(page), page.pageSize);
  }

  /** Where the employee is used (payroll runs, project staff, time entries): decides whether it can be deleted. */
  async usageOf(ctx: ServiceContext, id: string): Promise<{ payrollRuns: number; projects: number; timeEntries: number }> {
    await this.get(ctx, id);
    return this.repo.usage(ctx.db, ctx.organisationId, id);
  }

  /** The directory for CSV export (never bank details or PAN), recorded in the audit log. */
  async exportAll(ctx: ServiceContext): Promise<Employee[]> {
    const rows = await this.repo.all(ctx.db, ctx.organisationId, EXPORT_LIMIT);
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'employee.exported', entityType: 'employee', metadata: { rows: rows.length } });
    return rows;
  }

  departments(ctx: ServiceContext): Promise<string[]> {
    return this.repo.departments(ctx.db, ctx.organisationId);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<EmployeeFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Employee');
    return this.get(ctx, id);
  }

  private checkDates(joining: string | null, exit: string | null): void {
    if (joining && exit && exit < joining) throw businessRule('invalid_exit_date', 'The date of exit cannot be before the date of joining.', { field: 'dateOfExit' });
  }

  /**
   * Bank details are all or nothing. A new account number is encrypted; when
   * none is sent the stored (encrypted) number is kept, if there is one.
   */
  private storeBank(input: SalaryBankAccountInput | null, existing: StoredBank): StoredBank {
    if (input === null) return NO_BANK;
    const common = { bankAccountHolder: input.accountHolderName, bankName: input.bankName, bankIfsc: input.ifsc };
    if (input.accountNumber !== undefined) {
      if (!this.encryptor) throw new Error('employee bank accounts: encryption is not configured');
      return { ...common, accountNumberEncrypted: this.encryptor.encrypt(input.accountNumber, BANK_AAD), accountNumberLast4: input.accountNumber.slice(-4) };
    }
    if (!existing.accountNumberEncrypted || !existing.accountNumberLast4) {
      throw businessRule('bank_account_number_required', 'Enter the salary account number.', { field: 'bankAccount.accountNumber' });
    }
    return { ...common, accountNumberEncrypted: existing.accountNumberEncrypted, accountNumberLast4: existing.accountNumberLast4 };
  }

  private componentRows(organisationId: number, components: readonly PayComponentInput[]): SalaryComponentRow[] {
    return components.map((c, i) => ({ organisationId, kind: c.kind, name: componentName(c.name), amount: c.amount, pfWage: c.kind === 'earning' && c.pfWage === true, position: i }));
  }

  private auditView(e: EmployeeFull) {
    return {
      employeeNumber: e.employeeNumber, firstName: e.firstName, lastName: e.lastName, email: e.email, phone: e.phone, department: e.department, designation: e.designation,
      dateOfJoining: fromDbDateOrNull(e.dateOfJoining), dateOfExit: fromDbDateOrNull(e.dateOfExit), workState: e.workState, notes: e.notes,
      pfApplicable: e.pfApplicable, esiApplicable: e.esiApplicable, ptApplicable: e.ptApplicable,
    };
  }
}

export const employeeService = new EmployeeService();
