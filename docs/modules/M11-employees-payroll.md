# M11 Employees & Payroll

> Status: Partially Implemented (employee records, payroll runs, statutory settings and their postings work; statutory figures come only from rates the organisation enters, are not verified as statutorily compliant, nothing is filed, and a run whose deductions are all statutory cannot be approved without a deductions account because of an open database bug) · Backend: `backend/src/modules/employees` · Frontend: `frontend/src/modules/employees` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

Module 11 keeps the organisation's employee records and runs payroll for them.

- **Employees.** Each employee record holds identity and contact details, department and designation, joining and exit dates, PAN, work-location state and a salary bank account. The account number is encrypted at rest; only its last four digits are stored in clear. The record also holds a list of standing monthly pay components (earnings and deductions) and per-employee statutory flags (PF, ESI, professional tax, monthly TDS).
- **Payroll runs.** A run covers one pay period. For each employee on it, the user types the earnings and any "other" deductions. The server sums them with decimal arithmetic. If the organisation has switched on statutory deductions in **Payroll settings**, the server also adds PF, ESI, professional tax and TDS rows, using **only** the rates, ceilings, wage limits, slabs and monthly TDS amounts that the organisation entered. No rate is built in. Approving a run posts one journal entry. Recording payment posts a second one. Voiding reverses both.
- **Statutory settings and summary.** Every statutory deduction is **off by default** (settings version 0 = never saved). Switching any of them on needs the organisation's own rates and accounts, plus a ticked confirmation that the figures are its own; the server records who confirmed and when. A per-employee statutory summary over a date range is available on screen and as CSV.

What this module does **not** do: it does not know any statutory rate, it does not check that the figures meet the law, it files no PF/ESI/PT/TDS return (no ECR, no challan, no Form 16/24Q), it generates no statutory payslip and it sends no e-mail. Every screen and API description says so, using the text in `STATUTORY_NOTICE`:

> "Calculated from your organisation's payroll settings (rates entered by you). Not verified as statutorily compliant."

Public interface: [`backend/src/modules/employees/index.ts`](../../backend/src/modules/employees/index.ts). It exports `registerEmployeesModule`, `employeeLookup` (read-only employee access for other modules), `employeeDisplayName`, the `EmployeeBrief` / `EmployeeOption` types and `PayrollEvents`. Amounts are in ₹. They travel as decimal strings, are computed with decimal.js and are stored as `NUMERIC(20,4)`. Rates are stored as `NUMERIC(7,4)`.

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Employees | Create / read / update with optimistic version; EMP- number from the series when left empty | Implemented | `backend/src/modules/employees/services/employee.service.ts`, `backend/src/modules/settings/constants/settings.constants.ts` (`employee: EMP-, padding 4`), `frontend/src/modules/employees/pages/EmployeeFormPage.tsx` |
| Employees | List with status and department filters, search (name, number, e-mail, designation; up to 4 words), sort, pagination | Implemented | `validators/employee.schema.ts` (`EmployeeListQuery`), `repositories/employee.repository.ts`, `frontend/src/modules/employees/pages/EmployeeListPage.tsx` |
| Employees | Department names for the filter | Implemented | `routes/employee.routes.ts` (`GET /employees/departments`) |
| Employees | Salary bank account: holder, bank, IFSC, number encrypted with AES-256-GCM (purpose-bound AAD `employee_salary_account`); only `XXXXXX` + last 4 returned; omitted number keeps the stored one | Implemented | `services/employee.service.ts` (`storeBank`), `dto/employee.dto.ts`, schema `employees.prisma` |
| Employees | Standing monthly pay components (earning / deduction, name, amount, "counts toward PF wages" on earnings); replaced as a list | Implemented | `validators/employee.schema.ts` (`PayComponentBody`), `frontend/src/modules/employees/components/pay-components-editor.tsx` |
| Employees | Statutory flags per employee: PF applies + UAN, ESI applies + ESI number, professional tax applies, monthly TDS amount | Implemented | `validators/employee.schema.ts`, `EmployeeFormPage.tsx` (Statutory deductions card) |
| Employees | Activate / deactivate (inactive employees cannot go on new runs, projects or time entries) | Implemented | `services/employee.service.ts` (`setStatus`), `services/employee-lookup.ts` (`requireActive`) |
| Employees | Delete only when never used on a payroll run, project staff or time entry (409 `employee_in_use`) | Implemented | `services/employee.service.ts` (`delete`), `EmployeeDetailPage.tsx` |
| Employees | Where-used counts on the detail page (payroll runs, projects, time entries) | Implemented | `dto/employee.dto.ts` (`usage`), `EmployeeDetailPage.tsx` |
| Employees | Directory CSV export without PAN, bank details or pay; the export is audited | Implemented | `dto/employee.dto.ts` (`toEmployeeCsvRow`), `services/employee.service.ts` (`exportAll`) |
| Employees | Payroll history per employee (needs `payroll:view`) | Implemented | `routes/employee.routes.ts` (`/employees/:id/payroll-history`), `EmployeeDetailPage.tsx` (`PayrollHistory`) |
| Employees | Audit trail tab (needs `audit:view`) | Implemented | `EmployeeDetailPage.tsx` (`AuditTrail entityType="employee"`) |
| Payroll runs | Defaults for a new run: active employees with standing pay, usable accounts, suggested accounts already in the chart (none created) | Implemented | `services/payroll.service.ts` (`defaults`) |
| Payroll runs | Create / edit draft (lines replaced when sent), PAY- number; server sums gross, deductions, net | Implemented | `services/payroll.service.ts` (`create`, `update`, `prepare`), `domain/payroll-math.ts` |
| Payroll runs | "Load active employees" and "Copy from the last run" (last approved or paid run by period; dates move on a month; inactive employees left out) | Implemented | `frontend/src/modules/employees/pages/PayrollRunFormPage.tsx`, `components/payroll-form-model.ts`, `api.ts` (`latestPosted`) |
| Payroll runs | One employee on one non-void run per overlapping period (serialised by an organisation-level advisory lock) | Implemented | `services/payroll.service.ts` (`prepare`), `repositories/payroll.repository.ts` (`lockOrganisationPayroll`, `overlapping`) |
| Payroll runs | Approve → one journal entry (gross, employer cost, net payable, statutory payables, other deductions) | Partially Implemented — fails with 422 when the run has deductions but no deductions account, even if every deduction is statutory (DB CHECK `payroll_runs_deductions_account`, see §16) | `services/payroll.service.ts` (`approve`), migration `20261218054824_operations_and_recurring` |
| Payroll runs | Record payment of net pay once (Dr net pay payable / Cr bank or cash) | Implemented | `services/payroll.service.ts` (`pay`), `components/record-payment-dialog.tsx` |
| Payroll runs | Void approved or paid run with a reason (payment reversal, then approval reversal) | Implemented | `services/payroll.service.ts` (`void`), `components/shared.tsx` (`ReasonDialog`) |
| Payroll runs | Delete draft | Implemented | `services/payroll.service.ts` (`delete`) |
| Payroll runs | List with status, pay-date range, number search, sort, page totals (void excluded) | Implemented | `repositories/payroll.repository.ts` (`list`), `PayrollRunListPage.tsx` |
| Payroll runs | Run detail: pay by employee, statutory breakdown, accounting entries tab, history tab | Implemented | `PayrollRunDetailPage.tsx`, `controllers/payroll.controller.ts` (`journalsOf`, `statutoryView`) |
| Payroll runs | Printable payroll summary and per-employee pay statement (browser print) | Implemented | `PayrollSummaryPage.tsx`, `PayStatementPage.tsx`, `components/shared.tsx` (`StatementPrintStyles`) |
| Statutory | Statutory settings: PF, ESI, PT, TDS switches, rates, ceilings, wage limit, payable accounts, employer-contribution account; all off by default | Implemented (figures not verified as compliant) | `services/statutory.service.ts`, `validators/statutory.schema.ts`, `PayrollSettingsPage.tsx` |
| Statutory | Professional tax slabs per state (range, monthly amount, optional special month and amount), ordered and non-overlapping | Implemented (slabs are the organisation's own) | `domain/statutory.ts` (`slabProblem`, `findSlab`) |
| Statutory | Confirmation required to save anything switched on; who and when recorded (DB CHECK `payroll_statutory_confirmed`) | Implemented | `services/statutory.service.ts` (`update`), migration `20261218120722_stock_gst_payroll_and_budgets` |
| Statutory | "Create default accounts" (PF Payable, ESI Payable, Professional Tax Payable, Employer PF & ESI Contribution); TDS uses the system TDS Payable account | Implemented | `services/statutory.service.ts` (`createDefaultAccounts`) |
| Statutory | Calculation of statutory rows on save / recalculate from the settings; settings snapshot stored on the run | Implemented (not verified as compliant) | `domain/statutory.ts` (`calculateStatutory`), `services/statutory.service.ts` (`snapshotOf`) |
| Statutory | Recalculate a draft; approval refused when settings changed since calculation (409 `statutory_settings_changed`) | Implemented | `services/payroll.service.ts` (`recalculate`, `approve`), `statutory.service.ts` (`snapshotIsCurrent`) |
| Statutory | Statutory deductions summary per employee for approved and paid runs whose period ends in a range; CSV export (audited) | Implemented | `services/statutory.service.ts` (`summary`), `controllers/statutory.controller.ts`, `StatutorySummaryPage.tsx` |
| Statutory | Statutory compliance: built-in PF/ESI/PT rates, PT per-state rules, income-tax computation for TDS on salary | Planned (blocked) — not implemented; the organisation enters every figure (DECISION_LOG B-03) | `backend/docs/decisions/DECISION_LOG.md` |
| Statutory | Filing: PF ECR, ESI returns, PT returns, TDS 24Q / Form 16, challan payment | External Dependency — not implemented, no provider integration | none in code |
| Payslips | E-mailing pay statements to employees | Planned — not implemented (no e-mail sending in this module) | `frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-11 |
| Attachments | Attachments on employees or payroll runs | Planned — not an attachment target | `backend/src/modules/documents/services/attachment-targets.ts` |

## 3. Screens

Routes come from [`frontend/src/modules/employees/routes.tsx`](../../frontend/src/modules/employees/routes.tsx). The sidebar group is **Employees & Payroll** (`frontend/src/app/navigation.ts`) and holds Employees, Payroll, Statutory summary and Payroll settings.

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/employees` | Employees list | Search, filter by status and department, sort by number / joined; open Payroll runs; New employee; Export as CSV (⋯ menu) | `employees:view` (export: `employees:export`, new: `employees:create`) |
| `/employees/new` | New employee | Enter basic details, salary bank account, standing monthly pay, statutory flags, notes | `employees:create` |
| `/employees/:id` | Employee detail | Tabs **Overview** (profile, masked bank account, standing pay with gross / other deductions / net before statutory deductions, statutory flags, where used), **Payroll history** (with `payroll:view`), **History** (audit, with `audit:view`); Edit, Activate, Deactivate, Delete | `employees:view` (edit/activate/deactivate: `employees:edit`; delete: `employees:delete`) |
| `/employees/:id/edit` | Edit employee | As New; the stored account number shows "Stored, ending in ····"; leave it blank to keep it | `employees:edit` |
| `/employees/payroll` | Payroll runs | Search number, filter status, totals of matching runs (void excluded); links to Employees, Statutory summary, Payroll settings; New payroll run | `payroll:view` (new: `payroll:create`) |
| `/employees/payroll/new` | New payroll run | Pay period and pay date; salary expense, net pay payable and deductions payable accounts; Load active employees; Copy from the last run; Add employee; edit each employee's components; live preview of totals; notes | `payroll:create` |
| `/employees/payroll/:id` | Payroll run detail | Totals (employees, gross, deductions, net, employer contributions); tabs **Overview** (pay by employee with link to each pay statement, statutory deductions table, details), **Accounting entries** (approval and payment journals, with `accounting:view`), **History**; Edit, Approve, Record payment, Payroll summary, Void, Delete, Recalculate statutory deductions | `payroll:view` (edit / recalculate: `payroll:edit`; approve / pay / void: `payroll:approve`; delete: `payroll:delete`) |
| `/employees/payroll/:id/edit` | Edit payroll run | As New, for drafts only; shows "Statutory deductions when last saved" per employee | `payroll:edit` |
| `/employees/payroll/:id/summary` | Payroll summary | Printable sheet: name, department, gross, deductions, net, employer PF, employer ESI; statutory section | `payroll:view` |
| `/employees/payroll/:id/statements/:employeeId` | Pay statement | Printable statement: earnings, deductions (statutory rows marked "Calculated from your payroll settings"), net pay, PF / ESI wages, employer shares, warnings; Print | `payroll:view` |
| `/employees/payroll/settings` | Payroll settings | Switch PF / ESI / PT / TDS on or off; rates, ceiling, wage limit; PT slab table (Add slab / Remove); accounts; Create default accounts; confirmation tick box; read-only "View only" without `payroll:edit` | `payroll:view` (save: `payroll:edit`) |
| `/employees/payroll/statutory-summary` | Statutory deductions summary | Choose "Period ends from / to" (defaults to this month); per-employee table (UAN, ESI number, runs, PF wages, PF employee / employer, ESI wages, ESI employee / employer, professional tax, TDS, total); runs included; Export as CSV | `payroll:view` (export: `payroll:export`) |

Every payroll screen shows the "Your figures, your rates" warning (`MANUAL_PAYROLL_NOTICE` in `frontend/src/modules/employees/api.ts`). Screens with calculated figures also show "Not verified as compliant" (`StatutoryNotice`).

## 4. Workflows

### 4.1 Add an employee
1. **Employees → New employee**. Enter at least the first name. Leave Employee number empty to take the next `EMP-` number.
2. Optionally add a salary bank account. Holder, bank and IFSC are required together, and the account number is required for a new account. The number is encrypted, and only the last four digits are kept in clear.
3. Enter standing monthly pay components. Tick "Counts toward PF wages" on earnings that count as PF wages.
4. Optionally tick PF / ESI / professional tax, and enter UAN, ESI number and monthly TDS. These have an effect only if the matching deduction is switched on in Payroll settings.
5. Save. The server validates the input and writes the employee and an audit record (`employee.created`). The audit stores only whether a bank account exists, never the number.

### 4.2 Set up statutory deductions (optional)
1. **Payroll settings**. Everything is off.
2. Optionally press **Create default accounts**. It creates or reuses PF Payable, ESI Payable and Professional Tax Payable (other current liability) and Employer PF & ESI Contribution (expense). TDS uses the system `tds_payable` account. The settings themselves do not change until you save.
3. Switch on what applies and enter your own rates (0–100 %, up to 4 decimals), PF wage ceiling, ESI wage limit, PT slabs and accounts.
4. Tick the confirmation: "I confirm these rates, ceilings and slabs are our organisation's own and have been checked by us or our tax adviser. CORREM BOOKS does not verify them."
5. Save. The settings version increases. Draft runs calculated with an older version must be recalculated before they can be approved.

### 4.3 Payroll run: draft → approve → pay

```mermaid
sequenceDiagram
    participant U as User
    participant FE as PayrollRunFormPage
    participant API as payroll.routes
    participant S as PayrollService
    participant ST as statutory domain
    participant P as postingService M05
    U->>FE: Period, accounts, employees, typed components
    FE->>API: POST /payroll-runs
    API->>S: create
    S->>ST: calculateStatutory per line, only if switched on
    S-->>API: draft PAY-nnnnn with snapshot
    U->>API: POST /payroll-runs/:id/approve with version
    S->>S: snapshot still current? else 409 statutory_settings_changed
    S->>S: prepare in keep mode: re-check employees, accounts, overlaps
    S->>P: post journal dated pay date
    S-->>API: approved + event employees.payroll_run.approved
    U->>API: POST /payroll-runs/:id/pay with paymentDate, paidThroughAccountId
    S->>P: post Dr net pay payable / Cr bank or cash
    S-->>API: paid + event employees.payroll_run.paid
```

1. **New payroll run**. Choose period start / end, pay date, and the salary expense, net pay payable and (when there are typed deductions) deductions payable accounts.
2. Add employees: **Load active employees** (fills each line from standing pay), **Copy from the last run**, or **Add employee** one at a time.
3. Edit the components. The preview is a plain sum. Statutory rows are never typed: the server works them out on every save.
4. Save. This creates a **draft**. Edit it, delete it or **Recalculate statutory deductions** as needed.
5. **Approve** shows the journal that will be posted. **Approve and post** posts it on the pay date (the books lock date is checked by the posting service).
6. **Record payment**: enter the payment date (not before the pay date), the paid-through account and an optional reference. A run is paid only once.
7. Open **Pay statement** for each employee, or **Payroll summary**, and print it from the browser.

### 4.4 Void a run
1. On an approved or paid run, ⋯ → **Void**, and enter a reason (3–500 characters).
2. The server reverses the payment posting first (dated the payment date), then the approval posting (dated the pay date). It sets the status to `void` and emits `employees.payroll_run.voided`. Its employees can then go on another run for the same period.

### 4.5 Statutory summary
1. **Statutory summary**. Choose the period-end range and press **Show**.
2. The page lists approved and paid runs whose period **ends** in the range, with per-employee totals read from what each run recorded. Nothing is recalculated.
3. **Export as CSV** downloads `statutory-deductions-<from>-to-<to>.csv`. The export is recorded in the audit log.

## 5. Forms, fields and validation

Rules come from the Zod validators in `backend/src/modules/employees/validators/`. The frontend repeats the main ones in `components/employee-form-model.ts`, `payroll-form-model.ts` and `statutory-settings-model.ts`. Every body is `.strict()`, so unknown fields are refused with 400.

### Employee (`EmployeeCreateBody`; `EmployeeUpdateBody` = same fields, all optional, plus required `version`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `employeeNumber` | string | No | ≤ 30; letters, digits, `/`, `-`, `_`, starting with a letter or digit; empty → next `EMP-` number; unique per organisation (409) |
| `firstName` | string | Yes | 1–100 after trim (DB CHECK `employees_name`) |
| `lastName` | string \| null | No | ≤ 100 |
| `email` | string \| null | No | e-mail, ≤ 254 |
| `phone` | string \| null | No | `^[+0-9 ()-]{6,20}$` |
| `department`, `designation` | string \| null | No | ≤ 100 |
| `dateOfJoining`, `dateOfExit` | date \| null | No | `YYYY-MM-DD`; exit ≥ joining (422 `invalid_exit_date`; DB CHECK `employees_exit`) |
| `pan` | string \| null | No | PAN format (`PanSchema`; DB CHECK `employees_pan`) |
| `workState` | string \| null | No | two-digit GST state code (DB CHECK `employees_work_state`); used to pick PT slabs |
| `bankAccount` | object \| null | No | `null` removes it; see below |
| `bankAccount.accountHolderName`, `.bankName` | string | Yes (inside object) | 1–200 |
| `bankAccount.ifsc` | string | Yes (inside object) | upper-cased; `^[A-Z]{4}0[A-Z0-9]{6}$` |
| `bankAccount.accountNumber` | string | Yes for a new account | 6–20 digits; write-only; omitted on update keeps the stored number (422 `bank_account_number_required` if none is stored) |
| `notes` | string \| null | No | ≤ 2000 |
| `salaryComponents[]` | array | No | ≤ 50; replaces the stored list when sent |
| `salaryComponents[].kind` | `earning` \| `deduction` | Yes | — |
| `salaryComponents[].name` | string | Yes | 1–60; inner whitespace collapsed |
| `salaryComponents[].amount` | money string | Yes | ≥ 0, ≤ 2 decimals |
| `salaryComponents[].pfWage` | boolean | No | earnings only ("Only earnings count toward PF wages.") |
| `pfApplicable`, `esiApplicable`, `ptApplicable` | boolean | No | default false |
| `uan` | string \| null | No | 12 digits |
| `esiNumber` | string \| null | No | 10–17 digits |
| `monthlyTds` | money string \| null | No | ≥ 0 (DB CHECK `employees_monthly_tds`) |

Activate / deactivate body: `{ version }` (integer ≥ 1).

### Payroll run (`PayrollCreateBody`; `PayrollUpdateBody` = optional fields + `version`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `periodStart`, `periodEnd` | date | Yes | end ≥ start (422 `invalid_period`; DB CHECK `payroll_runs_period`) |
| `payDate` | date | Yes | journal date at approval |
| `expenseAccountId` | uuid | Yes | active account of type expense |
| `payableAccountId` | uuid | Yes | active liability with subtype `other_current_liability` or `other_liability`, not a GST / reimbursement system account |
| `deductionsAccountId` | uuid \| null | When there are typed deductions | same kind as payable; not the payable account (422 `deductions_account_same_as_payable`) |
| `notes` | string \| null | No | ≤ 2000 |
| `lines[]` | array | Yes | 1–500; one line per employee (422 `duplicate_employee`) |
| `lines[].employeeId` | uuid | Yes | existing, active employee |
| `lines[].components[]` | array | Yes | 1–50 `PayComponentBody`; rows with a `statutoryCode` sent back are ignored and calculated again |

Pay body (`PayrollPayBody`): `version`, `paymentDate` (≥ pay date), `paidThroughAccountId` (must pass `accountService.requireUsable(..., 'payment')`), `reference` (≤ 100). Void body: `version`, `reason` (3–500). Recalculate / approve body: `{ version }`.

### Statutory settings (`StatutorySettingsBody`, PUT replaces everything)

| Field | Type | Required | Rules |
|---|---|---|---|
| `version` | integer ≥ 0 | Yes | version being replaced; 0 when never saved; mismatch → 409 `CONCURRENT_UPDATE` |
| `pfEnabled`, `esiEnabled`, `ptEnabled`, `tdsEnabled` | boolean | Yes | — |
| `pfEmployeeRate`, `pfEmployerRate`, `esiEmployeeRate`, `esiEmployerRate` | percent string \| null | Yes (key present) | 0–100, ≤ 4 decimals; required (non-null) when the deduction is on |
| `pfWageCeiling`, `esiWageLimit` | money > 0 \| null | Yes (key present) | null = no ceiling / no limit |
| `pfPayableAccountId`, `esiPayableAccountId`, `ptPayableAccountId`, `tdsPayableAccountId` | uuid \| null | Yes (key present) | active `other_current_liability`; required when that deduction is on; `tdsPayableAccountId` null → system TDS Payable |
| `employerContributionAccountId` | uuid \| null | Yes (key present) | expense account; required when PF or ESI is on |
| `ptSlabs[]` | array | Yes | ≤ 200; at least one when PT is on (422 `pt_slabs_required`) |
| `ptSlabs[].stateCode` | string | Yes | two-digit state code |
| `ptSlabs[].minMonthlyGross` | money | Yes | inclusive lower bound |
| `ptSlabs[].maxMonthlyGross` | money \| null | No | inclusive upper bound; ≥ min; null = open-ended (only the last slab of a state) |
| `ptSlabs[].monthlyAmount` | money | Yes | — |
| `ptSlabs[].specialMonth` / `specialAmount` | 1–12 / money | No | both or neither |
| `confirm` | boolean | When anything is on | must be `true` (422 `statutory_confirmation_required`) |

Statutory summary query: `from`, `to` (dates, `to` ≥ `from`).

## 6. Business rules and calculations

1. **Line totals** (`domain/payroll-math.ts`): gross = Σ earnings; deductions = Σ deductions (typed and statutory); net = gross − deductions, all exact decimals to 2 places. A negative net is refused (422 `net_pay_negative`). The message names the statutory part when there is one. The DB CHECKs `payroll_run_lines_amounts` and `payroll_runs_amounts` enforce `net = gross − deductions ≥ 0`.
2. **Run totals** are the sums of the line totals. `employerContributionsTotal` = Σ (employer PF + employer ESI).
3. **Statutory calculation** (`domain/statutory.ts`, `calculateStatutory`). It runs only when the organisation switched the deduction on **and** the employee is marked as covered. No figure is built in:
   - **PF:** PF wages = Σ earnings marked `pfWage`. Counted wages = min(PF wages, ceiling); with no ceiling there is no cap. Employee PF = round(counted × employee rate %), employer PF = round(counted × employer rate %). Rates missing → warning, no PF. PF wages of zero → warning.
   - **ESI:** if gross ≤ wage limit (or no limit): employee ESI = round(gross × employee rate %), employer ESI = round(gross × employer rate %). If gross is above the limit, no ESI is charged and a note is added.
   - **Professional tax:** the first slab of the employee's work state whose inclusive range holds the gross. Its special amount applies instead when the period **ends** in the slab's special month. No work state, no slabs for the state, or no matching slab → warning, no PT.
   - **TDS on salary:** the employee's `monthlyTds`, when TDS is on and the amount is above zero. No income-tax computation exists.
   - **Rounding:** PF and ESI are rounded to the nearest rupee, half up (`ROUND_HALF_UP`). PT and TDS are used as entered (`STATUTORY_ROUNDING`).
   - Only amounts above zero become rows. They are named "Provident fund (employee share)", "ESI (employee share)", "Professional tax" and "TDS on salary", and they carry a `statutoryCode`.
4. **Snapshot.** Each save or recalculation stores `statutorySnapshot` on the run: the settings version, rates, accounts, the slabs used, and per-employee PF wages, counted wages, ESI wages, PT state, warnings and notes. `snapshotIsCurrent` (`services/statutory.service.ts`): a run is current if nothing statutory was on then and nothing is on now, or if the snapshot version equals the current settings version.
5. **Editing a draft** keeps the user's rows and recalculates the statutory rows from the **current** settings, even when only the header was sent.
6. **Overlap rule:** an employee may not be on two non-void runs whose periods overlap (inclusive). The check runs under a per-organisation advisory lock (`lockOrganisationPayroll`). The approval step checks again.
7. **Approval journal** (`services/payroll.service.ts`, `approve`). One entry dated the pay date, idempotency key `payroll_run:<id>:post`:
   - Dr salary expense = gross
   - Dr employer contribution account = employer PF + employer ESI (when > 0)
   - Cr net pay payable = net
   - Cr PF payable = employee PF + employer PF; Cr ESI payable = employee ESI + employer ESI
   - Cr PT payable = PT; Cr TDS payable = TDS
   - Cr deductions payable = typed ("other") deductions

   With nothing statutory on, this is just Dr expense / Cr net payable / Cr deductions. The accounts come from the run's snapshot (keep mode). A gross of zero is refused (422 `payroll_empty`). A statutory account that equals the net payable account is refused (422 `statutory_account_same_as_payable`).
8. **Payment journal:** Dr net pay payable / Cr paid-through account = net, dated `paymentDate`, key `payroll_run:<id>:pay`. Net zero → 422 `nothing_to_pay`. Already paid → 422 `already_paid`.
9. **Void** reverses the active payment posting (date = payment date) and then the approval posting (date = pay date), with keys `…:pay:void` and `…:void`. Drafts cannot be voided (delete them). Void runs cannot be voided again.
10. **Account rules** (`services/payroll-accounts.ts`): the expense account must be of type expense. The net and deductions payables must be liabilities of subtype `other_current_liability` / `other_liability`, excluding the system keys `output_cgst`, `output_sgst`, `output_igst`, `reverse_charge_payable` and `employee_reimbursements`. Statutory payables must be `other_current_liability`. Every account must be active.
11. **Defaults suggestions** (`defaults`): the expense account is suggested only if one is named exactly "Salaries and Employee Wages". The payable account is suggested by name match `/salar|wage|payroll|net pay/i` (not `/deduction|withh/i`), and the deductions account by `/deduction|withh/i`. Nothing is created.
12. **Privacy:** audit records and events carry run-level totals only, never one employee's pay. Employee audit diffs leave out PAN, bank and pay, which are flagged only as "changed" (`AUDITED` list in `employee.service.ts`). The CSV export leaves out PAN, bank and pay.
13. **Deleting an employee** is refused once they are used on a payroll run line, project staff or a time entry (409 `employee_in_use` with counts).

## 7. Statuses and transitions

### Employee

```mermaid
stateDiagram-v2
    [*] --> active: create
    active --> inactive: deactivate
    inactive --> active: activate
    active --> [*]: delete if never used
    inactive --> [*]: delete if never used
```

### Payroll run

```mermaid
stateDiagram-v2
    [*] --> draft: create
    draft --> draft: edit or recalculate
    draft --> [*]: delete
    draft --> approved: approve and post
    approved --> paid: record payment
    approved --> void: void with reason
    paid --> void: void with reason
```

| Status | Edit | Recalculate | Delete | Approve | Pay | Void |
|---|---|---|---|---|---|---|
| `draft` | ✓ | ✓ | ✓ | ✓ | — (409) | — (409 "delete a draft instead") |
| `approved` | — (409) | — | — | — | ✓ | ✓ |
| `paid` | — | — | — | — | — (422 `already_paid`) | ✓ |
| `void` | — | — | — | — | — | — (409) |

DB CHECKs tie timestamps to statuses: `payroll_runs_approved` (non-draft ⇒ `approved_at`), `payroll_runs_paid` (paid ⇒ `paid_at`, `payment_date`, `paid_through_account_id`), `payroll_runs_void` (void ⇔ `voided_at`). The frontend mirrors the backend state machine in `api.ts` (`canEditRun`, `canApproveRun`, `canPayRun`, `canVoidRun`).

## 8. Roles and permissions

From `backend/src/platform/permissions/permissions.ts`. `employees` and `payroll` are confidential resources granted to **admin and accountant only** (DECISION_LOG D-49, owner approval pending).

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| View employees, departments | `employees:view` | ✓ | ✓ | ✗ | ✗ |
| Add employee | `employees:create` | ✓ | ✓ | ✗ | ✗ |
| Edit, activate, deactivate employee | `employees:edit` | ✓ | ✓ | ✗ | ✗ |
| Delete employee | `employees:delete` | ✓ | ✓ | ✗ | ✗ |
| Export employee directory | `employees:export` | ✓ | ✓ | ✗ | ✗ |
| View runs, defaults, payroll history, settings, statutory summary | `payroll:view` | ✓ | ✓ | ✗ | ✗ |
| Create run | `payroll:create` | ✓ | ✓ | ✗ | ✗ |
| Edit / recalculate run; save settings; create default accounts | `payroll:edit` | ✓ | ✓ | ✗ | ✗ |
| Delete draft run | `payroll:delete` | ✓ | ✓ | ✗ | ✗ |
| Approve, pay, void run | `payroll:approve` | ✓ | ✓ | ✗ | ✗ |
| Export statutory summary | `payroll:export` | ✓ | ✓ | ✗ | ✗ |

Staff and viewer get 403 on every endpoint. Project staff pickers in M12 use `projects:view` instead and receive only the id, number and name (`GET /projects/staff-options`).

## 9. API endpoints

All endpoints are mounted under `/api/v1`, need a session cookie and are scoped to the session's organisation. Responses use the envelope `{ success, data, meta }`. Errors use `{ success: false, error: { code, message, details } }`, and business rules put `details.rule` (plus `field` when known) in that object.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/employees` | `employees:view` | Page of employees (`status`, `department`, `search`, `sort`, `page`, `pageSize`) |
| GET | `/employees/export` | `employees:export` | CSV `employees.csv` (number, name, department, designation, e-mail, phone, joining date, status) |
| GET | `/employees/departments` | `employees:view` | Department names in use (≤ 500) |
| GET | `/employees/:id` | `employees:view` | One employee (masked account, standing pay totals, usage) |
| POST | `/employees` | `employees:create` | Add employee (201) |
| PUT | `/employees/:id` | `employees:edit` | Edit employee |
| DELETE | `/employees/:id` | `employees:delete` | Delete unused employee (204) |
| POST | `/employees/:id/activate` | `employees:edit` | Activate |
| POST | `/employees/:id/deactivate` | `employees:edit` | Deactivate |
| GET | `/employees/:id/payroll-history` | `payroll:view` | Runs the employee is on, with their gross / deductions / net |
| GET | `/payroll-runs` | `payroll:view` | Page of runs (`status`, `from`, `to` on pay date, `search` number, `sort` one of `payDate`, `payrollNumber`, `periodStart`, `netTotal`, default `-payDate`); `meta.totals` = gross / deductions / net of matching non-void runs |
| GET | `/payroll-runs/defaults` | `payroll:view` | Active employees (≤ 500) with standing pay, account options, suggestions, statutory switches and notice |
| GET | `/payroll-runs/:id` | `payroll:view` | Run with lines, components, accounts, `journals` (approval / payment) and `statutory` view |
| POST | `/payroll-runs` | `payroll:create` | Create draft (201) |
| PUT | `/payroll-runs/:id` | `payroll:edit` | Edit draft |
| POST | `/payroll-runs/:id/recalculate` | `payroll:edit` | Recalculate statutory rows |
| DELETE | `/payroll-runs/:id` | `payroll:delete` | Delete draft (204) |
| POST | `/payroll-runs/:id/approve` | `payroll:approve` | Approve and post |
| POST | `/payroll-runs/:id/pay` | `payroll:approve` | Record payment |
| POST | `/payroll-runs/:id/void` | `payroll:approve` | Void with reason |
| GET | `/payroll/statutory-settings` | `payroll:view` | Settings, account options, system TDS account, notice |
| PUT | `/payroll/statutory-settings` | `payroll:edit` | Replace settings and all PT slabs |
| POST | `/payroll/statutory-settings/default-accounts` | `payroll:edit` | Create / reuse default statutory accounts, return ids and `created` names |
| GET | `/payroll/statutory-summary` | `payroll:view` | Per-employee summary (`from`, `to`) |
| GET | `/payroll/statutory-summary/export` | `payroll:export` | CSV of the summary (audited) |

### Request and response shapes

`POST /payroll-runs` request:

```json
{
  "periodStart": "2026-11-01",
  "periodEnd": "2026-11-30",
  "payDate": "2026-11-30",
  "expenseAccountId": "<uuid>",
  "payableAccountId": "<uuid>",
  "deductionsAccountId": "<uuid or null>",
  "notes": null,
  "lines": [
    { "employeeId": "<uuid>", "components": [
      { "kind": "earning", "name": "Basic", "amount": "30000.00", "pfWage": true },
      { "kind": "deduction", "name": "Advance recovery", "amount": "1000.00" }
    ] }
  ]
}
```

`PayrollRunDto` response (`dto/payroll.dto.ts`) includes: `id`, `payrollNumber`, `periodStart`, `periodEnd`, `payDate`, `status`, `employeeCount`, `grossTotal`, `deductionsTotal`, `netTotal`, `employerContributionsTotal`, `paymentDate`, `version`, the accounts, `paymentReference`, `notes`, `approvedAt`, `paidAt`, `voidedAt`, `voidReason`, `createdAt`, `updatedAt` and `journals { approval, payment }`. It also includes `lines[]` with `lineNumber`, `employee { id, employeeNumber, displayName, department, designation, status }`, `grossAmount`, `deductions`, `netAmount`, `employerPf`, `employerEsi`, `components[] { kind, name, amount, position, pfWage, statutoryCode }` and `statutory { pfWages, pfWagesCounted, esiWages, warnings, notes }`. Finally it carries `statutory { notice, rounding, calculated, anyEnabled, settingsVersion, calculatedAt, currentSettingsVersion, upToDate, settings, totals, accounts }`.

`EmployeeDto` adds `dateOfExit`, `pan`, `workState`, `bankAccount { accountHolderName, bankName, ifsc, accountNumberLast4, accountNumberMasked }`, `notes`, `statutory { pfApplicable, uan, esiApplicable, esiNumber, ptApplicable, monthlyTds }`, `salaryComponents[]`, `standingPay { gross, deductions, net }`, `usage { payrollRuns, projects, timeEntries }`, `createdAt` and `updatedAt` to the summary fields. The full account number is never returned.

The statutory summary returns `from`, `to`, `notice`, `runs[] { id, payrollNumber, periodStart, periodEnd, status }`, `truncated` and `employees[] { employee { id, employeeNumber, displayName, uan, esiNumber }, runs, pfWages, pfEmployee, pfEmployer, esiWages, esiEmployee, esiEmployer, professionalTax, tds, total }`, plus `totals`. The CSV header is `employeeNumber,name,uan,esiNumber,runs,pfWages,pfEmployee,pfEmployer,esiWages,esiEmployee,esiEmployer,professionalTax,tds,total`.

## 10. Data model

Schema: [`backend/prisma/tenant/schema/employees.prisma`](../../backend/prisma/tenant/schema/employees.prisma). Tables were created in migration `20261218054824_operations_and_recurring`. Statutory columns and tables were added in `20261218120722_stock_gst_payroll_and_budgets`, and `payroll_run_components.pf_wage` in `20261218121120_payroll_pf_wage_components`. Every table has `organisation_id` and every repository query is scoped by it.

| Table | Key columns | Notes |
|---|---|---|
| `employees` | `employee_number` (unique per org), names, contact, `department`, `designation`, dates, `pan`, `work_state` CHAR(2), bank fields, `account_number_encrypted`, `account_number_last4`, `status` (`active`/`inactive`), `pf_applicable`, `uan`, `esi_applicable`, `esi_number`, `pt_applicable`, `monthly_tds`, `version` | CHECKs `employees_name`, `employees_pan`, `employees_work_state`, `employees_ifsc`, `employees_bank_account` (encrypted and last4 both null or both set), `employees_exit`, `employees_monthly_tds` |
| `employee_salary_components` | `employee_id` (cascade), `kind`, `name`, `amount`, `pf_wage`, `position` | unique (`employee_id`, `position`); CHECKs amount ≥ 0, name 1–60, position ≥ 0 |
| `payroll_runs` | `payroll_number` (unique per org), period, `pay_date`, `status`, four account FKs (restrict), `payment_date`, `payment_reference`, totals, `employer_contributions_total`, `statutory_snapshot` JSON, timestamps, `void_reason`, `version` | CHECKs `payroll_runs_period`, `payroll_runs_amounts`, **`payroll_runs_deductions_account`**, `payroll_runs_approved`, `payroll_runs_paid`, `payroll_runs_void`, `payroll_runs_employer` |
| `payroll_run_lines` | `payroll_run_id` (cascade), `employee_id` (restrict), `line_number`, gross / deductions / net, `employer_pf`, `employer_esi` | unique (run, line) and (run, employee); CHECKs `payroll_run_lines_amounts`, `payroll_run_lines_employer` |
| `payroll_run_components` | `payroll_run_line_id` (cascade), `kind`, `name`, `amount`, `statutory_code` (`pf_employee`/`esi_employee`/`professional_tax`/`tds` or null), `pf_wage`, `position` | CHECKs amount ≥ 0, name 1–60, position ≥ 0 |
| `payroll_statutory_settings` | PK `organisation_id`; switches, rates NUMERIC(7,4), ceiling, limit, five account FKs, `confirmed_by`, `confirmed_at`, `version` | CHECKs `payroll_statutory_rates` (0–100, ceiling/limit > 0), `payroll_statutory_pf`, `payroll_statutory_esi`, `payroll_statutory_pt`, `payroll_statutory_tds`, `payroll_statutory_confirmed` |
| `professional_tax_slabs` | `state_code`, `min_monthly_gross`, `max_monthly_gross`, `monthly_amount`, `special_month`, `special_amount`, `position` | unique (org, state, position); CHECKs state, range, amount, special |

The CHECK behind the known bug (migration `20261218054824_operations_and_recurring`):

```sql
ADD CONSTRAINT "payroll_runs_deductions_account" CHECK (status IN ('draft', 'void') OR deductions_total = 0 OR deductions_account_id IS NOT NULL)
```

`deductions_total` includes statutory rows, but the service (`prepare`) requires `deductionsAccountId` only for typed ("other") deductions.

```mermaid
erDiagram
    employees ||--o{ employee_salary_components : has
    employees ||--o{ payroll_run_lines : "paid on"
    payroll_runs ||--|{ payroll_run_lines : contains
    payroll_run_lines ||--|{ payroll_run_components : contains
    accounts ||--o{ payroll_runs : "expense, payable, deductions, paid through"
    payroll_statutory_settings }o--o{ accounts : "PF, ESI, PT, TDS payable, employer cost"
    org_identity ||--o| payroll_statutory_settings : has
    org_identity ||--o{ professional_tax_slabs : has
    employees ||--o{ project_staff : "M12 staff"
    employees ||--o{ time_entries : "M12 time"
```

## 11. Dependencies on other modules

| Direction | Module | What |
|---|---|---|
| Calls | M05 Accounting (`accounting/index.ts`) | `postingService.post` / `reverse` / `activePostingFor` for approval, payment and void journals; `accountService.get`, `list`, `requireUsable`, `bySystemKey('tds_payable')`, `create` (default accounts) |
| Calls | M16 Settings (`settings/index.ts`) | `settingsService.nextNumber` for the `employee` (EMP-) and `payroll_run` (PAY-) series |
| Calls | M14 Security (`security/index.ts`) | `auditService.record`, `diffFields` |
| Calls | M08 GST (`gst/index.ts`) | `PanSchema`, `PlaceOfSupplySchema` validators |
| Calls | Platform | `FieldEncryptor` (`common/security/crypto.ts`, key from `DATA_ENCRYPTION_KEY`), `requirePermission` |
| Called by | M12 Projects | `employeeLookup.requireActive`, `activeOptions`, `briefs`, `displayNames` (via `projects/services/staff-directory.ts`); only id, number, name and active status |
| Events emitted | Outbox | `employees.payroll_run.approved`, `employees.payroll_run.paid`, `employees.payroll_run.voided` (v1; run-level payload only: id, number, period, pay date, status, employee count, totals) |

## 12. Notifications, jobs and integrations

- **Outbox events:** the three payroll-run events above are written in the business transaction (`events/outbox/outbox.repository.ts`, `emitEvent`). No subscriber for them is registered in this repository.
- **Scheduled jobs:** none. No worker job touches employees or payroll (`backend/src/jobs`).
- **Not connected:**
  - EPFO (PF ECR), ESIC, state professional-tax portals and the income-tax / TRACES systems: nothing is filed or paid through them.
  - Bank salary-transfer files and payment gateways: "Record payment" only records that the net pay was paid.
  - E-mail of pay statements: not implemented. Pay statements are printed from the browser.
  - Attendance, leave and income-tax computation: not present.

## 13. Errors and edge cases

| HTTP | Code / rule | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Zod validation (format, length, unknown field) |
| 403 | `FORBIDDEN` | Missing permission (staff and viewer on every endpoint) |
| 404 | `RESOURCE_NOT_FOUND` | Employee / payroll run not found in this organisation |
| 409 | `CONCURRENT_UPDATE` | Version mismatch (employee, run, settings) |
| 409 | `DUPLICATE_RECORD` | Employee number or payroll number already exists |
| 409 | `CONFLICT` / `employee_in_use` | Delete an employee used on runs, projects or time entries |
| 409 | `CONFLICT` / `statutory_settings_changed` | Approve a draft whose snapshot is older than the settings |
| 409 | `INVALID_STATE_TRANSITION` | Edit, recalculate or delete a non-draft; pay a non-approved run; void a draft or void run |
| 422 | `invalid_exit_date`, `bank_account_number_required` | Employee rules |
| 422 | `invalid_period`, `duplicate_employee`, `employee_unknown`, `employee_inactive`, `net_pay_negative`, `deductions_account_required`, `deductions_account_same_as_payable`, `payroll_period_overlap` | Run preparation |
| 422 | `account_unknown`, `account_inactive`, `account_not_allowed` | Account checks (`payroll-accounts.ts`) |
| 422 | `statutory_account_missing`, `statutory_account_same_as_payable` | Statutory amounts need settings accounts that are not the net payable account |
| 422 | `payroll_empty`, `already_paid`, `nothing_to_pay`, `invalid_date` | Approve / pay |
| 422 | `statutory_incomplete`, `pt_slabs_required`, `pt_slabs_invalid`, `statutory_confirmation_required`, `default_account_conflict` | Settings |
| 422 | `BUSINESS_RULE_VIOLATION` "A value is outside what this record allows." | Any DB CHECK violation (SQLSTATE 23514, `common/errors/database-errors.ts`), including the `payroll_runs_deductions_account` bug |

Edge cases handled in code:
- A repeated approve finds the run already approved, and the posting idempotency key stops a second journal.
- Pay and void lock the run row, so concurrent requests serialise.
- When a statutory account is deleted or deactivated after a run was calculated, approval re-checks it and fails with `account_inactive` / `account_unknown`.
- PF on but no earning marked as PF wages → PF is zero, with a warning on the line and the pay statement.
- PT on but the employee has no work state, or the state has no slab covering the gross → no PT, with a warning.
- Runs made before statutory settings existed have no snapshot. They count as "current" as long as nothing statutory is switched on.
- The statutory summary reads at most 400 runs (`SUMMARY_MAX_RUNS`). `truncated` is true when 400 were read, and the page shows "Not every run is included".
- The encryptor not configured at start-up → saving a bank account number throws an internal error (`employee bank accounts: encryption is not configured`).

## 14. Search, filters, exports and reports

| Where | Search / filters | Export |
|---|---|---|
| Employees list | Search (first name, last name, number, e-mail, designation; case-insensitive, each of up to 4 words must match); status; department; sort `employeeNumber`, `firstName`, `dateOfJoining`, `createdAt` | `GET /employees/export` CSV (≤ 10,000 rows, no PAN / bank / pay, audited `employee.exported`) |
| Payroll runs list | Search payroll number; status; pay date from / to; sort; totals of matching non-void runs | none |
| Employee payroll history | Paged (10 per page in the UI) | none |
| Payroll summary, pay statement | — | Browser print (print CSS hides the app chrome) |
| Statutory summary | Period-end from / to | `GET /payroll/statutory-summary/export` CSV (audited `payroll_statutory_summary.exported`) |

Payroll journals also appear in the M05 ledger and reports under source module `employees` with source types `payroll_run` and `payroll_payment` (see [M05-accounting.md](M05-accounting.md) and [M09-reports.md](M09-reports.md)).

## 15. Tests

| Layer | File | Covers |
|---|---|---|
| Backend unit | `backend/tests/unit/payroll-math.test.ts` | Totals, overlap, component names |
| Backend unit | `backend/tests/unit/payroll-statutory.test.ts` | PF ceiling, ESI limit, PT slabs and special month, TDS, rounding, slab validation |
| Backend cross-module | `backend/tests/cross-module/employees-payroll.test.ts` | Employees, encryption / masking, runs, overlap, approve / pay / void postings, permissions (its header comment still says nothing statutory is calculated; that is stale) |
| Backend cross-module | `backend/tests/cross-module/payroll-statutory.test.ts` | Settings, confirmation, default accounts, calculation on runs, recalculate, stale-settings refusal, approval journal, summary and export |
| Backend cross-module | `backend/tests/cross-module/operations-cross-module.test.ts` | Payroll inside cross-module flows |
| Frontend unit | `frontend/src/modules/employees/__tests__/payroll-model.test.ts`, `payroll-run-form.test.tsx`, `payroll-settings.test.tsx` | Form models, run form, settings page |
| Frontend e2e | `frontend/e2e/employees-payroll.spec.ts` | Add employee with masked account, manual run approve / pay / void, delete unused employee, edit / delete draft, staff and viewer refused |
| Frontend e2e | `frontend/e2e/payroll-statutory.spec.ts` | Settings, calculated run, approval, summary; staff / viewer refused. Per `deploy/README.md` this spec **fails at the approval step** until the CHECK bug is fixed |

## 16. Known limitations and gaps

1. **Open bug: approving a run whose deductions are all statutory fails.** If a run has statutory deductions, no typed deductions and no `deductionsAccountId`, approval violates DB CHECK `payroll_runs_deductions_account` and returns 422 "A value is outside what this record allows." The proposed fix is a migration that drops the CHECK. It is destructive, so it is waiting for owner sign-off (`deploy/README.md`, "Known issue waiting for the owner"). **Workaround:** choose a "Deductions payable account" on the run before approving. Statutory amounts still go to their own payable accounts.
2. **Not statutorily compliant.** PF, ESI, PT and TDS figures are arithmetic on rates the organisation entered. CORREM BOOKS has no statutory rates, checks nothing against the law, and does not calculate income tax for TDS (the monthly TDS figure is typed per employee). PF covers only the employee and employer shares at the entered rates: there is no EPS/EPF split, admin charges or EDLI.
3. **No filing or payment integration** with EPFO, ESIC, PT authorities or TRACES. Remitting the statutory payables is recorded through ordinary banking / journal entries outside this module (Unverified: no dedicated "pay PF/ESI" screen was found).
4. **No payslip e-mail** and no employee self-service.
5. **No attachments** on employees or payroll runs.
6. Payroll runs are not routed through M13 approval policies. Anyone with `payroll:approve` approves directly.
7. The employee / payroll role mapping (admin and accountant only) is a decision still awaiting owner approval (DECISION_LOG D-49 / ADR-009).
8. Stale comments in code and docs say no statutory figure is calculated: the header of `employees.prisma`, `domain/payroll-math.ts` ("Nothing here (or anywhere in CORREM BOOKS) works out PF…") and `backend/tests/cross-module/employees-payroll.test.ts`. The statutory settings added later do calculate from organisation-entered rates.
