# Complete API Route Register

> **Generated** by `npm run docs:routes` from `docs/api/openapi.json`, which is itself generated from the
> route definitions (`npm run openapi:generate`). Do not edit by hand.

- Routes: **197**; referenced by at least one automated test: **181**.
- *Permission* is the `resource:action` the route's middleware enforces (backend check, never only UI).
- *Org scope*: every `/api/v1` route runs against the caller's own organisation database, resolved from the
  session — never from a client-supplied organisation id.
- *Referenced by tests* is an automated scan for a call of that method on that path in `tests/`; it shows
  that a test exercises the route, not that every case of the route is covered. See the module matrix for
  verified behaviour.
- Every response uses the envelope `{ success, data, meta? }` / `{ success:false, error:{ code, message, details, requestId } }`.
- Controllers, services and models per module: see `MODULE_IMPLEMENTATION_MATRIX.md`.

### Accounting (10)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/accounting/integrity` | Ledger integrity check | — | — | — | sessionCookie | accounting:view | organisation (from session) | 200 | 401, 403 | cross-module/order-to-cash.test.ts<br>cross-module/procure-to-pay.test.ts<br>integration/accounting.test.ts |
| GET | `/api/v1/accounts` | Chart of accounts with current balances | — | type, subtype, active, search | — | sessionCookie | accounting:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/banking.test.ts<br>cross-module/order-to-cash.test.ts<br>helpers/books.ts |
| POST | `/api/v1/accounts` | Add an account | — | — | **name**, code, **subtype**, parentId, description | sessionCookie | accounting:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | integration/master-data.test.ts |
| GET | `/api/v1/accounts/{id}` | One account | **id** | — | — | sessionCookie | accounting:view | organisation (from session) | 200 | 401, 403, 404 | integration/master-data.test.ts |
| PUT | `/api/v1/accounts/{id}` | Change an account | **id** | — | **version**, name, code, subtype, parentId, description, isActive | sessionCookie | accounting:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | integration/master-data.test.ts |
| DELETE | `/api/v1/accounts/{id}` | Delete an unused account | **id** | — | — | sessionCookie | accounting:delete | organisation (from session) | 204 | 401, 403, 404, 409, 422 | integration/master-data.test.ts |
| GET | `/api/v1/journals` | Journal entries (all sources) | — | page, pageSize, sourceType, sourceId, sourceModule, accountId, from, to | — | sessionCookie | accounting:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/banking.test.ts<br>cross-module/credits.test.ts<br>cross-module/expenses.test.ts<br>cross-module/orders.test.ts<br>cross-module/procure-to-pay.test.ts<br>integration/accounting.test.ts |
| POST | `/api/v1/journals` | Post a manual journal | — | — | **date**, reference, notes, **lines** | sessionCookie | accounting:create | organisation (from session) | 201 | 400, 401, 403, 422 | cross-module/attachments.test.ts<br>integration/accounting.test.ts<br>integration/outbox.test.ts |
| GET | `/api/v1/journals/{id}` | One journal entry with its lines | **id** | — | — | sessionCookie | accounting:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/banking.test.ts<br>cross-module/credits.test.ts<br>cross-module/expenses.test.ts<br>cross-module/order-to-cash.test.ts<br>cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/journals/{id}/reverse` | Reverse a manual journal | **id** | — | **date**, **reason** | sessionCookie | accounting:approve | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | integration/accounting.test.ts |

### Authentication (3)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST | `/api/auth/logout` | Sign out | — | — | — | sessionCookie | session only | — | 200 | 403, 429 | integration/access-control.test.ts<br>integration/session.test.ts |
| GET | `/api/auth/sso/callback` | Complete sign-in from Correm Suite | — | token, state | — | public | — | — | 302 | 429 | integration/sso.test.ts |
| GET | `/api/auth/sso/start` | Start sign-in through Correm Suite | — | returnTo | — | public | — | — | 302 | 429, 503 | integration/sso.test.ts |

### Banking (27)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/bank-accounts` | Bank, credit card and cash accounts with balances and open statement lines | — | asOf | — | sessionCookie | banking:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-accounts` | Add a bank or credit card account (ledger account and bank details) | — | — | **name**, code, **kind**, description, bankName, accountHolderName, accountNumber, ifsc, branch, isPrimary | sessionCookie | banking:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/banking.test.ts |
| GET | `/api/v1/bank-accounts/{accountId}` | One bank, card or cash account | **accountId** | asOf | — | sessionCookie | banking:view | organisation (from session) | 200 | 400, 401, 403, 404 | cross-module/banking.test.ts |
| PUT | `/api/v1/bank-accounts/{accountId}/details` | Change bank details (bank, holder, number, IFSC, branch, primary) | **accountId** | — | version, bankName, accountHolderName, accountNumber, ifsc, branch, isPrimary | sessionCookie | banking:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts |
| GET | `/api/v1/bank-accounts/{accountId}/reconciliations` | Reconciliations of an account (latest first) | **accountId** | — | — | sessionCookie | banking:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-accounts/{accountId}/reconciliations` | Start reconciling an account against a statement | **accountId** | — | **statementDate**, **statementEndingBalance** | sessionCookie | banking:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-accounts/{accountId}/statements` | Import a bank statement (CSV) | **accountId** | — | fileName, **csv**, **columns** | sessionCookie | banking:create | organisation (from session) | 201 | 400, 401, 403, 404, 422 | cross-module/banking.test.ts |
| GET | `/api/v1/bank-accounts/{accountId}/statements` | Statement imports of an account (latest 50) | **accountId** | — | — | sessionCookie | banking:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/banking.test.ts |
| GET | `/api/v1/bank-accounts/{accountId}/transactions` | Statement lines of an account (filter by status, direction, dates; search; paginate) | **accountId** | page, pageSize, status, direction, from, to, search | — | sessionCookie | banking:view | organisation (from session) | 200 | 400, 401, 403, 404 | cross-module/banking.test.ts |
| GET | `/api/v1/bank-reconciliations/{id}` | A reconciliation with cleared and uncleared lines and the difference | **id** | — | — | sessionCookie | banking:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/banking.test.ts |
| PUT | `/api/v1/bank-reconciliations/{id}` | Change the statement date or ending balance | **id** | — | **version**, statementDate, statementEndingBalance | sessionCookie | banking:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | **none found** |
| DELETE | `/api/v1/bank-reconciliations/{id}` | Delete a reconciliation in progress | **id** | — | — | sessionCookie | banking:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-reconciliations/{id}/complete` | Complete a reconciliation (the difference must be zero) | **id** | — | **version** | sessionCookie | banking:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts |
| PUT | `/api/v1/bank-reconciliations/{id}/lines` | Clear or unclear ledger lines | **id** | — | **version**, clear, unclear | sessionCookie | banking:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-reconciliations/{id}/undo` | Reopen the latest completed reconciliation | **id** | — | **version** | sessionCookie | banking:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts |
| GET | `/api/v1/bank-statement-lines/{id}` | One statement line | **id** | — | — | sessionCookie | banking:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/banking.test.ts |
| DELETE | `/api/v1/bank-statement-lines/{id}` | Delete an open or excluded statement line | **id** | — | — | sessionCookie | banking:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-statement-lines/{id}/categorize` | Categorise a statement line (posting, transfer, or customer / vendor payment) | **id** | — | — | sessionCookie | banking:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-statement-lines/{id}/exclude` | Exclude a statement line that is not a real movement | **id** | — | **version** | sessionCookie | banking:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-statement-lines/{id}/match` | Match a statement line to an existing ledger entry | **id** | — | **version**, **journalEntryId** | sessionCookie | banking:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-statement-lines/{id}/restore` | Restore an excluded statement line | **id** | — | **version** | sessionCookie | banking:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | cross-module/banking.test.ts |
| GET | `/api/v1/bank-statement-lines/{id}/suggestions` | Ledger entries that could match a statement line | **id** | windowDays | — | sessionCookie | banking:view | organisation (from session) | 200 | 400, 401, 403, 404 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-statement-lines/{id}/uncategorize` | Undo a match or categorisation (the line is open again) | **id** | — | **version** | sessionCookie | banking:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts |
| GET | `/api/v1/bank-transfers` | Transfers between own accounts (filter by account and dates) | — | page, pageSize, accountId, from, to | — | sessionCookie | banking:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/banking.test.ts |
| POST | `/api/v1/bank-transfers` | Transfer money between two own accounts | — | — | **fromAccountId**, **toAccountId**, transferDate, **amount**, reference, description | sessionCookie | banking:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/banking.test.ts |
| GET | `/api/v1/bank-transfers/{id}` | One transfer | **id** | — | — | sessionCookie | banking:view | organisation (from session) | 200 | 401, 403, 404 | **none found** |
| POST | `/api/v1/bank-transfers/{id}/void` | Void a transfer (reverses its posting) | **id** | — | **reason** | sessionCookie | banking:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts |

### Customers (10)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/customers` | Customers (search, filter, sort, paginate) | — | page, pageSize, status, gstTreatment, search, sort | — | sessionCookie | customers:view | organisation (from session) | 200 | 400, 401, 403 | integration/master-data.test.ts |
| POST | `/api/v1/customers` | Create a customer | — | — | customerType, **displayName**, salutation, firstName, lastName, companyName, email, phone, mobile, website, **gstTreatment**, gstin, pan, placeOfSupply, paymentTermDays, creditLimit, openingBalance, openingBalanceDate, notes, addresses, contactPersons | sessionCookie | customers:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/attachments.test.ts<br>cross-module/banking.test.ts<br>cross-module/credits.test.ts<br>cross-module/expenses.test.ts<br>cross-module/order-to-cash.test.ts<br>cross-module/orders.test.ts<br>integration/accounting.test.ts<br>integration/master-data.test.ts<br>integration/outbox.test.ts |
| GET | `/api/v1/customers/{id}` | One customer with addresses, contacts and receivable | **id** | — | — | sessionCookie | customers:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/order-to-cash.test.ts<br>integration/master-data.test.ts |
| PUT | `/api/v1/customers/{id}` | Update a customer | **id** | — | **version**, customerType, displayName, salutation, firstName, lastName, companyName, email, phone, mobile, website, gstTreatment, gstin, pan, placeOfSupply, paymentTermDays, creditLimit, openingBalance, openingBalanceDate, notes, addresses, contactPersons | sessionCookie | customers:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | integration/accounting.test.ts<br>integration/outbox.test.ts |
| DELETE | `/api/v1/customers/{id}` | Delete a customer that has never been used | **id** | — | — | sessionCookie | customers:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/attachments.test.ts<br>integration/accounting.test.ts<br>integration/master-data.test.ts |
| GET | `/api/v1/customers/{id}/statement` | Statement of account (from the receivable ledger) | **id** | **from**, **to**, page, pageSize | — | sessionCookie | customers:view | organisation (from session) | 200 | 400, 401, 403, 404 | integration/accounting.test.ts |
| POST | `/api/v1/customers/{id}/status` | Activate or deactivate a customer | **id** | — | **version**, **status** | sessionCookie | customers:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | integration/master-data.test.ts |
| GET | `/api/v1/customers/duplicate-check` | Find customers sharing a name, GSTIN, PAN or e-mail | — | displayName, gstin, pan, email, excludeId | — | sessionCookie | customers:view | organisation (from session) | 200 | 400, 401, 403 | integration/master-data.test.ts |
| GET | `/api/v1/customers/export` | Export all customers (CSV) | — | — | — | sessionCookie | customers:export | organisation (from session) | 200 | 401, 403 | integration/master-data.test.ts |
| POST | `/api/v1/customers/import` | Import customers (all-or-nothing) | — | — | **rows** | sessionCookie | customers:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | integration/master-data.test.ts |

### Development (2)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/auth/dev/fixtures` | [Development only] List test users and organisations | — | — | — | public | — | — | 200 |  | integration/rate-limit.test.ts<br>integration/sso.test.ts |
| POST | `/api/auth/dev/login` | [Development only] Sign in as a test user | — | — | **user**, **organisation** | public | — | — | 200 | 400, 403, 404, 410 | helpers/harness.ts<br>integration/foundation.test.ts<br>integration/session.test.ts<br>integration/sso.test.ts<br>integration/suite-lifecycle.test.ts |

### Documents (5)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/attachments` | Files attached to one record | — | **entityType**, **entityId** | — | sessionCookie | documents:view | organisation (from session) | 200 | 400, 401, 403, 404 | cross-module/attachments.test.ts |
| POST | `/api/v1/attachments` | Attach a file to a record | — | **entityType**, **entityId**, **fileName** | — | sessionCookie | documents:edit | organisation (from session) | 201 | 400, 401, 403, 404, 413, 422 | cross-module/attachments.test.ts |
| GET | `/api/v1/attachments/{id}` | An attachment's details | **id** | — | — | sessionCookie | documents:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/attachments.test.ts |
| DELETE | `/api/v1/attachments/{id}` | Remove an attachment (needs delete permission; the file is deleted) | **id** | — | — | sessionCookie | documents:delete | organisation (from session) | 204 | 401, 403, 404 | cross-module/attachments.test.ts |
| GET | `/api/v1/attachments/{id}/download` | Download the file | **id** | — | — | sessionCookie | documents:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/attachments.test.ts |

### Expenses (11)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/expenses` | Expenses (filter by status, paid by, vendor, customer, billable, dates; search; sort; paginate) | — | page, pageSize, status, paidBy, vendorId, customerId, billable, from, to, search, sort | — | sessionCookie | expenses:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/expenses.test.ts |
| POST | `/api/v1/expenses` | Record a draft expense | — | — | expenseDate, **paidBy**, paidThroughAccountId, employeeName, vendorId, customerId, billable, reference, sourceOfSupply, taxInclusive, notes, **lines** | sessionCookie | expenses:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/expenses.test.ts |
| GET | `/api/v1/expenses/{id}` | One expense with its lines, approval and reimbursement | **id** | — | — | sessionCookie | expenses:view | organisation (from session) | 200 | 401, 403, 404 | **none found** |
| PUT | `/api/v1/expenses/{id}` | Edit a draft or rejected expense (a rejected one returns to draft) | **id** | — | **version**, expenseDate, paidBy, paidThroughAccountId, employeeName, vendorId, customerId, billable, reference, sourceOfSupply, taxInclusive, notes, lines | sessionCookie | expenses:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/expenses.test.ts |
| DELETE | `/api/v1/expenses/{id}` | Delete a draft or rejected expense | **id** | — | — | sessionCookie | expenses:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/expenses.test.ts |
| POST | `/api/v1/expenses/{id}/approve` | Approve an expense and post it to the ledger | **id** | — | **version** | sessionCookie | expenses:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/expenses.test.ts |
| POST | `/api/v1/expenses/{id}/reimbursement` | Reimburse an approved, employee-paid expense | **id** | — | reimbursementDate, **paidFromAccountId**, reference | sessionCookie | expenses:approve | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/expenses.test.ts |
| POST | `/api/v1/expenses/{id}/reimbursement/void` | Void the reimbursement (reverses its posting; the expense is unpaid again) | **id** | — | **reason** | sessionCookie | expenses:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/expenses.test.ts |
| POST | `/api/v1/expenses/{id}/reject` | Reject a submitted expense with a reason | **id** | — | **version**, **reason** | sessionCookie | expenses:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/expenses.test.ts |
| POST | `/api/v1/expenses/{id}/submit` | Submit a draft or rejected expense for approval | **id** | — | **version** | sessionCookie | expenses:create | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/expenses.test.ts |
| POST | `/api/v1/expenses/{id}/void` | Void an approved expense (reverses its posting on the expense date) | **id** | — | **reason** | sessionCookie | expenses:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/expenses.test.ts |

### GST (5)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST | `/api/v1/gst/gstin-check` | Check a GSTIN offline (format, state, PAN, check character) | — | — | **gstin** | sessionCookie | session only | organisation (from session) | 200 | 400, 401 | integration/master-data.test.ts |
| GET | `/api/v1/gst/states` | GST state codes (place of supply) | — | — | — | sessionCookie | session only | organisation (from session) | 200 | 401 | integration/master-data.test.ts |
| GET | `/api/v1/tax-rates` | Tax rates | — | active | — | sessionCookie | gst:view | organisation (from session) | 200 | 400, 401, 403 | helpers/books.ts<br>integration/master-data.test.ts |
| POST | `/api/v1/tax-rates` | Add a tax rate | — | — | **name**, **kind**, **ratePercent** | sessionCookie | gst:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | integration/master-data.test.ts |
| PUT | `/api/v1/tax-rates/{id}` | Rename, (de)activate or correct an unused tax rate | **id** | — | name, isActive, ratePercent | sessionCookie | gst:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | integration/master-data.test.ts |

### Items (6)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/items` | Items (search, filter, sort, paginate) | — | page, pageSize, status, itemType, sellable, purchasable, search, sort | — | sessionCookie | items:view | organisation (from session) | 200 | 400, 401, 403 | integration/master-data.test.ts |
| POST | `/api/v1/items` | Create an item | — | — | **itemType**, **name**, sku, unit, hsnSac, description, sellable, sellingPrice, salesAccountId, purchasable, purchasePrice, purchaseAccountId, taxRateId, trackInventory, reorderLevel | sessionCookie | items:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | integration/master-data.test.ts |
| GET | `/api/v1/items/{id}` | One item | **id** | — | — | sessionCookie | items:view | organisation (from session) | 200 | 401, 403, 404 | integration/master-data.test.ts |
| PUT | `/api/v1/items/{id}` | Update an item | **id** | — | **version**, itemType, name, sku, unit, hsnSac, description, sellable, sellingPrice, salesAccountId, purchasable, purchasePrice, purchaseAccountId, taxRateId, trackInventory, reorderLevel | sessionCookie | items:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | integration/master-data.test.ts |
| DELETE | `/api/v1/items/{id}` | Delete an unused item | **id** | — | — | sessionCookie | items:delete | organisation (from session) | 204 | 401, 403, 404, 409 | integration/master-data.test.ts |
| POST | `/api/v1/items/{id}/status` | Activate or deactivate an item | **id** | — | **version**, **status** | sessionCookie | items:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | integration/master-data.test.ts |

### Purchases (33)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/bills` | Bills (filter by status, vendor, dates, overdue; search; sort; paginate) | — | page, pageSize, status, vendorId, from, to, overdue, search, sort | — | sessionCookie | purchases:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/bills` | Enter a vendor bill (draft) | — | — | **vendorId**, **billNumber**, billDate, dueDate, paymentTermDays, orderNumber, sourceOfSupply, reverseCharge, taxInclusive, notes, **lines** | sessionCookie | purchases:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/attachments.test.ts<br>cross-module/orders.test.ts<br>cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/bills/{id}` | One bill with lines and tax breakdown | **id** | — | — | sessionCookie | purchases:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/banking.test.ts<br>cross-module/credits.test.ts<br>cross-module/procure-to-pay.test.ts |
| PUT | `/api/v1/bills/{id}` | Edit a draft bill | **id** | — | **version**, vendorId, billNumber, billDate, dueDate, paymentTermDays, orderNumber, sourceOfSupply, reverseCharge, taxInclusive, notes, lines | sessionCookie | purchases:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/procure-to-pay.test.ts |
| DELETE | `/api/v1/bills/{id}` | Delete a draft bill | **id** | — | — | sessionCookie | purchases:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/attachments.test.ts<br>cross-module/orders.test.ts<br>cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/bills/{id}/approve` | Approve a draft bill and post it to the ledger | **id** | — | **version** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts<br>cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/bills/{id}/void` | Void an unpaid bill (reverses its posting) | **id** | — | **reason** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts<br>cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/purchase-orders` | Purchase orders: filter by status, vendor, dates; search; paginate | — | page, pageSize, status, vendorId, from, to, search | — | sessionCookie | purchases:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/orders.test.ts |
| POST | `/api/v1/purchase-orders` | Create a draft purchase order | — | — | **vendorId**, purchaseOrderNumber, orderDate, expectedDeliveryDate, reference, sourceOfSupply, reverseCharge, taxInclusive, notes, **lines** | sessionCookie | purchases:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/orders.test.ts |
| GET | `/api/v1/purchase-orders/{id}` | One purchase order with per-line billed quantities | **id** | — | — | sessionCookie | purchases:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/orders.test.ts |
| PUT | `/api/v1/purchase-orders/{id}` | Edit a draft order, or an issued one without bills | **id** | — | **version**, vendorId, purchaseOrderNumber, orderDate, expectedDeliveryDate, reference, sourceOfSupply, reverseCharge, taxInclusive, notes, lines | sessionCookie | purchases:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| DELETE | `/api/v1/purchase-orders/{id}` | Delete a draft purchase order | **id** | — | — | sessionCookie | purchases:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/orders.test.ts |
| POST | `/api/v1/purchase-orders/{id}/bill` | Create a draft bill for what is left on the order | **id** | — | **billNumber**, billDate | sessionCookie | purchases:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| POST | `/api/v1/purchase-orders/{id}/close` | Close an issued order by hand (no more bills against it) | **id** | — | **version** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| POST | `/api/v1/purchase-orders/{id}/issue` | Issue a draft order to the vendor (it can then be billed) | **id** | — | **version** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| POST | `/api/v1/purchase-orders/{id}/reopen` | Reopen a closed order that has quantities left | **id** | — | **version** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| POST | `/api/v1/purchase-orders/{id}/void` | Void an issued order without bills (drafts are deleted instead) | **id** | — | **version**, **reason** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| GET | `/api/v1/vendor-credits` | Vendor credits (filter by status, vendor, bill, dates; search; paginate) | — | page, pageSize, status, vendorId, billId, from, to, search | — | sessionCookie | purchases:view | organisation (from session) | 200 | 400, 401, 403 | **none found** |
| POST | `/api/v1/vendor-credits` | Create a draft vendor credit | — | — | **vendorId**, vendorCreditNumber, vendorReference, vendorCreditDate, billId, reason, sourceOfSupply, reverseCharge, taxInclusive, notes, **lines** | sessionCookie | purchases:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | **none found** |
| GET | `/api/v1/vendor-credits/{id}` | One vendor credit with lines, applications and refunds | **id** | — | — | sessionCookie | purchases:view | organisation (from session) | 200 | 401, 403, 404 | **none found** |
| PUT | `/api/v1/vendor-credits/{id}` | Edit a draft vendor credit | **id** | — | **version**, vendorId, vendorCreditNumber, vendorReference, vendorCreditDate, billId, reason, sourceOfSupply, reverseCharge, taxInclusive, notes, lines | sessionCookie | purchases:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | **none found** |
| DELETE | `/api/v1/vendor-credits/{id}` | Delete a draft vendor credit | **id** | — | — | sessionCookie | purchases:delete | organisation (from session) | 204 | 401, 403, 404, 409 | **none found** |
| POST | `/api/v1/vendor-credits/{id}/applications` | Apply credit to open bills of the same vendor | **id** | — | appliedDate, **applications** | sessionCookie | purchases:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/credits.test.ts |
| DELETE | `/api/v1/vendor-credits/{id}/applications/{subId}` | Remove one application (the bill is due again) | **id**, **subId** | — | — | sessionCookie | purchases:edit | organisation (from session) | 200 | 401, 403, 404, 409, 422 | **none found** |
| POST | `/api/v1/vendor-credits/{id}/approve` | Approve a draft and post it to the ledger | **id** | — | **version** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | **none found** |
| POST | `/api/v1/vendor-credits/{id}/refunds` | Record money refunded by the vendor | **id** | — | refundDate, **amount**, **mode**, **depositAccountId**, reference | sessionCookie | purchases:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/credits.test.ts |
| POST | `/api/v1/vendor-credits/{id}/refunds/{subId}/void` | Void a refund (reverses its posting) | **id**, **subId** | — | **reason** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | **none found** |
| POST | `/api/v1/vendor-credits/{id}/void` | Void a vendor credit without applications or refunds (reverses its posting) | **id** | — | **reason** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | **none found** |
| GET | `/api/v1/vendor-payments` | Payments made | — | page, pageSize, vendorId, status, from, to | — | sessionCookie | purchases:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/vendor-payments` | Record a payment made to a vendor | — | — | **vendorId**, paymentDate, **amount**, **mode**, **paidThroughAccountId**, reference, notes, allocations | sessionCookie | purchases:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/vendor-payments/{id}` | One vendor payment with its allocations | **id** | — | — | sessionCookie | purchases:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/banking.test.ts<br>cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/vendor-payments/{id}/allocations` | Apply unused payment amount to bills | **id** | — | **allocations** | sessionCookie | purchases:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/vendor-payments/{id}/void` | Void a vendor payment (releases allocations, reverses posting) | **id** | — | **reason** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts<br>cross-module/procure-to-pay.test.ts |

### Reports (12)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/reports/balance-sheet` | Balance sheet | — | asOf, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts<br>cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/cash-flow` | Cash flow statement (indirect method) | — | from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts<br>cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/customer-balances` | Customer balances | — | asOf, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/general-ledger` | General ledger of one account | — | page, pageSize, **accountId**, from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403, 404 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/gst-summary` | GST summary from the books | — | from, to, format | — | sessionCookie | gst:view (format=csv: gst:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/credits.test.ts<br>cross-module/expenses.test.ts<br>cross-module/order-to-cash.test.ts<br>cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/payables-ageing` | Payables ageing (AP) | — | asOf, intervalDays, intervals, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/profit-and-loss` | Profit and loss | — | from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/purchases-by-vendor` | Purchases by vendor | — | from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/receivables-ageing` | Receivables ageing (AR) | — | asOf, intervalDays, intervals, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/credits.test.ts<br>cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/sales-by-customer` | Sales by customer | — | from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/trial-balance` | Trial balance | — | asOf, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/banking.test.ts<br>cross-module/credits.test.ts<br>cross-module/expenses.test.ts<br>cross-module/order-to-cash.test.ts<br>integration/accounting.test.ts |
| GET | `/api/v1/reports/vendor-balances` | Vendor balances | — | asOf, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts<br>integration/master-data.test.ts |

### Sales (44)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/credit-notes` | Credit notes (filter by status, customer, invoice, dates; search; paginate) | — | page, pageSize, status, customerId, invoiceId, from, to, search | — | sessionCookie | sales:view | organisation (from session) | 200 | 400, 401, 403 | **none found** |
| POST | `/api/v1/credit-notes` | Create a draft credit note | — | — | **customerId**, creditNoteNumber, creditNoteDate, invoiceId, reason, placeOfSupply, taxInclusive, notes, **lines** | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/credits.test.ts |
| GET | `/api/v1/credit-notes/{id}` | One credit note with lines, applications and refunds | **id** | — | — | sessionCookie | sales:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/credits.test.ts |
| PUT | `/api/v1/credit-notes/{id}` | Edit a draft credit note | **id** | — | **version**, customerId, creditNoteNumber, creditNoteDate, invoiceId, reason, placeOfSupply, taxInclusive, notes, lines | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | **none found** |
| DELETE | `/api/v1/credit-notes/{id}` | Delete a draft credit note | **id** | — | — | sessionCookie | sales:delete | organisation (from session) | 204 | 401, 403, 404, 409 | **none found** |
| POST | `/api/v1/credit-notes/{id}/applications` | Apply credit to open invoices of the same customer | **id** | — | appliedDate, **applications** | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/credits.test.ts |
| DELETE | `/api/v1/credit-notes/{id}/applications/{subId}` | Remove one application (the invoice is due again) | **id**, **subId** | — | — | sessionCookie | sales:edit | organisation (from session) | 200 | 401, 403, 404, 409, 422 | cross-module/credits.test.ts |
| POST | `/api/v1/credit-notes/{id}/approve` | Approve a draft and post it to the ledger | **id** | — | **version** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/credits.test.ts |
| POST | `/api/v1/credit-notes/{id}/refunds` | Refund part of the credit to the customer | **id** | — | refundDate, **amount**, **mode**, **paidFromAccountId**, reference | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/credits.test.ts |
| POST | `/api/v1/credit-notes/{id}/refunds/{subId}/void` | Void a refund (reverses its posting) | **id**, **subId** | — | **reason** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | **none found** |
| POST | `/api/v1/credit-notes/{id}/void` | Void a credit note without applications or refunds (reverses its posting) | **id** | — | **reason** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/credits.test.ts |
| GET | `/api/v1/customer-payments` | Payments received | — | page, pageSize, customerId, status, from, to | — | sessionCookie | sales:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/customer-payments` | Record a payment from a customer | — | — | **customerId**, paymentDate, **amount**, **mode**, depositAccountId, reference, notes, allocations | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts<br>cross-module/order-to-cash.test.ts |
| GET | `/api/v1/customer-payments/{id}` | One payment with its allocations | **id** | — | — | sessionCookie | sales:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/customer-payments/{id}/allocations` | Apply unused payment amount to invoices | **id** | — | **allocations** | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/customer-payments/{id}/void` | Void a payment (releases allocations, reverses posting) | **id** | — | **reason** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/banking.test.ts<br>cross-module/order-to-cash.test.ts |
| GET | `/api/v1/estimates` | Estimates (quotes): filter by status, customer, dates; search; paginate | — | page, pageSize, status, customerId, from, to, search | — | sessionCookie | sales:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/orders.test.ts |
| POST | `/api/v1/estimates` | Create a draft estimate | — | — | **customerId**, estimateNumber, estimateDate, expiryDate, reference, placeOfSupply, taxInclusive, notes, terms, **lines** | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/orders.test.ts |
| GET | `/api/v1/estimates/{id}` | One estimate with lines and the documents made from it | **id** | — | — | sessionCookie | sales:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/orders.test.ts |
| PUT | `/api/v1/estimates/{id}` | Edit a draft or sent estimate | **id** | — | **version**, customerId, estimateNumber, estimateDate, expiryDate, reference, placeOfSupply, taxInclusive, notes, terms, lines | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| DELETE | `/api/v1/estimates/{id}` | Delete an estimate that was not converted | **id** | — | — | sessionCookie | sales:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/orders.test.ts |
| POST | `/api/v1/estimates/{id}/accept` | Record that the customer accepted the estimate | **id** | — | **version** | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | cross-module/orders.test.ts |
| POST | `/api/v1/estimates/{id}/convert` | Convert an estimate into a draft invoice or sales order | **id** | — | **to**, date | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| POST | `/api/v1/estimates/{id}/decline` | Record that the customer declined the estimate | **id** | — | **version** | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | cross-module/orders.test.ts |
| POST | `/api/v1/estimates/{id}/mark-sent` | Mark a draft estimate as sent to the customer | **id** | — | **version** | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | cross-module/orders.test.ts |
| GET | `/api/v1/invoices` | Invoices (filter by status, customer, dates, overdue; search; sort; paginate) | — | page, pageSize, status, customerId, from, to, overdue, search, sort | — | sessionCookie | sales:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/invoices` | Create a draft invoice | — | — | **customerId**, invoiceNumber, invoiceDate, dueDate, paymentTermDays, orderNumber, placeOfSupply, taxInclusive, notes, terms, **lines** | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/order-to-cash.test.ts<br>cross-module/orders.test.ts<br>integration/master-data.test.ts<br>integration/outbox.test.ts |
| GET | `/api/v1/invoices/{id}` | One invoice with lines and tax breakdown | **id** | — | — | sessionCookie | sales:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/banking.test.ts<br>cross-module/credits.test.ts<br>cross-module/order-to-cash.test.ts<br>cross-module/orders.test.ts |
| PUT | `/api/v1/invoices/{id}` | Edit a draft invoice | **id** | — | **version**, customerId, invoiceNumber, invoiceDate, dueDate, paymentTermDays, orderNumber, placeOfSupply, taxInclusive, notes, terms, lines | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts |
| DELETE | `/api/v1/invoices/{id}` | Delete a draft invoice | **id** | — | — | sessionCookie | sales:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/order-to-cash.test.ts<br>cross-module/orders.test.ts |
| POST | `/api/v1/invoices/{id}/approve` | Approve a draft and post it to the ledger | **id** | — | **version** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts<br>cross-module/orders.test.ts<br>integration/outbox.test.ts |
| GET | `/api/v1/invoices/{id}/journal` | Journal entries of an invoice (drill-down) | **id** | — | — | sessionCookie | accounting:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/invoices/{id}/mark-sent` | Mark an approved invoice as sent | **id** | — | — | sessionCookie | sales:edit | organisation (from session) | 200 | 401, 403, 404, 409 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/invoices/{id}/void` | Void an unpaid invoice (reverses its posting) | **id** | — | **reason** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts<br>cross-module/orders.test.ts |
| GET | `/api/v1/sales-orders` | Sales orders: filter by status, customer, dates; search; paginate | — | page, pageSize, status, customerId, from, to, search | — | sessionCookie | sales:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/orders.test.ts |
| POST | `/api/v1/sales-orders` | Create a draft sales order | — | — | **customerId**, salesOrderNumber, orderDate, expectedShipmentDate, reference, placeOfSupply, taxInclusive, notes, terms, **lines** | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/orders.test.ts |
| GET | `/api/v1/sales-orders/{id}` | One sales order with per-line invoiced quantities | **id** | — | — | sessionCookie | sales:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/orders.test.ts |
| PUT | `/api/v1/sales-orders/{id}` | Edit a draft order, or a confirmed one without invoices | **id** | — | **version**, customerId, salesOrderNumber, orderDate, expectedShipmentDate, reference, placeOfSupply, taxInclusive, notes, terms, lines | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| DELETE | `/api/v1/sales-orders/{id}` | Delete a draft sales order | **id** | — | — | sessionCookie | sales:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/orders.test.ts |
| POST | `/api/v1/sales-orders/{id}/close` | Close a confirmed order by hand (no more invoices against it) | **id** | — | **version** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| POST | `/api/v1/sales-orders/{id}/confirm` | Confirm a draft order (it can then be invoiced) | **id** | — | **version** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| POST | `/api/v1/sales-orders/{id}/invoice` | Create a draft invoice for what is left on the order | **id** | — | invoiceDate | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| POST | `/api/v1/sales-orders/{id}/reopen` | Reopen a closed order that has quantities left | **id** | — | **version** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |
| POST | `/api/v1/sales-orders/{id}/void` | Void a confirmed order without invoices (drafts are deleted instead) | **id** | — | **version**, **reason** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/orders.test.ts |

### Security (5)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/audit-logs` | Audit history of this organisation | — | page, pageSize, entityType, entityId, action, from, to | — | sessionCookie | audit:view | organisation (from session) | 200 | 400, 401, 403, 410 | integration/access-control.test.ts<br>integration/session.test.ts<br>integration/tenant-isolation.test.ts |
| GET | `/api/v1/audit-logs/{id}` | One audit entry | **id** | — | — | sessionCookie | audit:view | organisation (from session) | 200 | 400, 401, 403, 404, 410 | integration/tenant-isolation.test.ts |
| GET | `/api/v1/me` | Current user, organisation, role and permissions | — | — | — | sessionCookie | session only | organisation (from session) | 200 | 401, 403, 410, 503 | integration/access-control.test.ts<br>integration/rate-limit.test.ts<br>integration/session.test.ts<br>integration/sso.test.ts<br>integration/suite-lifecycle.test.ts<br>integration/tenant-isolation.test.ts |
| GET | `/api/v1/sessions` | My active sessions in this organisation | — | — | — | sessionCookie | session only | organisation (from session) | 200 | 401, 403, 410 | integration/session.test.ts |
| DELETE | `/api/v1/sessions/{id}` | Sign out one of my sessions (remote sign-out) | **id** | — | — | sessionCookie | session only | organisation (from session) | 204 | 400, 401, 403, 404, 410 | integration/access-control.test.ts<br>integration/session.test.ts |

### Settings (11)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PUT | `/api/v1/settings/lock-date` | Close or reopen the books up to a date | — | — | **lockDate**, **reason** | sessionCookie | accounting:approve | organisation (from session) | 200 | 400, 401, 403, 409 | cross-module/order-to-cash.test.ts<br>integration/accounting.test.ts |
| GET | `/api/v1/settings/number-series` | Document numbering | — | — | — | sessionCookie | settings:view | organisation (from session) | 200 | 401, 403 | cross-module/order-to-cash.test.ts |
| PUT | `/api/v1/settings/number-series/{documentType}` | Change a number series | **documentType** | — | prefix, nextNumber, padding | sessionCookie | settings:edit | organisation (from session) | 200 | 400, 401, 403, 404 | integration/accounting.test.ts |
| GET | `/api/v1/settings/organisation` | Business profile and preferences | — | — | — | sessionCookie | settings:view | organisation (from session) | 200 | 401, 403 | cross-module/order-to-cash.test.ts<br>helpers/books.ts<br>integration/master-data.test.ts |
| PUT | `/api/v1/settings/organisation` | Update business profile and preferences | — | — | **version**, legalName, tradeName, gstRegistered, compositionScheme, gstin, pan, stateCode, addressLine1, addressLine2, city, postalCode, email, phone, website, fiscalYearStartMonth, dateFormat, numberLocale, timezone, pricesIncludeTax, roundOffTotals, inventoryEnabled, defaultPaymentTermId, invoiceNotes, invoiceTerms | sessionCookie | settings:edit | organisation (from session) | 200 | 400, 401, 403, 409, 422 | helpers/books.ts<br>integration/master-data.test.ts |
| GET | `/api/v1/settings/payment-terms` | Payment terms | — | — | — | sessionCookie | settings:view | organisation (from session) | 200 | 401, 403 | integration/master-data.test.ts |
| POST | `/api/v1/settings/payment-terms` | Add a payment term | — | — | **name**, **days** | sessionCookie | settings:edit | organisation (from session) | 201 | 400, 401, 403, 409 | integration/master-data.test.ts |
| PUT | `/api/v1/settings/payment-terms/{id}` | Change a payment term | **id** | — | **name**, **days** | sessionCookie | settings:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | integration/master-data.test.ts |
| DELETE | `/api/v1/settings/payment-terms/{id}` | Remove a payment term | **id** | — | — | sessionCookie | settings:edit | organisation (from session) | 204 | 401, 403, 404, 409 | integration/master-data.test.ts |
| GET | `/api/v1/settings/preferences/me` | My preferences in this organisation (theme and UI preferences) | — | — | — | sessionCookie | session only | organisation (from session) | 200 | 401 | integration/master-data.test.ts |
| PUT | `/api/v1/settings/preferences/me` | Save my preferences | — | — | **theme**, **preferences** | sessionCookie | session only | organisation (from session) | 200 | 400, 401 | integration/master-data.test.ts |

### Suite lifecycle (3)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| DELETE | `/api/public/suite/orgs/{id}/delete` | Delete all organisation data | **id** | — | — | suiteSignature | session only | organisation (signed request) | 200 | 401, 404, 410, 429 | integration/suite-lifecycle.test.ts |
| GET | `/api/public/suite/orgs/{id}/export` | Export all organisation data | **id** | — | — | suiteSignature | session only | organisation (signed request) | 200 | 401, 404, 410, 429 | integration/suite-lifecycle.test.ts |
| GET | `/api/public/suite/orgs/{id}/summary` | Organisation data summary | **id** | — | — | suiteSignature | session only | organisation (signed request) | 200 | 401, 404, 410, 429 | integration/suite-lifecycle.test.ts |

### Vendors (10)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/vendors` | Vendors (search, filter, sort, paginate) | — | page, pageSize, status, gstTreatment, search, sort | — | sessionCookie | vendors:view | organisation (from session) | 200 | 400, 401, 403 | integration/master-data.test.ts |
| POST | `/api/v1/vendors` | Create a vendor | — | — | **displayName**, salutation, firstName, lastName, companyName, email, phone, mobile, website, **gstTreatment**, gstin, pan, sourceOfSupply, paymentTermDays, openingBalance, openingBalanceDate, notes, addresses, contactPersons, bankAccounts | sessionCookie | vendors:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/attachments.test.ts<br>cross-module/banking.test.ts<br>cross-module/credits.test.ts<br>cross-module/expenses.test.ts<br>cross-module/orders.test.ts<br>cross-module/procure-to-pay.test.ts<br>integration/master-data.test.ts |
| GET | `/api/v1/vendors/{id}` | One vendor with addresses, contacts and payable | **id** | — | — | sessionCookie | vendors:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/procure-to-pay.test.ts<br>integration/master-data.test.ts |
| PUT | `/api/v1/vendors/{id}` | Update a vendor | **id** | — | **version**, displayName, salutation, firstName, lastName, companyName, email, phone, mobile, website, gstTreatment, gstin, pan, sourceOfSupply, paymentTermDays, openingBalance, openingBalanceDate, notes, addresses, contactPersons, bankAccounts | sessionCookie | vendors:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | integration/master-data.test.ts |
| DELETE | `/api/v1/vendors/{id}` | Delete a vendor that has never been used | **id** | — | — | sessionCookie | vendors:delete | organisation (from session) | 204 | 401, 403, 404, 409 | integration/master-data.test.ts |
| GET | `/api/v1/vendors/{id}/statement` | Statement of account (from the payable ledger) | **id** | **from**, **to**, page, pageSize | — | sessionCookie | vendors:view | organisation (from session) | 200 | 400, 401, 403, 404 | integration/master-data.test.ts |
| POST | `/api/v1/vendors/{id}/status` | Activate or deactivate a vendor | **id** | — | **version**, **status** | sessionCookie | vendors:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | integration/master-data.test.ts |
| GET | `/api/v1/vendors/duplicate-check` | Find vendors sharing a name, GSTIN, PAN or e-mail | — | displayName, gstin, pan, email, excludeId | — | sessionCookie | vendors:view | organisation (from session) | 200 | 400, 401, 403 | integration/master-data.test.ts |
| GET | `/api/v1/vendors/export` | Export all vendors (CSV) | — | — | — | sessionCookie | vendors:export | organisation (from session) | 200 | 401, 403 | integration/master-data.test.ts |
| POST | `/api/v1/vendors/import` | Import vendors (all-or-nothing) | — | — | **rows** | sessionCookie | vendors:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | integration/master-data.test.ts |
