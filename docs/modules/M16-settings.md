# M16 Settings & Organisation Configuration

> Status: Partially Implemented · Backend: `backend/src/modules/settings`, `backend/src/modules/documents`, `backend/src/modules/organisation-setup.ts` · Frontend: `frontend/src/modules/settings`, `frontend/src/components/common/attachments-panel.tsx`, `frontend/src/components/layout/profile-menu.tsx`, `frontend/src/components/layout/tour` · Last verified: 2026-12-23 against commit c837457

The core settings (organisation profile, numbering, payment terms, transaction lock, personal preferences) and attachments are implemented end to end. The module is rated Partially Implemented because some stored settings are not applied anywhere (`inventoryEnabled`, `dateFormat`), and document templates, e-mail settings and other currencies do not exist.

## 1. Overview and purpose

Module 16 holds how CORREM BOOKS works for one organisation and for each of its users:

- **Organisation profile** — legal and trade name, GST registration (GSTIN, PAN, state, composition, e-invoicing, filing frequency), address, financial year, formats, transaction defaults and invoice defaults. One row per organisation.
- **Numbering** — one number series per document type (prefix, next number, digits), allocated inside each document's own transaction.
- **Payment terms** — named credit periods (days) offered on documents and contacts.
- **Transaction lock** — the books lock date; nothing dated on or before it can be posted.
- **My preferences** — each user's theme and report defaults inside the organisation.
- **Documents & attachments** — files attached to records, stored on disk per organisation (`backend/src/modules/documents`).
- **Organisation set-up** — the defaults every new organisation starts with (`backend/src/modules/organisation-setup.ts`).
- **Help & Tutorial** — the help page and the guided tour, reached from the account menu.

Organisation identity, members, roles, seats and subscriptions belong to Correm Suite, not to this module ([settings.prisma](../../backend/prisma/tenant/schema/settings.prisma) header; Settings index "Managed elsewhere"). Users and roles are documented in [M14-security-users.md](M14-security-users.md).

Other modules read settings only through `settingsService` ([index.ts](../../backend/src/modules/settings/index.ts)): `get` (23 call sites), `nextNumber` (17 document types), `lockDateOf` (posting and stock revaluation), `defaultTermDays` (invoices and bills).

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Organisation profile | View and edit business name, trade name, contact details, address | Implemented | `backend/src/modules/settings/services/settings.service.ts`, `frontend/src/modules/settings/pages/OrganisationPage.tsx`, `frontend/e2e/settings.spec.ts` |
| Organisation profile | GST registration: registered flag, GSTIN (check character), PAN, state, composition scheme, consistency rules | Implemented | `validateGst` in `settings.service.ts`; `frontend/src/modules/settings/organisation-form.ts` |
| Organisation profile | e-Invoicing flag (IRN recorded manually; no IRP connection) | Implemented (flag); IRP connection External Dependency | `eInvoicingEnabled` in `backend/src/modules/settings/validators/settings.schema.ts`; used by `backend/src/modules/gst/services/e-invoice.service.ts` |
| Organisation profile | GST filing frequency monthly / quarterly (QRMP) — decides GST return periods | Implemented | `gstFilingFrequency`; used by `backend/src/modules/gst/services/gst-return.service.ts` |
| Organisation profile | Financial year start month (used for report periods, budgets, statements) | Implemented | `fiscalYearStartMonth`; `backend/src/modules/reports/services/report.service.ts`, `backend/src/modules/accounting/services/budget.service.ts` |
| Organisation profile | Prices include tax (default for new sales documents) | Implemented | `backend/src/modules/sales/services/sales-document.ts` |
| Organisation profile | Round off totals to the rupee (sales and purchases; not on reverse-charge bills) | Implemented | `sales-document.ts`, `backend/src/modules/purchases/services/purchase-document.ts` |
| Organisation profile | Default payment term (due date of new invoices and bills) | Implemented | `defaultTermDays` used by `backend/src/modules/sales/services/invoice.service.ts`, `backend/src/modules/purchases/services/bill.service.ts` |
| Organisation profile | Invoice default notes and terms | Implemented | `invoice.service.ts` (`notes: input.notes ?? settings.invoiceNotes`) |
| Organisation profile | Track inventory flag (`inventoryEnabled`) | Partially Implemented — stored and editable; no backend or frontend code reads it | grep of `backend/src` and `frontend/src` outside settings |
| Organisation profile | Date format (`dateFormat`) | Partially Implemented — stored and editable; screens always format dates as `d MMM yyyy` | `frontend/src/utils/dates.ts` |
| Organisation profile | Number locale and time zone | Implemented (single values `en-IN`, `Asia/Kolkata`) | `settings.schema.ts` |
| Organisation profile | Base currency | Implemented (INR only, read-only; DB CHECK) | `org_settings_currency` CHECK |
| Organisation profile | Optimistic concurrency and conflict message with reload | Implemented | `assertVersionedUpdate`; `OrganisationPage.tsx`; `frontend/e2e/settings.spec.ts` |
| Organisation profile | Configuration history (audit `settings.updated` with field diff) | Implemented | `settings.service.ts`; audit log in [M14-security-users.md](M14-security-users.md) |
| Numbering | 17 document series; edit prefix, next number, digits; preview | Implemented | `backend/src/modules/settings/constants/settings.constants.ts`, `frontend/src/modules/settings/pages/NumberingPage.tsx` |
| Numbering | Gap-free allocation under a row lock inside the document's transaction; series created on first use if missing | Implemented | `takeNext` in `backend/src/modules/settings/repositories/settings.repository.ts`, `nextNumber` in `settings.service.ts` |
| Payment terms | List, add, rename / change days, remove; default term protected | Implemented | `settings.service.ts`, `frontend/src/modules/settings/pages/PaymentTermsPage.tsx`, `backend/tests/integration/master-data.test.ts` |
| Transaction lock | Lock the books up to a date or reopen, with a reason; enforced in the posting service and by a database trigger | Implemented | `setLockDate` in `settings.service.ts`; `backend/src/modules/accounting/services/posting.service.ts`; trigger `journal_entries_lock_date`; `frontend/src/modules/settings/pages/LockDatePage.tsx` |
| Transaction lock | Lock / reopen history from the audit log | Implemented | `LockDatePage.tsx` (`books.locked`, `books.unlocked`) |
| My preferences | Theme (system / light / dark) per user and organisation, synced across browsers | Implemented | `/settings/preferences/me`; `frontend/src/app/providers/theme.tsx`, `frontend/src/app/providers/preferences.tsx` |
| My preferences | Report defaults: default period, show account codes | Implemented | `frontend/src/modules/settings/pages/PreferencesPage.tsx`, `frontend/src/modules/reports/preferences.ts` |
| Settings hub | Settings page and the same hub as a popup from the account menu; "Managed elsewhere or not available yet" list | Implemented | `frontend/src/modules/settings/components/settings-hub.tsx`, `frontend/src/components/layout/profile-menu.tsx` |
| Account menu | One-click Light / Dark mode switch, saved to the account | Implemented | `profile-menu.tsx`; `frontend/e2e/settings.spec.ts` |
| Help & Tutorial | Help page with per-area how-to topics (permission-filtered) | Implemented | `frontend/src/modules/settings/pages/HelpPage.tsx` |
| Help & Tutorial | Guided tour (13 steps, permission-filtered), started from the account menu or the Help page | Implemented | `frontend/src/components/layout/tour/tour.tsx`, `tour-steps.ts` |
| Documents & attachments | Attach files to 18 kinds of record; list, details, download, remove | Implemented | `backend/src/modules/documents/*`, `frontend/src/components/common/attachments-panel.tsx`, `backend/tests/cross-module/attachments.test.ts`, `frontend/e2e/document-attachments.spec.ts` |
| Documents & attachments | File type from the bytes (PDF, PNG, JPEG, WebP, xlsx, docx, CSV, text); markup and other types refused | Implemented | `backend/src/modules/documents/domain/file-type.ts`, `backend/tests/unit/file-type.test.ts` |
| Documents & attachments | Size limit (`ATTACHMENT_MAX_BYTES`, default 10 MB, max 25 MB), 10 files per record, duplicate file refused | Implemented | `attachment.service.ts`, `backend/src/config/env.ts` |
| Documents & attachments | Storage on disk per organisation under random names; files removed after commit; removed with the record | Implemented | `attachment.service.ts`, `backend/src/common/storage/org-files.ts` |
| Documents & attachments | Attachments on manual journals | Partially Implemented — backend target exists; no frontend screen shows an attachments panel for journals | `attachment-targets.ts`; `AttachmentsPanel` users in `frontend/src` |
| Documents & attachments | Orphan-file cleanup job, virus scanning, generated PDFs of documents | Planned (listed as not implemented in `backend/docs/audit/MODULE_IMPLEMENTATION_MATRIX.md`) | No code |
| Organisation set-up | Seed settings, payment terms, number series, chart of accounts, GST rates for a new organisation (idempotent) | Implemented | `backend/src/modules/organisation-setup.ts`, `backend/src/runtime.ts` |
| Not built | Currencies and exchange rates, PDF templates and branding, e-mail templates and reminders | Planned (shown as "Not available yet" on the Settings hub) | `settings-hub.tsx` |

## 3. Screens

Routes from [routes.tsx](../../frontend/src/modules/settings/routes.tsx). Settings is not in the sidebar: it is opened from the **account menu** at the bottom of the sidebar, and the pages are also found by search (`ACCOUNT_DESTINATIONS` in [navigation.ts](../../frontend/src/app/navigation.ts)). Each settings page uses a left-hand section list ([SettingsLayout.tsx](../../frontend/src/modules/settings/components/SettingsLayout.tsx)) showing only sections the user may open.

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| (popup) | Settings popup from the account menu | Same hub as `/settings`; following a link closes the popup | Sections filtered by permission |
| `/settings` | Settings index | Cards for Organisation profile, Numbering, Payment terms, Transaction lock, My preferences; "Managed elsewhere or not available yet": Users and roles (→ `/security`), Taxes (→ `/gst/tax-rates`), Currencies, PDF templates, Email templates (Not available yet) | `settings:view` |
| `/settings/organisation` | Organisation profile | Edit sections Business, GST registration, Address, Financial year and formats, Transactions, Invoice defaults; Save. Read-only notice for roles without edit. Conflict banner with reload when someone else saved first. | view: `settings:view`; save: `settings:edit` |
| `/settings/numbering` | Numbering | Table of series (document, prefix, next number, digits, "next document will be"); Edit dialog with live preview and a warning about lowering the next number | view: `settings:view`; edit: `settings:edit` |
| `/settings/payment-terms` | Payment terms | List (sorted by days, then name); New / Edit dialog (name, days); Remove with confirmation (not offered for the default term) | view: `settings:view`; changes: `settings:edit` |
| `/settings/lock-date` | Transaction lock | Current lock date; **Lock the books / Move the lock date** (date + reason ≥ 3 characters, confirm dialog); **Reopen the books** (reason, confirm); History of lock / reopen events from the audit log | open: `settings:view`; change: `accounting:approve`; history: `audit:view` |
| `/settings/preferences` | My preferences | Theme (System, Light, Dark); report default period; show account codes; shows the organisation's date / number format and time zone | Any signed-in user |
| `/help` | Help & Tutorial | Topic cards (sales, purchases, stock, GST returns and e-invoicing, accounting / banking / reports, employees / payroll / projects) filtered by permission; **Take the guided tour** | Any signed-in user |
| (overlay) | Guided tour | Step through pages, highlights the sidebar link; Back / Next / close; keyboard navigation | Steps filtered by permission |
| (panel) | Attachments tab / panel on records | Upload (file picker), list with size and date, download, remove with confirmation | `documents:*` plus the record's own permission |

The attachments panel appears on customer and vendor detail pages, sales and purchase document detail pages ([DocDetailPage.tsx](../../frontend/src/components/trade/DocDetailPage.tsx)), payments ([payments.tsx](../../frontend/src/components/trade/payments.tsx)), expenses, items, inventory adjustments and transfer orders.

## 4. Workflows

### 4.1 New organisation set-up

When an organisation's database is provisioned, `initialiseOrganisation` ([organisation-setup.ts](../../backend/src/modules/organisation-setup.ts), passed to the provisioner in [runtime.ts](../../backend/src/runtime.ts)) runs in one transaction. Every insert skips existing rows, so a retried provisioning is safe.

| Seeded | Values |
|---|---|
| Payment terms | Due on Receipt (0), Net 15, Net 30, Net 45, Net 60 |
| Organisation settings | `legalName` = organisation name from the suite; default payment term = Due on Receipt; all other columns at their defaults (not GST-registered, FY starts April, `DD/MM/YYYY`, `en-IN`, `Asia/Kolkata`, INR, inventory tracking on, filing monthly, e-invoicing off) |
| Number series | 17 series (table in §6) |
| Chart of accounts | Default chart with system accounts — see [M05-accounting.md](M05-accounting.md) |
| GST rates | GST 0 %, 0.25 %, 3 %, 5 %, 12 %, 18 %, 28 %, 40 %, Exempt, Nil Rated, Non-GST Supply … — see [M08-gst.md](M08-gst.md) |

```mermaid
flowchart TD
    A[Suite organisation first used] --> B[Provisioner creates the organisation database]
    B --> C[initialiseOrganisation - one transaction]
    C --> D[settingsService.seedDefaults - terms, org_settings, number series]
    C --> E[accountService.seedDefaults - chart of accounts]
    C --> F[taxRateService.seedDefaults - GST rates]
    D --> G[Organisation ready]
    E --> G
    F --> G
```

If settings are read before they exist, `GET /settings/organisation` answers 503 `Organisation settings are not initialised yet. Please retry shortly.`

### 4.2 Edit the organisation profile

1. The page loads `GET /settings/organisation` and fills the form ([organisation-form.ts](../../frontend/src/modules/settings/organisation-form.ts)), which applies the same GST rules as the server.
2. Save sends `PUT /settings/organisation` with every field and the `version` read.
3. The server merges, validates GST consistency, checks the default payment term exists, updates under the version, and — only if a field changed — writes audit `settings.updated` with the diff and outbox `settings.updated` with `changedFields`.
4. A stale version returns 409 `CONCURRENT_UPDATE`; the page shows a banner offering to reload.

### 4.3 Document numbering

```mermaid
sequenceDiagram
    participant DOC as Document service e.g. invoice approve
    participant SET as settingsService.nextNumber
    participant DB as number_series
    DOC->>SET: nextNumber txc, invoice
    SET->>DB: UPDATE next_number = next_number + 1 RETURNING prefix, taken, padding
    alt no row for this type
        SET->>DB: insert default series, skip duplicates
        SET->>DB: UPDATE again
    end
    SET-->>DOC: prefix + taken padded with zeros, e.g. INV-000042
    Note over DB: Row stays locked until the document transaction commits or rolls back
```

1. A document service calls `nextNumber` inside its own transaction. The `UPDATE … RETURNING` row-locks the counter, so concurrent documents get distinct consecutive numbers, and a rolled-back document gives its number back (no gap among committed documents).
2. A series missing in an older organisation is created with its default on first use.
3. An administrator can change prefix, next number and digits on **Numbering**; documents already numbered keep their numbers. Every change is audited (`number_series.updated`).

### 4.4 Lock and reopen the books

1. On **Transaction lock**, a user with `accounting:approve` picks a date and gives a reason (≥ 3 characters), then confirms.
2. `PUT /settings/lock-date {lockDate, reason}` stores the date (using the current settings version) and writes audit `books.locked` (or `books.unlocked` when `lockDate` is null) with `{from, to}` and the reason.
3. From then on, `postingService` refuses any journal dated on or before the lock date (422 `period_locked`), stock revaluation refuses to re-post into the locked period, and the database trigger `journal_entries_lock_date` refuses the insert as a last line of defence (SQLSTATE `CB002` → 422).

```mermaid
stateDiagram-v2
    [*] --> Open
    Open --> Locked: lock up to date with reason
    Locked --> Locked: move lock date with reason
    Locked --> Open: reopen with reason
```

### 4.5 Theme and preferences

1. The theme is applied at once from `localStorage` key `cb-theme` (default **dark** on a device with nothing stored), then replaced by the account's stored theme once `GET /settings/preferences/me` loads (unless the account still has `system`).
2. Choosing a theme on **My preferences**, or the one-click Light / Dark item in the account menu, applies it locally and saves `PUT /settings/preferences/me` with the whole preference object merged; failure shows "Applied in this browser only…".
3. Report preferences are stored as keys `reports.defaultPeriod` and `reports.showAccountCodes` and used by the report pages.

### 4.6 Attach a file

```mermaid
sequenceDiagram
    participant U as User
    participant P as AttachmentsPanel
    participant API as POST /api/v1/attachments
    participant S as AttachmentService
    participant FS as Disk DATA_DIR/orgs/id/attachments
    participant DB as attachments table
    U->>P: Choose file
    P->>API: raw bytes, application/octet-stream, query entityType, entityId, fileName
    API->>API: documents:edit and record module edit
    API->>S: add
    S->>S: empty, size and byte-sniffed type checks
    S->>FS: write under random 32-hex name, never overwrite
    S->>DB: advisory lock on record, re-check record, count under 10, no same sha256
    S->>DB: insert row, audit attachment.added, outbox documents.attachment.added
    alt transaction fails
        S->>FS: remove the written file
    end
    API-->>P: 201 Attachment
```

Removal deletes the row (with audit and outbox `documents.attachment.removed`) and deletes the file only after the transaction commits. When a record that can carry files is deleted (for example an unused customer or a draft bill), the `recordLifecycle` hook removes its attachments in the same transaction.

## 5. Forms, fields and validation

### Organisation profile (`PUT /settings/organisation`, strict)

From [settings.schema.ts](../../backend/src/modules/settings/validators/settings.schema.ts); all fields optional except `version`.

| Field | Type | Required | Rules |
|---|---|---|---|
| `version` | integer | Yes | ≥ 1, the version read |
| `legalName` | string | No | 1–300 (DB: non-blank, ≤ 300) |
| `tradeName` | string | No | ≤ 300 |
| `gstRegistered` | boolean | No | Needs `gstin` and `stateCode` |
| `compositionScheme` | boolean | No | Only when registered |
| `gstin` | string | No | Upper-cased, exactly 15; server checks format, state, embedded PAN and check character |
| `pan` | string | No | Upper-cased, exactly 10; must match the GSTIN (DB pattern `^[A-Z]{5}[0-9]{4}[A-Z]$`) |
| `stateCode` | string | No | Two digits; must match the GSTIN's first two digits |
| `addressLine1`, `addressLine2` | string | No | ≤ 300 |
| `city` | string | No | ≤ 100 |
| `postalCode` | string | No | 6-digit PIN not starting with 0 |
| `email` | string | No | Valid e-mail ≤ 254 |
| `phone` | string | No | `^[+0-9 ()-]{6,20}$` |
| `website` | string | No | URL ≤ 300 |
| `fiscalYearStartMonth` | integer | No | 1–12 |
| `dateFormat` | enum | No | `DD/MM/YYYY`, `DD-MM-YYYY`, `YYYY-MM-DD`, `DD MMM YYYY` |
| `numberLocale` | enum | No | `en-IN` only |
| `timezone` | enum | No | `Asia/Kolkata` only |
| `pricesIncludeTax`, `roundOffTotals`, `inventoryEnabled` | boolean | No | |
| `eInvoicingEnabled` | boolean | No | Only for registered, non-composition businesses |
| `gstFilingFrequency` | enum | No | `monthly`, `quarterly` |
| `defaultPaymentTermId` | uuid | No | Must be a term of the organisation; null clears |
| `invoiceNotes` | string | No | ≤ 2000 |
| `invoiceTerms` | string | No | ≤ 5000 |

`country` and `baseCurrency` are returned but cannot be changed through the API.

### Number series (`PUT /settings/number-series/:documentType`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `documentType` (path) | enum | Yes | One of the 17 types in §6 |
| `prefix` | string | No | `^[A-Za-z0-9/_-]{0,20}$` (empty allowed) |
| `nextNumber` | integer | No | 1–999,999,999 |
| `padding` | integer | No | 1–12 |

### Payment term (`POST` / `PUT /settings/payment-terms`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | Yes | 1–100; unique per organisation ignoring case and spacing |
| `days` | integer | Yes | 0–3650 (0 = due on receipt) |

### Lock date (`PUT /settings/lock-date`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `lockDate` | `YYYY-MM-DD` or null | Yes | null reopens the books |
| `reason` | string | Yes | 3–500, kept in the audit log |

### Preferences (`PUT /settings/preferences/me`)

| Field | Type | Required | Rules |
|---|---|---|---|
| `theme` | enum | Yes | `system`, `light`, `dark` (DB CHECK `user_preferences_theme`) |
| `preferences` | object | Yes | ≤ 100 keys; key ≤ 100 chars; value string ≤ 500, number, boolean or null. The whole object is replaced on save. |

### Attachment upload (`POST /attachments`)

| Input | Type | Required | Rules |
|---|---|---|---|
| Body | raw bytes | Yes | `Content-Type: application/octet-stream`; not empty; ≤ `ATTACHMENT_MAX_BYTES` |
| `entityType` (query) | enum | Yes | One of the 18 targets in §6 |
| `entityId` (query) | uuid | Yes | Record must exist in the organisation |
| `fileName` (query) | string | Yes | 1–255; used only for display and to tell xlsx from docx / csv from txt |

## 6. Business rules and calculations

1. **GST consistency of the organisation** (`validateGst` in [settings.service.ts](../../backend/src/modules/settings/services/settings.service.ts)), applied to the merged result of stored + changed values: GSTIN must be valid (`gstin_invalid`); state must equal the GSTIN state (`state_mismatch`); PAN must equal the GSTIN's PAN (`pan_mismatch`); registered needs GSTIN and state (`gst_registration_incomplete`, also DB CHECK `org_settings_gst_registration`); composition needs registration (`composition_requires_registration`); e-invoicing needs regular registration (`e_invoicing_requires_registration`).
2. **Default number series** ([settings.constants.ts](../../backend/src/modules/settings/constants/settings.constants.ts)) — preview = prefix + next number left-padded with zeros to `padding` digits:

| Document type | Prefix | Digits | Document type | Prefix | Digits |
|---|---|---|---|---|---|
| invoice | INV- | 6 | vendor_credit | VC- | 6 |
| credit_note | CN- | 6 | purchase_return | PRT- | 6 |
| customer_payment | PR- | 6 | recurring_bill | RB- | 5 |
| estimate | EST- | 6 | expense | EXP- | 6 |
| sales_order | SO- | 6 | manual_journal | MJ- | 6 |
| delivery_challan | DC- | 6 | employee | EMP- | 4 |
| purchase_order | PO- | 6 | payroll_run | PAY- | 5 |
| vendor_payment | VP- | 6 | inventory_adjustment | ADJ- | 6 |
| | | | transfer_order | TO- | 6 |

   Bills are not numbered by a series (the vendor's own bill number is used).
3. **Numbering** is gap-free among committed documents (row lock until commit). Every numbered table has a unique index on `(organisation_id, <number>)`, so setting the next number back to one already used makes the next document fail with 409 `DUPLICATE_RECORD` rather than creating a duplicate.
4. **Payment terms**: the default term cannot be deleted (409). Contacts and documents store only the number of days, so editing or removing a term never changes existing records. `defaultTermDays` = days of the default term, or 0 when none.
5. **Lock date**: a posting with `transactionDate <= lockDate` is refused by `postingService.post` (422 `period_locked`, message `The books are locked up to <date>. Choose a later date or ask an administrator to reopen the period.`); stock revaluation checks it before re-posting; the `journal_entries` insert trigger enforces it in the database. Because voids and edits post reversing / new journals, they are refused when those journals fall in the locked period.
6. **Lock date and version**: `setLockDate` updates with the version it just read, so it increments `version`; an organisation-profile form opened before the lock change gets 409 on save.
7. **Preferences** are per `(organisation_id, user_id)`; a user with no row gets `{theme: "system", preferences: {}}`.
8. **Attachments** ([attachment.service.ts](../../backend/src/modules/documents/services/attachment.service.ts), [file-type.ts](../../backend/src/modules/documents/domain/file-type.ts)):
   - Type is decided from the bytes, never from the name or the client's Content-Type: PDF (`%PDF-`), PNG, JPEG, WebP (RIFF…WEBP), OOXML ZIP whose first entry is `[Content_Types].xml` (xlsx or docx by the given extension), and UTF-8 text without NUL / control characters and not starting with HTML / SVG / XML / script markup (CSV when the name ends `.csv`, else text). Anything else → 422 `file_type_not_allowed`.
   - Display name: path and unsafe characters removed, ≤ 190-character stem, extension of the detected type (e.g. text uploaded as `x.png` is stored as `x.txt`).
   - Stored as `<DATA_DIR>/orgs/<organisation id>/attachments/<32 hex chars>` (mode 0640, folder 0750), written with `wx` so nothing is overwritten. SHA-256 kept per file.
   - Limits: size ≤ `ATTACHMENT_MAX_BYTES` (env, 1 KB–25 MB, default 10 MB; DB CHECK ≤ 25 MB), 10 files per record, the same file (same SHA-256) once per record. An advisory lock per record makes the limit and duplicate check hold under concurrency and stops uploads to a record being deleted.
   - Download: `Content-Disposition: attachment` (RFC 6266 / 5987 safe name), the detected `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`. A row whose file is missing → 404 and a warning log.
   - Attachment targets and the permission resource each needs: customer (`customers`), vendor (`vendors`), item, inventory_adjustment, transfer_order (`items`), estimate, sales_order, invoice, credit_note, customer_payment, delivery_challan (`sales`), purchase_order, bill, vendor_credit, vendor_payment, purchase_return (`purchases`), expense (`expenses`), manual_journal (`accounting`).

## 7. Statuses and transitions

Settings records have no lifecycle status. The only stateful setting is the books lock (diagram in §4.4).

| Lock state | Allowed actions |
|---|---|
| Open (`lockDate` null) | Post anything; lock up to a date |
| Locked | Post only after the lock date; move the lock date (forward or back) with a reason; reopen with a reason |

Attachments have no status: they exist until removed or until their record is deleted.

## 8. Roles and permissions

From [permissions.ts](../../backend/src/platform/permissions/permissions.ts).

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| View organisation profile, numbering, payment terms, settings index | `settings:view` | ✓ | ✓ | ✓ | — |
| Edit organisation profile, numbering, add / change / remove payment terms | `settings:edit` | ✓ | — | — | — |
| Set or clear the lock date | `accounting:approve` | ✓ | ✓ | — | — |
| See lock history on the page | `audit:view` | ✓ | ✓ | — | — |
| Own preferences (theme, report defaults) | session only | ✓ | ✓ | ✓ | ✓ |
| Help page and guided tour | session only | ✓ | ✓ | ✓ | ✓ |
| List / view / download attachments | `documents:view` + record `view` | ✓ | ✓ | ✓ | ✓ |
| Upload attachments | `documents:edit` + record `edit` | ✓ | ✓ | ✓ | — |
| Remove attachments | `documents:delete` + record `delete` | ✓ | ✓ | — | — |

Notes: payment-term deletion uses `settings:edit` (not `delete`). Viewers cannot read `GET /settings/organisation`, so for them period pickers assume an April financial year and printed documents show no business name (`frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-38, owner decision pending). The attachment record check is done in the controller and records an `access.denied` security event when refused.

## 9. API endpoints

Under `/api/v1`, session cookie auth, envelope `{success, data, meta?}`. Sources: [settings.routes.ts](../../backend/src/modules/settings/routes/settings.routes.ts), [attachment.routes.ts](../../backend/src/modules/documents/routes/attachment.routes.ts).

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/settings/organisation` | `settings:view` | Business profile and preferences (`OrganisationSettings`) |
| PUT | `/settings/organisation` | `settings:edit` | Update (partial, with `version`) |
| PUT | `/settings/lock-date` | `accounting:approve` | Lock up to a date or reopen (`lockDate: null`) |
| GET | `/settings/number-series` | `settings:view` | All series with `preview` |
| PUT | `/settings/number-series/:documentType` | `settings:edit` | Change one series |
| GET | `/settings/payment-terms` | `settings:view` | Terms sorted by days, name |
| POST | `/settings/payment-terms` | `settings:edit` | Add → 201 |
| PUT | `/settings/payment-terms/:id` | `settings:edit` | Change name / days |
| DELETE | `/settings/payment-terms/:id` | `settings:edit` | Remove → 204 |
| GET | `/settings/preferences/me` | session | My theme and preferences |
| PUT | `/settings/preferences/me` | session | Save (replaces the object) |
| GET | `/attachments?entityType&entityId` | `documents:view` + record view | Files of one record, oldest first |
| POST | `/attachments?entityType&entityId&fileName` | `documents:edit` + record edit | Upload raw bytes → 201 |
| GET | `/attachments/:id` | `documents:view` + record view | Attachment details |
| GET | `/attachments/:id/download` | `documents:view` + record view | The file (not enveloped) |
| DELETE | `/attachments/:id` | `documents:delete` + record delete | Remove row and file → 204 |

**`OrganisationSettings` response**: `legalName, tradeName, gstRegistered, compositionScheme, gstin, pan, stateCode, addressLine1, addressLine2, city, postalCode, country, email, phone, website, baseCurrency, fiscalYearStartMonth, dateFormat, numberLocale, timezone, pricesIncludeTax, roundOffTotals, inventoryEnabled, eInvoicingEnabled, gstFilingFrequency, defaultPaymentTermId, invoiceNotes, invoiceTerms, lockDate, version, updatedAt`.

**Update request example**:

```json
{ "version": 7, "tradeName": "Acme", "gstRegistered": true, "gstin": "27AAPFU0939F1ZV", "stateCode": "27", "gstFilingFrequency": "quarterly", "roundOffTotals": true }
```

**`NumberSeries`**: `{documentType, prefix, nextNumber, padding, preview}`. **`PaymentTerm`**: `{id, name, days}`. **`UserPreferences`**: `{theme, preferences}`. **`Attachment`**: `{id, entityType, entityId, fileName, contentType, sizeBytes, sha256, uploadedBy, createdAt}`.

## 10. Data model

Schemas: [settings.prisma](../../backend/prisma/tenant/schema/settings.prisma), [documents.prisma](../../backend/prisma/tenant/schema/documents.prisma). CHECKs: [20261217074702_business_core/migration.sql](../../backend/prisma/tenant/migrations/20261217074702_business_core/migration.sql), [20261217101031_documents/migration.sql](../../backend/prisma/tenant/migrations/20261217101031_documents/migration.sql); `e_invoicing_enabled` and `gst_filing_frequency` added in [20261218120722_stock_gst_payroll_and_budgets/migration.sql](../../backend/prisma/tenant/migrations/20261218120722_stock_gst_payroll_and_budgets/migration.sql).

| Table | Key columns | Constraints |
|---|---|---|
| `org_settings` | PK `organisation_id` (one row), profile and preference columns, `default_payment_term_id`, `lock_date` DATE, `version` | CHECKs `org_settings_fy_month` (1–12), `_state`, `_gstin`, `_pan`, `_gst_registration`, `_currency` (= INR), `_legal_name`, `_version`; FK to `payment_terms` `ON DELETE SET NULL` |
| `number_series` | `document_type`, `prefix`, `next_number`, `padding`, `updated_at` | Unique `(organisation_id, document_type)`; CHECKs `number_series_next` (≥ 1), `_padding` (1–12), `_prefix` |
| `payment_terms` | `name`, `name_key`, `days` | Unique `(organisation_id, name_key)`; CHECKs `payment_terms_days`, `payment_terms_name_key` |
| `user_preferences` | PK `(organisation_id, user_id)`, `theme`, `preferences` JSON | CHECK `user_preferences_theme`; `user_id` is the control-database user id (no cross-database FK) |
| `attachments` | `entity_type` enum (18 values), `entity_id`, `file_name`, `stored_name`, `content_type`, `size_bytes`, `sha256`, `uploaded_by` | Unique `(organisation_id, stored_name)`; index `(organisation_id, entity_type, entity_id)`; CHECKs `attachments_stored_name` (32 hex), `_size` (1 B–25 MB), `_sha256`, `_file_name` (1–255, no slash) |

Trigger: `journal_entries_lock_date` (`cb_check_lock_date()`, BEFORE INSERT on `journal_entries`) raises `CB002` when `entry_date <= org_settings.lock_date`. `attachments.entity_id` is polymorphic (no FK); existence is checked in code and rows are removed by the lifecycle hook.

```mermaid
erDiagram
    ORG_IDENTITY ||--|| ORG_SETTINGS : configures
    ORG_IDENTITY ||--o{ NUMBER_SERIES : numbers
    ORG_IDENTITY ||--o{ PAYMENT_TERMS : offers
    ORG_IDENTITY ||--o{ USER_PREFERENCES : stores
    ORG_IDENTITY ||--o{ ATTACHMENTS : holds
    PAYMENT_TERMS |o--o{ ORG_SETTINGS : default_for
    ORG_SETTINGS {
        int organisation_id PK
        string legal_name
        boolean gst_registered
        string gstin
        char state_code
        int fiscal_year_start_month
        boolean e_invoicing_enabled
        string gst_filing_frequency
        uuid default_payment_term_id FK
        date lock_date
        int version
    }
    NUMBER_SERIES {
        string document_type
        string prefix
        int next_number
        int padding
    }
    ATTACHMENTS {
        uuid id PK
        string entity_type
        uuid entity_id
        string stored_name
        string content_type
        int size_bytes
        char sha256
    }
```

## 11. Dependencies on other modules

| Direction | Module | What |
|---|---|---|
| Calls | GST (M08) | GSTIN identifiers (`gstinProblem`, `panOfGstin`, `stateCodeOfGstin`) for the organisation profile; set-up seeds GST rates |
| Calls | Accounting (M05) | Set-up seeds the chart of accounts |
| Calls | Security (M14) | Audit entries for every change |
| Called by | Sales (M03), Purchases (M04) | `get` (prices include tax, round-off, composition, invoice notes / terms), `nextNumber`, `defaultTermDays` |
| Called by | Accounting (M05) | `lockDateOf` in `postingService`; `nextNumber('manual_journal')`; financial year for budgets |
| Called by | Inventory (M07) | `lockDateOf` in stock revaluation; `nextNumber` for adjustments and transfers |
| Called by | GST (M08) | `eInvoicingEnabled`, `gstFilingFrequency`, registration and state |
| Called by | Expenses (M10), Employees & Payroll (M11) | `get`, `nextNumber` (expense, employee, payroll_run) |
| Called by | Reports (M09) | Financial year start |
| Documents is called by | Every module whose records take files, through `recordLifecycle.deleted` on delete | Attachments removed with the record |

Outbox events: `settings.updated` (`{version, changedFields}`) from profile updates only (lock date, numbering, terms and preferences emit none); `documents.attachment.added`, `documents.attachment.removed` (`{attachmentId, entityType, entityId, fileName, contentType, sizeBytes}`).

## 12. Notifications, jobs and integrations

- Outbox events are delivered by the worker's `outbox.dispatch` job; no handler subscribes to them at this commit.
- No scheduled job belongs to settings or documents. There is **no orphan-file cleanup**: a crash between writing a file and committing its row leaves an unreferenced file on disk.
- No e-mail settings or sending, no PDF templates, no exchange-rate feed.
- **e-Invoicing**: the flag only enables the manual IRN workflow in GST; there is no IRP connection (see [M08-gst.md](M08-gst.md)).
- **Storage** is the local file system under `DATA_DIR` (default `.local/data`); no object storage, no virus scanning. The organisation folder is deleted with the organisation (`organisationFilesDir` used by the lifecycle service).

## 13. Errors and edge cases

| Situation | HTTP | Code / rule | Message |
|---|---|---|---|
| Body fails schema / unknown field | 400 | `VALIDATION_FAILED` | Field details |
| Upload body not raw bytes | 400 | `BAD_REQUEST` | `Send the file itself as the request body with Content-Type: application/octet-stream.` |
| Upload larger than the configured limit | 413 / 422 | `PAYLOAD_TOO_LARGE` (body parser) or `file_too_large` | `Files can be at most N MB.` |
| No permission (settings, lock date, record of an attachment) | 403 | `FORBIDDEN` | |
| Unknown payment term / series / attachment / record | 404 | `RESOURCE_NOT_FOUND` | e.g. `Payment term not found.`, `Invoice not found.` |
| Attachment file missing on disk | 404 | `RESOURCE_NOT_FOUND` | `Attachment file not found.` |
| Stale settings version | 409 | `CONCURRENT_UPDATE` | `Organisation settings was changed by someone else. Reload it and try again.` |
| Payment term name already used | 409 | `DUPLICATE_RECORD` | `A record with these details already exists.` |
| Remove the default payment term | 409 | `CONFLICT` | `This is the default payment term; choose another default first.` |
| Next number already used by a document | 409 | `DUPLICATE_RECORD` | Raised when the next document is saved |
| GST inconsistency in the profile | 422 | `gstin_invalid`, `state_mismatch`, `pan_mismatch`, `gst_registration_incomplete`, `composition_requires_registration`, `e_invoicing_requires_registration` | |
| Default payment term id not found | 422 | `payment_term_unknown` | |
| Posting in a locked period | 422 | `period_locked` | `The books are locked up to …` |
| Empty file / type not allowed / 11th file / same file twice | 422 | `file_empty` / `file_type_not_allowed` / `attachment_limit` / `attachment_duplicate` | |
| Settings not yet seeded | 503 | `SERVICE_UNAVAILABLE` | `Organisation settings are not initialised yet. Please retry shortly.` |

## 14. Search, filters, exports and reports

- No list filtering or export for settings. Number series and payment terms are short lists returned whole.
- Settings pages are reachable from the command palette search (`ACCOUNT_DESTINATIONS`).
- The configuration history is in the audit log (`/security/audit-log?entityType=settings`) — see [M14-security-users.md](M14-security-users.md).
- Attachments are listed per record only; there is no organisation-wide file search.

## 15. Tests

- Backend integration: `backend/tests/integration/master-data.test.ts` ("settings (M16)": payment-term CRUD and protected default, per-user theme, staff cannot change organisation settings); `backend/tests/integration/accounting.test.ts` (manual journal series change, lock date refuses earlier journals).
- Backend cross-module: `order-to-cash.test.ts` and `recurring-bills.test.ts` (number series), `stock-warehouses.test.ts`, `employees-payroll.test.ts` (lock date), `gst-returns.test.ts` (filing frequency, e-invoicing setting), `attachments.test.ts` (storage, type, limits, lifecycle, permissions, isolation, delivery challans and purchase returns).
- Backend unit: `backend/tests/unit/file-type.test.ts`.
- Frontend e2e: `frontend/e2e/settings.spec.ts` (index and links, profile save / validation / conflict, numbering, payment terms on the customer form, lock date blocks an earlier journal, theme saved across browsers, report default period, account-menu Light / Dark), `frontend/e2e/document-attachments.spec.ts` (PNG round trip, byte-typed refusal, PDF on a bill, challan and purchase-return attachments, viewer read-only).

## 16. Known limitations and gaps

- `inventoryEnabled` and `dateFormat` are saved but have no effect.
- The Numbering page labels only 11 document types by name; `purchase_return`, `recurring_bill`, `employee`, `payroll_run`, `inventory_adjustment` and `transfer_order` are shown with their raw type name with underscores replaced (`DOCUMENT_TYPE_LABELS` in [sections.ts](../../frontend/src/modules/settings/sections.ts)).
- The Numbering page warns that a lower next number "can produce duplicate document numbers"; in fact the database's unique indexes refuse the duplicate and the next document fails to save until the number is raised.
- Lock-date changes do not use a client-sent version and emit no outbox event.
- Only one currency (INR), one number locale and one time zone; no document templates, logos or e-mail settings.
- Viewers cannot read the organisation profile (G-38).
- No orphan-file cleanup, virus scanning or generated document PDFs; manual-journal attachments have no screen; employees, payroll runs, projects, time entries, budgets and recurring profiles cannot take attachments.
- The `usePreferences` hook comment mentions sidebar state, but only theme and the two report keys are saved at this commit.
