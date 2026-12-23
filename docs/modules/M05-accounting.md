# M05 Accounting & General Ledger

> Status: Implemented (recurring journals and a dedicated opening-balance screen are not built) · Backend: `backend/src/modules/accounting` · Frontend: `frontend/src/modules/accounting` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

Module 5 holds the books: the chart of accounts, the double-entry journal, manual journals and their reversal, the read side of the ledger (balances, trial balance, account ledger, party balances, integrity check) and budgets with Budget vs Actuals.

It also contains the **posting service**, the only code in CORREM BOOKS that writes journal entries. Every module that affects the books (sales, purchases, expenses, banking, inventory, payroll, customer and vendor opening balances) calls `postingService.post()` or `postingService.reverse()` inside its own database transaction. A document and its journal commit together or not at all. The database itself also refuses unbalanced, back-dated (locked) or changed journals.

The module's public interface is [`backend/src/modules/accounting/index.ts`](../../backend/src/modules/accounting/index.ts). It exports `postingService`, `ledgerService`, `accountService`, `journalService`, `DEBIT_NORMAL` and the `SystemAccountKey` type. Budgets never post. They only read the ledger.

All amounts are in ₹. Accounts are fixed to `INR` (DB CHECK `accounts_currency`). Money travels as decimal strings, is computed with decimal.js and is stored as `NUMERIC(20,4)`. Journal amounts must have at most 2 decimals (paise).

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Chart of accounts | Default chart of 44 accounts (25 with a system key) seeded for a new organisation, idempotent (`skipDuplicates`) | Implemented | `backend/src/modules/accounting/constants/chart-of-accounts.ts`, `services/account.service.ts` (`seedDefaults`) |
| Chart of accounts | List with live balances (as of today, IST), filter by type, subtype, active, search by name or code prefix | Implemented | `controllers/accounting.controller.ts`, `repositories/account.repository.ts`, `frontend/src/modules/accounting/pages/ChartOfAccountsPage.tsx` |
| Chart of accounts | Create account: subtype decides type; code, parent, description | Implemented | `services/account.service.ts`, `frontend/src/modules/accounting/components/AccountFormDialog.tsx` |
| Chart of accounts | Edit account with optimistic version; rename system accounts; change subtype (rules below) | Implemented | `services/account.service.ts` (`update`) |
| Chart of accounts | Account tree: parent of the same type, no cycles (20 levels checked) | Implemented | `services/account.service.ts` (`checkParent`), DB CHECK `accounts_not_own_parent` |
| Chart of accounts | Deactivate / reactivate (not system accounts) | Implemented | `services/account.service.ts`, `frontend/src/modules/accounting/components/account-actions.tsx` |
| Chart of accounts | Delete an unused, non-system account without sub-accounts | Implemented | `services/account.service.ts` (`delete`) |
| Chart of accounts | Account detail page with balance, details and transactions (from the general-ledger report) | Implemented | `frontend/src/modules/accounting/pages/AccountDetailPage.tsx` |
| Chart of accounts | Account usability checks for other modules (`requireUsable`: income / expense_or_asset / payment) | Implemented | `services/account.service.ts` |
| Posting engine | Single posting contract `JournalPostingRequest` with idempotency key and request fingerprint | Implemented | `services/posting.service.ts` |
| Posting engine | Double-entry rules: one-sided lines, paise, ≥ 2 non-zero lines, debits = credits > 0 | Implemented | `domain/posting-rules.ts`, `tests/unit/accounting-rules.test.ts` |
| Posting engine | Lock-date check (service and DB trigger) | Implemented | `services/posting.service.ts`, `backend/prisma/tenant/migrations/20261217074702_business_core/migration.sql` (`cb_check_lock_date`) |
| Posting engine | Sub-ledger rules: receivable lines carry a customer, payable lines a vendor, nothing else carries either | Implemented | `services/posting.service.ts` (`checkSubLedger`) |
| Posting engine | Reversal (mirror entry, once, never before the original, reversal of a reversal refused) | Implemented | `services/posting.service.ts` (`reverse`) |
| Posting engine | `onReverse` hooks (banking registers one) | Implemented | `services/posting.service.ts`, `backend/src/modules/banking/index.ts` |
| Posting engine | `activePostingFor(sourceType, sourceId)`: current non-reversed posting of a document | Implemented | `services/posting.service.ts` |
| Posting engine | Outbox event `accounting.journal.posted` and audit record per posting | Implemented | `events/accounting.events.ts`, `services/posting.service.ts` |
| Journals | Journal list (all sources), filters: source module, source type, source id, account, date range; paginated | Implemented | `repositories/journal.repository.ts`, `frontend/src/modules/accounting/pages/JournalsPage.tsx` |
| Journals | Journal detail with lines, contact, GST tag, link to source document, reversal link | Implemented | `frontend/src/modules/accounting/pages/JournalDetailPage.tsx` |
| Manual journals | Post a manual journal numbered `MJ-000001…` from the `manual_journal` number series | Implemented | `services/journal.service.ts`, `backend/src/modules/settings/constants/settings.constants.ts`, `frontend/src/modules/accounting/pages/JournalFormPage.tsx` |
| Manual journals | Reverse a manual journal (date and reason); document journals refused | Implemented | `services/journal.service.ts` (`reverseManual`) |
| Manual journals | HTTP Idempotency-Key on `POST /journals` | Planned | Not accepted. `frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-23 |
| Manual journals | Recurring journals | Planned | Not in code. `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` (M05), `frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-08 |
| Lock date | Close / reopen the books up to a date, audited with a reason (screen and API in Settings) | Implemented | `backend/src/modules/settings/services/settings.service.ts` (`setLockDate`), `routes/settings.routes.ts` (see [M16](M16-settings.md)) |
| Opening balances | Customer and vendor opening balances posted against *Opening Balance Offset*, re-posted when changed | Implemented | `backend/src/modules/customers/services/customer.service.ts` (`syncOpeningBalance`), `backend/src/modules/vendors/services/vendor.service.ts` |
| Opening balances | Opening balances of other accounts | Partially Implemented | No dedicated screen or API. Post a manual journal against the `opening_balance_offset` account (code 3200). |
| Ledger read side | Account balances in normal direction (`normalBalance`) | Implemented | `services/ledger.service.ts` |
| Ledger read side | Trial balance as of a date, with CSV export | Implemented | `services/ledger.service.ts` (`trialBalance`), served at `GET /reports/trial-balance` (Module 9), `frontend/src/modules/accounting/pages/TrialBalancePage.tsx` |
| Ledger read side | General ledger of one account: opening, running and closing balance, optional customer/vendor filter, paginated, CSV up to 50,000 lines | Implemented | `services/ledger.service.ts` (`accountLedger`), `backend/src/modules/reports/controllers/report.controller.ts`, `frontend/src/modules/accounting/pages/GeneralLedgerPage.tsx` |
| Ledger read side | Party balances per customer / vendor (used by reports and party pages) | Implemented | `services/ledger.service.ts` (`partyBalances`) |
| Ledger read side | Ledger integrity check (every entry balanced, total Dr = total Cr) | Implemented | `GET /accounting/integrity`, `frontend/src/modules/accounting/components/LedgerCheckCard.tsx` |
| Budgets | Create, edit, delete a budget for a financial year; monthly / quarterly / half-yearly / yearly | Implemented | `services/budget.service.ts`, `domain/budgets.ts`, `frontend/src/modules/accounting/pages/BudgetFormPage.tsx` |
| Budgets | Income and expense accounts, plus optional asset, liability and equity accounts | Implemented | `services/budget.service.ts` (`BUDGET_TYPES`), `frontend/e2e/budgets.spec.ts` |
| Budgets | Financial-year picker (3 years back to 2 ahead, from the settings start month) | Implemented | `services/budget.service.ts` (`fiscalYears`) |
| Budgets | Prefill from last year's actuals with ± % adjustment (nothing saved) | Implemented | `services/budget.service.ts` (`prefill`), `domain/budgets.ts` (`prefillAmounts`) |
| Budgets | Budget vs Actuals per account and period, section totals, net profit, `through` a period, chart | Implemented | `services/budget.service.ts` (`vsActuals`), `domain/budgets.ts` (`compareBudget`), `frontend/src/modules/accounting/pages/BudgetDetailPage.tsx`, `components/BudgetChart.tsx` |
| Budgets | Budget list per financial year with totals per section | Implemented | `services/budget.service.ts` (`list`), `frontend/src/modules/accounting/pages/BudgetsPage.tsx` |
| Budgets | Attachments on budgets | Planned | `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` (Attachments row: budgets not attachment targets yet) |

## 3. Screens

Routes come from [`frontend/src/modules/accounting/routes.tsx`](../../frontend/src/modules/accounting/routes.tsx). Navigation is in `frontend/src/app/navigation.ts` under **Accounting**: Chart of Accounts, Journals, General Ledger, Trial Balance, Budgets.

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/accounting` | Redirect | Redirects to `/accounting/chart-of-accounts` | `accounting:view` (menu) |
| `/accounting/chart-of-accounts` | Chart of accounts | List accounts grouped by type with code, name, type and balance; filter by account type and status; search; add, edit, deactivate/reactivate, delete; system accounts are marked "Maintained by CORREM BOOKS"; *Ledger check* card runs the integrity check | view; buttons need `accounting:create` / `edit` / `delete` |
| `/accounting/chart-of-accounts/:id` | Account | Details, "Balance as of today", transactions table, "Open in general ledger", "View in journals"; edit / delete from the actions menu | `accounting:view`; transactions need `reports:view` |
| `/accounting/journals` | Journals | Paged list of every journal entry; filters for source module, account and dates; reversals are shown as "Reversal"; "New manual journal" | `accounting:view` (new: `accounting:create`) |
| `/accounting/journals/new` | New manual journal | Date, reference, notes, lines (account, debit, credit, description, contact for receivable/payable accounts, GST tag); live totals and difference; post is disabled until the entry balances; unsaved-changes guard | `accounting:create` |
| `/accounting/journals/:id` | Journal entry | Entry details, lines, link to the source document ("Posted by a document"), reversal status; reverse a manual journal with a date and reason | `accounting:view`; reverse needs `accounting:approve` |
| `/accounting/general-ledger` | General ledger | Choose an account and period; opening balance, lines with running balance, closing balance; CSV download | `reports:view`; CSV needs `reports:export` |
| `/accounting/trial-balance` | Trial balance | As-of date; debit/credit column per account and totals; CSV download; ledger check | `reports:view`; CSV needs `reports:export` |
| `/accounting/budgets` | Budgets | List budgets, filter by financial year, "New budget" | `accounting:view` (new: `accounting:create`) |
| `/accounting/budgets/new` and `/accounting/budgets/:id/edit` | Budget form | Name, financial year, budget period, notes; choose "Income and expense accounts" and/or "Asset, liability and equity accounts"; a grid with one amount per period; "Fill all periods with"; prefill from last year's actuals with a %; confirmations before changing the period or replacing amounts | `accounting:create` / `accounting:edit` |
| `/accounting/budgets/:id` | Budget | Budget amounts, notes, Budget vs Actuals table (budget, actual, variance per account and period), "Periods shown" (through), chart of budget and actual by period for a chosen section; edit, delete | `accounting:view` (edit/delete need `accounting:edit` / `delete`) |

The lock-date screen is `/settings/lock-date` (Module 16). It needs `accounting:approve` to save.

## 4. Workflows

### 4.1 Posting (used by every module)

1. The calling module opens a transaction, writes its document and calls `postingService.post(txc, request)` with a unique `idempotencyKey` (for example `invoice:<id>:post`, `bank_transfer:<id>:post`, `manual_journal:MJ-000012`).
2. The service checks the key (at most 200 characters) and that `transactionDate` is a real ISO date.
3. It computes a fingerprint of the request (`requestFingerprint('journal.post', …)`). If an entry with that key exists and the fingerprint matches, it returns that entry with `replayed: true`. If the fingerprint differs, it refuses with 422 `IDEMPOTENCY_KEY_REUSED`.
4. It reads the lock date from settings and refuses dates on or before it (`period_locked`).
5. It normalises the lines (`normalisePostingLines`): drops zero lines and checks one-sided, paise, at least 2 lines and balance.
6. It resolves each line's account by `accountId` or by `systemKey` (exactly one). The account must exist and be active. Inactive accounts are allowed only for reversals.
7. It checks the sub-ledger rules.
8. It inserts the entry and its lines, emits `accounting.journal.posted` to the outbox and writes the audit record `journal.posted` (or `journal.reversed`).
9. At commit, the deferred DB trigger checks the balance again.

```mermaid
sequenceDiagram
    participant M as Calling module
    participant P as postingService
    participant S as settingsService
    participant DB as PostgreSQL
    M->>P: post with txc and request
    P->>DB: find entry by idempotency key
    alt key exists, same fingerprint
        P-->>M: existing entry, replayed true
    else key exists, other fingerprint
        P-->>M: 422 IDEMPOTENCY_KEY_REUSED
    end
    P->>S: lockDateOf
    P->>P: normalisePostingLines
    P->>DB: resolve accounts by id or system key
    P->>P: checkSubLedger per line
    P->>DB: insert journal_entries and journal_lines
    DB->>DB: BEFORE INSERT lock date and line match triggers
    P->>DB: outbox event and audit_log row
    P-->>M: journalEntryId, entryNumber, totalAmount
    M->>DB: COMMIT
    DB->>DB: deferred balance trigger CB003
```

### 4.2 Reversal

1. `postingService.reverse(txc, entryId, { date, reason, idempotencyKey })` loads the entry.
2. If the entry is itself a reversal, the service refuses with 409.
3. If a reversal already exists, an exact retry (same key, date and description) returns it with `replayed: true`. Anything else is refused with 409 "already been reversed".
4. A reversal dated before the original is refused (`reversal_before_original`).
5. Every registered `onReverse` hook runs. Banking refuses if a line is cleared in a completed reconciliation, removes ticks in an in-progress one, and releases statement lines the entry explained.
6. It posts the mirror entry (debits ↔ credits) with `reversalOfId`. The description is `Reversal of entry <n>: <reason>`, inactive accounts are allowed and the lock date still applies.

Document modules reverse through this when a document is voided. A manual journal is reversed from its page (`POST /journals/:id/reverse`). The idempotency key is `journal:<id>:reverse`.

### 4.3 Manual journal

```mermaid
flowchart TD
    A[New manual journal] --> B[Enter date, reference, notes, lines]
    B --> C{Balanced, 2 or more lines, no two-sided line?}
    C -- no --> B
    C -- yes --> D[POST /journals]
    D --> E[next number from manual_journal series]
    E --> F[postingService.post sourceType manual_journal]
    F -- rule broken --> G[422 BUSINESS_RULE_VIOLATION shown on form]
    F -- ok --> H[Journal entry page]
    H --> I{Reverse?}
    I -- needs accounting approve --> J[POST /journals/:id/reverse with date and reason]
    J --> K[Mirror entry posted, original shows reversed]
```

### 4.4 Lock date

1. An administrator or accountant (`accounting:approve`) opens Settings → Lock date and sets a date and a reason (`PUT /settings/lock-date`).
2. From then on, the posting service and the `journal_entries_lock_date` trigger refuse any entry dated on or before that date, whichever module posts it.
3. Setting `null` reopens the books. Both actions are audited (`books.locked` / `books.unlocked`) with the reason.

### 4.5 Budget and Budget vs Actuals

1. Open Budgets → New budget. Choose the name, the financial year (from `GET /budgets/fiscal-years`) and the period type.
2. Tick the account groups and enter one amount per period, or prefill from last year's actuals (`GET /budgets/prefill`), optionally with a % adjustment.
3. Save (`POST /budgets`). Amounts are stored per account and period index.
4. Open the budget. `GET /budgets/:id/vs-actuals?through=n` compares each period with the ledger's net movement.

## 5. Forms, fields and validation

From [`validators/accounting.schema.ts`](../../backend/src/modules/accounting/validators/accounting.schema.ts) and [`validators/budget.schema.ts`](../../backend/src/modules/accounting/validators/budget.schema.ts). All bodies are `.strict()`: unknown fields are rejected with 400.

**Account (create `AccountCreateBody` / update `AccountUpdateBody`)**

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | create: yes | trimmed, 1–150; unique per organisation regardless of case (`accounts_name_key`) |
| `code` | string \| null | no | `^[A-Za-z0-9.-]{1,20}$`; unique per organisation (`accounts_code_key`) |
| `subtype` | enum | create: yes | one of 18 subtypes (below); `accounts_receivable` and `accounts_payable` are refused (`system_subtype`) |
| `parentId` | uuid \| null | no | must exist and have the same type; no cycle |
| `description` | string \| null | no | ≤ 500 |
| `isActive` | boolean | update only | system accounts cannot be set to false |
| `version` | int ≥ 1 | update: yes | optimistic concurrency |

Subtypes and their type (`TYPE_OF_SUBTYPE`, DB CHECK `accounts_type_matches_subtype`): asset = cash, bank, accounts_receivable, other_current_asset, stock, fixed_asset, other_asset. Liability = accounts_payable, other_current_liability, credit_card, long_term_liability, other_liability. Equity = equity. Income = income, other_income. Expense = cost_of_goods_sold, expense, other_expense.

**Manual journal (`ManualJournalBody`)**

| Field | Type | Required | Rules |
|---|---|---|---|
| `date` | ISO date | yes | after the lock date |
| `reference` | string \| null | no | ≤ 100 |
| `notes` | string \| null | no | ≤ 1000; stored as the entry description |
| `lines` | array | yes | 2–500 items |
| `lines[].accountId` | uuid | yes | existing, active account |
| `lines[].debit` / `credit` | money string | one of them | `^(0\|[1-9]\d{0,14})(\.\d{1,2})?$`; not both > 0 |
| `lines[].description` | string \| null | no | ≤ 500 |
| `lines[].customerId` | uuid \| null | on receivable lines | only on `accounts_receivable` lines |
| `lines[].vendorId` | uuid \| null | on payable lines | only on `accounts_payable` lines |
| `lines[].taxComponent` | `cgst`\|`sgst`\|`igst`\|`cess` \| null | no | GST tag for tax reports |

The frontend form (`JournalFormPage.tsx`) mirrors these rules. Post stays disabled until debits equal credits and are greater than zero, at least 2 lines are used and no line has both a debit and a credit.

**Reverse journal (`ReverseJournalBody`)**: `date` (ISO date, required, not before the original), `reason` (3–500 characters, required).

**Journal list query (`JournalListQuery`)**: `page` (1–100,000, default 1), `pageSize` (1–200, default 50), `sourceType` (≤ 50), `sourceId` (uuid), `sourceModule` (≤ 50), `accountId` (uuid), `from`, `to` (ISO dates).

**Account list query**: `type`, `subtype`, `active` (`true`/`false`), `search` (≤ 100; name contains, case-insensitive, or code starts with).

**Budget (`BudgetCreateBody` / `BudgetUpdateBody`)**

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | create: yes | trimmed, 1–100; unique per organisation regardless of case (`budgets_name_key`, message "A budget with this name already exists.") |
| `fiscalYear` | int | create: yes | 2000–2099; calendar year in which the financial year starts (2026 = 2026-27 for an April start) |
| `period` | enum | create: yes | `monthly` (12), `quarterly` (4), `half_yearly` (2), `yearly` (1) |
| `notes` | string \| null | no | ≤ 2000 |
| `lines` | array | create: yes; update: optional | 1–500; each account once; on update replaces every line |
| `lines[].accountId` | uuid | yes | any account type; inactive accounts may stay but cannot be added |
| `lines[].amounts` | money[] | yes | 1–12 items, exactly as many as the period has; each ≥ 0 |
| `version` | int ≥ 1 | update: yes | optimistic concurrency |

Changing `period` without sending `lines` is refused (`budget_lines_required`). The server never reshapes amounts.

**Budget prefill query (`BudgetPrefillQuery`)**: `fiscalYear` (required), `period` (required), `basis` (only `previous_year_actuals`, default), `accountIds` (comma-separated, 1–500 uuids), `adjustPercent` (optional, `-100` to `1000`, up to 2 decimals).

**Budget vs Actuals query**: `through` (0–11, optional; refused with 400 if beyond the budget's last period).

## 6. Business rules and calculations

1. **One writer.** Only `JournalPostingService.post` inserts journals (`services/posting.service.ts`). `JournalRepository` has no update or delete, and the DB triggers `journal_entries_append_only` / `journal_lines_append_only` / `*_no_truncate` refuse UPDATE, DELETE and TRUNCATE (SQLSTATE CB001 → 409 CONFLICT).
2. **Double entry** (`domain/posting-rules.ts`): amounts are non-negative with at most 2 decimals. A line is a debit or a credit, never both. Zero lines are dropped. At least 2 lines must remain. Total debits = total credits > 0. The DB checks the same rules (`journal_lines_one_sided`, `journal_lines_paise`, `journal_entries_total_positive`, and deferred `cb_check_journal_balanced`: ≥ 2 lines, Σdebit = Σcredit = `total_amount`, CB003).
3. **Idempotency.** `(organisation_id, idempotency_key)` is unique. A replay with the same fingerprint returns the original entry. A different payload under the same key is 422 `IDEMPOTENCY_KEY_REUSED`.
4. **Lock date.** `transactionDate <= lockDate` → 422 `period_locked`. The same rule is in trigger `cb_check_lock_date` (CB002 → 422 `period_locked`). It also applies to reversals: a document whose posting is dated in a locked period cannot be voided until the period is reopened.
5. **Line date.** Each line carries the entry's date and organisation (trigger `cb_journal_line_matches_entry`, CB004).
6. **Sub-ledgers.** `accounts_receivable` lines need `customerId` and `accounts_payable` lines need `vendorId`. No other line may carry either. A line can never carry both (`journal_lines_one_party`).
7. **Accounts on postings** must exist and be active. Reversals may use inactive accounts. A missing system account is a programming error (500), not a user error.
8. **Reversal.** An entry is reversed at most once (`reversal_of_id` is unique). A reversal cannot be reversed or dated before its original. Reversal lines are the original's lines with debit and credit swapped.
9. **Manual vs document journals.** `POST /journals/:id/reverse` accepts only `sourceType = manual_journal`. Other entries give 422 `document_journal` with the `sourceType` and `sourceId`, so the user voids the document instead (`services/journal.service.ts`).
10. **Normal balance** (`services/ledger.service.ts`): assets and expenses are debit − credit. Liabilities, equity and income are credit − debit.
11. **Trial balance**: each account's net (debit − credit) goes in the debit column if positive and the credit column if negative. Zero rows are omitted. `balanced` = column totals equal.
12. **General ledger**: the opening balance is the net before `from` and the closing balance the net up to `to`. The running balance is shown in the account's normal direction. `from` defaults to the start of the financial year containing `to`, and `to` defaults to today (IST).
13. **Party balances**: a customer's balance is AR debit − credit and a vendor's is AP credit − debit. Negative means an advance or credit.
14. **Integrity**: counts entries and unbalanced entries and compares grand totals. `balanced` = no unbalanced entry and Σdebit = Σcredit.
15. **Chart rules** (`services/account.service.ts`): system accounts can be renamed but not deactivated, retyped or deleted. An account with postings cannot move to another type. An account with postings or sub-accounts cannot be deleted (409). A sub-account must have the parent's type.
16. **Account usability** (`requireUsable`):
    - `income` needs an income-type account.
    - `payment` needs subtype cash, bank, credit_card or other_current_asset, and the account must not be `input_cgst`, `input_sgst`, `input_igst`, `tds_receivable` or `inventory_asset`.
    - `expense_or_asset` needs an expense or asset account that is not AR, not AP and not an input-GST account.
17. **Opening balances of parties**: a customer opening balance posts Dr Accounts Receivable (with customer) / Cr Opening Balance Offset. A vendor opening balance posts Dr Opening Balance Offset / Cr Accounts Payable (with vendor). A changed amount or date reverses the previous posting and posts the new one (`customer.service.ts` / `vendor.service.ts`).
18. **Budget periods** (`domain/budgets.ts`): a budget covers 12 months from the financial-year start month in settings. Period indexes start at 0. A monthly period is 1 month, a quarter 3, a half-year 6 and a year 12.
19. **Budget vs Actuals**:
    - Actual is the net movement of every posted line dated in the period (reversals included), in the account's normal direction. For balance-sheet accounts this is the movement, not the closing balance.
    - Variance = actual − budget.
    - Variance % = variance ÷ |budget| × 100, rounded to 2 decimals. It is `null` when the budget is 0.
    - Both figures are rounded to 2 decimals first.
    - Net profit = income − expenses only.
20. **Prefill**: actual of the same period one year earlier × (100 + adjust) ÷ 100, rounded half-up to 2 decimals. Negative results become 0.00.
21. **Budget account order**: income, then expense, asset, liability and equity. Within a section the order is by code (numeric-aware, accounts without a code last), then name.

## 7. Statuses and transitions

Journal entries have no status column. An entry is *posted* when inserted, and *reversed* when another entry points at it through `reversal_of_id`.

```mermaid
stateDiagram-v2
    [*] --> Posted: postingService.post
    Posted --> Reversed: postingService.reverse posts mirror entry
    Reversed --> [*]
    note right of Reversed: the mirror entry is itself Posted and can never be reversed
```

| State | Allowed actions | Refused |
|---|---|---|
| Posted (manual journal) | reverse (`accounting:approve`) | edit, delete (DB CB001) |
| Posted (document journal) | void or edit the source document in its module | `POST /journals/:id/reverse` → 422 `document_journal` |
| Reversed | view | second reversal → 409 |
| Reversal entry | view | reversal → 409 "A reversal entry cannot itself be reversed." |

Accounts: active ↔ inactive (`isActive`). System accounts are always active.

Budgets have no status. They are created, edited and deleted.

## 8. Roles and permissions

From [`backend/src/platform/permissions/permissions.ts`](../../backend/src/platform/permissions/permissions.ts). Staff have **no** `accounting` or `reports` permission. Accountants have every `accounting` action but only `reports: view, export`.

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| View accounts, journals, budgets, integrity | `accounting:view` | ✓ | ✓ | – | ✓ |
| Create account, post manual journal, create budget | `accounting:create` | ✓ | ✓ | – | – |
| Edit account or budget | `accounting:edit` | ✓ | ✓ | – | – |
| Delete account or budget | `accounting:delete` | ✓ | ✓ | – | – |
| Reverse manual journal; set or clear the lock date | `accounting:approve` | ✓ | ✓ | – | – |
| General ledger, trial balance (JSON) | `reports:view` | ✓ | ✓ | – | ✓ |
| General ledger, trial balance CSV | `reports:export` | ✓ | ✓ | – | – |

Suite roles map to app roles in `mapSuiteRole`: owner/admin/administrator/superadmin → admin, accountant/finance → accountant, member/user/staff/employee → staff, viewer/readonly/guest → viewer. Unknown roles map to viewer. The frontend hides actions with `can(...)`. The backend enforces with `requirePermission`.

## 9. API endpoints

All paths are under `/api/v1`, need a session (`auth: 'session'`) and answer `{ success: true, data, meta? }`. Errors are `{ success: false, error: { code, message, details, requestId } }`.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/accounts` | accounting:view | Chart of accounts with balances as of today (`type`, `subtype`, `active`, `search`) |
| GET | `/accounts/:id` | accounting:view | One account with balance |
| POST | `/accounts` | accounting:create | Add an account (201) |
| PUT | `/accounts/:id` | accounting:edit | Change an account |
| DELETE | `/accounts/:id` | accounting:delete | Delete an unused account (204) |
| GET | `/journals` | accounting:view | Paged journal entries, all sources (`meta`: page, pageSize, total, totalPages) |
| GET | `/journals/:id` | accounting:view | One entry with lines |
| POST | `/journals` | accounting:create | Post a manual journal (201) |
| POST | `/journals/:id/reverse` | accounting:approve | Reverse a manual journal (201, returns the reversal entry) |
| GET | `/accounting/integrity` | accounting:view | Ledger integrity check |
| GET | `/budgets` | accounting:view | Budgets (`fiscalYear` optional) with totals |
| GET | `/budgets/fiscal-years` | accounting:view | Financial years a budget can cover |
| GET | `/budgets/prefill` | accounting:view | Prefill from last year's actuals (nothing saved) |
| GET | `/budgets/:id` | accounting:view | Budget with amounts per account and period |
| GET | `/budgets/:id/vs-actuals` | accounting:view | Budget vs Actuals (`through` optional) |
| POST | `/budgets` | accounting:create | Create a budget (201) |
| PUT | `/budgets/:id` | accounting:edit | Change a budget |
| DELETE | `/budgets/:id` | accounting:delete | Delete a budget (204) |
| GET | `/reports/trial-balance` | reports:view (CSV: reports:export) | Trial balance (`asOf`, `format=csv`). Route in Module 9, logic in `ledgerService`. |
| GET | `/reports/general-ledger` | reports:view (CSV: reports:export) | General ledger of one account (`accountId` required, `from`, `to`, `page`, `pageSize`, `format=csv`). Route in Module 9. |
| PUT | `/settings/lock-date` | accounting:approve | Set or clear the lock date (`lockDate` ISO date or null, `reason`). Route in Module 16. |

**`POST /journals`** request:

```json
{
  "date": "2026-12-01",
  "reference": "Capital Dec",
  "notes": "Owner capital introduced",
  "lines": [
    { "accountId": "<bank account uuid>", "debit": "50000.00" },
    { "accountId": "<owner's equity uuid>", "credit": "50000.00", "description": "Capital" }
  ]
}
```

Response `data` (`JournalDto`):

```json
{
  "id": "uuid", "entryNumber": "42", "date": "2026-12-01",
  "source": { "module": "accounting", "type": "manual_journal", "id": null, "number": "MJ-000003" },
  "description": "Owner capital introduced", "reference": "Capital Dec", "reversalOfId": null,
  "total": "50000.00", "postedAt": "2026-12-01T09:30:00.000Z", "postedBy": "<user display name>",
  "lines": [ { "lineNumber": 1, "account": { "id": "uuid", "code": "1020", "name": "HDFC Current" },
               "debit": "50000.00", "credit": "0.00", "description": null,
               "customerId": null, "vendorId": null, "taxComponent": null } ]
}
```

**`AccountDto`**: `id, code, name, type, subtype, parentId, description, systemKey, isActive, currency, balance?, version`. `balance` is included on GET. Create and update responses omit it.

**`POST /budgets`** request: `{ "name": "FY 2026-27 plan", "fiscalYear": 2026, "period": "quarterly", "notes": null, "lines": [ { "accountId": "uuid", "amounts": ["10000.00","10000.00","12000.00","12000.00"] } ] }`. The response is `BudgetDto` with the budget, year label and dates, periods (index, label, title, start, end), lines (account, amounts, total) and totals per section plus net.

**Integrity** `data`: `{ entries, unbalancedEntries, totalDebit, totalCredit, balanced }`.

## 10. Data model

Prisma schemas: [`backend/prisma/tenant/schema/accounting.prisma`](../../backend/prisma/tenant/schema/accounting.prisma) and [`budgets.prisma`](../../backend/prisma/tenant/schema/budgets.prisma). Hand-written guards are in [`20261217074702_business_core/migration.sql`](../../backend/prisma/tenant/migrations/20261217074702_business_core/migration.sql) (accounts and journals) and [`20261218054824_operations_and_recurring/migration.sql`](../../backend/prisma/tenant/migrations/20261218054824_operations_and_recurring/migration.sql) (budgets).

| Table | Key columns | Constraints |
|---|---|---|
| `accounts` | id (uuid v7), organisation_id, code, name, name_key, type, subtype, parent_id, system_key, is_active, currency, version | unique (org, name_key), (org, code), (org, system_key); CHECK name_key lower-case 1–150, not own parent, currency = INR, type matches subtype; parent FK `ON DELETE RESTRICT` |
| `journal_entries` | id, organisation_id, entry_number (bigint autoincrement, unique), entry_date, source_module, source_type, source_id, source_number, idempotency_key, request_hash, description, reference, reversal_of_id (unique), total_amount, posted_at, posted_by_type/user_id/name, correlation_id | unique (org, idempotency_key); CHECK total > 0 with 2 decimals, not self-reversal; triggers: append-only, no truncate, lock date (CB002), deferred balanced (CB003) |
| `journal_lines` | id, organisation_id, journal_entry_id, line_number, entry_date, account_id, debit, credit, description, customer_id, vendor_id, tax_component | unique (entry, line_number); CHECK one-sided, paise, one party; triggers: append-only, no truncate, matches entry (CB004), deferred balanced (CB003); index (org, account, date) |
| `budgets` | id, organisation_id, name, name_key, fiscal_year_start, period, notes, version | unique (org, name_key); CHECK name 1–100, year starts on day 1 |
| `budget_lines` | id, budget_id, account_id, period_index, amount | unique (budget, account, period_index); CHECK period_index 0–11, amount ≥ 0; cascade on budget delete, restrict on account |

```mermaid
erDiagram
    accounts ||--o{ accounts : "parent of"
    accounts ||--o{ journal_lines : "posted to"
    journal_entries ||--|{ journal_lines : "has"
    journal_entries |o--o| journal_entries : "reversal of"
    customers ||--o{ journal_lines : "AR sub-ledger"
    vendors ||--o{ journal_lines : "AP sub-ledger"
    budgets ||--|{ budget_lines : "has"
    accounts ||--o{ budget_lines : "budgeted"
    journal_lines |o--o| bank_reconciliation_lines : "cleared in"
    journal_entries ||--o{ bank_statement_lines : "explains"
    org_settings ||--|| journal_entries : "lock_date guards"
```

Many other tables reference `accounts` (item sales/purchase/inventory accounts, document lines, payment deposit/paid-through accounts, payroll accounts, bank accounts and transfers). See `accounting.prisma` model `Account` for the full list of relations.

## 11. Dependencies on other modules

**Accounting calls:**
- `settingsService` ([M16](M16-settings.md)): `lockDateOf`, `nextNumber('manual_journal')`, `get().fiscalYearStartMonth`.
- `auditService` ([M14](M14-security-users.md)): audit records.
- The outbox (`emitEvent`).

**Callers of `postingService`** (by `sourceType`):

| Module | sourceType(s) |
|---|---|
| Sales | `invoice`, `customer_payment`, `credit_note`, `credit_note_refund` |
| Purchases | `bill`, `vendor_payment`, `vendor_credit`, `vendor_credit_refund` |
| Expenses | `expense`, `expense_reimbursement` |
| Banking | `bank_transfer`, `bank_statement_line` |
| Inventory | `adjustment`, `opening` |
| Payroll | `payroll_run`, `payroll_payment` |
| Customers / Vendors | `customer_opening_balance`, `vendor_opening_balance` |
| Accounting | `manual_journal` |

See [M01](M01-customers.md), [M02](M02-vendors.md), [M03](M03-sales.md), [M04](M04-purchases.md), [M06](M06-banking.md), [M07](M07-inventory.md), [M10](M10-expenses.md) and [M11](M11-employees-payroll.md).

**Other callers:**
- `ledgerService` is used by Reports ([M09](M09-reports.md)) for trial balance, general ledger and party balances, and by the party modules for balances.
- `accountService.requireUsable` / `createIn` / `get` are used by document modules and Banking.

**Reverse hooks:** Banking registers `postingService.onReverse('banking', …)`. Accounting does not import Banking.

## 12. Notifications, jobs and integrations

- Outbox event `accounting.journal.posted` (version 1, aggregate `journal_entry`) is written in the posting transaction. Its payload is `journalEntryId, entryNumber, entryDate, sourceModule, sourceType, sourceId, totalAmount, reversalOfId`. The BullMQ `outbox-sweep` job (every 30 s, `backend/src/jobs/schedulers/schedules.ts`) dispatches outbox rows. No in-app subscriber to this event was found (`eventBus.subscribe` is not called anywhere in `backend/src`).
- Audit actions: `journal.posted`, `journal.reversed`, `account.created`, `account.updated`, `account.deleted`, `budget.created`, `budget.updated`, `budget.deleted`, `books.locked`, `books.unlocked`.
- No scheduled job belongs to accounting. No recurring journals. No e-mail or other notification. No external integration (no Tally or other ledger sync).

## 13. Errors and edge cases

| Situation | HTTP | code / rule |
|---|---|---|
| Body or query fails Zod | 400 | `VALIDATION_FAILED` |
| Unbalanced, two-sided, fewer than 2 lines, bad amount | 422 | `BUSINESS_RULE_VIOLATION` with rule `unbalanced` / `two_sided_line` / `too_few_lines` / `invalid_amount` (+ `line`) |
| Invalid transaction date | 422 | rule `invalid_date` |
| Date on or before the lock date | 422 | rule `period_locked` (+ `lockDate`); from the DB: same rule, message "The books are locked for this date." |
| Unknown or inactive account on a line | 422 | rule `account_unknown` / `account_inactive` (+ `line`) |
| Sub-ledger violations | 422 | rule `customer_required` / `vendor_required` / `customer_not_allowed` / `vendor_not_allowed` |
| Idempotency key reused with other details | 422 | `IDEMPOTENCY_KEY_REUSED` |
| Reverse a document journal | 422 | rule `document_journal` (+ `sourceType`, `sourceId`) |
| Reverse a reversal / reverse twice | 409 | `CONFLICT` (+ `reversalId` when already reversed) |
| Reversal dated before original | 422 | rule `reversal_before_original` |
| Banking hook: entry reconciled | 422 | rule `reconciled_transaction` |
| UPDATE / DELETE on journals | 409 | `CONFLICT` "This record is permanent…" (CB001) |
| Unbalanced at commit (bypassing the service) | 422 | rule `journal_unbalanced` (CB003) |
| System account deactivate / retype / delete | 422 | rule `system_account` |
| Create or retype to AR/AP | 422 | rule `system_subtype` |
| Retype an account with postings | 422 | rule `account_has_postings` |
| Delete account with postings or children | 409 | `CONFLICT` |
| Parent unknown / other type / cycle | 422 | rule `parent_unknown` / `parent_type` / `parent_cycle` |
| Duplicate account name or code, duplicate budget name | 409 | `DUPLICATE_RECORD` |
| Stale `version` | 409 | `CONCURRENT_UPDATE` "… was changed by someone else. Reload it and try again." (`backend/src/common/http/context.ts`) |
| Budget: wrong number of amounts, duplicate account | 400 | `VALIDATION_FAILED` (codes `amount_count`, `duplicate`) |
| Budget: account unknown / inactive added / not budgetable | 422 | rule `account_unknown` / `account_inactive` / `account_not_allowed` |
| Budget: period changed without lines | 422 | rule `budget_lines_required` |
| Budget vs Actuals `through` beyond last period | 400 | `VALIDATION_FAILED` (`query.through`) |
| Not found | 404 | `RESOURCE_NOT_FOUND` |

## 14. Search, filters, exports and reports

- Accounts: filter by type, subtype, active. Search on name (contains) or code (prefix).
- Journals: filter by source module, source type, source id, account and date range. Paginated, newest first (date, then entry number).
- General ledger: one account, date range, optional customer/vendor filter (service), paginated. CSV with opening and closing rows, up to 50,000 lines.
- Trial balance as of a date. CSV.
- Budgets: filter by financial year. Budget vs Actuals through a chosen period, with chart.
- Profit and loss, balance sheet, cash flow and GST summary read the same ledger: see [M09](M09-reports.md).

## 15. Tests

- Backend unit: `backend/tests/unit/accounting-rules.test.ts` (posting rules), `backend/tests/unit/budgets-domain.test.ts` (periods, prefill, variance), `backend/tests/unit/document-posting.test.ts`.
- Backend integration: `backend/tests/integration/accounting.test.ts`. It covers MJ numbering, refused unbalanced, one-sided, two-sided and sub-paise lines, the receivable customer rule, single reversal, refusal of document-journal reversal, opening-balance re-posting, append-only journals, an unbalanced entry failing at commit, the lock date through the API and directly in the DB, and books that stay balanced.
- Backend cross-module: `backend/tests/cross-module/budgets.test.ts`, `backend/tests/cross-module/operations-cross-module.test.ts`.
- Frontend unit: `frontend/src/modules/accounting/__tests__/budget-grid.test.ts`.
- Frontend e2e: `frontend/e2e/accounting.spec.ts`, which covers the account lifecycle, a balanced manual journal through to the general ledger, an unbalanced journal refused client-side, trial balance with the ledger check, and viewer read-only access. `frontend/e2e/budgets.spec.ts` covers planning, prefill +%, half-yearly budgets, the balance-sheet section and viewer access.

## 16. Known limitations and gaps

1. `POST /journals` takes no `Idempotency-Key` header. The key is derived from the newly drawn MJ number, so a resubmitted form can post twice. The form tells the user to check the Journals list after a network failure (G-23).
2. There are no recurring journals and no accounting periods beyond the single lock date.
3. There is no dedicated opening-balance screen or import for non-party accounts. Use a manual journal against *Opening Balance Offset*.
4. `JournalDto` has no "reversed by" field. The UI finds the reversal by source (G-24).
5. Create and update responses for accounts omit `balance`, and there is no "can delete" flag (G-25).
6. The general ledger needs one `accountId`. There is no all-accounts ledger (G-37).
7. Multi-currency is not supported (`accounts.currency` CHECK = INR).
8. Balance-sheet budget lines are compared with period movements, not closing balances. This is by design (documented in `domain/budgets.ts`).
9. Bank accounts created through Banking (`accountService.createIn`) take `code` from `BankAccountCreateBody` (max 20, no character regex). The `^[A-Za-z0-9.-]{1,20}$` rule of `AccountCreateBody` is not applied on that path. *Observation from code; not covered by a test.*
