# CORREM BOOKS — Product overview

> For product owners, implementers and new team members. Verified against the code on 2026-12-23 (commit `c837457`).
> Detailed status of every feature: [FEATURE-INVENTORY.md](FEATURE-INVENTORY.md).

## 1. What it is

CORREM BOOKS is the accounting application of Correm Suite for Indian businesses. It keeps double-entry books with
GST, from the first quotation to the GST return, the bank reconciliation and the balance sheet.

- **Suite app:** people reach it signed in to Correm Suite. Organisations, users, seats and subscriptions are
  managed in the suite. CORREM BOOKS has no login screen of its own.
- **One organisation, one database:** each organisation's books are kept in a separate PostgreSQL database.
- **India first:**
  - GST with CGST/SGST/IGST by place of supply, reverse charge and composition;
  - GSTIN and PAN validation;
  - the Indian financial year (April–March by default, configurable start month);
  - Indian Standard Time and rupees in Indian digit grouping (₹1,00,000.00);
  - INR is the only currency.
- **Accounting-grade:**
  - every money-moving document posts one balanced journal through a single posting service;
  - posted journals are append-only, and corrections are reversals;
  - a transaction lock date closes past periods;
  - money uses exact decimal arithmetic, never floating point.

## 2. Who uses it

| Role (from the suite) | App role | Typical use |
|---|---|---|
| Owner, admin | admin | Everything, including settings, numbering, lock date, payroll settings, audit |
| Accountant, finance | accountant | All books, banking, GST, payroll, reports; approves documents and expenses |
| Member, staff, employee | staff | Day-to-day sales, purchases, expenses, items and projects (create and edit, no approval, no ledger, banking or GST) |
| Viewer, read-only, guest | viewer | Read-only access to transactions, ledger, banking, GST and reports |

The full permission matrix is in [SECURITY.md](SECURITY.md#4-roles-and-permissions).

## 3. The 16 modules

| # | Module | What it covers | Status |
|---|---|---|---|
| M01 | [Customers](modules/M01-customers.md) | Customer master with GST details, addresses, contacts, credit limit, opening balance, statements, import/export | Implemented |
| M02 | [Vendors](modules/M02-vendors.md) | Vendor master with GST details, encrypted bank accounts, opening balance, statements, import/export | Implemented |
| M03 | [Sales](modules/M03-sales.md) | Estimates, sales orders, delivery challans, invoices, recurring invoices, payments received, credit notes and refunds | Implemented (e-mail, PDF and e-way bills not available) |
| M04 | [Purchases](modules/M04-purchases.md) | Purchase orders, bills (reverse charge, ITC), recurring bills, payments made, vendor credits and refunds, purchase returns | Implemented |
| M05 | [Accounting & General Ledger](modules/M05-accounting.md) | Chart of accounts, posting engine, manual journals, general ledger, trial balance, budgets and Budget vs Actuals | Implemented (recurring journals planned) |
| M06 | [Banking & Reconciliation](modules/M06-banking.md) | Bank, card and cash accounts, CSV statement import, matching and categorising, transfers, reconciliation | Implemented; live bank feeds are an external dependency |
| M07 | [Inventory](modules/M07-inventory.md) | Items (goods and services), warehouses, opening stock, FIFO stock ledger, adjustments, transfer orders, stock reports | Implemented |
| M08 | [GST & Tax](modules/M08-gst.md) | Tax rates, GST computation, GSTIN checker, GST summary, GSTR-1 and GSTR-3B preparation, filing records, e-invoice JSON and IRN records | Implemented; portal filing, IRP and e-way bills are external dependencies |
| M09 | [Reports & Analytics](modules/M09-reports.md) | Dashboard, profit and loss, balance sheet, cash flow, trial balance, general ledger, ageing, party and GST reports, CSV export | Implemented |
| M10 | [Expenses](modules/M10-expenses.md) | Company-paid and employee-paid expenses with GST, submit → approve → reimburse, receipts | Partially Implemented (billable re-invoicing, mileage, project link planned) |
| M11 | [Employees & Payroll](modules/M11-employees-payroll.md) | Employee records, salary components, payroll runs, approvals and payments, pay statements, statutory settings with organisation-entered rates | Implemented, with the statutory figures **not verified as compliant**, and one known approval issue |
| M12 | [Projects](modules/M12-projects.md) | Projects, tasks, staff, timesheets and timer, budgets, invoicing time or fixed cost | Implemented |
| M13 | [Automation & Approvals](modules/M13-automation-approvals.md) | Recurring invoice and bill automation, expense and document approval steps | Partially Implemented (no configurable workflow rules) |
| M14 | [Security & User Management](modules/M14-security-users.md) | Suite SSO, sessions, role-based permissions, my permissions and sessions, audit log | Implemented (users and seats are managed in the suite) |
| M15 | [Integrations & APIs](modules/M15-integrations-apis.md) | Suite lifecycle (summary, export, delete), outbox events, OpenAPI, suite help assistant | Partially Implemented (no third-party connectors) |
| M16 | [Settings & Organisation Configuration](modules/M16-settings.md) | Organisation profile, GST registration, numbering, payment terms, lock date, preferences, attachments, help and guided tour | Implemented |

The status words are defined in [FEATURE-INVENTORY.md](FEATURE-INVENTORY.md#status-definitions).

## 4. Main business flows

```mermaid
flowchart LR
  subgraph Order to cash
    E[Estimate] --> SO[Sales order] --> INV[Invoice]
    DC[Delivery challan] --> INV
    RI[Recurring profile] --> INV
    PRJ[Project time or fixed cost] --> INV
    INV --> PR[Payment received]
    INV --> CN[Credit note]
  end
  subgraph Procure to pay
    PO[Purchase order] --> BILL[Bill]
    RB[Recurring bill profile] --> BILL
    BILL --> PM[Payment made]
    BILL --> PRT[Purchase return] --> VC[Vendor credit]
  end
  INV --> GL[(General ledger)]
  CN --> GL
  PR --> GL
  BILL --> GL
  VC --> GL
  PM --> GL
  EXP[Expense] --> GL
  PAY[Payroll run] --> GL
  MJ[Manual journal] --> GL
  BANK[Bank statement lines] -->|match or categorise| GL
  INV --> STK[(Stock ledger FIFO)]
  BILL --> STK
  GL --> REP[Reports and GST returns]
  STK --> REP
```

- **Order to cash:** quote, order, deliver and invoice the customer. Approval posts the invoice and moves stock.
  Then collect and allocate payments, and issue credit notes and refunds.
- **Procure to pay:** order from the vendor and record the bill. Approval posts it, claims input tax credit
  where allowed and receives stock. Then pay, return goods and take vendor credits.
- **Bank to books:**
  - import the bank statement CSV;
  - match each line to an existing entry, or categorise it as a payment, transfer or account posting;
  - reconcile to the statement balance.
- **Period end:**
  - review the trial balance, P&L, balance sheet and cash flow;
  - prepare GSTR-1 and GSTR-3B and file them on the portal yourself;
  - record the filing, then lock the period.
- **People and projects:** run payroll, pay salaries, log time on projects and invoice it.

## 5. Product boundaries

The app is explicit about what it does not do. No screen or API reports these as done.

| Not in the app | What it does instead |
|---|---|
| Filing GST returns on the GST portal | Prepares GSTR-1 (with a JSON draft for the offline tool) and GSTR-3B; the user files and records "Mark as filed" with the ARN |
| Generating IRNs or e-way bills | Builds e-invoice JSON; the user registers it on the IRP and records the IRN and acknowledgement; e-way bills are not generated |
| Live bank connection | CSV statement import |
| Collecting payments | Records payments received and made |
| Verified statutory payroll | PF, ESI, professional tax and TDS are calculated only from rates the organisation enters and confirms; off by default; labelled as not verified for compliance |
| E-mail and PDF | No e-mail is sent; documents print from the browser |
| Multi-currency | INR only |

## 6. Where to go next

- Using the app: [USER-GUIDE.md](USER-GUIDE.md). Administering it: [ADMIN-GUIDE.md](ADMIN-GUIDE.md).
- Requirements as implemented: [FUNCTIONAL-REQUIREMENTS.md](FUNCTIONAL-REQUIREMENTS.md).
- Technical design: [SYSTEM-ARCHITECTURE.md](SYSTEM-ARCHITECTURE.md), [DATABASE-DESIGN.md](DATABASE-DESIGN.md),
  [API-REFERENCE.md](API-REFERENCE.md), [ACCOUNTING-WORKFLOWS.md](ACCOUNTING-WORKFLOWS.md).
