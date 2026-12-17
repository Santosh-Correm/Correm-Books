# Complete API Route Register

> **Generated** by `npm run docs:routes` from `docs/api/openapi.json`, which is itself generated from the
> route definitions (`npm run openapi:generate`). Do not edit by hand.

- Routes: **103**; referenced by at least one automated test: **103**.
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
| GET | `/api/v1/accounts` | Chart of accounts with current balances | — | type, subtype, active, search | — | sessionCookie | accounting:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts<br>helpers/books.ts |
| POST | `/api/v1/accounts` | Add an account | — | — | **name**, code, **subtype**, parentId, description | sessionCookie | accounting:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | integration/master-data.test.ts |
| GET | `/api/v1/accounts/{id}` | One account | **id** | — | — | sessionCookie | accounting:view | organisation (from session) | 200 | 401, 403, 404 | integration/master-data.test.ts |
| PUT | `/api/v1/accounts/{id}` | Change an account | **id** | — | **version**, name, code, subtype, parentId, description, isActive | sessionCookie | accounting:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | integration/master-data.test.ts |
| DELETE | `/api/v1/accounts/{id}` | Delete an unused account | **id** | — | — | sessionCookie | accounting:delete | organisation (from session) | 204 | 401, 403, 404, 409, 422 | integration/master-data.test.ts |
| GET | `/api/v1/journals` | Journal entries (all sources) | — | page, pageSize, sourceType, sourceId, sourceModule, accountId, from, to | — | sessionCookie | accounting:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts<br>integration/accounting.test.ts |
| POST | `/api/v1/journals` | Post a manual journal | — | — | **date**, reference, notes, **lines** | sessionCookie | accounting:create | organisation (from session) | 201 | 400, 401, 403, 422 | integration/accounting.test.ts<br>integration/outbox.test.ts |
| GET | `/api/v1/journals/{id}` | One journal entry with its lines | **id** | — | — | sessionCookie | accounting:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/order-to-cash.test.ts<br>cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/journals/{id}/reverse` | Reverse a manual journal | **id** | — | **date**, **reason** | sessionCookie | accounting:approve | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | integration/accounting.test.ts |

### Authentication (3)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST | `/api/auth/logout` | Sign out | — | — | — | sessionCookie | session only | — | 200 | 403, 429 | integration/access-control.test.ts<br>integration/session.test.ts |
| GET | `/api/auth/sso/callback` | Complete sign-in from Correm Suite | — | token, state | — | public | — | — | 302 | 429 | integration/sso.test.ts |
| GET | `/api/auth/sso/start` | Start sign-in through Correm Suite | — | returnTo | — | public | — | — | 302 | 429, 503 | integration/sso.test.ts |

### Customers (10)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/customers` | Customers (search, filter, sort, paginate) | — | page, pageSize, status, gstTreatment, search, sort | — | sessionCookie | customers:view | organisation (from session) | 200 | 400, 401, 403 | integration/master-data.test.ts |
| POST | `/api/v1/customers` | Create a customer | — | — | customerType, **displayName**, salutation, firstName, lastName, companyName, email, phone, mobile, website, **gstTreatment**, gstin, pan, placeOfSupply, paymentTermDays, creditLimit, openingBalance, openingBalanceDate, notes, addresses, contactPersons | sessionCookie | customers:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/order-to-cash.test.ts<br>integration/accounting.test.ts<br>integration/master-data.test.ts<br>integration/outbox.test.ts |
| GET | `/api/v1/customers/{id}` | One customer with addresses, contacts and receivable | **id** | — | — | sessionCookie | customers:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/order-to-cash.test.ts<br>integration/master-data.test.ts |
| PUT | `/api/v1/customers/{id}` | Update a customer | **id** | — | **version**, customerType, displayName, salutation, firstName, lastName, companyName, email, phone, mobile, website, gstTreatment, gstin, pan, placeOfSupply, paymentTermDays, creditLimit, openingBalance, openingBalanceDate, notes, addresses, contactPersons | sessionCookie | customers:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | integration/accounting.test.ts<br>integration/outbox.test.ts |
| DELETE | `/api/v1/customers/{id}` | Delete a customer that has never been used | **id** | — | — | sessionCookie | customers:delete | organisation (from session) | 204 | 401, 403, 404, 409 | integration/accounting.test.ts<br>integration/master-data.test.ts |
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

### GST (5)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST | `/api/v1/gst/gstin-check` | Check a GSTIN offline (format, state, PAN, check character) | — | — | **gstin** | sessionCookie | session only | organisation (from session) | 200 | 400, 401 | integration/master-data.test.ts |
| GET | `/api/v1/gst/states` | GST state codes (place of supply) | — | — | — | sessionCookie | session only | organisation (from session) | 200 | 401 | integration/master-data.test.ts |
| GET | `/api/v1/tax-rates` | Tax rates | — | active | — | sessionCookie | gst:view | organisation (from session) | 200 | 400, 401, 403 | helpers/books.ts |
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

### Purchases (12)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/bills` | Bills (filter by status, vendor, dates, overdue; search; sort; paginate) | — | page, pageSize, status, vendorId, from, to, overdue, search, sort | — | sessionCookie | purchases:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/bills` | Enter a vendor bill (draft) | — | — | **vendorId**, **billNumber**, billDate, dueDate, paymentTermDays, orderNumber, sourceOfSupply, reverseCharge, taxInclusive, notes, **lines** | sessionCookie | purchases:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/bills/{id}` | One bill with lines and tax breakdown | **id** | — | — | sessionCookie | purchases:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/procure-to-pay.test.ts |
| PUT | `/api/v1/bills/{id}` | Edit a draft bill | **id** | — | **version**, vendorId, billNumber, billDate, dueDate, paymentTermDays, orderNumber, sourceOfSupply, reverseCharge, taxInclusive, notes, lines | sessionCookie | purchases:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/procure-to-pay.test.ts |
| DELETE | `/api/v1/bills/{id}` | Delete a draft bill | **id** | — | — | sessionCookie | purchases:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/bills/{id}/approve` | Approve a draft bill and post it to the ledger | **id** | — | **version** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/bills/{id}/void` | Void an unpaid bill (reverses its posting) | **id** | — | **reason** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/vendor-payments` | Payments made | — | page, pageSize, vendorId, status, from, to | — | sessionCookie | purchases:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/vendor-payments` | Record a payment made to a vendor | — | — | **vendorId**, paymentDate, **amount**, **mode**, **paidThroughAccountId**, reference, notes, allocations | sessionCookie | purchases:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/vendor-payments/{id}` | One vendor payment with its allocations | **id** | — | — | sessionCookie | purchases:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/vendor-payments/{id}/allocations` | Apply unused payment amount to bills | **id** | — | **allocations** | sessionCookie | purchases:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/procure-to-pay.test.ts |
| POST | `/api/v1/vendor-payments/{id}/void` | Void a vendor payment (releases allocations, reverses posting) | **id** | — | **reason** | sessionCookie | purchases:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/procure-to-pay.test.ts |

### Reports (12)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/reports/balance-sheet` | Balance sheet | — | asOf, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts<br>cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/cash-flow` | Cash flow statement (indirect method) | — | from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts<br>cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/customer-balances` | Customer balances | — | asOf, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/general-ledger` | General ledger of one account | — | page, pageSize, **accountId**, from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403, 404 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/gst-summary` | GST summary from the books | — | from, to, format | — | sessionCookie | gst:view (format=csv: gst:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts<br>cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/payables-ageing` | Payables ageing (AP) | — | asOf, intervalDays, intervals, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/profit-and-loss` | Profit and loss | — | from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/purchases-by-vendor` | Purchases by vendor | — | from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts |
| GET | `/api/v1/reports/receivables-ageing` | Receivables ageing (AR) | — | asOf, intervalDays, intervals, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/sales-by-customer` | Sales by customer | — | from, to, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/reports/trial-balance` | Trial balance | — | asOf, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts<br>integration/accounting.test.ts |
| GET | `/api/v1/reports/vendor-balances` | Vendor balances | — | asOf, format | — | sessionCookie | reports:view (format=csv: reports:export) | organisation (from session) | 200 | 400, 401, 403 | cross-module/procure-to-pay.test.ts<br>integration/master-data.test.ts |

### Sales (14)

| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/api/v1/customer-payments` | Payments received | — | page, pageSize, customerId, status, from, to | — | sessionCookie | sales:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/customer-payments` | Record a payment from a customer | — | — | **customerId**, paymentDate, **amount**, **mode**, depositAccountId, reference, notes, allocations | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/customer-payments/{id}` | One payment with its allocations | **id** | — | — | sessionCookie | sales:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/customer-payments/{id}/allocations` | Apply unused payment amount to invoices | **id** | — | **allocations** | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/customer-payments/{id}/void` | Void a payment (releases allocations, reverses posting) | **id** | — | **reason** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts |
| GET | `/api/v1/invoices` | Invoices (filter by status, customer, dates, overdue; search; sort; paginate) | — | page, pageSize, status, customerId, from, to, overdue, search, sort | — | sessionCookie | sales:view | organisation (from session) | 200 | 400, 401, 403 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/invoices` | Create a draft invoice | — | — | **customerId**, invoiceNumber, invoiceDate, dueDate, paymentTermDays, orderNumber, placeOfSupply, taxInclusive, notes, terms, **lines** | sessionCookie | sales:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/order-to-cash.test.ts<br>integration/master-data.test.ts<br>integration/outbox.test.ts |
| GET | `/api/v1/invoices/{id}` | One invoice with lines and tax breakdown | **id** | — | — | sessionCookie | sales:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/order-to-cash.test.ts |
| PUT | `/api/v1/invoices/{id}` | Edit a draft invoice | **id** | — | **version**, customerId, invoiceNumber, invoiceDate, dueDate, paymentTermDays, orderNumber, placeOfSupply, taxInclusive, notes, terms, lines | sessionCookie | sales:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts |
| DELETE | `/api/v1/invoices/{id}` | Delete a draft invoice | **id** | — | — | sessionCookie | sales:delete | organisation (from session) | 204 | 401, 403, 404, 409 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/invoices/{id}/approve` | Approve a draft and post it to the ledger | **id** | — | **version** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts<br>integration/outbox.test.ts |
| GET | `/api/v1/invoices/{id}/journal` | Journal entries of an invoice (drill-down) | **id** | — | — | sessionCookie | accounting:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/invoices/{id}/mark-sent` | Mark an approved invoice as sent | **id** | — | — | sessionCookie | sales:edit | organisation (from session) | 200 | 401, 403, 404, 409 | cross-module/order-to-cash.test.ts |
| POST | `/api/v1/invoices/{id}/void` | Void an unpaid invoice (reverses its posting) | **id** | — | **reason** | sessionCookie | sales:approve | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | cross-module/order-to-cash.test.ts |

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
| POST | `/api/v1/vendors` | Create a vendor | — | — | **displayName**, salutation, firstName, lastName, companyName, email, phone, mobile, website, **gstTreatment**, gstin, pan, sourceOfSupply, paymentTermDays, openingBalance, openingBalanceDate, notes, addresses, contactPersons, bankAccounts | sessionCookie | vendors:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | cross-module/procure-to-pay.test.ts<br>integration/master-data.test.ts |
| GET | `/api/v1/vendors/{id}` | One vendor with addresses, contacts and payable | **id** | — | — | sessionCookie | vendors:view | organisation (from session) | 200 | 401, 403, 404 | cross-module/procure-to-pay.test.ts<br>integration/master-data.test.ts |
| PUT | `/api/v1/vendors/{id}` | Update a vendor | **id** | — | **version**, displayName, salutation, firstName, lastName, companyName, email, phone, mobile, website, gstTreatment, gstin, pan, sourceOfSupply, paymentTermDays, openingBalance, openingBalanceDate, notes, addresses, contactPersons, bankAccounts | sessionCookie | vendors:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409, 422 | integration/master-data.test.ts |
| DELETE | `/api/v1/vendors/{id}` | Delete a vendor that has never been used | **id** | — | — | sessionCookie | vendors:delete | organisation (from session) | 204 | 401, 403, 404, 409 | integration/master-data.test.ts |
| GET | `/api/v1/vendors/{id}/statement` | Statement of account (from the payable ledger) | **id** | **from**, **to**, page, pageSize | — | sessionCookie | vendors:view | organisation (from session) | 200 | 400, 401, 403, 404 | integration/master-data.test.ts |
| POST | `/api/v1/vendors/{id}/status` | Activate or deactivate a vendor | **id** | — | **version**, **status** | sessionCookie | vendors:edit | organisation (from session) | 200 | 400, 401, 403, 404, 409 | integration/master-data.test.ts |
| GET | `/api/v1/vendors/duplicate-check` | Find vendors sharing a name, GSTIN, PAN or e-mail | — | displayName, gstin, pan, email, excludeId | — | sessionCookie | vendors:view | organisation (from session) | 200 | 400, 401, 403 | integration/master-data.test.ts |
| GET | `/api/v1/vendors/export` | Export all vendors (CSV) | — | — | — | sessionCookie | vendors:export | organisation (from session) | 200 | 401, 403 | integration/master-data.test.ts |
| POST | `/api/v1/vendors/import` | Import vendors (all-or-nothing) | — | — | **rows** | sessionCookie | vendors:create | organisation (from session) | 201 | 400, 401, 403, 409, 422 | integration/master-data.test.ts |
