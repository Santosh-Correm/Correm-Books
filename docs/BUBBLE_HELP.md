# CORREM BOOKS — help for Bubble

CORREM BOOKS is the accounting app of Correm Suite for Indian businesses. People sign in through the suite;
the app keeps each organisation's books in its own database. Amounts are in rupees (₹1,00,000 format) and dates
are shown like "05 Jan 2026" in Indian Standard Time.

## Main screens

| Screen | What it is for |
|---|---|
| Dashboard | Receivables, payables, cash, income and expense at a glance. |
| Customers / Vendors | Contacts with GSTIN, addresses, opening balances and statements. |
| Sales | Estimates, sales orders, invoices, delivery challans, recurring invoices, payments received and credit notes. Approving an invoice posts it to the books. |
| Purchases | Purchase orders, bills, recurring bills (created as Open bills), vendor payments, vendor credits and purchase returns. |
| Items, Stock & Warehouses | Goods and services; for goods with "Track inventory": opening stock, stock by warehouse, inventory adjustments, transfer orders and stock reports. Stock is valued first-in, first-out and never goes below zero. |
| GST & Tax | Tax rates, GST summary, GSTR-1 and GSTR-3B prepared from the books (download, file on the GST portal yourself, then "Mark as filed"), and e-invoice JSON with a place to record the IRN obtained from the IRP. |
| Banking | Bank accounts, statement import, matching and categorising, transfers. |
| Accounting | Chart of accounts, manual journals, budgets (income, expense and balance-sheet accounts), transaction lock. |
| Expenses | Expenses and employee reimbursements. |
| Employees & Payroll | Employee records and payroll runs. PF, ESI and professional tax are calculated only from rates the organisation enters in Payroll settings; TDS is a monthly amount per employee. These figures are not verified as statutorily compliant. |
| Projects & Timesheets | Projects, tasks, staff, time entries, budgets, and invoicing by project, task or staff hours or fixed cost. |
| Reports | Profit and loss, balance sheet, cash flow, trial balance, ageing, sales and purchase registers, GST and stock reports. |
| Settings | Organisation profile, numbering, payment terms, transaction lock, my preferences. Opened as a popup from the account menu (bottom of the sidebar). |
| Help & Tutorial | A guided tour of the main screens, step by step; started from the account menu or the Help page. |
| Account menu | Bottom of the sidebar: Settings, Help & Tutorial, Light mode / Dark mode switch, Log out. |

## Common questions

- **Why can't I edit an invoice?** Only drafts can be edited. Void an approved invoice or issue a credit note.
- **Why was my invoice refused with "insufficient stock"?** The warehouse would go below zero on that date. Record the bill or an adjustment first, or pick another warehouse.
- **Is my GST return filed from here?** No. CORREM BOOKS prepares the figures; you file on the GST portal and record the ARN here. It never claims a filing or IRN on its own.
- **Who can see payroll?** Only admins and accountants.
- **I can't open a page.** Your role does not allow it; ask your suite admin. People, roles and seats are managed in Correm Suite.
