# M09 Reports & Analytics

> Status: Implemented · Backend: `backend/src/modules/reports` · Frontend: `frontend/src/modules/reports`, `frontend/src/modules/dashboard` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

The Reports module turns the organisation's books into financial statements, registers and ageing schedules. The module is **read-only**: no report writes to the database ([`index.ts`](../../backend/src/modules/reports/index.ts)).

Reports come from two kinds of source:

| Source | Reports | How |
|---|---|---|
| **Ledger** (`journal_lines` through `ledgerService` in M05 Accounting) | Profit and loss, balance sheet, cash flow, trial balance, general ledger, customer balances, vendor balances, GST summary | Sums of posted journal lines by account, account subtype and date. A journal line exists only once its document has been approved or posted, so drafts never appear. |
| **Documents** (`invoices`, `bills`, payments, credit applications) | Receivables ageing, payables ageing, sales by customer, purchases by vendor | Raw SQL over approved (not draft or void) documents. The ageing reports also carry a reconciliation back to the ledger control balance. |

The **Dashboard** (`/dashboard`) is the analytics landing page. It has no endpoint of its own: every tile and chart is built in the browser from the report endpoints and a few list endpoints ([`use-dashboard.ts`](../../frontend/src/modules/dashboard/hooks/use-dashboard.ts), gap G-03 in `frontend/docs/FRONTEND_BACKEND_API_GAPS.md`).

Exports: each report can be downloaded as **CSV** by adding `?format=csv` (this needs the export permission). **PDF** is only the browser's own print, which can save as PDF: the "Print" button calls `window.print()` with print styles. The server does not generate PDF or Excel files.

Related reports that live in other modules: the inventory summary, inventory valuation and stock movement summary (`/api/v1/inventory/reports/*`, see [M07-inventory.md](M07-inventory.md)), Budget vs Actuals (`/api/v1/budgets/:id/vs-actuals`, see [M05-accounting.md](M05-accounting.md)), GSTR-1 and GSTR-3B (see [M08-gst.md](M08-gst.md)), and customer and vendor statements (see [M01-customers.md](M01-customers.md) and [M02-vendors.md](M02-vendors.md)).

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Financial statements | Profit and loss (gross, operating and net profit) | Implemented | `backend/src/modules/reports/services/report.service.ts` (`profitAndLoss`), `frontend/src/modules/reports/components/financial-statements.tsx`, `frontend/e2e/reports.spec.ts` |
| Financial statements | Balance sheet with computed current-year and prior-years earnings, `balanced` flag | Implemented | `report.service.ts` (`balanceSheet`), `financial-statements.tsx` |
| Financial statements | Cash flow statement (indirect method) with `reconciled` check against cash and bank accounts | Implemented | `report.service.ts` (`cashFlow`), `financial-statements.tsx` |
| Accountant | Trial balance as of a date, `balanced` flag, link from each account to its ledger | Implemented | `backend/src/modules/accounting/services/ledger.service.ts` (`trialBalance`), `frontend/src/modules/reports/components/accountant-reports.tsx`, `frontend/e2e/reports.spec.ts` |
| Accountant | General ledger of one account: opening, running and closing balance, paginated; links to the source document and party | Implemented | `ledger.service.ts` (`accountLedger`), `backend/src/modules/accounting/repositories/ledger.repository.ts`, `accountant-reports.tsx` |
| Receivables | Receivables ageing (configurable buckets) with reconciliation to the receivables ledger | Implemented | `report.service.ts` (`ageing`), `backend/src/modules/reports/repositories/report.repository.ts` (`openInvoices`), `backend/src/modules/reports/domain/periods.ts`, `frontend/src/modules/reports/components/party-reports.tsx` |
| Receivables | Customer balances from the ledger | Implemented | `report.service.ts` (`partyBalances`), `party-reports.tsx` |
| Receivables | Sales by customer (approved invoices) | Implemented | `report.repository.ts` (`salesByCustomer`), `party-reports.tsx` |
| Payables | Payables ageing with reconciliation to the payables ledger | Implemented | `report.repository.ts` (`openBills`), `party-reports.tsx` |
| Payables | Vendor balances from the ledger | Implemented | `report.service.ts` (`partyBalances`) |
| Payables | Purchases by vendor (approved bills) | Implemented | `report.repository.ts` (`purchasesByVendor`) |
| Taxes | GST summary from the books per component (CGST, SGST, IGST, cess); not a GST return | Implemented | `report.service.ts` (`gstSummary`), `report.repository.ts` (`taxLedger`), `frontend/src/modules/reports/components/gst-summary.tsx` |
| Report centre | Reports grouped in 5 categories, keyword search, filtered by permission | Implemented | `frontend/src/modules/reports/pages/ReportsCentrePage.tsx`, `frontend/src/modules/reports/catalog.ts` |
| Filters | Period presets and "as of" presets following the financial year; custom dates; filters kept in the URL | Implemented | `frontend/src/modules/reports/periods.ts`, `frontend/src/modules/reports/use-report-params.ts`, `frontend/src/modules/reports/components/ReportFilters.tsx` |
| Preferences | Default period and "show account codes", stored per user | Implemented | `frontend/src/modules/reports/preferences.ts` (edited in Settings → My preferences, M16) |
| Export | CSV download of every report (export permission) | Implemented | `backend/src/modules/reports/controllers/report.controller.ts`, `frontend/src/modules/reports/api.ts` (`csvHref`), `frontend/e2e/reports.spec.ts` |
| Export | Print, or save as PDF from the browser | Implemented | `frontend/src/modules/reports/components/ReportScreen.tsx`, `frontend/src/modules/reports/components/print-styles.tsx` |
| Export | Server-side PDF or Excel files | Planned | Not in the code; listed as NOT_IMPLEMENTED in `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md` |
| Dashboard | Summary tiles: receivables, payables, cash and bank, revenue, expenses, net profit | Implemented | `frontend/src/modules/dashboard/pages/DashboardPage.tsx`, `use-dashboard.ts`, `frontend/e2e/dashboard-search.spec.ts` |
| Dashboard | Revenue vs expenses chart for the last six months; cash flow bars | Implemented | `frontend/src/modules/dashboard/components/charts.tsx` (Recharts) |
| Dashboard | Receivables and payables ageing cards, overdue invoices, bills to pay, recent invoices, recent activity, quick actions | Implemented | `DashboardPage.tsx` |
| Dashboard | Single dashboard summary endpoint; period-over-period comparisons | Planned | `frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-03, G-04 |
| Other reports | Expense reports, HSN summary, project profitability, scheduled or e-mailed reports | Planned | Not in the code |

## 3. Screens

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/dashboard` | Dashboard | See the greeting, counts of overdue invoices, unpaid bills and bank lines to categorise; summary tiles; charts; ageing; lists; quick actions; refresh all figures. Each block appears only when the role may read its data. | Signed in (blocks need `reports:view`, `banking:view`, `sales:view` or `audit:view`) |
| `/reports` | Report centre | Search reports by title, description or keyword; open a report. Shows a note when the role may view but not export. | `reports:view` |
| `/reports/:report` | One report (any of the 11 ledger and register reports) | Choose a preset or custom dates (or ageing options, or the ledger account); "Run report"; print; download CSV; drill down from an account to its general ledger, and from a ledger line to its source document, customer or vendor. Unknown slug → "There is no such report". | `reports:view` (CSV: `reports:export`) |
| `/reports/gst-summary` | GST summary | Same as above for the GST summary; link to GST & Tax. | `gst:view` (CSV: `gst:export`) |
| `/accounting/general-ledger`, `/accounting/trial-balance` | The same two reports from the Accounting menu | As above. | `reports:view` |

The report slugs are `profit-and-loss`, `balance-sheet`, `cash-flow`, `trial-balance`, `general-ledger`, `receivables-ageing`, `customer-balances`, `sales-by-customer`, `payables-ageing`, `vendor-balances`, `purchases-by-vendor`, `gst-summary` ([`catalog.ts`](../../frontend/src/modules/reports/catalog.ts)).

Report centre categories: Business overview (P&L, balance sheet, cash flow), Accountant (trial balance, general ledger), Receivables (receivables ageing, customer balances, sales by customer), Payables (payables ageing, vendor balances, purchases by vendor), Taxes (GST summary).

## 4. Workflows

### 4.1 Run a report

1. The user opens `/reports` and picks a report (only reports the role may view are listed).
2. The filters come from the URL. With no filters, a period report uses the user's default period preference (`fy_to_date` unless changed), and an "as of" report uses today.
3. The browser computes the preset dates. The financial-year start month comes from `GET /api/v1/settings/organisation` when the role has `settings:view`; otherwise it falls back to April.
4. The browser checks the draft (start ≤ end; ageing interval 1–365; 1–12 intervals) and shows "This report cannot run with these filters" when a check fails.
5. TanStack Query calls `GET /api/v1/reports/<slug>`. The query key is `['reports', slug, …params]`, the same key the dashboard uses, so cached figures are shared. The previous result stays on screen (dimmed) while the next one loads.
6. "Download CSV" is a plain link to the same endpoint with `format=csv`. The session cookie goes with it, and the backend checks the export permission.

```mermaid
sequenceDiagram
  participant U as User
  participant FE as ReportScreen
  participant API as /api/v1/reports
  participant RS as ReportService
  participant LS as ledgerService M05
  participant DB as Organisation DB
  U->>FE: choose filters, Run report
  FE->>FE: draftProblem check, write filters to URL
  FE->>API: GET slug with from/to or asOf
  API->>API: requireSession, seat, requirePermission reports:view
  API->>RS: period defaults and from not after to
  alt ledger report
    RS->>LS: accountBalances or trialBalance or accountLedger
    LS->>DB: SUM journal_lines by account
  else document report
    RS->>DB: raw SQL over invoices or bills
    RS->>LS: partyBalances for the reconciliation
  end
  RS-->>API: report object
  API-->>FE: success, data
  U->>FE: Download CSV
  FE->>API: same GET with format=csv
  API->>API: requirePermission reports:export
  API-->>U: text/csv attachment
```

### 4.2 Drill down

1. In P&L, balance sheet and cash flow, each account name links to `/reports/general-ledger?accountId=…&from=…&to=…` for the same dates. For the balance sheet the dates run from the start of the financial year to the "as of" date.
2. In the trial balance, each account links to its ledger up to the "as of" date.
3. In the general ledger, each line links to its source document (by source type), and to the customer or vendor when the line has one.
4. In the ageing reports, party names link to the customer or vendor, and document numbers link to the invoice or bill.

### 4.3 Dashboard load

1. The dashboard works out the financial year from the organisation settings (April when they cannot be read) and today's date.
2. Queries run in parallel: receivables ageing and payables ageing as of today; P&L and cash flow for the financial year to date; one P&L per month for the last six calendar months (the current month runs to today); `GET /bank-accounts`; `GET /invoices?pageSize=5&sort=-invoiceDate`; `GET /audit-logs?pageSize=8`.
3. A query the role may not run is never sent. Its block is hidden, and the tile shows "Unavailable" on an error.
4. "Refresh" refetches every query. "Updated …" shows the newest fetch time.

## 5. Forms, fields and validation

Report parameters are query-string fields, validated by Zod in [`report.schema.ts`](../../backend/src/modules/reports/validators/report.schema.ts).

**PeriodQuery** (P&L, cash flow, sales by customer, purchases by vendor, GST summary)

| Field | Type | Required | Rules |
|---|---|---|---|
| `from` | ISO date `YYYY-MM-DD` | No | Defaults to the first day of the financial year that contains `to` (organisation `fiscalYearStartMonth`). Must not be after `to`, else 400 `BAD_REQUEST` `"from" must not be after "to".` |
| `to` | ISO date | No | Defaults to today in India time (`todayIst`) |
| `format` | `json` \| `csv` | No | Default `json`; `csv` needs the export permission |

**AsOfQuery** (balance sheet, trial balance, customer balances, vendor balances)

| Field | Type | Required | Rules |
|---|---|---|---|
| `asOf` | ISO date | No | Defaults to today (India time) |
| `format` | `json` \| `csv` | No | As above |

**AgeingQuery** (receivables ageing, payables ageing)

| Field | Type | Required | Rules |
|---|---|---|---|
| `asOf` | ISO date | No | Defaults to today (India time) |
| `intervalDays` | integer | No | 1–365, default 15 |
| `intervals` | integer | No | 1–12, default 4 |
| `format` | `json` \| `csv` | No | As above |

**GeneralLedgerQuery**

| Field | Type | Required | Rules |
|---|---|---|---|
| `accountId` | UUID | Yes | Unknown account in this organisation → 404 `Account not found.` |
| `from`, `to` | ISO date | No | Same defaults and check as PeriodQuery |
| `page` | integer | No | 1–100 000, default 1 |
| `pageSize` | integer | No | 1–200, default 50 (the frontend uses 50 unless the URL says otherwise) |
| `format` | `json` \| `csv` | No | CSV holds up to 50 000 lines and ignores paging |

Frontend filter form ([`ReportFilters.tsx`](../../frontend/src/modules/reports/components/ReportFilters.tsx), [`use-report-params.ts`](../../frontend/src/modules/reports/use-report-params.ts)):

| Field | Applies to | Rules |
|---|---|---|
| Period preset | period, ledger | This month, Last month, This quarter, Last quarter, Financial year to date, This financial year, Last financial year, Custom dates. Quarters follow the financial year. |
| As-of preset | asOf, ageing | Today, End of last month, End of last quarter, End of last financial year, Custom date |
| From / To | Custom period | Both valid dates; start on or before end |
| As of | Custom as-of | Valid date |
| Interval days / Intervals | Ageing | 1–365 and 1–12 |
| Account | General ledger | Chosen with `LedgerAccountSelect`; the report does not run until an account is chosen |

## 6. Business rules and calculations

All amounts are decimal strings computed with decimal.js (`common/money/money.ts`). Section totals leave out zero-balance accounts.

1. **Account balance** ([`ledger.service.ts`](../../backend/src/modules/accounting/services/ledger.service.ts) `accountBalances`): sums of debit and credit of `journal_lines` per account with `entry_date` ≤ `to` (and ≥ `from` when given), turned into the account type's normal balance (`normalBalance`).
2. **Profit and loss** (`report.service.ts` `plSections`): Operating Income = subtype `income`; Cost of Goods Sold = `cost_of_goods_sold`; Operating Expenses = `expense`; Non-operating Income = `other_income`; Non-operating Expenses = `other_expense`.
   Gross profit = Operating Income − COGS. Operating profit = Gross profit − Operating Expenses. Net profit = Operating profit + Non-operating Income − Non-operating Expenses.
3. **Balance sheet**:
   - Current Assets = `cash`, `bank`, `accounts_receivable`, `other_current_asset`, `stock`; Fixed Assets = `fixed_asset`; Other Assets = `other_asset`.
   - Current Liabilities = `accounts_payable`, `other_current_liability`, `credit_card`; Long-term = `long_term_liability`; Other = `other_liability`; Equity = `equity`.
   - Current-year earnings = net profit from the financial-year start to `asOf`. Prior-years earnings = net profit up to the day before the financial-year start. Both are **computed, not posted** (there is no year-end closing entry).
   - `balanced` = total assets = total liabilities + equity.
4. **Cash flow (indirect)**:
   - Operating = net profit + change in receivables, stock and other current assets (sign −1) + change in payables, other current liabilities and credit cards (sign +1).
   - Investing = change in fixed and other assets (sign −1).
   - Financing = change in long-term and other liabilities + change in equity (sign +1).
   - Cash = accounts of subtype `cash` or `bank`. Opening cash = balance up to the day before `from`; closing cash = balance up to `to`.
   - `reconciled` = closing − opening = net change. When it is false the screen shows a "Not reconciled" warning.
5. **Trial balance**: the net (debit − credit) of each account goes in the debit or the credit column. Accounts with both columns at zero are left out. `balanced` = total debit = total credit.
6. **General ledger**:
   - Opening balance = the net of the lines before `from`. Each line carries a running balance (SQL window `SUM … OVER (ORDER BY entry_date, entry_number, line_number)`). Closing balance = the net up to `to`.
   - Signs follow the account's normal side (`DEBIT_NORMAL`). The line description is the line's own description, else the entry's.
7. **Party balances**: customer = debit − credit of the receivable lines tagged with the customer; vendor = credit − debit of the payable lines tagged with the vendor. Parties with a zero balance are left out. A deleted party shows as `(deleted)`. A negative figure is an advance or a credit.
8. **Ageing** (`domain/periods.ts`, `report.repository.ts`):
   - Open documents are invoices (bills) that are not `draft` or `void` and are dated on or before `asOf`.
   - Balance = total − allocations from `recorded` payments dated on or before `asOf` − credit-note (vendor-credit) applications dated on or before `asOf`. Only documents with a balance > 0 are kept.
   - Days overdue = `asOf` − due date. Buckets: `current` (not yet due), `1-15 days` … up to `intervals` buckets, then `> N days`. With the defaults: Current, 1-15, 16-30, 31-45, 46-60, > 60 days.
   - The **reconciliation** compares the ledger party balances total with the documents outstanding. A difference is explained as opening balances, unapplied payments (advances), unused credit balances and manual journals on the control account.
9. **Sales by customer / purchases by vendor**: per party, the count, `taxable_total`, `tax_total` and `total` of invoices (bills) not `draft` or `void`, with document date in [`from`, `to`]. Sorted by total, highest first.
10. **GST summary**:
    - Journal lines in the period with a `tax_component` are grouped by account `system_key` and component.
    - Output tax = credit − debit on accounts whose key starts with `output_`. Reverse-charge tax = credit − debit on `reverse_charge_payable`. Input tax credit = debit − credit on accounts whose key starts with `input_`.
    - Net payable = output + reverse charge − input. Tax-tagged lines on any other account are listed in `otherTaggedLines`.
    - The response always carries the note that this is not a GST return.
11. **Default period** (`ReportService.period`): `to` = today (IST), `from` = start of the financial year that contains `to`.
12. **Dashboard figures** ([`use-dashboard.ts`](../../frontend/src/modules/dashboard/hooks/use-dashboard.ts), [`DashboardPage.tsx`](../../frontend/src/modules/dashboard/pages/DashboardPage.tsx)):
    - Revenue = Operating Income + Non-operating Income. Expenses = COGS + Operating Expenses + Non-operating Expenses. Net profit is taken from the P&L.
    - Receivables and Payables = the ageing `totals.total`. These are document balances, not ledger balances.
    - Cash and bank = sum of `balance` of active bank accounts that are not credit cards.
    - Overdue invoices = receivables-ageing documents with `daysOverdue` > 0, most overdue first, top 5. Bills to pay = payables-ageing documents by due date, top 5.
    - Bank lines to categorise = sum of `uncategorizedLines` over the bank accounts.

## 7. Statuses and transitions

Not applicable — reports are computed on request and have no stored state or lifecycle.

## 8. Roles and permissions

From [`permissions.ts`](../../backend/src/platform/permissions/permissions.ts):

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| View any ledger or register report, report centre, dashboard figures | `reports:view` | ✓ | ✓ | ✗ | ✓ |
| Download a report as CSV | `reports:export` | ✓ | ✓ | ✗ | ✗ |
| View the GST summary | `gst:view` | ✓ | ✓ | ✗ | ✓ |
| Download the GST summary as CSV | `gst:export` | ✓ | ✓ | ✗ | ✗ |
| Dashboard "Cash and bank" tile, bank-lines count | `banking:view` | ✓ | ✓ | ✗ | ✓ |
| Dashboard recent invoices | `sales:view` | ✓ | ✓ | ✓ | ✓ |
| Dashboard recent activity | `audit:view` | ✓ | ✓ | ✗ | ✗ |
| Financial-year presets read from organisation settings | `settings:view` | ✓ | ✓ | ✓ | ✗ (falls back to April) |

Staff have no `reports` permission. Their dashboard shows "Your role does not include financial reports …" plus the blocks they may see. A denied request is logged as security event `access.denied` and answered with 403 `FORBIDDEN`.

## 9. API endpoints

All endpoints are `GET` under `/api/v1`. They need a session (`__Host-cb_session` cookie), organisation access and the permission shown. JSON responses use the envelope `{ "success": true, "data": … }`; the general ledger adds `meta` (`page`, `pageSize`, `total`, `totalPages`). With `format=csv` the body is `text/csv; charset=utf-8` with `Content-Disposition: attachment; filename="<report>_<dates>.csv"`. Routes: [`report.routes.ts`](../../backend/src/modules/reports/routes/report.routes.ts).

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/reports/profit-and-loss` | `reports:view` (csv: `reports:export`) | Income and expenses for a period |
| GET | `/reports/balance-sheet` | same | Assets, liabilities and equity as of a date |
| GET | `/reports/cash-flow` | same | Cash flow, indirect method, with `reconciled` |
| GET | `/reports/trial-balance` | same | Net balance of every account as of a date |
| GET | `/reports/general-ledger` | same | One account's lines with running balance (paginated; CSV ≤ 50 000 lines) |
| GET | `/reports/receivables-ageing` | same | Open invoices by days overdue + ledger reconciliation |
| GET | `/reports/payables-ageing` | same | Open bills by days overdue + ledger reconciliation |
| GET | `/reports/customer-balances` | same | Receivable per customer from the ledger |
| GET | `/reports/vendor-balances` | same | Payable per vendor from the ledger |
| GET | `/reports/sales-by-customer` | same | Approved invoices per customer |
| GET | `/reports/purchases-by-vendor` | same | Approved bills per vendor |
| GET | `/reports/gst-summary` | `gst:view` (csv: `gst:export`) | Output tax, reverse charge and ITC per component |

The OpenAPI tag `x-permission` reads `reports:view (format=csv: reports:export)`.

**Response shapes** (OpenAPI components; field names from the route DTOs):

- `ProfitAndLoss`: `{ from, to, sections: Section[], grossProfit, operatingProfit, netProfit }`, where `Section = { key, label, accounts: [{ accountId, code, name, amount }], total }`. Section keys: `operating_income`, `cost_of_goods_sold`, `operating_expense`, `other_income`, `other_expense`.
- `BalanceSheet`: `{ asOf, financialYearStart, assets: { sections, total }, liabilities: { sections, total }, equity: { accounts, priorYearsEarnings, currentYearEarnings, total }, totalLiabilitiesAndEquity, balanced }`.
- `CashFlow`: `{ from, to, operating: { netProfit, adjustments: Section[], total }, investing: { sections, total }, financing: { sections, total }, netChangeInCash, openingCash, closingCash, reconciled }`.
- `TrialBalance`: `{ asOf, rows: [{ accountId, code, name, type, subtype, debit, credit }], totalDebit, totalCredit, balanced }`.
- `GeneralLedger`: `{ account: { id, code, name, type, subtype }, from, to, openingBalance, closingBalance, total, lines: [{ journalEntryId, entryNumber, date, source: { module, type, id, number }, description, debit, credit, balance, customerId, vendorId }] }`.
- `AgeingReport`:
  - `{ asOf, buckets: [{ key, label }], parties: [{ partyId, name, buckets: { <key>: amount }, total }], documents: [...], totals: { buckets, total }, reconciliation: {...} }`.
  - Each document is `{ id, number, partyId, partyName, date, dueDate, daysOverdue, bucket, total, balance }`.
  - The reconciliation is `{ ledgerBalance, documentsOutstanding, difference, explanation }`.
- `PartyBalances`: `{ asOf, rows: [{ partyId, name, balance }], total }`.
- `PartyRegister`: `{ from, to, rows: [{ partyId, name, documents, taxable, tax, total }], totals: { documents, taxable, tax, total } }`.
- `GstSummary`: `{ from, to, byComponent: [{ component, outputTax, reverseChargeTax, inputTaxCredit, netPayable }], otherTaggedLines: [{ account, component, debit, credit }], note }`.

**CSV columns** ([`report.controller.ts`](../../backend/src/modules/reports/controllers/report.controller.ts)):

| Report | Columns |
|---|---|
| P&L, balance sheet, cash flow | `group, section, code, account, amount` (with total and summary rows) |
| Trial balance | `code, account, type, debit, credit` plus a Total row |
| General ledger | `date, entry, source, number, description, debit, credit, balance`, with opening and closing rows |
| Ageing | `customer`/`vendor`, one column per bucket key, `total` (per party only; the document list is not in the CSV) |
| Balances | `customer`/`vendor, balance` |
| Registers | `customer, invoices` or `vendor, bills`, then `taxable, tax, total` |
| GST summary | `component, outputTax, reverseChargeTax, inputTaxCredit, netPayable` |

## 10. Data model

The module has no tables of its own. It reads these tables of the organisation database:

| Table | Columns used | Owner |
|---|---|---|
| `accounts` | `id, code, name, type, subtype, system_key` | M05 |
| `journal_lines` | `account_id, entry_date, debit, credit, tax_component, customer_id, vendor_id, line_number, journal_entry_id` | M05 |
| `journal_entries` | `entry_number`, source fields | M05 |
| `invoices`, `customers`, `customer_payments`, `customer_payment_allocations`, `credit_note_applications` | ageing and register columns | M03, M01 |
| `bills`, `vendors`, `vendor_payments`, `vendor_payment_allocations`, `vendor_credit_applications` | ageing and register columns | M04, M02 |
| `org_settings.fiscal_year_start_month` | default period | M16 |
| `user_preferences.preferences` (`reports.defaultPeriod`, `reports.showAccountCodes`) | frontend defaults | M16 |

```mermaid
erDiagram
  accounts ||--o{ journal_lines : "account_id"
  journal_entries ||--o{ journal_lines : "journal_entry_id"
  customers ||--o{ invoices : "customer_id"
  invoices ||--o{ customer_payment_allocations : "invoice_id"
  customer_payments ||--o{ customer_payment_allocations : "payment_id"
  invoices ||--o{ credit_note_applications : "invoice_id"
  vendors ||--o{ bills : "vendor_id"
  bills ||--o{ vendor_payment_allocations : "bill_id"
  vendor_payments ||--o{ vendor_payment_allocations : "payment_id"
  bills ||--o{ vendor_credit_applications : "bill_id"
  customers ||--o{ journal_lines : "customer_id"
  vendors ||--o{ journal_lines : "vendor_id"
```

## 11. Dependencies on other modules

- **Calls**:
  - `ledgerService` (`accountBalances`, `trialBalance`, `accountLedger`, `partyBalances`) from `modules/accounting/index.ts`.
  - `settingsService.get` (fiscal-year start month) from `modules/settings/index.ts`.
- **Reads directly** (raw SQL in `report.repository.ts`): sales, purchases, customers and vendors tables, for the ageing reports and registers.
- **Called by**: the frontend only. No other backend module imports `reportService`.
- **Frontend**:
  - The dashboard reuses the report endpoints and query keys.
  - Settings → My preferences writes the report preferences (`PUT /api/v1/settings/preferences/me`).
  - The Accounting menu opens the general ledger and trial balance pages.
- **Events emitted**: none.

## 12. Notifications, jobs and integrations

None. Reports run on request only. There are no scheduled reports, no e-mailed reports and no outbox events. No external service is involved.

## 13. Errors and edge cases

| Case | Response |
|---|---|
| Invalid date, `intervalDays` or `intervals` out of range, `accountId` not a UUID | 400 `VALIDATION_FAILED` with `details[]` |
| `from` after `to` | 400 `BAD_REQUEST` `"from" must not be after "to".` |
| General ledger for an account of another organisation or unknown | 404 `RESOURCE_NOT_FOUND` `Account not found.` |
| No session / no seat / organisation deleted | 401 `UNAUTHENTICATED` / 403 `NO_ACCESS` / 410 `ORGANISATION_DELETED` |
| Missing view or export permission | 403 `FORBIDDEN` (and a security event `access.denied`) |
| Too many requests | 429 `RATE_LIMITED` (API limit, default 600 per minute per session) |
| A party in the ledger was deleted | Name shown as `(deleted)` |
| Ageing ledger total differs from open documents | Shown in `reconciliation.difference` with the explanation; the screen shows the Reconciliation tab |
| Cash flow does not reconcile | `reconciled: false`; the screen shows a "Not reconciled" warning |
| A refresh fails after an earlier success | The screen keeps the previous figures and says "The report could not be refreshed; the figures below are from the previous run." |
| Viewer role without `settings:view` | Presets use an April financial year in the browser. The backend default `from` still uses the organisation setting. |
| Dashboard query fails | That tile shows "Unavailable"; the rest still render |

## 14. Search, filters, exports and reports

- **Report centre search**: client-side, over title, description and keywords (for example "pnl", "aging", "itc").
- **Filters**: in the URL, so a report can be bookmarked or shared and the back button works.
  - `period=<preset>`, or `from`/`to`, or `asOf`.
  - `intervalDays`, `intervals` (only when not the default).
  - `accountId`, `page`, `pageSize` (general ledger).
- **Exports**: CSV for every report (§9). Printing uses print styles that hide the sidebar.
- **Pagination**: the general ledger only (50 per page by default, up to 200).

## 15. Tests

- Backend unit: `backend/tests/unit/reports-domain.test.ts` (fiscal year, day before, ageing buckets).
- Backend integration and cross-module (report figures asserted after real postings):
  - `backend/tests/integration/accounting.test.ts`, `backend/tests/integration/master-data.test.ts`
  - `backend/tests/cross-module/order-to-cash.test.ts`, `procure-to-pay.test.ts`, `credits.test.ts`, `expenses.test.ts`, `banking.test.ts`, `stock-warehouses.test.ts`, `operations-cross-module.test.ts`
- Frontend e2e:
  - `frontend/e2e/reports.spec.ts`: all 12 reports run; presets and custom dates; CSV downloads for P&L, trial balance, customer balances and general ledger; trial balance drill-down; GST summary note.
  - `frontend/e2e/dashboard-search.spec.ts`, `frontend/e2e/roles.spec.ts`

## 16. Known limitations and gaps

1. No server-side PDF or Excel export. "Print" relies on the browser's print or save-as-PDF.
2. No dashboard summary endpoint. The dashboard makes about 13 requests: two ageing, one P&L and one cash flow for the year to date, six monthly P&L, bank accounts, invoices and audit log.
3. The dashboard Receivables and Payables tiles are open-document balances. They can differ from the ledger control balances by the amount the ageing reconciliation explains.
4. The general ledger CSV stops at 50 000 lines and does not say when it was cut.
5. The ageing CSV has the per-party summary only. Comparative periods, consolidated or multi-currency reports, and report scheduling do not exist.
6. Earnings are not closed to equity at year end. The balance sheet shows them as computed lines.
7. Inventory reports (M07) have no CSV export.
