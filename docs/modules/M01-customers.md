# M01 Customers

> Status: Implemented · Backend: `backend/src/modules/customers` · Frontend: `frontend/src/modules/customers` (screens shared with vendors in `frontend/src/components/party`) · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

The Customers module holds the customer master of an organisation: the people and businesses it sells to. It owns four things:

- the customer record (identity, contact details, GST treatment, GSTIN, PAN, place of supply, payment terms, credit limit, notes, status);
- the customer's billing and shipping addresses and contact persons;
- the customer's **opening balance** (receivable carried over from before CORREM BOOKS), which it posts to the ledger through the accounting engine;
- read-only views of the customer's **receivable** and **statement of account**, worked out from the Accounts Receivable ledger lines tagged with the customer.

Sales (M03), Expenses (M10) and Projects (M12) validate customers through `customerService.requireActive`. Only this module writes the customer tables ([index.ts](../../backend/src/modules/customers/index.ts)).

The frontend list, form and detail screens are generic "party" screens used by both Customers and Vendors ([PartyListPage.tsx](../../frontend/src/components/party/PartyListPage.tsx), [PartyFormPage.tsx](../../frontend/src/components/party/PartyFormPage.tsx), [PartyDetailPage.tsx](../../frontend/src/components/party/PartyDetailPage.tsx)); the customer module only supplies a configuration and API adapter ([api.ts](../../frontend/src/modules/customers/api.ts)). Vendors are documented in [M02-vendors.md](M02-vendors.md).

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Customer master | Create, view, edit a customer (business or individual) | Implemented | `backend/src/modules/customers/services/customer.service.ts`, `frontend/src/components/party/PartyFormPage.tsx`, `frontend/e2e/contacts.spec.ts` |
| Customer master | Suggested display names from company / salutation / first / last name | Implemented | `frontend/src/components/party/PartyFormPage.tsx` |
| Customer master | Display name unique per organisation (case and spacing ignored) | Implemented | `customers_name_key` in `backend/prisma/tenant/schema/customers.prisma`; `nameKey()` in `backend/src/common/utils/db-values.ts` |
| Customer master | Optimistic concurrency (`version`) on update and status change | Implemented | `assertVersionedUpdate` in `customer.service.ts`; form message on `CONCURRENT_UPDATE` in `PartyFormPage.tsx` |
| GST details | GST treatment (7 values), GSTIN (format + check character), PAN, place of supply, cross-checked | Implemented | `backend/src/modules/gst/domain/gst-treatment.ts`, `backend/src/modules/gst/validators/gst.schema.ts`, `frontend/src/components/party/party-form-model.ts`, `backend/tests/integration/master-data.test.ts` |
| GST details | PAN and place of supply filled from the GSTIN when left empty (server) and in the form (via `POST /gst/gstin-check`) | Implemented | `normalise()` in `customer.service.ts`; `useGstinCheck` in `frontend/src/components/forms/entity-selects.tsx` |
| Addresses | Billing and shipping addresses (up to 20), one default per kind | Implemented | `backend/src/common/validation/party.ts` |
| Contact persons | Up to 50 contact persons, at most one primary | Implemented | `party.ts`, `frontend/e2e/contacts.spec.ts` ("two primary contact persons are refused") |
| Terms and credit | Payment term days (0–3650 or organisation default) | Implemented | `customer.schema.ts`; `PaymentTermsField` in `PartyFormPage.tsx` |
| Terms and credit | Credit limit, enforced when an invoice is approved | Implemented | `checkCreditLimit` in `backend/src/modules/sales/services/invoice.service.ts`; warning on `PartyDetailPage.tsx` |
| Opening balance | Opening receivable posted to the ledger (Dr Accounts Receivable / Cr Opening Balance Offset); reversed and re-posted when changed | Implemented | `syncOpeningBalance` in `customer.service.ts`; `backend/tests/integration/accounting.test.ts` |
| Status | Activate / deactivate; inactive customers cannot be put on new documents | Implemented | `setStatus`, `requireActive` in `customer.service.ts` |
| Deletion | Delete only a customer nothing refers to; otherwise 409 "deactivate it instead" | Implemented | `hasActivity` in `backend/src/modules/customers/repositories/customer.repository.ts`, `backend/tests/cross-module/party-in-use.test.ts` |
| Search and list | Server-side search, status and GST-treatment filters, sort, paging; receivable per row | Implemented | `customer.repository.ts`, `PartyListPage.tsx` |
| Duplicate check | Warns about customers sharing name, GSTIN, PAN or e-mail (never blocks saving) | Implemented | `GET /customers/duplicate-check`; `PartyFormPage.tsx` |
| Import / export | CSV import, all-or-nothing, up to 1000 rows | Implemented | `import()` in `customer.service.ts`, `frontend/src/components/party/PartyImportDialog.tsx`, `frontend/e2e/contacts.spec.ts` |
| Import / export | CSV export of all customers, formula-injection safe | Implemented | `export()` in `customer.controller.ts`, `backend/src/common/utils/csv.ts` |
| Statement | Statement of account for any period from the receivable ledger, printable | Implemented | `statement()` in `customer.service.ts`, `frontend/src/components/party/PartyStatementView.tsx` |
| Transactions | Customer's invoices, payments, estimates, sales orders, credit notes and billable expenses on the detail page; "New transaction" shortcuts | Implemented | `frontend/src/components/party/PartyTransactions.tsx`, `PartyDetailPage.tsx` |
| Attachments | Files on a customer record (through Documents) | Implemented | `customer` target in `backend/src/modules/documents/services/attachment-targets.ts`; Attachments tab in `PartyDetailPage.tsx` |
| History | Audit trail of the record (created, updated with field diff, activated, deactivated, deleted, imported) | Implemented | `auditService.record` calls in `customer.service.ts`; History tab (`AuditTrail`) in `PartyDetailPage.tsx` |
| Currency | Customer currency is always INR | Implemented (INR only) | `customers_currency` CHECK in `backend/prisma/tenant/migrations/20261217074702_business_core/migration.sql` |

## 3. Screens

Routes from [routes.tsx](../../frontend/src/modules/customers/routes.tsx); the sidebar shows them under **Contacts → Customers** ([navigation.ts](../../frontend/src/app/navigation.ts)).

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/customers` | Customer list | Search (name, company, e-mail, phone, GSTIN prefix); filter by status (default Active, Inactive, All) and GST treatment; sort by name; page; open a customer; **New customer**; **Import from CSV** (create permission); **Export all as CSV** (export permission). Columns: Name (+ company), Email, Phone, GST treatment, GSTIN, Receivables, Status. Filters are kept in the URL. | `customers:view` |
| `/customers/new` | New customer form | Fill the form (section 5). Possible duplicates are shown as a warning while typing. | `customers:create` |
| `/customers/:id` | Customer detail | Tabs **Overview** (receivable, credit limit, opening balance tiles; over-limit warning; details, addresses, contact persons, remarks, created / changed dates), **Transactions**, **Statement**, **Attachments**, **History**. Actions: **Edit**, **New transaction** (invoice, estimate, sales order, payment received, credit note — only while active and only those the user may create), **Mark as inactive / active**, **Delete**. | `customers:view` (actions need edit / delete; transactions need `sales:create`) |
| `/customers/:id/edit` | Edit customer form | Same form, pre-filled. Extra non-default addresses of the customer are kept. | `customers:edit` |

## 4. Workflows

### 4.1 Create a customer

1. The user opens **New customer** and fills the primary contact, display name and the **GST and terms** tab.
2. The form checks the same GST rules as the server (section 6) and, for a well-formed GSTIN, asks `POST /api/v1/gst/gstin-check` to fill the state and PAN.
3. The form asks `GET /customers/duplicate-check` (debounced) and shows possible duplicates; saving is still allowed.
4. `POST /api/v1/customers` runs in one database transaction: validate and normalise, insert the customer, addresses and contacts, post the opening balance (if any), write the audit entry `customer.created`, and write the outbox event `customers.customer.created`.
5. The browser opens the new customer's detail page.

```mermaid
sequenceDiagram
    participant U as User
    participant FE as PartyFormPage
    participant API as POST /api/v1/customers
    participant SVC as CustomerService
    participant ACC as postingService M05
    participant DB as Tenant database
    U->>FE: Fill form and Save
    FE->>FE: Zod schema and GST rules
    FE->>API: JSON body
    API->>SVC: create
    SVC->>SVC: normalise - GST treatment, lists, opening balance date
    SVC->>DB: insert customer, addresses, contacts
    alt opening balance above zero
        SVC->>ACC: post Dr Accounts Receivable / Cr Opening Balance Offset
    end
    SVC->>DB: audit customer.created and outbox customers.customer.created
    API-->>FE: 201 success data Customer
    FE-->>U: Detail page
```

### 4.2 Edit a customer and change the opening balance

1. `PUT /customers/:id` with the `version` read. Fields omitted keep their stored values; `addresses` / `contactPersons`, when sent, replace the lists.
2. If the opening amount or date changed, the active opening-balance journal is reversed (dated on the original entry date) and a new one posted. If nothing changed, nothing is posted.
3. An audit entry `customer.updated` with the field diff and an outbox event are written only if something changed.

### 4.3 Deactivate, reactivate or delete

1. **Mark as inactive** calls `POST /customers/:id/status` with `{version, status:"inactive"}`. Inactive customers are refused by every document that calls `requireActive` (invoices, estimates, sales orders, credit notes, delivery challans, recurring invoices, expenses, projects). Payments received use `customerService.get`, so an inactive customer can still be paid (`backend/src/modules/sales/services/payment.service.ts`).
2. **Delete** calls `DELETE /customers/:id`; it succeeds only when no journal line, invoice, payment, credit note, estimate, sales order, delivery challan, recurring invoice, project or expense refers to the customer. Otherwise the answer is 409 and the UI suggests deactivating. Deleting also removes the customer's attachments (Documents hook).

```mermaid
flowchart TD
    A[Delete requested] --> B{Any journal line, document, project or expense for this customer?}
    B -- yes --> C[409 CONFLICT - deactivate it instead]
    B -- no --> D[Delete customer, addresses, contacts]
    D --> E[recordLifecycle.deleted - attachments removed, files deleted after commit]
    E --> F[Audit customer.deleted and outbox customers.customer.deleted]
```

### 4.4 Import from CSV

1. **Import from CSV** opens a dialog. The browser reads the file (at most 2 MB), requires the columns `displayName` and `gstTreatment`, checks `paymentTermDays` is a whole number, and maps each row to a create body (the export file's columns, so an export can be edited and re-imported).
2. `POST /customers/import` validates every row (schema, GST rules, duplicate display names inside the file). Any problem → 400 `VALIDATION_FAILED` with `rows.<n>` paths and **nothing** is created; the dialog shows the first five problems with their CSV row numbers.
3. If all rows are valid they are created in one transaction (timeout 120 s), each with its own audit entry and event, plus a `customer.imported` audit entry.

### 4.5 Statement of account

The Statement tab defaults to the start of the current financial year (from the organisation's `fiscalYearStartMonth`) up to today, calls `GET /customers/:id/statement?from&to`, and shows opening balance, each ledger line (date, source document with link, debit, credit, running balance) and closing balance. It can be printed from the browser.

## 5. Forms, fields and validation

Server rules from [customer.schema.ts](../../backend/src/modules/customers/validators/customer.schema.ts), [party.ts](../../backend/src/common/validation/party.ts) and [fields.ts](../../backend/src/common/validation/fields.ts). The form ([party-form-model.ts](../../frontend/src/components/party/party-form-model.ts)) mirrors them. Form tabs: **GST and terms**, **Address**, **Contact persons**, **Remarks**.

### Customer

| Field | Type | Required | Rules |
|---|---|---|---|
| `customerType` | `business` \| `individual` | No | Defaults to `business` on create |
| `displayName` | string | Yes | Trimmed, 1–200; unique per organisation ignoring case and repeated spaces |
| `salutation` | string | No | ≤ 20 (form offers a fixed list) |
| `firstName`, `lastName` | string | No | ≤ 100 |
| `companyName` | string | No | ≤ 200 |
| `email` | string | No | Valid e-mail, ≤ 254 |
| `phone`, `mobile` | string | No | `^[+0-9 ()-]{6,20}$` |
| `website` | string | No | Full URL, ≤ 300 |
| `gstTreatment` | enum | Yes | `registered_business`, `registered_composition`, `unregistered_business`, `consumer`, `overseas`, `special_economic_zone`, `deemed_export` |
| `gstin` | string | Depends | Upper-cased; 15 characters with valid state, embedded PAN and check character; required / forbidden by treatment (section 6) |
| `pan` | string | No | 5 letters, 4 digits, 1 letter (4th letter = holder type); must equal characters 3–12 of the GSTIN |
| `placeOfSupply` | 2-digit state code | No | A valid GST state code; must match the GSTIN state (except SEZ); `96` for overseas |
| `paymentTermDays` | integer | No | 0–3650; `null` = organisation default |
| `creditLimit` | money string | No | Non-negative, ≤ 2 decimals; `null` = no limit |
| `openingBalance` | money string | No | Non-negative, ≤ 2 decimals; default `0` |
| `openingBalanceDate` | `YYYY-MM-DD` | When opening balance > 0 | Ignored (stored as null) when the balance is 0 |
| `notes` | string | No | ≤ 5000 ("Remarks", internal) |
| `addresses` | array of Address | No | ≤ 20 |
| `contactPersons` | array of Contact person | No | ≤ 50 |

### Address (shared with vendors)

| Field | Type | Required | Rules |
|---|---|---|---|
| `kind` | `billing` \| `shipping` | Yes | At most one `isDefault` per kind |
| `attention` | string | No | ≤ 100 |
| `line1` | string | Yes | 1–300 (the form requires it once any other address field is filled) |
| `line2` | string | No | ≤ 300 |
| `city` | string | No | ≤ 100 |
| `stateCode` | string | No | Two digits |
| `postalCode` | string | No | `^[A-Za-z0-9 -]{3,12}$` |
| `country` | string | No | Two capital letters, default `IN` |
| `phone` | string | No | Phone rule |
| `isDefault` | boolean | No | Default false |

The form edits one billing and one shipping address (each saved as the default of its kind); other stored addresses are kept with `isDefault: false`.

### Contact person (shared with vendors)

| Field | Type | Required | Rules |
|---|---|---|---|
| `salutation` | string | No | ≤ 20 |
| `firstName` | string | Yes | 1–100 |
| `lastName`, `designation`, `department` | string | No | ≤ 100 |
| `email` | string | No | Valid e-mail |
| `phone`, `mobile` | string | No | Phone rule |
| `isPrimary` | boolean | No | At most one primary |

### Other inputs

| Input | Rules |
|---|---|
| List query | `page` (1–100000, default 1), `pageSize` (1–200, default 50), `status` (`active`/`inactive`), `gstTreatment`, `search` (≤ 100), `sort` (`displayName`, `-displayName`, `createdAt`, `-createdAt`; default `displayName`) |
| Duplicate check | `displayName` (≤ 200), `gstin` (≤ 15), `pan` (≤ 10), `email` (≤ 254), `excludeId` (uuid) — all optional; no criteria → empty list |
| Status body | `version` (≥ 1), `status` (`active`/`inactive`) |
| Statement query | `from`, `to` (`YYYY-MM-DD`, required, `from` ≤ `to`), `page` (default 1), `pageSize` (1–1000, default 500) |
| Import body | `rows`: 1–1000 create bodies |

## 6. Business rules and calculations

1. **GST consistency** ([gst-treatment.ts](../../backend/src/modules/gst/domain/gst-treatment.ts)): a GSTIN is required for `registered_business`, `registered_composition`, `special_economic_zone`, `deemed_export`, and refused for `unregistered_business`, `consumer`, `overseas`. With a GSTIN, the PAN must be the PAN inside it and the place of supply must equal the GSTIN's state code (SEZ customers are exempt from the state check). Overseas customers use state code `96`. Violations → 422 rule `gst_details_inconsistent` with a `problems` list.
2. **Defaults** (`normalise` in [customer.service.ts](../../backend/src/modules/customers/services/customer.service.ts)): place of supply defaults to the GSTIN's state (or `96` for overseas); PAN defaults to characters 3–12 of the GSTIN; `customerType` defaults to `business`.
3. **Opening balance**: an amount above zero needs a date (rule `opening_balance_date_required`). It is posted as Dr Accounts Receivable (tagged with the customer) / Cr Opening Balance Offset, source type `customer_opening_balance`, idempotency key `customer:<id>:opening:v<version>`. A change reverses the active posting and posts the new amount; an unchanged amount and date posts nothing. The database also checks `opening_balance >= 0`, 2 decimals, and that a non-zero balance has a date (`customers_opening_balance`).
4. **Receivable** = balance of Accounts Receivable ledger lines tagged with the customer, across all dates (`ledgerService.partyBalance`, as of `9999-12-31`). Negative = the customer has credit (an advance or unapplied credit).
5. **Credit limit** (applied by Sales, [invoice.service.ts](../../backend/src/modules/sales/services/invoice.service.ts)): approving an invoice is refused (422 `credit_limit_exceeded`) when current receivable + invoice total would exceed the limit. The detail page warns when the receivable is already above the limit.
6. **Lists**: at most one default address per kind and one primary contact (rule `contact_details_inconsistent`).
7. **Delete only if unused** (see 4.3); the database's foreign keys (`ON DELETE RESTRICT` from journal lines, invoices, payments …) refuse it as well.
8. **Statement**: opening balance before `from`, lines between `from` and `to`, closing balance, from the Accounts Receivable account filtered by the customer (`ledgerService.accountLedger`).
9. **CSV export**: values starting with `=`, `+`, `-`, `@`, tab or CR (other than plain numbers) are prefixed with `'` ([csv.ts](../../backend/src/common/utils/csv.ts)). Export columns: `displayName, customerType, companyName, email, phone, mobile, gstTreatment, gstin, pan, placeOfSupply, paymentTermDays, creditLimit, openingBalance, openingBalanceDate, status, billingLine1, billingCity, billingState, billingPostalCode`. Up to 50,000 customers.
10. **Import** is all-or-nothing: rows are validated first, duplicate display names inside the file are refused, then all rows are created in one transaction. The import dialog also reads `firstName`, `lastName`, `website` and `notes` columns if present; `status` in the file is ignored (imported customers are active).

## 7. Statuses and transitions

```mermaid
stateDiagram-v2
    [*] --> active: create or import
    active --> inactive: status inactive
    inactive --> active: status active
    active --> [*]: delete if never used
    inactive --> [*]: delete if never used
```

| Status | Allowed actions |
|---|---|
| `active` | Edit, deactivate, delete (if unused), use on new sales documents, expenses and projects, receive payments |
| `inactive` | Edit, activate, delete (if unused), receive payments; refused on new documents (422 `customer_inactive`); "New transaction" is hidden |

## 8. Roles and permissions

From [permissions.ts](../../backend/src/platform/permissions/permissions.ts) (resource `customers`). Suite roles map to app roles: owner / admin / administrator / superadmin → admin; accountant / finance → accountant; member / user / staff / employee → staff; viewer / readonly / guest and anything unknown → viewer.

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| List, view, duplicate check, statement | `customers:view` | ✓ | ✓ | ✓ | ✓ |
| Create, import | `customers:create` | ✓ | ✓ | ✓ | — |
| Edit, activate / deactivate | `customers:edit` | ✓ | ✓ | ✓ | — |
| Delete | `customers:delete` | ✓ | ✓ | — | — |
| Export CSV | `customers:export` | ✓ | ✓ | — | — |
| See / upload / remove attachments | `documents:view/edit/delete` **and** `customers:view/edit/delete` | ✓ / ✓ / ✓ | ✓ / ✓ / ✓ | ✓ / ✓ / — | ✓ / — / — |

A denied request returns 403 and records an `access.denied` security event. The frontend hides actions the role lacks (`frontend/e2e/contacts.spec.ts`, "roles").

## 9. API endpoints

All under `/api/v1`, session cookie auth; responses use the envelope `{ "success": true, "data": …, "meta"?: … }` (`backend/src/common/http/endpoint.ts`). Source: [customer.routes.ts](../../backend/src/modules/customers/routes/customer.routes.ts).

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/customers` | `customers:view` | Page of `CustomerSummary` with `receivable`; `meta` = `{page, pageSize, total, totalPages}` |
| GET | `/customers/duplicate-check` | `customers:view` | Up to 20 customers sharing name key, GSTIN, PAN or e-mail (case-insensitive) |
| GET | `/customers/export` | `customers:export` | `customers.csv` (`text/csv`), not enveloped |
| POST | `/customers/import` | `customers:create` | All-or-nothing import → 201 `{created}` |
| GET | `/customers/:id` | `customers:view` | Full `Customer` |
| POST | `/customers` | `customers:create` | Create → 201 `Customer` |
| PUT | `/customers/:id` | `customers:edit` | Partial update guarded by `version` |
| POST | `/customers/:id/status` | `customers:edit` | Activate / deactivate |
| DELETE | `/customers/:id` | `customers:delete` | Delete an unused customer → 204 |
| GET | `/customers/:id/statement` | `customers:view` | Statement of account |

**Create request** (`POST /customers`, strict — unknown fields are refused):

```json
{
  "customerType": "business",
  "displayName": "Acme Traders",
  "companyName": "Acme Traders Pvt Ltd",
  "email": "accounts@example.com",
  "gstTreatment": "registered_business",
  "gstin": "27AAPFU0939F1ZV",
  "placeOfSupply": "27",
  "paymentTermDays": 30,
  "creditLimit": "500000.00",
  "openingBalance": "12500.00",
  "openingBalanceDate": "2026-03-31",
  "addresses": [{ "kind": "billing", "line1": "12 MG Road", "city": "Pune", "stateCode": "27", "postalCode": "411001", "country": "IN", "isDefault": true }],
  "contactPersons": [{ "firstName": "Asha", "email": "asha@example.com", "isPrimary": true }]
}
```

**Update request** (`PUT /customers/:id`): the same fields, all optional, plus required `version`. Defaults are not applied on update (`backend/src/common/validation/update-body.ts`).

**Customer response** (`data`): `id, customerType, displayName, companyName, email, phone, gstTreatment, gstin, placeOfSupply, status, receivable, version` (the summary fields) plus `salutation, firstName, lastName, mobile, website, pan, paymentTermDays, creditLimit, openingBalance, openingBalanceDate, currency, notes, addresses[] (with id), contactPersons[] (with id), createdAt, updatedAt`. Money values are decimal strings.

**Statement response**: `customer {id, displayName, gstin}, from, to, openingBalance, closingBalance, total, transactions[] {date, type, documentId, documentNumber, description, debit, credit, balance, journalEntryId}`.

## 10. Data model

Schema: [customers.prisma](../../backend/prisma/tenant/schema/customers.prisma); CHECKs in [20261217074702_business_core/migration.sql](../../backend/prisma/tenant/migrations/20261217074702_business_core/migration.sql). Every table carries `organisation_id` and lives in the organisation's own database.

| Table | Key columns | Constraints |
|---|---|---|
| `customers` | `id` uuid v7, `customer_type`, `display_name`, `name_key`, GST fields, `payment_term_days`, `credit_limit` NUMERIC(20,4), `opening_balance` NUMERIC(20,4), `opening_balance_date`, `currency` CHAR(3), `status` (`active`/`inactive`), `version` | Unique `(organisation_id, name_key)`; CHECKs `customers_name_key`, `customers_gstin`, `customers_pan`, `customers_place_of_supply`, `customers_terms` (0–3650), `customers_credit_limit` (≥ 0), `customers_opening_balance`, `customers_currency` (= INR); indexes on status, gstin, email |
| `customer_addresses` | `customer_id`, `kind`, `line1`, `state_code`, `country`, `is_default` | `ON DELETE CASCADE` from customer; CHECK `customer_addresses_state` |
| `customer_contact_persons` | `customer_id`, `first_name`, `is_primary` | `ON DELETE CASCADE` from customer |

Referenced by (all `ON DELETE RESTRICT`): `journal_lines.customer_id`, `invoices`, `estimates`, `sales_orders`, `customer_payments`, `credit_notes`, `expenses`, `delivery_challans`, `recurring_invoices`, `projects`. A journal line carries a customer or a vendor, never both (`journal_lines_one_party`).

```mermaid
erDiagram
    CUSTOMERS ||--o{ CUSTOMER_ADDRESSES : has
    CUSTOMERS ||--o{ CUSTOMER_CONTACT_PERSONS : has
    CUSTOMERS ||--o{ JOURNAL_LINES : tagged_on
    CUSTOMERS ||--o{ INVOICES : billed
    CUSTOMERS ||--o{ CUSTOMER_PAYMENTS : pays
    CUSTOMERS ||--o{ CREDIT_NOTES : credited
    CUSTOMERS ||--o{ ESTIMATES : quoted
    CUSTOMERS ||--o{ SALES_ORDERS : orders
    CUSTOMERS ||--o{ DELIVERY_CHALLANS : receives
    CUSTOMERS ||--o{ RECURRING_INVOICES : profiles
    CUSTOMERS ||--o{ PROJECTS : owns
    CUSTOMERS ||--o{ EXPENSES : rebilled
    CUSTOMERS {
        uuid id PK
        int organisation_id
        string display_name
        string name_key
        string gst_treatment
        string gstin
        char place_of_supply
        decimal credit_limit
        decimal opening_balance
        string status
        int version
    }
```

## 11. Dependencies on other modules

| Direction | Module | What |
|---|---|---|
| Calls | Accounting (M05) `accountService`, `ledgerService`, `postingService` | Opening-balance posting / reversal; receivable and statement from the ledger |
| Calls | GST (M08) | `GstinSchema`, `PanSchema`, `PlaceOfSupplySchema`, `gstTreatmentProblems`, `defaultStateCode`; form uses `POST /gst/gstin-check` and the GST state list |
| Calls | Security (M14) `auditService` | Audit entries |
| Calls | Shared `recordLifecycle` | On delete, Documents removes the customer's attachments |
| Called by | Sales (M03) | `requireActive` on invoices, estimates, sales orders, credit notes, delivery challans, recurring invoices; `get` on payments; credit-limit check |
| Called by | Expenses (M10), Projects (M12) | `requireActive` |
| Called by | Reports (M09) | Customer balances, AR ageing, sales by customer (read the ledger / documents) |
| Settings (M16) | Payment terms list for the form's term picker; financial year start for the statement's default period |

Events written to the outbox (`backend/src/modules/customers/events/customer.events.ts`): `customers.customer.created`, `customers.customer.updated` (also on status change), `customers.customer.deleted`, payload `{customerId, displayName, version}`.

## 12. Notifications, jobs and integrations

- Outbox events are written in the same transaction and delivered by the worker's `outbox.dispatch` job to the in-process event bus. No handler subscribes to the customer events at this commit (no `subscribe(` call outside `event-bus.ts`).
- No e-mail is sent to customers (no statement or reminder e-mails). No customer portal. No external lookup: GSTIN checks are structural and offline; nothing is verified with the GST Network.
- No scheduled job belongs to this module.

## 13. Errors and edge cases

| Situation | HTTP | Code / rule | Message |
|---|---|---|---|
| Body fails the schema, unknown field | 400 | `VALIDATION_FAILED` | Field-level details |
| Import with any bad row | 400 | `VALIDATION_FAILED` | Details per `rows.<n>` (`invalid_row`, `duplicate`) |
| Statement with `from` after `to` | 400 | `BAD_REQUEST` | `"from" must not be after "to".` |
| Not signed in / no permission | 401 / 403 | `UNAUTHENTICATED` / `FORBIDDEN` | |
| Unknown id or another organisation's id | 404 | `RESOURCE_NOT_FOUND` | `Customer not found.` |
| Display name already used | 409 | `DUPLICATE_RECORD` | `A customer with this display name already exists.` (field `displayName`) |
| Stale `version` | 409 | `CONCURRENT_UPDATE` | `Customer was changed by someone else. Reload it and try again.` |
| Delete a used customer | 409 | `CONFLICT` | `This customer has transactions or an opening balance; deactivate it instead.` |
| GST fields inconsistent | 422 | `BUSINESS_RULE_VIOLATION` / `gst_details_inconsistent` | Joined problem messages |
| Two defaults / two primaries | 422 | `contact_details_inconsistent` | |
| Opening balance without date | 422 | `opening_balance_date_required` | |
| Opening balance dated on or before the lock date (create, or a change that must reverse an older posting) | 422 | `period_locked` | `The books are locked up to …` |
| Inactive / unknown customer on a document | 422 | `customer_inactive` / `customer_unknown` | Raised by the calling module |

## 14. Search, filters, exports and reports

- List search matches display name, company name and e-mail (contains, case-insensitive), GSTIN (starts with, upper-cased) and phone (contains). Filters: status, GST treatment. Sort: display name or created date, ascending or descending.
- Export: `GET /customers/export` (CSV, all customers). Import: CSV through the dialog.
- Statement of account per customer (printable). Related reports in [M09-reports.md](M09-reports.md): customer balances, AR ageing, sales by customer.
- Global search (command palette) also searches customers through the list endpoint.

## 15. Tests

- Backend integration: `backend/tests/integration/master-data.test.ts` ("customers (M01)": GST validation, list / search / duplicates / deactivate / delete, import all-or-nothing and safe CSV export); `backend/tests/integration/accounting.test.ts` (opening balance and statement).
- Backend cross-module: `backend/tests/cross-module/party-in-use.test.ts` (delete refused for a customer with only a project, delivery challan, recurring invoice or estimate), `order-to-cash.test.ts` (credit limit, receivable), `attachments.test.ts` (deleting an unused customer removes its files).
- Backend unit: `backend/tests/unit/gst.test.ts` (GSTIN and PAN identifiers).
- Frontend unit: `frontend/src/components/party/__tests__/party-form-model.test.ts`.
- Frontend e2e: `frontend/e2e/contacts.spec.ts` (full form round trip, delete rules, primary contacts, PAN and GST rules, CSV import / export, viewer and staff roles).

## 16. Known limitations and gaps

- Only INR: the `currency` column is fixed by a CHECK; no foreign-currency customers.
- Named payment terms are not stored on the customer, only a number of days; the form shows the term whose days match (`frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-41).
- The form edits one billing and one shipping address; additional stored addresses (possible through the API) are kept but cannot be edited on screen.
- No statement e-mail or PDF generation; the statement is printed from the browser.
- No customer merge; duplicates are only warned about.
- Customer-level notes (`notes`) are internal only and are not printed on documents.
