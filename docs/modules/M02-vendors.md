# M02 Vendors

> Status: Implemented · Backend: `backend/src/modules/vendors` · Frontend: `frontend/src/modules/vendors` (screens shared with customers in `frontend/src/components/party`) · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

The Vendors module holds the supplier master: the businesses and people an organisation buys from. It owns:

- the vendor record (identity, contact details, GST treatment, GSTIN, PAN, **source of supply**, payment terms, notes, status);
- billing / shipping addresses and contact persons (the same shapes as customers);
- **vendor bank accounts**, whose account numbers are stored encrypted (AES-256-GCM) and only ever returned masked;
- the vendor's **opening balance** (payable carried over from before CORREM BOOKS), posted to the ledger;
- read-only views of the **payable** and the **statement of account** from the Accounts Payable ledger.

Purchases (M04) and Expenses (M10) validate vendors through `vendorService.requireActive`; only this module writes the vendor tables ([index.ts](../../backend/src/modules/vendors/index.ts)). The module is the twin of [M01-customers.md](M01-customers.md): the frontend uses the same party screens with a vendor configuration ([api.ts](../../frontend/src/modules/vendors/api.ts)). This document repeats only what differs or is needed to read it alone.

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Vendor master | Create, view, edit a vendor | Implemented | `backend/src/modules/vendors/services/vendor.service.ts`, `frontend/src/components/party/PartyFormPage.tsx`, `frontend/e2e/contacts.spec.ts` |
| Vendor master | Display name unique per organisation (case and spacing ignored) | Implemented | `vendors_name_key` in `backend/prisma/tenant/schema/vendors.prisma` |
| Vendor master | Optimistic concurrency (`version`) | Implemented | `assertVersionedUpdate` in `vendor.service.ts` |
| GST details | GST treatment, GSTIN, PAN, source of supply, cross-checked; PAN and state filled from the GSTIN | Implemented | `backend/src/modules/gst/domain/gst-treatment.ts`, `normalise()` in `vendor.service.ts` |
| Addresses / contacts | Billing and shipping addresses (≤ 20), contact persons (≤ 50), one default per kind, one primary | Implemented | `backend/src/common/validation/party.ts` |
| Bank details | Up to 10 bank accounts per vendor (holder, bank, IFSC, account number, primary) | Implemented | `BankAccountBody` in `backend/src/modules/vendors/validators/vendor.schema.ts` |
| Bank details | Account number encrypted with AES-256-GCM; only the last four digits kept in clear; returned as `XXXXXX1234` | Implemented | `storeBanks` in `vendor.service.ts`, `backend/src/common/security/crypto.ts`, `toVendorDto` in `backend/src/modules/vendors/dto/vendor.dto.ts`, `backend/tests/integration/master-data.test.ts` |
| Bank details | Keep a stored number on edit (`keepAccountNumberOf`) | Implemented | `storeBanks` in `vendor.service.ts`; `formToBody` in `frontend/src/components/party/party-form-model.ts` |
| Bank details | Paying a vendor through a bank (payouts, NEFT/RTGS files) | Not applicable — no payout integration exists; bank details are reference data only | No provider code in the repository |
| Opening balance | Opening payable posted (Dr Opening Balance Offset / Cr Accounts Payable); reversed and re-posted on change | Implemented | `syncOpeningBalance` in `vendor.service.ts`; import test in `master-data.test.ts` |
| Status | Activate / deactivate; inactive vendors refused on new documents | Implemented | `setStatus`, `requireActive` in `vendor.service.ts` |
| Deletion | Delete only an unused vendor; otherwise 409 | Implemented | `hasActivity` in `backend/src/modules/vendors/repositories/vendor.repository.ts`, `backend/tests/cross-module/party-in-use.test.ts` |
| Search and list | Search, status and GST-treatment filters, sort, paging; payable per row | Implemented | `vendor.repository.ts`, `frontend/src/components/party/PartyListPage.tsx` |
| Duplicate check | Name, GSTIN, PAN or e-mail | Implemented | `GET /vendors/duplicate-check` |
| Import / export | CSV import (all-or-nothing, ≤ 1000 rows); CSV export (no bank numbers, formula-safe) | Implemented | `vendor.service.ts`, `vendor.controller.ts`, `frontend/src/components/party/PartyImportDialog.tsx` |
| Statement | Statement of account from the payable ledger | Implemented | `statement()` in `vendor.service.ts`, `frontend/src/components/party/PartyStatementView.tsx` |
| Transactions | Bills, payments made, purchase orders, vendor credits, expenses on the detail page; "New transaction" shortcuts | Implemented | `frontend/src/components/party/PartyTransactions.tsx` |
| Attachments | Files on a vendor record | Implemented | `vendor` target in `backend/src/modules/documents/services/attachment-targets.ts` |
| History | Audit trail of the record | Implemented | `auditService.record` calls in `vendor.service.ts`; History tab in `PartyDetailPage.tsx` |

## 3. Screens

Routes from [routes.tsx](../../frontend/src/modules/vendors/routes.tsx); sidebar **Contacts → Vendors**.

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/vendors` | Vendor list | Search, status filter (default Active), GST-treatment filter, sort, page; **New vendor**; **Import from CSV**; **Export all as CSV**. Columns: Name, Email, Phone, GST treatment, GSTIN, Payables, Status. | `vendors:view` (import: create; export: export) |
| `/vendors/new` | New vendor form | Tabs **GST and terms**, **Address**, **Contact persons**, **Bank details**, **Remarks**. No customer type and no credit limit. | `vendors:create` |
| `/vendors/:id` | Vendor detail | **Overview** (payable and opening-balance tiles, details, addresses, contact persons, **Bank accounts** with masked number and IFSC), **Transactions**, **Statement**, **Attachments**, **History**. Actions: **Edit**, **New transaction** (bill, purchase order, payment made, vendor credit, expense — while active), **Mark as inactive / active**, **Delete**. | `vendors:view` |
| `/vendors/:id/edit` | Edit vendor form | Saved bank accounts show "Saved: XXXXXX1234"; leaving the number empty keeps it. | `vendors:edit` |

## 4. Workflows

### 4.1 Create a vendor with bank details

1. The user fills the form; on **Bank details** adds accounts (the first added is primary by default; at most 10).
2. `POST /api/v1/vendors` runs in one transaction: normalise and validate, encrypt each new account number (associated data `vendor_bank_account`), keep its last four digits, insert vendor, addresses, contacts and bank accounts, post the opening balance, write audit `vendor.created` and outbox `vendors.vendor.created`.

### 4.2 Edit bank details without re-entering numbers

```mermaid
sequenceDiagram
    participant U as User
    participant FE as PartyFormPage
    participant API as PUT vendors by id
    participant SVC as VendorService
    participant ENC as FieldEncryptor
    participant DB as Tenant database
    U->>FE: Edit vendor, leave saved account number empty
    FE->>API: bankAccounts with keepAccountNumberOf id, new ones with accountNumber
    API->>SVC: update with version
    loop each bank account in body
        alt accountNumber given
            SVC->>ENC: encrypt with active key
        else keepAccountNumberOf given
            SVC->>SVC: copy stored ciphertext and last four
        end
    end
    SVC->>DB: delete old bank rows, insert new list
    SVC->>DB: audit vendor.updated with bankAccountsReplaced true
    API-->>FE: Vendor with accountNumberMasked
```

1. The edit form always sends the full `bankAccounts` list (`frontend/src/modules/vendors/api.ts` sends `[]` when there are none, which removes all accounts).
2. Each entry has either `accountNumber` (a new number, encrypted) or `keepAccountNumberOf` (the id of an existing account of this vendor, whose stored ciphertext is copied). Exactly one of the two is required.
3. The stored list is replaced (deleted and re-inserted), so bank account ids change on every save that sends `bankAccounts`.

### 4.3 Deactivate, reactivate, delete, import, statement

As for customers ([M01-customers.md](M01-customers.md) §4.3–4.5), with these differences:

- Delete is refused while any journal line, bill, vendor payment, vendor credit, purchase order, purchase return, recurring bill or expense refers to the vendor.
- Inactive vendors are refused on bills, purchase orders, purchase returns, recurring bills, vendor credits and expenses (`requireActive`); vendor payments use `vendorService.get`, so an inactive vendor can still be paid (`backend/src/modules/purchases/services/vendor-payment.service.ts`).
- The statement reads the Accounts Payable account filtered by the vendor.
- Import rows cannot carry bank accounts from the CSV dialog (it sends none).

```mermaid
flowchart LR
    A[Vendor created] --> B[Bills and purchase orders]
    B --> C[Payments made and vendor credits]
    C --> D[Payable from AP ledger]
    D --> E[Statement and vendor balances report]
```

## 5. Forms, fields and validation

From [vendor.schema.ts](../../backend/src/modules/vendors/validators/vendor.schema.ts). Address and contact-person fields are identical to customers ([M01-customers.md](M01-customers.md) §5).

### Vendor

| Field | Type | Required | Rules |
|---|---|---|---|
| `displayName` | string | Yes | Trimmed, 1–200; unique per organisation (name key) |
| `salutation` | string | No | ≤ 20 |
| `firstName`, `lastName` | string | No | ≤ 100 |
| `companyName` | string | No | ≤ 200 |
| `email` | string | No | Valid e-mail ≤ 254 |
| `phone`, `mobile` | string | No | `^[+0-9 ()-]{6,20}$` |
| `website` | string | No | URL ≤ 300 |
| `gstTreatment` | enum | Yes | Same 7 values as customers |
| `gstin` | string | Depends | As for customers |
| `pan` | string | No | As for customers |
| `sourceOfSupply` | 2-digit state code | No | Vendor's GST state; must match the GSTIN (except SEZ); `96` for overseas |
| `paymentTermDays` | integer | No | 0–3650; null = organisation default |
| `openingBalance` | money string | No | ≥ 0, ≤ 2 decimals |
| `openingBalanceDate` | `YYYY-MM-DD` | When opening balance > 0 | |
| `notes` | string | No | ≤ 5000 |
| `addresses` | Address[] | No | ≤ 20 |
| `contactPersons` | Contact person[] | No | ≤ 50 |
| `bankAccounts` | Bank account[] | No | ≤ 10; at most one primary |

### Bank account

| Field | Type | Required | Rules |
|---|---|---|---|
| `accountHolderName` | string | Yes | 1–200 |
| `bankName` | string | Yes | 1–200 |
| `ifsc` | string | Yes | Upper-cased, `^[A-Z]{4}0[A-Z0-9]{6}$` |
| `accountNumber` | string | One of these two | `^[0-9]{6,20}$` |
| `keepAccountNumberOf` | uuid | One of these two | Id of an existing bank account of this vendor |
| `isPrimary` | boolean | No | Default false |

Queries (list, duplicate check, status, statement, import) are the same as customers.

## 6. Business rules and calculations

1. **GST consistency** is the same as customers, with `sourceOfSupply` in place of place of supply ([gst-treatment.ts](../../backend/src/modules/gst/domain/gst-treatment.ts)).
2. **Whether a supplier may charge GST** (used by Purchases and Expenses, not stored here): only `registered_business`, `special_economic_zone` and `deemed_export` vendors may charge GST on their invoice; composition, unregistered, consumer and overseas vendors may not (`supplierMayChargeGst`; reverse charge is handled in [M04-purchases.md](M04-purchases.md)).
3. **Opening balance**: Dr Opening Balance Offset / Cr Accounts Payable (tagged with the vendor), source type `vendor_opening_balance`, idempotency key `vendor:<id>:opening:v<version>`; change → reverse and re-post; date required when above zero.
4. **Payable** = balance of Accounts Payable lines tagged with the vendor, all dates. Negative = the vendor owes us (advance or unapplied credit).
5. **Bank account encryption** ([crypto.ts](../../backend/src/common/security/crypto.ts)): AES-256-GCM with a 12-byte random IV; the key is derived with HKDF-SHA256 from `DATA_ENCRYPTION_KEY` (format `<id>:<base64 of 32 bytes>`); the envelope is `enc:v1:<keyId>:<iv>:<tag>:<ciphertext>`; older keys in `DATA_ENCRYPTION_PREVIOUS_KEYS` can still decrypt. The associated data is the constant `vendor_bank_account`. Only `account_number_last4` is stored in clear (DB CHECK: 4 digits). `DATA_ENCRYPTION_KEY` is required at start-up (`backend/src/config/env.ts`).
6. **Masking**: every API response returns `accountNumberMasked = "XXXXXX" + last4`; the CSV export has no bank columns.
7. **Delete only if unused**; foreign keys from journal lines, bills and vendor payments are `ON DELETE RESTRICT`. Addresses, contacts and bank accounts cascade.
8. **CSV export** columns: `displayName, companyName, email, phone, mobile, gstTreatment, gstin, pan, sourceOfSupply, paymentTermDays, openingBalance, openingBalanceDate, status, billingLine1, billingCity, billingState, billingPostalCode` (formula-injection safe).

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
| `active` | Edit, deactivate, delete if unused, use on new purchase documents and expenses, record payments |
| `inactive` | Edit, activate, delete if unused, record payments; refused on new documents (422 `vendor_inactive`) |

## 8. Roles and permissions

Resource `vendors` in [permissions.ts](../../backend/src/platform/permissions/permissions.ts).

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| List, view, duplicate check, statement | `vendors:view` | ✓ | ✓ | ✓ | ✓ |
| Create, import | `vendors:create` | ✓ | ✓ | ✓ | — |
| Edit (incl. bank details), activate / deactivate | `vendors:edit` | ✓ | ✓ | ✓ | — |
| Delete | `vendors:delete` | ✓ | ✓ | — | — |
| Export CSV | `vendors:export` | ✓ | ✓ | — | — |
| Attachments view / upload / remove | `documents:*` and `vendors:*` | ✓ ✓ ✓ | ✓ ✓ ✓ | ✓ ✓ — | ✓ — — |

No role can read a full bank account number through the API; there is no endpoint that decrypts it.

## 9. API endpoints

Under `/api/v1`, session auth, envelope `{success, data, meta?}`. Source: [vendor.routes.ts](../../backend/src/modules/vendors/routes/vendor.routes.ts).

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/vendors` | `vendors:view` | Page of `VendorSummary` with `payable` |
| GET | `/vendors/duplicate-check` | `vendors:view` | Up to 20 possible duplicates |
| GET | `/vendors/export` | `vendors:export` | `vendors.csv` |
| POST | `/vendors/import` | `vendors:create` | All-or-nothing import → 201 `{created}` |
| GET | `/vendors/:id` | `vendors:view` | Full `Vendor` |
| POST | `/vendors` | `vendors:create` | Create → 201 |
| PUT | `/vendors/:id` | `vendors:edit` | Partial update with `version`; lists replaced when sent |
| POST | `/vendors/:id/status` | `vendors:edit` | Activate / deactivate |
| DELETE | `/vendors/:id` | `vendors:delete` | Delete unused → 204 |
| GET | `/vendors/:id/statement` | `vendors:view` | Statement of account (`from`, `to` required) |

**Create request** (strict):

```json
{
  "displayName": "Pune Stationers",
  "gstTreatment": "registered_business",
  "gstin": "27AAPFU0939F1ZV",
  "sourceOfSupply": "27",
  "paymentTermDays": 15,
  "openingBalance": "2500.00",
  "openingBalanceDate": "2026-03-31",
  "bankAccounts": [{ "accountHolderName": "Pune Stationers", "bankName": "Example Bank", "ifsc": "EXMP0001234", "accountNumber": "123456789012", "isPrimary": true }]
}
```

**Update** (`PUT`): same fields optional, plus `version`; a bank account to keep is sent as `{ ..., "keepAccountNumberOf": "<bank account id>" }`.

**Vendor response** (`data`): `id, displayName, companyName, email, phone, gstTreatment, gstin, sourceOfSupply, status, payable, version, salutation, firstName, lastName, mobile, website, pan, paymentTermDays, bankAccounts[] {id, accountHolderName, bankName, ifsc, accountNumberMasked, isPrimary}, openingBalance, openingBalanceDate, currency, notes, addresses[], contactPersons[], createdAt, updatedAt`.

**Statement response**: `vendor {id, displayName, gstin}, from, to, openingBalance, closingBalance, total, transactions[]` (same line shape as customers).

## 10. Data model

Schema [vendors.prisma](../../backend/prisma/tenant/schema/vendors.prisma); CHECKs in [20261217074702_business_core/migration.sql](../../backend/prisma/tenant/migrations/20261217074702_business_core/migration.sql).

| Table | Key columns | Constraints |
|---|---|---|
| `vendors` | `id`, `display_name`, `name_key`, GST fields, `source_of_supply`, `payment_term_days`, `opening_balance`, `opening_balance_date`, `currency`, `status`, `version` | Unique `(organisation_id, name_key)`; CHECKs `vendors_name_key`, `vendors_gstin`, `vendors_pan`, `vendors_source_of_supply`, `vendors_terms`, `vendors_opening_balance`, `vendors_currency` (= INR) |
| `vendor_addresses` | as customer addresses | Cascade; CHECK `vendor_addresses_state` |
| `vendor_contact_persons` | as customer contacts | Cascade |
| `vendor_bank_accounts` | `account_holder_name`, `bank_name`, `ifsc`, `account_number_encrypted`, `account_number_last4`, `is_primary`, `created_at` | Cascade; CHECKs `vendor_bank_accounts_ifsc`, `vendor_bank_accounts_last4` |

Referenced by (`ON DELETE RESTRICT`): `journal_lines.vendor_id`, `bills`, `purchase_orders`, `vendor_payments`, `vendor_credits`, `expenses`, `recurring_bills`, `purchase_returns`.

```mermaid
erDiagram
    VENDORS ||--o{ VENDOR_ADDRESSES : has
    VENDORS ||--o{ VENDOR_CONTACT_PERSONS : has
    VENDORS ||--o{ VENDOR_BANK_ACCOUNTS : has
    VENDORS ||--o{ JOURNAL_LINES : tagged_on
    VENDORS ||--o{ BILLS : bills
    VENDORS ||--o{ PURCHASE_ORDERS : ordered_from
    VENDORS ||--o{ VENDOR_PAYMENTS : paid
    VENDORS ||--o{ VENDOR_CREDITS : credits
    VENDORS ||--o{ PURCHASE_RETURNS : returned_to
    VENDORS ||--o{ RECURRING_BILLS : profiles
    VENDORS ||--o{ EXPENSES : supplies
    VENDOR_BANK_ACCOUNTS {
        uuid id PK
        uuid vendor_id FK
        string ifsc
        string account_number_encrypted
        string account_number_last4
        boolean is_primary
    }
```

## 11. Dependencies on other modules

| Direction | Module | What |
|---|---|---|
| Calls | Accounting (M05) | Opening-balance posting / reversal, payable, statement |
| Calls | GST (M08) | GSTIN / PAN / state schemas and treatment rules |
| Calls | Security (M14) | Audit; the shared `FieldEncryptor` is injected at start-up (`backend/src/routes/index.ts`) |
| Calls | Documents (M16) via `recordLifecycle` | Attachments removed on delete |
| Called by | Purchases (M04) | `requireActive` on bills, purchase orders, purchase returns, recurring bills, vendor credits; `get` on vendor payments |
| Called by | Expenses (M10) | `requireActive` |
| Called by | Reports (M09) | Vendor balances, AP ageing, purchases by vendor |

Outbox events (`backend/src/modules/vendors/events/vendor.events.ts`): `vendors.vendor.created`, `vendors.vendor.updated`, `vendors.vendor.deleted`, payload `{vendorId, displayName, version}`.

## 12. Notifications, jobs and integrations

- Outbox events are dispatched by the worker; no handler subscribes to them at this commit.
- No e-mail to vendors, no vendor portal.
- **No bank payout or bank-account verification integration.** IFSC is checked only for its format; it is not looked up.
- No scheduled job belongs to this module.

## 13. Errors and edge cases

Same as customers ([M01-customers.md](M01-customers.md) §13) with `Vendor` in the messages, plus:

| Situation | HTTP | Code / rule | Message |
|---|---|---|---|
| Neither or both of `accountNumber` / `keepAccountNumberOf` | 400 | `VALIDATION_FAILED` | `Give either accountNumber or keepAccountNumberOf.` |
| Two primary bank accounts | 422 | `bank_details_inconsistent` | `Only one bank account can be primary.` |
| `keepAccountNumberOf` not an account of this vendor | 422 | `bank_account_unknown` | |
| Display name taken | 409 | `DUPLICATE_RECORD` | `A vendor with this display name already exists.` |
| Delete a used vendor | 409 | `CONFLICT` | `This vendor has transactions or an opening balance; deactivate it instead.` |
| Inactive / unknown vendor on a document | 422 | `vendor_inactive` / `vendor_unknown` | Raised by the calling module |
| Encryptor not wired (defensive; `DATA_ENCRYPTION_KEY` is required by `backend/src/config/env.ts`, so the server does not start without it) | 500 | `INTERNAL_ERROR` | Logged; `vendor bank accounts: encryption is not configured` |

## 14. Search, filters, exports and reports

- Search: display name, company, e-mail (contains), GSTIN (starts with), phone. Filters: status, GST treatment. Sort: name or created date.
- CSV export and import as listed above. Statement of account per vendor (printable).
- Related reports ([M09-reports.md](M09-reports.md)): vendor balances, AP ageing, purchases by vendor.

## 15. Tests

- Backend integration: `backend/tests/integration/master-data.test.ts` ("vendors (M02)": create, update keeping the encrypted number, masked `XXXXXX6655`, search, duplicates, export without the number, statement, deactivate, delete; import with an opening payable checked in the vendor-balances report).
- Backend cross-module: `backend/tests/cross-module/procure-to-pay.test.ts` (vendor with bank account; the API never returns the plain number), `party-in-use.test.ts` (delete refused with only a recurring bill or purchase order).
- Backend unit: `backend/tests/unit/crypto.test.ts` (field encryption and key rotation).
- Frontend e2e: `frontend/e2e/contacts.spec.ts` ("vendors": masked number, edit, statement; "vendor bank accounts": two primaries refused; viewer / staff roles).

## 16. Known limitations and gaps

- No endpoint or screen can reveal the full account number; payments made do not use the stored bank details.
- The associated data for bank-account encryption is a constant (`vendor_bank_account`), not the record id, so a ciphertext copied to another vendor row would still decrypt. The `decrypt` doc comment in `crypto.ts` suggests binding to the record (e.g. `vendor_bank:<id>`); the vendor code does not.
- No re-encryption job: `FieldEncryptor.needsRotation` exists but is not called anywhere in `backend/src`, so stored vendor numbers are never re-encrypted after a key change; old keys must stay configured in `DATA_ENCRYPTION_PREVIOUS_KEYS`.
- Bank account ids change on every save that sends `bankAccounts` (the list is replaced).
- Only INR vendors; no TDS-on-purchase settings on the vendor (TDS exists only for salaries in payroll).
- Named payment terms are stored only as days (as for customers).
