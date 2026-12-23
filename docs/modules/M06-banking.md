# M06 Banking & Reconciliation

> Status: Partially Implemented. Statement-based banking is implemented. There is **no live bank feed** (External Dependency, B-06), no bank rules and no non-CSV formats. · Backend: `backend/src/modules/banking` · Frontend: `frontend/src/modules/banking` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

Module 6 manages the organisation's bank, credit-card and cash accounts. Its work starts from the bank's own statement:

- the user **imports a statement as CSV**;
- every statement line is explained, either by **matching** it to a ledger entry that already exists or by **categorising** it, which creates a posting, a transfer, or a customer or vendor payment;
- money can be **transferred** between the organisation's own accounts;
- each account is **reconciled** against a statement balance.

CORREM BOOKS does **not** connect to any bank. No code calls a bank, aggregator or account-aggregator API. Transactions are never fetched automatically. The module header in `backend/src/modules/banking/index.ts` says "No live bank feed is connected (see DECISION_LOG B-06)". The Statements tab shows the notice "Live bank feeds are not available" (`frontend/src/modules/banking/components/StatementsTab.tsx`). Bank-account details are records only and make no connection.

The money itself lives in the ledger, as `journal_lines` on the account's chart-of-accounts entry. Banking tables hold bank details, the bank's statement lines, transfers and which ledger lines have been reconciled. Banking writes to the ledger only through the posting service of [M05](M05-accounting.md).

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Accounts | List bank, credit-card and cash accounts with ledger balance as of a date, open (uncategorised) line count, last reconciliation | Implemented | `backend/src/modules/banking/repositories/banking.repository.ts` (`accountRows`), `frontend/src/modules/banking/pages/OverviewPage.tsx` |
| Accounts | Add a bank or credit-card account: creates the chart-of-accounts entry (subtype `bank` / `credit_card`) and its bank details in one transaction | Implemented | `services/bank-account.service.ts` (`create`), `frontend/src/modules/banking/components/AccountFormDialog.tsx` |
| Accounts | Bank details: bank name, holder, account number, IFSC, branch, primary flag; edit with version check | Implemented | `services/bank-account.service.ts` (`updateDetails`) |
| Accounts | Account number encrypted (AES-256-GCM, `enc:v1:<keyId>:…` envelope, AAD `bank_accounts.account_number`); only the last four digits are stored in clear and returned as `XXXX1234` | Implemented | `services/bank-account.service.ts`, `backend/src/common/security/crypto.ts`, `dto/banking.dto.ts` |
| Accounts | One primary account per organisation (setting a primary clears the others) | Implemented | `repositories/banking.repository.ts` (`clearPrimary`) |
| Accounts | Cash accounts (Petty Cash, Undeposited Funds, any `cash` subtype) are listed and usable; they are created in the chart of accounts, not here | Implemented | `repositories/banking.repository.ts` (`BANKING_SUBTYPES`), `validators/banking.schema.ts` (`kind` = bank \| credit_card) |
| Statement import | CSV import with column mapping (date, description, reference; withdrawal + deposit or one signed amount), 8 date formats, Indian amount formats; all-or-nothing; balance-only rows skipped; duplicates skipped on re-import | Implemented | `domain/statement.ts`, `services/statement.service.ts` (`import`), `backend/src/common/utils/csv.ts` |
| Statement import | Client-side preview with the same rules, column and date-format guessing | Implemented | `frontend/src/modules/banking/statement-csv.ts`, `components/ImportStatementDialog.tsx` |
| Statement import | Import history (latest 50) with row counts | Implemented | `repositories/banking.repository.ts` (`importsOf`), `components/StatementsTab.tsx` |
| Statement import | OFX / MT940 / PDF / Excel statements | Planned | Not in code. `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` (M06) |
| Statement import | Undo a whole import | Planned | Not in code. `frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-30 |
| Statement lines | List per account: filter by status, direction, dates; search description/reference; paginated | Implemented | `repositories/banking.repository.ts` (`listLines`), `components/StatementLines.tsx` |
| Matching | Suggestions: same account, direction and amount within ±windowDays (0–90, default 15; UI offers 7/15/30/60/90), not a reversal, not reversed, not already explaining a line of this bank account; nearest date first, max 20 | Implemented | `repositories/banking.repository.ts` (`matchCandidates`), `components/ReviewLineDialog.tsx` |
| Matching | Match a line to an existing ledger entry (any date, same checks) | Implemented | `services/statement.service.ts` (`match`) |
| Categorising | Categorise as a posting against another account (Dr bank / Cr account for deposits, reverse for withdrawals) | Implemented | `services/statement.service.ts` (`categorizeIn`, case `account`) |
| Categorising | Categorise as a transfer with another own account | Implemented | `services/statement.service.ts` (case `transfer`), `services/transfer.service.ts` |
| Categorising | Categorise a deposit as a customer payment in Sales, optionally allocated to invoices | Implemented | `services/statement.service.ts` (case `customer_payment`), `backend/src/modules/sales/index.ts` (`customerPaymentService.recordIn`) |
| Categorising | Categorise a withdrawal as a vendor payment in Purchases, optionally allocated to bills | Implemented | `services/statement.service.ts` (case `vendor_payment`), `backend/src/modules/purchases/index.ts` (`vendorPaymentService.recordIn`) |
| Categorising | Categorise as an expense document | Planned | Not offered. An expense recorded in Expenses can be *matched*. |
| Categorising | Split one line over several entries, or match several entries to one line | Planned | Not in code (G-30) |
| Categorising | Bank rules (auto-categorisation), bulk actions | Planned | Not in code (G-30) |
| Line lifecycle | Uncategorise / unmatch (posting or transfer reversed; payments must be voided in their module) | Implemented | `services/statement.service.ts` (`uncategorize`) |
| Line lifecycle | Exclude / restore a line that is not a real movement | Implemented | `services/statement.service.ts` (`setExcluded`) |
| Line lifecycle | Delete an open or excluded line | Implemented | `services/statement.service.ts` (`delete`) |
| Line lifecycle | Reversal protection: voiding any document releases its statement lines in the same transaction | Implemented | `backend/src/modules/banking/index.ts` (`postingService.onReverse('banking', …)`), `services/statement.service.ts` (`releaseOnReversal`) |
| Transfers | Transfer between two own accounts (bank, cash, card, other current asset), Idempotency-Key required | Implemented | `services/transfer.service.ts`, `frontend/src/modules/banking/pages/TransferFormPage.tsx` |
| Transfers | List (filter by account and dates), detail, void with reason (reverses the posting on the transfer date) | Implemented | `services/transfer.service.ts`, `pages/TransfersPage.tsx`, `pages/TransferDetailPage.tsx` |
| Reconciliation | Start against a statement date and ending balance; opening balance = last completed reconciliation's ending balance | Implemented | `services/reconciliation.service.ts` (`start`) |
| Reconciliation | Tick (clear) / untick ledger lines up to the statement date; change date or balance | Implemented | `services/reconciliation.service.ts` (`setCleared`, `update`), `pages/ReconciliationPage.tsx` |
| Reconciliation | Complete only at zero difference; undo only the latest completed; delete an in-progress one | Implemented | `services/reconciliation.service.ts` (`complete`, `undo`, `delete`) |
| Reconciliation | Reconciled transactions cannot be reversed (in any module) until the reconciliation is undone | Implemented | `services/reconciliation.service.ts` (`guardReversal`), `backend/tests/cross-module/banking.test.ts` |
| Bank feeds | Live bank feed / automatic transaction fetch | External Dependency | None in code. `backend/docs/decisions/DECISION_LOG.md` B-06, D-29 |
| Cheques | Cheque register | Planned | Not in code (implementation matrix M06) |

## 3. Screens

Routes come from [`frontend/src/modules/banking/routes.tsx`](../../frontend/src/modules/banking/routes.tsx). Navigation is **Banking** → Accounts (`/banking`) and Transfers (`/banking/transfers`). Staff do not see Banking (`frontend/e2e/banking.spec.ts`).

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/banking` | Banking overview | Accounts grouped by kind (Bank accounts, Credit cards, Cash accounts) with balance, lines to review, last reconciled, primary, bank details; "Balances as of" date (kept in the URL); totals; "Add account"; "Transfer money" | `banking:view`; add needs `banking:create`, edit details `banking:edit` |
| `/banking/accounts/:accountId` | Bank account | Header with balance, statement balance, last reconciled, lines to review; tabs (`?tab=`): **To review** (uncategorised lines), **Transactions** (all statement lines), **Statements** (import history and "Import statement"), **Reconciliations** (list and "Reconcile"); "Transfer"; link to the chart of accounts | `banking:view`; import `banking:create`; match/exclude `banking:edit`; categorise `banking:create`; delete line `banking:delete` |
| (dialog) Import statement | Import | Choose a CSV; map columns (Date, Description, Reference, and Withdrawal + Deposit or one Amount); pick a date format; preview with Ready / Skipped / error rows; import; result shows imported, already imported earlier (skipped), and without an amount (skipped) | `banking:create` |
| (dialog) Review statement line | Review | **Match** with matching ledger entries ("Search within" 7–90 days) or **Categorise** as account, transfer, customer payment (invoice allocations, "Apply oldest first") or vendor payment (bill allocations), with payment mode, description and notes | match `banking:edit`, categorise `banking:create` |
| `/banking/reconciliations/:id` | Reconciliation | Opening balance, cleared balance, statement balance, difference; tick and untick ledger lines up to the statement date; "Show transactions" filter (ticked / not ticked); complete, undo or delete with confirmation dialogs | `banking:view`; tick `banking:edit`; complete and undo `banking:approve`; delete `banking:delete` |
| `/banking/transfers` | Transfers | Paged list filtered by account; "New transfer" | `banking:view` (new: `banking:create`) |
| `/banking/transfers/new` | New transfer | From account, to account (each with "Balance today"), date, amount (₹), reference, description; "Record transfer" | `banking:create` |
| `/banking/transfers/:id` | Transfer | Details; "Void this transfer?" with a reason; void banner | `banking:view`; void `banking:approve` |

On an **inactive** account the page shows "The account is inactive" and hides the tabs' content. The backend refuses imports, lines and reconciliations of inactive accounts (`profileFor` → 422 `account_inactive`).

## 4. Workflows

### 4.1 Import a statement

1. Open the account and choose **Import statement**. Pick the CSV file.
2. The browser parses the file (`frontend/src/utils/csv`), guesses the columns from the header names (`guessColumns`) and the date format from the sample values (`guessDateFormat`). Where the guess is ambiguous, DD/MM wins over MM/DD.
3. The user confirms the mapping. The preview (`previewStatement`) marks each row Ready, Skipped (no amount) or in error.
4. On import, the browser sends `POST /bank-accounts/:accountId/statements` with `{ fileName, csv, columns }`.
5. The server parses the CSV again (RFC 4180, optional BOM, max 5,000 data rows) and checks the mapped headers. It reads every row. If any row is invalid, **nothing** is imported (400, up to 100 row errors).
6. In one transaction (timeout 120 s) it locks the bank-details row and creates the import record. It inserts the lines with their dedupe hash, skipping rows whose hash already exists for this bank account, then records the counts, the audit entry and the `banking.statement.imported` event.

No journal is posted by an import. Lines start as `uncategorized`.

### 4.2 Explain a statement line

```mermaid
flowchart TD
    L[Uncategorised line] --> R{Review}
    R -- Match --> S[GET suggestions within window]
    S --> M[POST match with journalEntryId]
    M --> MT[matched: points at the existing entry]
    R -- Categorise --> C{Type}
    C -- account --> P1[post Dr bank / Cr account or reverse]
    C -- transfer --> P2[transferService.createIn]
    C -- customer_payment, deposits only --> P3[Sales records customer payment into this bank account]
    C -- vendor_payment, withdrawals only --> P4[Purchases records vendor payment from this bank account]
    P1 --> CT[categorized]
    P2 --> CT
    P3 --> CT
    P4 --> CT
    R -- Exclude --> X[excluded]
    X -- Restore --> L
    MT -- Uncategorise --> L
    CT -- Uncategorise account or transfer: reversal --> L
    CT -- Void the payment in Sales or Purchases --> L
```

1. **Match.** The server re-checks that the entry moves the same amount, in the same direction, on this ledger account. The entry must not be a reversal or reversed, and must not already explain another line of this bank account. A DB trigger enforces one line per entry per bank account.
2. **Categorise** (`POST /bank-statement-lines/:id/categorize`, with an `Idempotency-Key` header). The document or posting is created in the same transaction as the line update:
   - **account**: posts with `sourceType = bank_statement_line` and idempotency key `bank_statement_line:<id>:categorize:v<version>`.
   - **transfer**: for a deposit the other account is *from* and this account is *to*. For a withdrawal it is the opposite.
   - **customer_payment** / **vendor_payment**: amount, date and reference come from the line. Mode defaults to `bank_transfer`. Notes default to the line description. Allocations are optional.
3. **Uncategorise.**
   - A *matched* line is simply released, unless the entry is cleared in a completed reconciliation of this account.
   - A line categorised as *account* is released by reversing its posting, dated on the line's date.
   - A line categorised as *transfer* is released by voiding the transfer.
   - A line categorised as a *payment* is refused with `void_payment_first`. The user voids the payment in Sales or Purchases, and the reversal hook releases the line.

### 4.3 Reversal protection (any module)

```mermaid
sequenceDiagram
    participant D as Any module voiding a document
    participant P as postingService.reverse
    participant R as reconciliationService.guardReversal
    participant S as statementService.releaseOnReversal
    D->>P: reverse entry
    P->>R: banking hook
    alt a line of the entry is cleared in a completed reconciliation
        R-->>D: 422 reconciled_transaction, nothing changes
    else cleared only in an in-progress reconciliation
        R->>R: remove those ticks
    end
    P->>S: release statement lines pointing at the entry
    S->>S: status back to uncategorized, event statement_line.released
    P->>P: post mirror entry
```

### 4.4 Reconcile

1. On the Reconciliations tab choose **Reconcile** and enter the statement end date and the closing balance. For a card, the closing balance is the amount owed.
2. The server refuses if another reconciliation is in progress, or if the date is not after the last completed one. It sets the opening balance to the last completed ending balance, or `0.00` for the first reconciliation.
3. Tick the ledger lines of the account dated on or before the statement date. Each tick stores the line's effect in the natural direction.
4. `difference = statement ending balance − (opening + Σ cleared)`. **Complete** is allowed only when the difference is `0.00`.
5. **Undo** reopens only the latest completed reconciliation, and only when none is in progress. **Delete** removes an in-progress reconciliation and its ticks.

### 4.5 Transfer

1. On New transfer choose the from and to accounts, the date (default today, IST), the amount and an optional reference and description.
2. The server checks that the two accounts differ and are both payment-capable. It creates `bank_transfers` and posts Dr *to* / Cr *from* (key `bank_transfer:<id>:post`), audits, and emits `banking.transfer.recorded`. Retries with the same `Idempotency-Key` return the original (header `Idempotent-Replayed: true`).
3. **Void** (with a reason of 3–500 characters) reverses the posting on the transfer date and sets status `void`.

## 5. Forms, fields and validation

From [`validators/banking.schema.ts`](../../backend/src/modules/banking/validators/banking.schema.ts). All bodies are `.strict()`.

**Add bank / card account (`BankAccountCreateBody`)**

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | yes | 1–150; unique in the chart of accounts regardless of case |
| `code` | string \| null | no | ≤ 20 (unique in the chart) |
| `kind` | `bank` \| `credit_card` | yes | becomes the account subtype |
| `description` | string \| null | no | ≤ 500 |
| `bankName`, `accountHolderName`, `branch` | string \| null | no | ≤ 150 each |
| `accountNumber` | string \| null | no | `^[0-9]{6,20}$`; stored encrypted, last 4 kept |
| `ifsc` | string \| null | no | upper-cased; `^[A-Z]{4}0[A-Z0-9]{6}$` (also a DB CHECK) |
| `isPrimary` | boolean | no | clears the flag on every other account |

**Change bank details (`BankDetailsUpdateBody`)**: the same detail fields, plus `version`. The version is required once details exist (`version_required`) and may be left out the first time. A field left out is unchanged, and `null` clears it. A cash account cannot have an account number (`not_a_bank_account`). The name and code are edited in the chart of accounts.

**Statement import (`StatementImportBody`)**

| Field | Type | Required | Rules |
|---|---|---|---|
| `fileName` | string \| null | no | ≤ 200 |
| `csv` | string | yes | 1–900,000 characters; header row plus at most 5,000 data rows |
| `columns.date` | header name | yes | 1–100; matched case-insensitively and trimmed |
| `columns.description` | header name | yes | 1–100 |
| `columns.reference` | header name | no | 1–100 |
| `columns.withdrawal` / `columns.deposit` | header name | either these… | 1–100 |
| `columns.amount` | header name | …or this | one signed column; exactly one of the two layouts (refine) |
| `columns.dateFormat` | enum | yes | `YYYY-MM-DD`, `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY`, `DD/MM/YY` (20YY), `DD-MMM-YYYY`, `DD MMM YYYY`, `MM/DD/YYYY` |

**CSV row rules** (`domain/statement.ts` → `readStatementRow`, mirrored in `frontend/src/modules/banking/statement-csv.ts`):

- **Amounts.**
  - A leading `₹`, `INR` or `Rs`/`Rs.` is removed.
  - Grouping is Indian or international: `1,23,456.78` or `123,456.78`.
  - An empty cell or `-` counts as empty.
  - A `Dr` suffix means money out and `Cr` means money in.
  - `(…)` negates the amount, a leading `-` negates it and a leading `+` is ignored.
  - At most 2 decimals. Trailing zeros beyond 2 decimals are accepted, for example `10.500`.
- **Separate columns.** The absolute values of the withdrawal and deposit columns are used. A row with both a withdrawal and a deposit is an error.
- **Signed column.** A negative amount is a withdrawal.
- **No amount.** A row whose amount is empty or zero is **skipped** (for example balance rows) and counted in `skippedRows`.
- **Other row checks.**
  - The date must match the chosen format and be a real calendar date.
  - The description is required. Whitespace is collapsed and the description is at most 500 characters.
  - The reference is at most 100 characters.
- **Duplicates.** The dedupe hash is sha256 of `date|direction|amount|description lower-case|reference lower-case|n`, where `n` is the row's occurrence among identical rows in the same file. Re-importing the same or an overlapping statement therefore skips exactly the rows already imported. Two genuinely identical charges in one file are both kept.

**Statement line query (`StatementLineQuery`)**: `page`, `pageSize` (≤ 200), `status` (`uncategorized` / `matched` / `categorized` / `excluded`), `direction` (`deposit` / `withdrawal`), `from`, `to`, `search` (≤ 100, description or reference contains, case-insensitive).

**Match (`MatchBody`)**: `version`, `journalEntryId` (uuid). **Exclude / restore / uncategorise (`LineVersionBody`)**: `version`.

**Categorise (`CategorizeBody`, discriminated by `type`)**

| type | Fields |
|---|---|
| `account` | `version`, `accountId`, `description?` (≤ 500), `notes?` (≤ 1000) |
| `transfer` | `version`, `accountId` (the other bank, cash or card account), `description?`, `notes?` |
| `customer_payment` | `version`, `customerId`, `mode?` (`cash`, `bank_transfer`, `cheque`, `upi`, `card`, `other`), `allocations?` (≤ 200 of `{ invoiceId, amount > 0 }`), `notes?` |
| `vendor_payment` | `version`, `vendorId`, `mode?`, `allocations?` (≤ 200 of `{ billId, amount > 0 }`), `notes?` |

**Transfer (`TransferCreateBody`)**: `fromAccountId`, `toAccountId` (uuids, required), `transferDate?` (ISO, default today IST), `amount` (> 0, 2 decimals), `reference?` (≤ 100), `description?` (≤ 500). **Void**: `reason` (3–500). **List**: `page`, `pageSize`, `accountId?`, `from?`, `to?`.

**Reconciliation**:
- **Start**: `statementDate` and `statementEndingBalance` (signed, up to 2 decimals, for example `-1250.50`).
- **Update**: `version`, `statementDate?`, `statementEndingBalance?`.
- **Lines**: `version`, `clear?` and `unclear?`, each up to 2,000 journal-line uuids. At least one id in total.
- **Complete / undo**: `version`.

## 6. Business rules and calculations

1. **Natural balance** (`bank-account.service.ts` → `naturalAmount`): bank and cash balances are debit − credit (money held). A credit card balance is credit − debit (amount owed). Balances are read from `journal_lines` up to `asOf` (default today, IST).
2. **Banking accounts** are chart accounts with subtype `bank`, `credit_card` or `cash`. A bank-details row is created with the account, or on first use (import, lines, reconciliation) via an upsert that tolerates concurrent first use.
3. **Import is all-or-nothing** and serialised per account (row lock on `bank_accounts`). The counts satisfy `imported_rows + duplicate_rows ≤ total_rows` (DB CHECK). `totalRows` includes skipped rows.
4. **Statement line status invariants** (DB CHECK `bank_statement_lines_status`):
   - `uncategorized` and `excluded` lines have no entry, categorisation, counter account or document.
   - `matched` lines have an entry and no categorisation or document.
   - `categorized` lines have an entry and a categorisation.
   - Transfer and payment categorisations also need `document_id`.
5. **One line per entry**: a ledger entry explains at most one statement line of a bank account. This is enforced by the trigger `cb_bank_line_one_per_entry`, with an advisory lock against races, and returns 409 "This ledger entry already explains another statement line of this account."
6. **Categorise as account** refuses:
   - the bank account itself (`account_not_allowed`);
   - receivable and payable accounts (`use_payment`);
   - the six input and output GST system accounts (`account_not_allowed`: "GST accounts are posted by documents").
7. **Direction checks**: a customer payment must be a deposit and a vendor payment a withdrawal (`direction_mismatch`).
8. **Transfers** need two different payment-capable accounts (`accountService.requireUsable(…, 'payment')`): cash, bank, credit_card or other_current_asset, excluding input GST, TDS receivable and inventory system accounts. The DB checks `amount > 0`, `from ≠ to`, and that the void fields are consistent.
9. **Concurrency**: line, transfer and reconciliation updates take row locks (`FOR UPDATE`) and check `version`. Concurrent categorisations of one line are serialised (`backend/tests/cross-module/banking.test.ts`).
10. **Reconciliation maths** (`reconciliation.service.ts`):
    - `clearedBalance = openingBalance + Σ cleared line amounts`, where a line's amount is its natural-direction effect.
    - `difference = statementEndingBalance − clearedBalance`.
    - Complete needs `difference = 0.00`.
11. **Reconciliation order**:
    - Only one reconciliation per account can be in progress (service check plus trigger `cb_bank_one_reconciliation_in_progress`).
    - A new statement date must be after the last completed one.
    - The date cannot move earlier than the latest cleared line.
    - Only lines of this account dated on or before the statement date can be cleared.
    - A journal line can be cleared at most once (`journal_line_id` is unique).
12. **Protection**: a reversal of any entry with a line cleared in a *completed* reconciliation is refused (`reconciled_transaction`). Ticks in an *in-progress* reconciliation are removed. Statement lines pointing at the entry are released. All of this happens inside the reversing transaction.
13. **Lock date**: categorising, uncategorising, transfers and voids all post through the posting service, so they are refused on or before the lock date (`period_locked`, see [M05](M05-accounting.md)).

## 7. Statuses and transitions

### Statement line

```mermaid
stateDiagram-v2
    [*] --> uncategorized: imported
    uncategorized --> matched: match
    uncategorized --> categorized: categorize
    uncategorized --> excluded: exclude
    excluded --> uncategorized: restore
    matched --> uncategorized: uncategorize or entry reversed elsewhere
    categorized --> uncategorized: uncategorize account or transfer, or payment voided
    uncategorized --> [*]: delete
    excluded --> [*]: delete
```

| Status | Allowed | Refused |
|---|---|---|
| uncategorized | match, categorise, exclude, delete, suggestions | restore |
| matched | uncategorise (unless reconciled) | match, categorise, delete (409 `INVALID_STATE_TRANSITION`) |
| categorized (account / transfer) | uncategorise (reverses or voids) | delete |
| categorized (customer / vendor payment) | void the payment in Sales / Purchases | uncategorise → 422 `void_payment_first` |
| excluded | restore, delete | match, categorise |

### Transfer

```mermaid
stateDiagram-v2
    [*] --> posted: create
    posted --> void: void with reason
```

Voiding a `void` transfer → 409 `INVALID_STATE_TRANSITION`.

### Reconciliation

```mermaid
stateDiagram-v2
    [*] --> in_progress: start
    in_progress --> in_progress: tick, untick, change date or balance
    in_progress --> completed: complete when difference is 0.00
    completed --> in_progress: undo, latest only, none in progress
    in_progress --> [*]: delete
```

| Status | Allowed | Refused |
|---|---|---|
| in_progress | update, clear/unclear, complete, delete | undo |
| completed | undo (latest only) | update, clear, delete (409 `INVALID_STATE_TRANSITION`) |

## 8. Roles and permissions

From [`backend/src/platform/permissions/permissions.ts`](../../backend/src/platform/permissions/permissions.ts). Staff have **no** banking permission.

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| View accounts, lines, suggestions, imports, transfers, reconciliations | `banking:view` | ✓ | ✓ | – | ✓ |
| Add bank account, import statement, categorise line, create transfer, start reconciliation | `banking:create` | ✓ | ✓ | – | – |
| Edit bank details, match, uncategorise, exclude, restore, change reconciliation, tick lines | `banking:edit` | ✓ | ✓ | – | – |
| Delete statement line, delete in-progress reconciliation | `banking:delete` | ✓ | ✓ | – | – |
| Void transfer, complete or undo reconciliation | `banking:approve` | ✓ | ✓ | – | – |

Categorising a line as a customer or vendor payment calls `customerPaymentService.recordIn` / `vendorPaymentService.recordIn` directly. Only `banking:create` is checked, not `sales:create` or `purchases:create`. With the current matrix every role holding `banking:create` also holds those, so this has no practical effect today.

## 9. API endpoints

All paths are under `/api/v1`, need a session and answer `{ success: true, data, meta? }`.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/bank-accounts` | banking:view | Bank, card and cash accounts with balances (`asOf`) |
| POST | `/bank-accounts` | banking:create | Add a bank or card account with details (201) |
| GET | `/bank-accounts/:accountId` | banking:view | One account (`asOf`) |
| PUT | `/bank-accounts/:accountId/details` | banking:edit | Change bank details |
| POST | `/bank-accounts/:accountId/statements` | banking:create | Import a CSV statement (201) |
| GET | `/bank-accounts/:accountId/statements` | banking:view | Latest 50 imports |
| GET | `/bank-accounts/:accountId/transactions` | banking:view | Paged statement lines |
| GET | `/bank-statement-lines/:id` | banking:view | One statement line |
| GET | `/bank-statement-lines/:id/suggestions` | banking:view | Candidate ledger lines (`windowDays`); `[]` unless the line is uncategorised |
| POST | `/bank-statement-lines/:id/match` | banking:edit | Match to an entry |
| POST | `/bank-statement-lines/:id/categorize` | banking:create | Categorise (**Idempotency-Key required**, 201) |
| POST | `/bank-statement-lines/:id/uncategorize` | banking:edit | Release a match or categorisation |
| POST | `/bank-statement-lines/:id/exclude` | banking:edit | Exclude |
| POST | `/bank-statement-lines/:id/restore` | banking:edit | Restore |
| DELETE | `/bank-statement-lines/:id` | banking:delete | Delete an open or excluded line (204) |
| GET | `/bank-transfers` | banking:view | Paged transfers (`accountId`, `from`, `to`) |
| GET | `/bank-transfers/:id` | banking:view | One transfer |
| POST | `/bank-transfers` | banking:create | Create transfer (**Idempotency-Key required**, 201) |
| POST | `/bank-transfers/:id/void` | banking:approve | Void transfer |
| GET | `/bank-accounts/:accountId/reconciliations` | banking:view | Reconciliations, latest first |
| POST | `/bank-accounts/:accountId/reconciliations` | banking:create | Start (201) |
| GET | `/bank-reconciliations/:id` | banking:view | Reconciliation with cleared and uncleared lines and difference |
| PUT | `/bank-reconciliations/:id` | banking:edit | Change statement date or balance |
| PUT | `/bank-reconciliations/:id/lines` | banking:edit | Clear / unclear lines |
| POST | `/bank-reconciliations/:id/complete` | banking:approve | Complete |
| POST | `/bank-reconciliations/:id/undo` | banking:approve | Reopen latest completed |
| DELETE | `/bank-reconciliations/:id` | banking:delete | Delete in-progress (204) |

**Idempotency-Key** (`backend/src/common/http/idempotent.ts`) must be 8–128 characters of `A-Z a-z 0-9 _ -`. A missing key gives 400 `IDEMPOTENCY_KEY_REQUIRED`. A retry returns the stored response with the header `Idempotent-Replayed: true`. The frontend keeps one key per attempt fingerprint (`useIdempotentAttempt` in `frontend/src/modules/banking/api.ts`).

**`BankAccountDto`**: `accountId, name, code, kind (bank|credit_card|cash), isActive, balance, uncategorizedLines, lastReconciled { statementDate, balance } | null, details { bankName, accountHolderName, accountNumberMasked ("XXXX1234"), ifsc, branch, isPrimary, version } | null`. The full account number is never returned.

**Import request / response**:

```json
{ "fileName": "hdfc-dec.csv",
  "csv": "Date,Narration,Chq/Ref No,Withdrawal Amt,Deposit Amt\n01/12/2026,NEFT ACME,UTR1,,59000.00\n",
  "columns": { "date": "Date", "description": "Narration", "reference": "Chq/Ref No",
               "withdrawal": "Withdrawal Amt", "deposit": "Deposit Amt", "dateFormat": "DD/MM/YYYY" } }
```

The response `data` is `{ importId, totalRows, importedRows, duplicateRows, skippedRows }`.

**`StatementLineDto`**: `id, transactionDate, description, reference, direction, amount, status, journalEntryId, categorization, counterAccountId, documentId, notes, importId, version`.

**Categorise request** (customer payment): `{ "type": "customer_payment", "version": 1, "customerId": "uuid", "mode": "upi", "allocations": [ { "invoiceId": "uuid", "amount": "59000.00" } ] }`.

**`TransferDto`**: `id, fromAccountId, toAccountId, transferDate, amount, reference, description, status, voidedAt, voidReason, version`.

**`ReconciliationDto`**: `id, statementDate, statementEndingBalance, openingBalance, status, completedAt, completedBy, version, accountId, accountName, clearedBalance, difference, cleared[], uncleared[]`. Each cleared or uncleared line is a ledger line (`journalLineId, journalEntryId, entryNumber, date, source {module,type,id,number}, description, reference, debit, credit`) plus `amount` in the natural direction.

## 10. Data model

Prisma schema: [`backend/prisma/tenant/schema/banking.prisma`](../../backend/prisma/tenant/schema/banking.prisma). CHECKs and triggers are in [`20261217093440_banking/migration.sql`](../../backend/prisma/tenant/migrations/20261217093440_banking/migration.sql).

| Table | Key columns | Constraints |
|---|---|---|
| `bank_accounts` | id, organisation_id, account_id (unique → accounts), bank_name, account_holder_name, account_number_encrypted, account_number_last4, ifsc, branch, is_primary, version | CHECK encrypted and last4 both null or both set, last4 is 1–4 digits; IFSC pattern |
| `bank_statement_imports` | id, bank_account_id, file_name, total_rows, imported_rows, duplicate_rows, imported_by, created_at | CHECK counts ≥ 0 and imported + duplicate ≤ total |
| `bank_statement_lines` | id, bank_account_id, import_id, transaction_date, description, reference, direction, amount NUMERIC(20,2), dedupe_hash, status, journal_entry_id, categorization, counter_account_id, document_id, notes, version | unique (bank_account_id, dedupe_hash); CHECK amount > 0, description 1–500, status invariants, document needed for non-account categorisation; trigger one line per entry per bank account |
| `bank_transfers` | id, from_account_id, to_account_id, transfer_date, amount, reference, description, status (`posted`/`void`), voided_at, void_reason, version | CHECK amount > 0, from ≠ to, void fields consistent |
| `bank_reconciliations` | id, bank_account_id, statement_date, statement_ending_balance, opening_balance, status (`in_progress`/`completed`), completed_at, completed_by, version | CHECK completed ⇔ completed_at; trigger one in progress per account |
| `bank_reconciliation_lines` | id, reconciliation_id, journal_line_id (unique), amount | cascade with the reconciliation; restrict on the journal line |

```mermaid
erDiagram
    accounts ||--o| bank_accounts : "bank details of"
    bank_accounts ||--o{ bank_statement_imports : "imports"
    bank_accounts ||--o{ bank_statement_lines : "statement"
    bank_statement_imports ||--o{ bank_statement_lines : "rows"
    journal_entries ||--o{ bank_statement_lines : "explains"
    accounts ||--o{ bank_statement_lines : "counter account"
    accounts ||--o{ bank_transfers : "from"
    accounts ||--o{ bank_transfers : "to"
    bank_accounts ||--o{ bank_reconciliations : "reconciled"
    bank_reconciliations ||--o{ bank_reconciliation_lines : "cleared"
    journal_lines ||--o| bank_reconciliation_lines : "cleared once"
```

## 11. Dependencies on other modules

- **Accounting ([M05](M05-accounting.md))**:
  - `postingService.post`, `reverse` and `activePostingFor`;
  - `accountService.createIn`, `get` and `requireUsable`;
  - Banking registers the `onReverse('banking')` hook, so Accounting never imports Banking.
- **Sales ([M03](M03-sales.md))**: `customerPaymentService.recordIn` for the `customer_payment` categorisation.
- **Purchases ([M04](M04-purchases.md))**: `vendorPaymentService.recordIn` for the `vendor_payment` categorisation.
- **Security ([M14](M14-security-users.md))**: `auditService`. The field encryptor is built at start-up from `DATA_ENCRYPTION_KEY` and passed to `registerBankingModule`.
- **Called by**: every module that reverses an entry (through the hook). Reports and the dashboard read bank balances ([M09](M09-reports.md)). Payments, expenses and payroll post to bank and cash accounts, and those entries are then matched and reconciled here.

## 12. Notifications, jobs and integrations

- Outbox events (`events/banking.events.ts`, version 1):
  - `banking.transfer.recorded`, `banking.transfer.voided`;
  - `banking.statement.imported`;
  - `banking.statement_line.explained`, `banking.statement_line.released`;
  - `banking.reconciliation.completed`, `banking.reconciliation.undone`.

  The BullMQ `outbox-sweep` job dispatches them. No in-app subscriber was found.
- Audit actions:
  - `bank_account.created`, `bank_account.updated`;
  - `bank_statement.imported`;
  - `bank_statement_line.matched`, `.categorized`, `.released`, `.excluded`, `.restored`, `.deleted`;
  - `bank_transfer.created`, `.voided`;
  - `bank_reconciliation.started`, `.completed`, `.undone`, `.deleted`.
- **Not connected:**
  - live bank feeds or bank APIs, account aggregators, and payment initiation from a bank account (External Dependency, DECISION_LOG B-06);
  - no scheduled banking job;
  - no e-mail or notification.

## 13. Errors and edge cases

| Situation | HTTP | code / rule |
|---|---|---|
| Not a bank/card/cash account, or unknown | 404 | `RESOURCE_NOT_FOUND` "Bank account not found." |
| Inactive account (import, lines, imports, reconciliations, start) | 422 | rule `account_inactive` |
| CSV not parseable | 400 | `VALIDATION_FAILED` "The file is not valid CSV." (`csv`: line n) |
| No data rows; mapped column missing | 400 | `VALIDATION_FAILED` |
| Any unreadable row | 400 | `VALIDATION_FAILED` "n row(s) could not be read; nothing was imported." (`rows.<n>`, at most 100) |
| More than 5,000 data rows | 400 | `VALIDATION_FAILED` "The file is not valid CSV." with "The file has more than 5001 rows." (the parser's limit includes the header row) |
| Match: entry does not move this amount, or is reversed or already matched | 422 | rule `match_mismatch` |
| Entry already explains another line of this account | 409 | `DUPLICATE_RECORD` |
| Line not open (match or categorise) / wrong status (exclude, restore, uncategorise, delete) | 409 | `INVALID_STATE_TRANSITION` |
| Categorise: own account / GST account / AR-AP | 422 | rule `account_not_allowed` / `use_payment` |
| Wrong direction for payment | 422 | rule `direction_mismatch` |
| Uncategorise a payment | 422 | rule `void_payment_first` |
| Unmatch or void an entry that is reconciled | 422 | rule `reconciled_transaction` |
| Transfer same account / unusable account | 422 | rule `same_account` / `account_not_allowed` / `account_inactive` / `account_unknown` |
| Missing / malformed Idempotency-Key | 400 | `IDEMPOTENCY_KEY_REQUIRED` / `BAD_REQUEST` |
| Reconciliation already in progress | 422 (service) or 409 (DB race) | rule `reconciliation_in_progress` / `DUPLICATE_RECORD` |
| Statement date not after last, or before a cleared line | 422 | rule `statement_date_order` |
| Clear: unknown line / other account / after statement date / cleared elsewhere / same id clear+unclear | 422 | `ledger_line_unknown` / `ledger_line_other_account` / `ledger_line_after_statement` / `ledger_line_cleared` / `reconciliation_lines_conflict` |
| Complete with difference | 422 | rule `reconciliation_difference` |
| Undo not latest | 422 | rule `reconciliation_not_latest` |
| Bank details without version once details exist | 422 | rule `version_required` |
| Account number on a cash account | 422 | rule `not_a_bank_account` |
| Stale version | 409 | `CONCURRENT_UPDATE` |
| Posting dated on or before the lock date | 422 | rule `period_locked` |

## 14. Search, filters, exports and reports

- Accounts overview: balances as of any date.
- Statement lines: status, direction, date range, text search (description or reference), paginated (≤ 200 per page), newest first.
- Suggestions: date window from 0 to 90 days.
- Transfers: account and date range, paginated.
- Reconciliations: list per account. The reconciliation page filters ticked and unticked lines.
- No banking CSV export endpoint exists. Account ledgers can be exported from the general ledger report ([M05](M05-accounting.md), [M09](M09-reports.md)).

## 15. Tests

- Backend unit: `backend/tests/unit/bank-statement.test.ts` (date and amount parsing, row reading, dedupe hashes).
- Backend cross-module: `backend/tests/cross-module/banking.test.ts`. It covers:
  - encrypted details (only the last four digits returned), invalid and duplicate details, optimistic concurrency;
  - transfers once per Idempotency-Key, void by an approver only;
  - all-or-nothing import, skipped balance rows and duplicates;
  - match suggestions for Sales payments and transfers;
  - posting categorisation once per key, refused accounts and directions, categorise / uncategorise / re-categorise;
  - vendor payment paying a bill, a voided customer payment releasing its line and reopening the invoice;
  - concurrent categorisation serialised, exclude / restore / delete;
  - reconciliation completing only at zero difference, protection of reconciled transactions in every module;
  - books balanced with the bank balance equal to the ledger, and no cross-organisation visibility.
- Frontend e2e: `frontend/e2e/banking.spec.ts`. It covers accounts and balances, a transfer and its void, CSV import with match, categorise, exclude, restore and reconcile, and staff refused in the app and by the server.

## 16. Known limitations and gaps

1. **No live bank feed** (External Dependency, B-06). Statements must be exported from the bank and imported as CSV. The UI says so.
2. CSV only. No OFX, MT940, PDF or Excel. Separators other than commas (`;`, tab) are not supported by `parseCsv`.
3. No bank rules, bulk actions, split lines or multi-match, and no undo of a whole import (G-30).
4. A line cannot be categorised directly as an expense. Record the expense in Expenses ([M10](M10-expenses.md)) and match it.
5. `BankTransfer` and `BankStatementLine` carry ids only, no account or document names, and the import history has no skipped count. The UI looks names up and computes skipped as total − imported − duplicates (G-29).
6. Account-scoped statement, import and reconciliation endpoints return 422 `account_inactive` for an inactive account, so its history cannot be viewed until it is reactivated. `GET /bank-accounts/:accountId` itself still works (G-28).
7. The first reconciliation of an account starts from an opening balance of `0.00`. Every earlier ledger line up to the first statement date must be ticked (or the ending balance adjusted) to reach a zero difference.
8. There is no cheque register.
