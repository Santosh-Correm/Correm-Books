# M12 Projects

> Status: Implemented for projects, tasks, staff, time entries, timesheets, budgets and invoicing a project into a draft invoice. Project expenses, a project profitability report and timesheet approval are not built. · Backend: `backend/src/modules/projects` · Frontend: `frontend/src/modules/projects` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

Module 12 tracks work done for customers and bills it.

- A **project** belongs to one active customer (M01) and uses one **billing method**:
  - `fixed_cost`: a fixed price, invoiced in one go or in parts.
  - `project_hours`: logged hours at one project rate.
  - `task_hours`: hours at each task's rate.
  - `staff_hours`: hours at each staff member's rate.
- A project has **tasks**. Time is always logged against a task.
- A project has **staff**. These are active employees from M11, read through `employeeLookup`, and the module sees only their id, number, name and active status.
- **Time entries** are whole minutes (1–1,440) logged by a staff member on a task for a day that is today or earlier. One employee can log at most 24 hours per day across all projects.
- **Budgets** follow progress against one of these: total project hours, total project cost, hours per task or hours per staff.
- **Invoicing** a project creates **one draft invoice** in Sales (M03) in the same transaction. It bills the unbilled billable time in a period, or part of the fixed price. Nothing reaches the ledger until the draft is approved in Sales. Time counts as billed only while its invoice is not void, so voiding the invoice or deleting the draft frees the time again.

Public interface: [`backend/src/modules/projects/index.ts`](../../backend/src/modules/projects/index.ts). It exports `registerProjectsModule`, `projectService`, `projectBillingService`, `timeEntryService` and `ProjectEvents`. Rates are decimal strings with up to 4 decimals. Money is in ₹ with 2 decimals, computed with decimal.js. Hours on an invoice are minutes ÷ 60, rounded half-up to 2 decimals.

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Projects | Create with first tasks and staff, for an active customer | Implemented | `backend/src/modules/projects/services/project.service.ts` (`create`), `frontend/src/modules/projects/pages/ProjectFormPage.tsx` |
| Projects | Four billing methods with method-specific fields (fixed cost amount, project hourly rate) | Implemented | `services/project.service.ts` (`resolveFields`), DB CHECKs `projects_fixed_cost`, `projects_hourly_rate` |
| Projects | Unique project name (case-insensitive name key) and optional unique project code | Implemented | `projects.prisma` (`projects_name_key`, `projects_code_key`) |
| Projects | Invoice defaults: income account (default Sales), GST tax rate, SAC code | Implemented | `services/project.service.ts` (`checkInvoiceDefaults`), `services/project-billing.service.ts` (`lineDefaults`) |
| Projects | Edit with version; full task / staff lists synced when sent; customer and billing method locked once there are non-void invoices; fixed cost not below what is invoiced | Implemented | `services/project.service.ts` (`update`, `syncTasks`, `syncStaff`) |
| Projects | Activate / deactivate (an inactive project takes no time and cannot be invoiced from the UI) | Implemented | `services/project.service.ts` (`setStatus`), `ProjectDetailPage.tsx` |
| Projects | Delete only without time entries or invoices (409 `project_in_use`) | Implemented | `services/project.service.ts` (`delete`) |
| Projects | Clone project (front end: same customer, billing, budget, invoice defaults, active tasks and active staff; name + " (copy)"; no code; no time) | Implemented | `frontend/src/modules/projects/lib/project-form.ts` (`cloneToForm`), `ProjectDetailPage.tsx` |
| Projects | List with status, customer, billing method filters, name/code search, logged and unbilled minutes | Implemented | `repositories/project.repository.ts` (`list`, `minutesByProject`), `ProjectListPage.tsx` |
| Tasks | Add, edit (name, description, rate, billable, status, budget minutes), delete without time (409 `task_in_use`), mark inactive | Implemented | `services/project.service.ts` (`addTask`, `updateTask`, `deleteTask`), `components/task-staff-dialogs.tsx` |
| Staff | Add an active employee, change rate / budget, remove if they logged no time (409 `staff_in_use`) | Implemented | `services/project.service.ts` (`addStaff`, `updateStaff`, `deleteStaff`) |
| Staff | Staff picker options needing only `projects:view` (id, number, name) | Implemented | `routes/project.routes.ts` (`/projects/staff-options`), `services/staff-directory.ts` |
| Budgets | Budget types: none, hours, amount, hours per task, hours per staff; budgets that no longer apply are cleared on type change | Implemented | `services/project.service.ts` (`settleBudgets`, `checkListBudgets`), `domain/time-billing.ts` (`budgetUsage`) |
| Budgets | Budget usage on the project page (used, remaining, percent, over budget, per task / per staff lines) | Implemented | `services/project-billing.service.ts` (`summary`), `ProjectDetailPage.tsx` |
| Time entries | Log, edit and delete unbilled time with a version check; billable flag (always false on a non-billable task) | Implemented | `services/time-entry.service.ts`, `components/log-time-dialog.tsx`, `components/time-entries-table.tsx` |
| Time entries | 24-hour daily limit per employee across projects (advisory lock per employee and day) | Implemented | `services/time-entry.service.ts` (`check`), `repositories/time-entry.repository.ts` (`lockEmployeeDay`) |
| Time entries | Duration input as `h:mm`, decimal hours or `1h 30m` | Implemented | `frontend/src/modules/projects/lib/duration.ts` |
| Timesheets | List view with filters (project, staff, dates, billing status, billable) and minute totals across all pages | Implemented | `TimesheetsPage.tsx`, `repositories/time-entry.repository.ts` (`list`) |
| Timesheets | Weekly grid (staff × days, daily totals; reads up to 2,000 entries) | Implemented | `components/weekly-timesheet.tsx`, `lib/week.ts`, `api.ts` (`allTimeEntries`, `WEEK_ENTRY_CAP`) |
| Timesheets | Timer: start time kept in browser `localStorage` per user, survives reload, stops at 24 h, stop → Log time rounded up to the next minute | Implemented (browser only) | `components/timer-control.tsx`, `lib/timer.ts` |
| Billing | Project billing summary: logged / billable / billed / unbilled minutes, unbilled value estimate, invoiced amount, remaining fixed amount, invoices, per task and staff | Implemented | `services/project-billing.service.ts` (`summary`) |
| Billing | Invoice time: one draft invoice for unbilled billable time in [from, to], choice of line layout | Implemented | `services/project-billing.service.ts` (`invoiceTime`), `domain/time-billing.ts` (`groupTimeForInvoice`), `components/invoice-project-dialog.tsx` |
| Billing | Invoice fixed cost: an amount up to what is left of the price (milestone billing) | Implemented | `services/project-billing.service.ts` (`invoiceFixed`) |
| Billing | Time freed again when its invoice is voided or the draft is deleted | Implemented | `repositories/time-entry.repository.ts` (`UNBILLED`, `lockUnbilled`), `projects.prisma` (`invoice … onDelete: SetNull`) |
| Billing | Invoice "origins" show the project the invoice came from | Implemented | `backend/src/modules/sales/repositories/invoice.repository.ts` (`projectInvoices`) |
| History | Audit trail tab on the project (needs `audit:view`) | Implemented | `ProjectDetailPage.tsx` (`AuditTrail entityType="project"`) |
| Gaps | Project expenses / billable expenses on a project | Planned, not implemented | `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` (M12 table) |
| Gaps | Project profitability report | Planned, not implemented | same |
| Gaps | Timesheet approval (submit / approve time) | Planned, not implemented | same |
| Gaps | Export of projects or time entries (CSV) | Not implemented, no endpoint | `routes/project.routes.ts` |
| Gaps | Attachments on projects or time entries | Planned, not an attachment target | `backend/src/modules/documents/services/attachment-targets.ts` |

## 3. Screens

Routes come from [`frontend/src/modules/projects/routes.tsx`](../../frontend/src/modules/projects/routes.tsx). The sidebar group is **Projects**, with Projects and Timesheets (`frontend/src/app/navigation.ts`).

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/projects` | Projects list | Search by name or code, filter by status and billing method; columns include logged and unbilled time; open Timesheets; New project | `projects:view` (new: `projects:create`) |
| `/projects/new` | New project (also `?clone=<id>` and `?customerId=<id>`) | Project details (name, code, customer, description), billing method and amount or rate, budget, invoice defaults (income account, GST rate, SAC), tasks table, staff table | `projects:create` |
| `/projects/:id` | Project detail | Figures (logged, unbilled, billed hours, project cost and left to invoice, invoiced, budget used). Tabs: **Timesheet** (entries of the project, timer), **Tasks** (add / edit / delete), **Staff** (add / edit / remove), **Invoices**, **Details**, **History**. Actions: Log time, Create invoice, Edit, Clone project, Mark as inactive / active, Delete | `projects:view` (log time / clone: `projects:create`; invoice: `projects:create` + `sales:create`; edit, tasks, staff, (de)activate: `projects:edit`; delete: `projects:delete`) |
| `/projects/:id/edit` | Edit project | Same form as New. Tasks and staff are sent as full lists | `projects:edit` |
| `/projects/timesheets` | Timesheets | **List** view (filters, totals, edit and delete of unbilled entries, rows locked by an invoice) and **Weekly** view (staff × days grid, previous / next week); Timer; Log time | `projects:view` (log: `projects:create`; edit: `projects:edit`; delete: `projects:delete`) |

Dialogs: `log-time-dialog.tsx` (Project, Task, Staff, Date, Time spent, Notes, Billable), `invoice-project-dialog.tsx` (amount for fixed cost; From / To, Invoice date and "Show time on the invoice as" for time-based projects), `task-staff-dialogs.tsx` (task name, description, rate per hour, budget hours, status, billable; staff employee, rate per hour, budget hours), `timer-control.tsx`.

## 4. Workflows

### 4.1 Set up a project
1. **Projects → New project**. Enter the name, an optional code (shown on invoices as the order number), the customer and the billing method.
2. Enter the fixed cost (fixed cost) or the hourly rate (project hours). For task or staff hours, the rates go on each task or staff member.
3. Optionally choose a budget, and the income account, GST rate and SAC used on invoice lines.
4. Add tasks and staff. Staff come from the active employees list.
5. Save. The server checks the customer, accounts, tax rate, unique names, staff and budget consistency in one transaction. It records `project.created` and emits `projects.project.created`.

### 4.2 Log time
1. From **Log time** (project page or Timesheets), or by stopping the **Timer**, choose the project, task, staff member, date and time spent.
2. The server checks the following. The day is not in the future (IST). The project is active. The task belongs to the project and is active. The employee is active and on the project staff. The employee's day stays within 24 hours across all projects.
3. The entry is billable unless it is unticked or the task is non-billable.

### 4.3 Invoice a project

```mermaid
sequenceDiagram
    participant U as User
    participant D as InvoiceProjectDialog
    participant API as POST /projects/:id/invoice
    participant B as ProjectBillingService
    participant T as TimeEntryRepository
    participant S as invoiceService M03
    U->>D: From, To, invoice date, line layout or amount
    D->>API: request
    API->>B: invoice, needs projects:create and sales:create
    B->>B: lock project row
    alt time-based project
        B->>T: lockUnbilled billable entries in range FOR UPDATE
        B->>B: groupTimeForInvoice by layout, check rates
        B->>S: createIn draft invoice, lines quantity hours, unit hrs, rate
        B->>T: markBilled entries with invoiceId and billedRate
    else fixed cost
        B->>B: amount less than or equal to remaining price
        B->>S: createIn draft invoice, one line quantity 1
    end
    B->>B: project_invoices row, audit project.invoiced
    B-->>API: 201 invoice, kind, amount, entriesBilled, minutesBilled
```

1. **Create invoice** on an active project.
2. Time-based projects: optionally limit the period (From / To) and choose how time is shown: one line for the project, one per task, one per staff member, or one per time entry.
3. Fixed cost: enter the amount, which defaults to what is left of the price.
4. The draft invoice opens in Sales. It is edited, approved and posted there, following [M03-sales.md](M03-sales.md).
5. If the invoice is voided, or the draft is deleted, its time becomes unbilled again and can be invoiced again.

### 4.4 Budgets
1. Choose a budget type on the project form.
   - **Total project hours:** enter the budgeted hours.
   - **Total project cost:** enter the budgeted amount.
   - **Hours per task / per staff:** enter budget hours on at least one task or staff member.
2. The project page compares the budget with what has been used (§6, rule 9).

## 5. Forms, fields and validation

Rules come from `backend/src/modules/projects/validators/project.schema.ts`. The frontend repeats them in `frontend/src/modules/projects/lib/project-form.ts` and the dialogs. Bodies are `.strict()`.

### Project (`ProjectCreateBody`; `ProjectUpdateBody` = optional fields + required `version`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `projectName` | string | Yes | 1–100 after trim; unique per organisation (case-insensitive key) |
| `projectCode` | string \| null | No | `^[A-Za-z0-9][A-Za-z0-9/_.-]{0,29}$`; unique |
| `customerId` | uuid | Yes | active customer; locked once non-void invoices exist (422 `customer_locked`) |
| `billingMethod` | `fixed_cost` \| `project_hours` \| `task_hours` \| `staff_hours` | Yes | locked once non-void invoices exist (422 `billing_method_locked`) |
| `fixedCostAmount` | money \| null | fixed_cost only | > 0 (422 `fixed_cost_required`); refused for other methods (422 `fixed_cost_not_applicable`); not below the fixed amount already invoiced (422 `fixed_cost_below_invoiced`) |
| `hourlyRate` | rate (≤ 4 decimals) \| null | project_hours only | > 0 (422 `hourly_rate_required`); refused otherwise (422 `hourly_rate_not_applicable`) |
| `budgetType` | `none` \| `hours` \| `amount` \| `hours_per_task` \| `hours_per_staff` | No | default `none` |
| `budgetMinutes` | integer 1–60,000,000 \| null | when `hours` | 422 `budget_hours_required`; refused for other types (422 `budget_inconsistent`) |
| `budgetAmount` | money \| null | when `amount` | > 0 (422 `budget_amount_required`); refused for other types |
| `description` | string \| null | No | ≤ 2000 |
| `incomeAccountId` | uuid \| null | No | usable income account (`requireUsable(..., 'income')`); null → organisation's Sales account |
| `taxRateId` | uuid \| null | No | resolvable tax rate (`taxRateService.resolveForDocument`) |
| `sacCode` | string \| null | No | 4, 6 or 8 digits (DB CHECK `projects_sac`) |
| `tasks[]` | array | No | ≤ 100; on update, the **full list** (`id` = existing, without = new; missing ones deleted, refused if they have time) |
| `staff[]` | array | No | ≤ 200; on update the full list, matched by employee (missing ones removed, refused if they logged time) |

### Task (`TaskBody` / `TaskUpdateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | Yes (create) | 1–100; unique within the project (case-insensitive) |
| `description` | string \| null | No | ≤ 500 |
| `ratePerHour` | rate \| null | No | used for task_hours; ≥ 0 (DB CHECK) |
| `billable` | boolean | No | default true |
| `budgetMinutes` | integer 1–60,000,000 \| null | No | only with `hours_per_task` (422 `budget_inconsistent`) |
| `status` | `active` \| `inactive` | No (update / sync) | inactive tasks take no new time |

### Staff (`StaffBody` / `StaffUpdateBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `employeeId` | uuid | Yes (add) | existing, active employee (422 `employee_unknown` / `employee_inactive`); once per project (409) |
| `ratePerHour` | rate \| null | No | used for staff_hours |
| `budgetMinutes` | integer \| null | No | only with `hours_per_staff` |

`StaffUpdateBody` needs `ratePerHour`, `budgetMinutes` or both. A field left out keeps its value, and `null` clears it.

### Time entry (`TimeEntryCreateBody`; `TimeEntryUpdateBody` = optional fields + `version`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `projectId` | uuid | Yes | existing, active project |
| `taskId` | uuid | Yes | task of the project, active (an existing entry may keep a task that became inactive) |
| `employeeId` | uuid | Yes | active and on the project staff |
| `workDate` | date | Yes | ≤ today, IST (422 `future_date`) |
| `minutes` | integer | Yes | 1–1,440 (DB CHECK `time_entries_minutes`); the day total for the employee ≤ 1,440 |
| `notes` | string \| null | No | ≤ 500 |
| `billable` | boolean | No | defaults to the task's setting; forced false on a non-billable task |

Frontend duration input (`lib/duration.ts`) accepts `1:30`, `1.5`, `.25`, `1h 30m`, `45m` or `2h`. Decimal hours are rounded half-up to the nearest minute.

### Invoice project (`ProjectInvoiceBody`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `from`, `to` | date | No | time-based only (fixed cost → 422 `period_not_applicable`); `from` ≤ `to` |
| `invoiceDate` | date | No | defaults to today (IST) |
| `amount` | money > 0 | No | fixed cost only (time-based → 422 `amount_not_applicable`); ≤ remaining price (422 `amount_above_remaining`) |
| `lineLayout` | `project` \| `task` \| `staff` \| `entry` | No | project_hours: any; task_hours: task or entry; staff_hours: staff or entry (422 `line_layout_not_allowed`); fixed cost → 422 `line_layout_not_applicable`; default task (staff for staff_hours) |

## 6. Business rules and calculations

1. **Hours** (`domain/time-billing.ts`, `hoursOf`): minutes ÷ 60, half-up to 2 decimals, computed as Decimal. The frontend `decimalHours` uses the same integer rounding.
2. **Rate per entry:** project_hours uses the project's `hourlyRate`, task_hours the task's `ratePerHour`, staff_hours the staff member's `ratePerHour`. Rates are read when the invoice is created, so a rate change affects all time that is not billed yet. If a group has no rate, the invoice is refused (422 `rate_missing`) and the tasks or staff members without a rate are named.
3. **Grouping into invoice lines** (`groupTimeForInvoice`). One line per layout key: `project`, task id, employee id or entry id. Each line is quantity = hours, unit `hrs`, rate = the group's rate, and description `"<name> — <hours> hrs (<period>)"`. The period is the requested range, or the group's first and last day; entry lines show their own day. Lines are sorted by name; entry lines are sorted by day, then name. A line never mixes rates, which is why the allowed layouts depend on the billing method.
4. **Invoice creation:** `invoiceService.createIn` runs in the same transaction with the project's customer, `orderNumber` = project code (or name if there is none), `taxInclusive: false`, and line defaults `hsnSac` = SAC, `taxRateId` and `accountId` = income account. Tax is calculated by Sales.
5. **Billed / unbilled:** an entry is billed when its `invoice_id` points at an invoice whose status is not `void` (`TimeEntryRepository.BILLED` / `UNBILLED`). Invoicing locks the project row, then the unbilled billable entries `FOR UPDATE`, so two concurrent calls never bill the same time twice. `markBilled` sets `invoice_id`, `billed_rate` and increases `version`. Deleting the draft invoice sets `invoice_id` to null (FK `ON DELETE SET NULL`). Editing an entry freed by a void invoice clears its stale `invoice_id` / `billed_rate`.
6. **Billed time is locked:** editing or deleting a billed entry → 409 `INVALID_STATE_TRANSITION` ("void or delete that invoice first").
7. **Fixed cost:** remaining = price − Σ non-void fixed-kind project invoices (before tax), never below zero. If nothing remains → 422 `fully_invoiced`. Time logged on a fixed-cost project is tracked but never invoiced.
8. **Project amount** recorded in `project_invoices.amount` = Σ taxable amount of the created invoice's lines (before tax).
9. **Budget usage** (`budgetUsage`):
   - `hours`: all logged minutes compared with the budgeted minutes.
   - `amount`: invoiced (before tax, non-void) **plus** the estimated unbilled value at current rates, compared with the budgeted amount.
   - `hours_per_task` / `hours_per_staff`: minutes logged on each task or staff member compared with its own budget. The total budget is the sum of those budgets, and the total used is all logged minutes.
   - Percent = used ÷ budget × 100 to 2 decimals, and may exceed 100. `overBudget` is true when used > budget.
10. **Unbilled value** (`unbilledValue`): an estimate per invoice-line group at current rates, computed the same way an invoice would be. Groups without a rate are left out, and `unbilledValueComplete` is then false.
11. **Budget consistency** (`settleBudgets`): task budgets exist only for `hours_per_task` and staff budgets only for `hours_per_staff`. Budgets that stop applying when the type changes are cleared. These types need at least one budgeted task or staff member (422 `budget_task_hours_required` / `budget_staff_hours_required`).
12. **Daily limit:** before inserting or updating, the service takes a transaction advisory lock on `time:<org>:<employee>:<day>`, sums that employee's minutes for the day across projects and refuses the entry if the total would exceed 1,440 (422 `daily_limit_exceeded`).
13. **Deletion rules:**
    - A project with time or invoices (including void ones) cannot be deleted (409 `project_in_use`).
    - A task with time cannot be deleted (409 `task_in_use`). Mark it inactive instead.
    - A staff member who logged time on the project cannot be removed (409 `staff_in_use`).
14. **Timer** (`lib/timer.ts`): only the start time is stored, under `cb.timer.<userId>` in `localStorage`. The timer stops at 24 hours. When it is stopped, the time is rounded **up** to the next whole minute (minimum 1, maximum 1,440). A start time in the future is ignored.

## 7. Statuses and transitions

### Project

```mermaid
stateDiagram-v2
    [*] --> active: create
    active --> inactive: deactivate
    inactive --> active: activate
    active --> [*]: delete without time or invoices
    inactive --> [*]: delete without time or invoices
```

Setting a project to the status it already has → 409 `INVALID_STATE_TRANSITION`. Tasks have `active` / `inactive` (`RecordStatus`).

### Time entry (derived, not stored)

```mermaid
stateDiagram-v2
    [*] --> unbilled: log time
    unbilled --> billed: invoice project
    billed --> unbilled: invoice voided or draft deleted
    unbilled --> [*]: delete
```

| State | Edit | Delete | Invoice |
|---|---|---|---|
| unbilled, billable | ✓ | ✓ | ✓ |
| unbilled, non-billable | ✓ | ✓ | never |
| billed (invoice not void) | — (409) | — (409) | — |

## 8. Roles and permissions

From `backend/src/platform/permissions/permissions.ts`. `projects` is a "transactional" resource: admin and accountant get every action, staff get view / create / edit, and viewer gets view only.

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| View projects, summary, staff options, time entries | `projects:view` | ✓ | ✓ | ✓ | ✓ |
| Create project; log time | `projects:create` | ✓ | ✓ | ✓ | ✗ |
| Edit project, (de)activate, add / edit / delete tasks, add / edit / remove staff, edit time | `projects:edit` | ✓ | ✓ | ✓ | ✗ |
| Delete project; delete time entry | `projects:delete` | ✓ | ✓ | ✗ | ✗ |
| Invoice project | `projects:create` **and** `sales:create` | ✓ | ✓ | ✓ | ✗ |

Notes:
- Staff (the role) can log time, but cannot delete time entries.
- Task deletion and staff removal need only `projects:edit`.
- Any user with `projects:create` can log time for **any** staff member of the project. Nothing ties an entry to the signed-in user apart from `created_by`.
- Staff pickers use `/projects/staff-options`, so users without `employees:view` can still choose employees.

## 9. API endpoints

All endpoints are under `/api/v1`, use a session cookie and the session's organisation, and return the envelope `{ success, data, meta }`.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/projects/staff-options` | `projects:view` | Active employees (id, number, name; ≤ 2,000) |
| GET | `/projects` | `projects:view` | Page of projects (`status`, `customerId`, `billingMethod`, `search`, `page`, `pageSize`), with `loggedMinutes` and `unbilledMinutes` |
| GET | `/projects/:id` | `projects:view` | Project with tasks and staff (logged minutes each) |
| GET | `/projects/:id/summary` | `projects:view` | Billing summary and budget usage |
| POST | `/projects` | `projects:create` | Create (201) |
| PUT | `/projects/:id` | `projects:edit` | Edit (version; optional full task / staff lists) |
| DELETE | `/projects/:id` | `projects:delete` | Delete (204) |
| POST | `/projects/:id/activate` | `projects:edit` | Mark active (`{ version }`) |
| POST | `/projects/:id/deactivate` | `projects:edit` | Mark inactive (`{ version }`) |
| POST | `/projects/:id/invoice` | `projects:create` + `sales:create` | Create one draft invoice (201) |
| POST | `/projects/:id/tasks` | `projects:edit` | Add task (201, returns project) |
| PUT | `/projects/:id/tasks/:taskId` | `projects:edit` | Edit task |
| DELETE | `/projects/:id/tasks/:taskId` | `projects:edit` | Delete task without time (200, returns project) |
| POST | `/projects/:id/staff` | `projects:edit` | Add staff (201) |
| PUT | `/projects/:id/staff/:staffId` | `projects:edit` | Change rate / budget |
| DELETE | `/projects/:id/staff/:staffId` | `projects:edit` | Remove staff without time (200) |
| GET | `/time-entries` | `projects:view` | Page of entries, newest day first (`projectId`, `employeeId`, `taskId`, `from`, `to`, `billing` = billed / unbilled, `billable` = true / false); `meta` adds `totalMinutes`, `billableMinutes`, `billedMinutes`, `unbilledMinutes` for all matching entries |
| GET | `/time-entries/:id` | `projects:view` | One entry |
| POST | `/time-entries` | `projects:create` | Log time (201) |
| PUT | `/time-entries/:id` | `projects:edit` | Edit unbilled time (version) |
| DELETE | `/time-entries/:id` | `projects:delete` | Delete unbilled time (204) |

### Main shapes

`POST /projects` request:

```json
{
  "projectName": "Website rebuild",
  "projectCode": "WEB-01",
  "customerId": "<uuid>",
  "billingMethod": "task_hours",
  "budgetType": "hours_per_task",
  "incomeAccountId": null,
  "taxRateId": "<uuid>",
  "sacCode": "998314",
  "tasks": [{ "name": "Design", "ratePerHour": "1500", "billable": true, "budgetMinutes": 600 }],
  "staff": [{ "employeeId": "<uuid>" }]
}
```

`ProjectDto`: `id`, `projectName`, `projectCode`, `customer`, `billingMethod`, `status`, `budgetType`, `loggedMinutes`, `unbilledMinutes`, `version`, `fixedCostAmount`, `hourlyRate`, `budgetMinutes`, `budgetAmount`, `description`, `incomeAccountId`, `taxRateId`, `sacCode`, `tasks[] { id, name, description, ratePerHour, billable, status, budgetMinutes, loggedMinutes }`, `staff[] { id, employeeId, employeeNumber, name, employeeActive, ratePerHour, budgetMinutes, loggedMinutes }`, `createdAt`, `updatedAt`.

`ProjectBillingSummaryDto` contains:
- `projectId`, `billingMethod`
- `loggedMinutes`, `billableMinutes`, `billedMinutes`, `unbilledMinutes`
- `unbilledValue`, `unbilledValueComplete`, `invoicedAmount`, `fixedCostAmount`, `remainingFixedAmount`
- `budget` (null, or `{ type, budgetMinutes, budgetAmount, usedMinutes, usedAmount, remainingMinutes, remainingAmount, percent, overBudget, lines[] }`)
- `invoices[] { invoiceId, invoiceNumber, invoiceDate, status, total, kind, amount }`
- `tasks[]` and `staff[]`, each with the same minute breakdown

`POST /projects/:id/invoice` response (`ProjectInvoiceResultDto`): `invoice { id, invoiceNumber, invoiceDate, status, taxableTotal, total }`, `kind` (`time` / `fixed`), `amount`, `entriesBilled`, `minutesBilled`.

`TimeEntryDto`: `id`, `project { id, projectName, projectCode }`, `task { id, name }`, `employee { id, name }`, `workDate`, `minutes`, `notes`, `billable`, `billed`, `invoice` (only while billed), `billedRate`, `version`, `createdAt`, `updatedAt`.

## 10. Data model

Schema: [`backend/prisma/tenant/schema/projects.prisma`](../../backend/prisma/tenant/schema/projects.prisma). Tables come from migration `20261218054824_operations_and_recurring`. Task and staff budgets were added in `20261218120722_stock_gst_payroll_and_budgets`.

| Table | Key columns | Constraints |
|---|---|---|
| `projects` | `project_name`, `name_key`, `project_code`, `customer_id` (restrict), `billing_method`, `fixed_cost_amount`, `hourly_rate`, `budget_type`, `budget_minutes`, `budget_amount`, `description`, `status`, `income_account_id`, `tax_rate_id`, `sac_code`, `version` | unique (org, name_key), (org, code); CHECKs `projects_name`, `projects_fixed_cost`, `projects_hourly_rate`, `projects_amounts`, `projects_budget_hours`, `projects_budget_amount`, `projects_sac` |
| `project_tasks` | `project_id` (cascade), `name`, `name_key`, `description`, `rate_per_hour`, `budget_minutes`, `billable`, `status` | unique (project, name_key); CHECKs `project_tasks_name`, `project_tasks_rate`, `project_tasks_budget` (> 0 when set) |
| `project_staff` | `project_id` (cascade), `employee_id` (restrict), `rate_per_hour`, `budget_minutes` | unique (project, employee); CHECKs `project_staff_rate`, `project_staff_budget` |
| `time_entries` | `project_id`, `task_id`, `employee_id` (all restrict), `work_date`, `minutes`, `notes`, `billable`, `invoice_id` (SET NULL), `billed_rate`, `created_by`, `version` | CHECKs `time_entries_minutes` (1–1440), `time_entries_billed_rate`, `time_entries_billable_invoice` (invoice only on billable time); indexes by project / employee and date |
| `project_invoices` | `project_id` (cascade), `invoice_id` (cascade, unique), `kind` (`time` / `fixed`), `amount` | CHECK `project_invoices_amount` ≥ 0 |

```mermaid
erDiagram
    customers ||--o{ projects : "billed to"
    projects ||--o{ project_tasks : has
    projects ||--o{ project_staff : has
    employees ||--o{ project_staff : "is staff"
    projects ||--o{ time_entries : logs
    project_tasks ||--o{ time_entries : "logged on"
    employees ||--o{ time_entries : "logged by"
    invoices ||--o{ time_entries : bills
    projects ||--o{ project_invoices : "invoiced as"
    invoices ||--o| project_invoices : "made from"
    accounts ||--o{ projects : "income account"
    tax_rates ||--o{ projects : "tax rate"
```

## 11. Dependencies on other modules

| Direction | Module | What |
|---|---|---|
| Calls | M01 Customers (`customers/index.ts`) | `customerService.requireActive` |
| Calls | M11 Employees (`employees/index.ts`) | `employeeLookup.requireActive`, `activeOptions`, `briefs`, `displayNames` (through `services/staff-directory.ts`); never pay, bank, PAN or contact details |
| Calls | M03 Sales (`sales/index.ts`) | `invoiceService.createIn` (draft invoice in the caller's transaction) |
| Calls | M05 Accounting | `accountService.requireUsable(..., 'income')` for the income account |
| Calls | M08 GST | `taxRateService.resolveForDocument` for the tax rate |
| Calls | M14 Security | `auditService.record`, `diffFields` |
| Called by | M03 Sales | invoice "origins" read `project_invoices` to show the source project |
| Called by | M11 Employees | the employee usage count reads `project_staff` and `time_entries` to block deletion |
| Events emitted | Outbox | `projects.project.created` (v1), `projects.project.invoiced` (v1; adds `invoiceId`, `invoiceNumber`, `kind`, `amount`, `minutesBilled`, `entriesBilled`) |

## 12. Notifications, jobs and integrations

- Outbox events above are written in the business transaction. No subscriber for them is registered in this repository.
- No scheduled job or worker touches projects or time (`backend/src/jobs`).
- The timer runs entirely in the browser (`localStorage`). Nothing is sent to the server until the entry is saved.
- No calendar, time-tracking app or e-mail integration exists. Invoices made from a project are sent, approved and collected through Sales and Banking. No payment gateway is involved.

## 13. Errors and edge cases

| HTTP | Code / rule | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Body / query validation |
| 403 | `FORBIDDEN` | Missing `projects:*` (or `sales:create` for invoicing) |
| 404 | `RESOURCE_NOT_FOUND` | Project, task, staff member or time entry not found |
| 409 | `CONCURRENT_UPDATE` | Version mismatch (project, time entry) |
| 409 | `DUPLICATE_RECORD` | Project name / code, task name, staff employee already exists |
| 409 | `CONFLICT` / `project_in_use`, `task_in_use`, `staff_in_use`, `staff_duplicate` | Deletion or duplicate rules |
| 409 | `INVALID_STATE_TRANSITION` | Same-status activate / deactivate; edit / delete billed time |
| 422 | `fixed_cost_required`, `fixed_cost_not_applicable`, `hourly_rate_required`, `hourly_rate_not_applicable`, `budget_hours_required`, `budget_amount_required`, `budget_inconsistent`, `budget_task_hours_required`, `budget_staff_hours_required` | Billing and budget fields |
| 422 | `billing_method_locked`, `customer_locked`, `fixed_cost_below_invoiced` | Edits after invoicing |
| 422 | `duplicate_in_list`, `task_unknown`, `employee_unknown`, `employee_inactive` | Task / staff lists |
| 422 | `future_date`, `project_unknown`, `project_inactive`, `task_inactive`, `not_project_staff`, `daily_limit_exceeded` | Time entries |
| 422 | `nothing_to_invoice`, `rate_missing`, `line_layout_not_allowed`, `line_layout_not_applicable`, `amount_not_applicable`, `period_not_applicable`, `fully_invoiced`, `amount_above_remaining` | Invoicing |

Edge cases:
- Concurrent invoicing of the same project serialises on the project row lock. The second call finds the entries already billed (`nothing_to_invoice`).
- The invoice endpoint does not itself check that the project is active. Only the UI hides **Create invoice** on inactive projects (Unverified whether this is intended; the deactivate dialog says an inactive project "cannot be invoiced").
- An existing entry may keep an employee or task that has since become inactive, as long as those fields are not changed.
- Staff "No longer an active employee" are shown with that label and kept on the project.
- The weekly timesheet reads at most 2,000 entries per week and warns when it is cut short. The Timesheets project filter loads the first 200 projects.

## 14. Search, filters, exports and reports

| Where | Search / filters | Export |
|---|---|---|
| Projects list | Name or code contains (case-insensitive); status; billing method; customer (API); ordered by name | none |
| Timesheets list | Project, staff, from / to, billing status (billed / not billed), billable; totals of all matching entries | none |
| Weekly timesheet | Week navigation, project / staff filters; staff × day grid with daily and weekly totals | none |
| Project detail | Billing summary, budget usage per task / staff, invoices | none |

There is no project report in M09 and no CSV export of projects or time entries.

## 15. Tests

| Layer | File | Covers |
|---|---|---|
| Backend unit | `backend/tests/unit/projects-billing.test.ts` | Hours rounding, grouping and layouts, missing rates, unbilled value, remaining fixed amount, budget usage |
| Backend cross-module | `backend/tests/cross-module/projects-timesheets.test.ts` | Projects, tasks, staff, time rules (daily limit, future dates, billed lock), invoicing time and fixed cost, void frees time, permissions |
| Backend cross-module | `backend/tests/cross-module/operations-cross-module.test.ts` | Line layouts and invoice origins |
| Frontend unit | `frontend/src/modules/projects/__tests__/project-form.test.ts`, `time-maths.test.ts` | Form model, clone, duration parsing, decimal hours, timer, week helpers |
| Frontend e2e | `frontend/e2e/projects-timesheets.spec.ts` | Task-hours project → time → draft invoice → clone; budgets per task / staff; fixed cost in parts and delete refusal; timer reload / 24 h cap and weekly totals |

## 16. Known limitations and gaps

1. No project expenses or billable expenses on projects, no project profitability report and no timesheet approval workflow (MODULE_IMPLEMENTATION_MATRIX M12 lists these as `NOT_IMPLEMENTED`).
2. No CSV export of projects or time entries.
3. No attachments on projects or time entries.
4. Time entries are not tied to the signed-in user. Anyone with `projects:create` can log time for any staff member.
5. Changing a task's **billable** flag does not change entries already logged: each entry keeps its own `billable` value. Invoicing uses that value (`lockUnbilled` filters on `te.billable`). The task dialog says this ("Applies to time logged from now on."). The API description of `PUT /projects/:id/tasks/:taskId`, which says the billable flag applies to time not billed yet, is not what the code does.
6. The timer lives in one browser's `localStorage`. It does not follow the user to another device.
7. `POST /projects/:id/invoice` does not refuse inactive projects on the server (see §13).
