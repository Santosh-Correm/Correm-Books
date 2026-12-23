# M08 GST & Tax

> Status: Implemented for tax calculation, tax rates, GSTIN checks and return preparation · **External Dependency** for filing, IRN generation and e-way bills (not done by the app) · Backend: `backend/src/modules/gst` · Frontend: `frontend/src/modules/gst` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

The GST module covers Indian GST for CORREM BOOKS:

- **Tax calculation**: CGST + SGST or IGST per line, from the place of supply. Every sales, purchase and expense document calculates its tax only through this module (`calculateTaxDocument`).
- **Tax rate master**: seeded per organisation and editable.
- **GST identifiers**: offline structural checks of GSTIN (including the check character), PAN and state codes, and consistency of a party's GST treatment with its GSTIN and state.
- **GST returns**: GSTR-1 and GSTR-3B are **prepared** from approved documents for a month or GST quarter, with CSV downloads and a GSTR-1 JSON file in the GST offline tool's shape.
- **Filing records**: the user tells CORREM BOOKS that they filed a return on the GST portal ("Record as filed": filing date and ARN). This locks invoices and credit notes in that GSTR-1 period.
- **e-Invoicing records**: CORREM BOOKS prepares the e-invoice JSON (INV-01, schema 1.1). The user uploads it to the Invoice Registration Portal (IRP) themselves and then records the IRN, acknowledgement and signed QR code they received. They can also record an IRN cancellation.

**What the app does NOT do.** The code and route descriptions say this directly (`NOT_CONNECTED` in [`gst-return.routes.ts`](../../backend/src/modules/gst/routes/gst-return.routes.ts); `RETURN_NOTE` and `EINVOICE_NOTE` in the services):
- It does **not** file GSTR-1 or GSTR-3B. There is no GST portal or GSP connection, and returns are never uploaded.
- It does **not** generate an IRN or signed QR code. There is no IRP connection. IRNs are typed in by the user and checked for shape only. Records carry `enteredManually: true, verifiedWithIrp: false`.
- It does **not** verify a GSTIN with the GST Network. `verifiedWithGstn` is always `false`.
- It does **not** generate **e-way bills**. No e-way bill code exists. The GST summary page says so, and the Integrations page lists GSP filing, IRN and e-way bills as not connected.
- It does **not** pay GST. The tax payable table in GSTR-3B is for information only.

```mermaid
flowchart LR
  DOCS["Approved invoices, credit notes, bills, vendor credits, expenses"] --> PREP[Prepare GSTR-1 and GSTR-3B]
  PREP --> VIEW[Review on screen with warnings]
  VIEW --> FILES["Download CSV or offline-tool JSON draft"]
  FILES -.->|"user, outside the app"| PORTAL[(GST portal)]
  PORTAL -.->|"ARN and date typed in by user"| REC[Record as filed]
  REC --> LOCK[Invoices and credit notes in that GSTR-1 period locked]
  INV[Approved B2B, SEZ or export invoice] --> JSON[e-Invoice JSON INV-01]
  JSON -.->|"user uploads"| IRP[(IRP)]
  IRP -.->|"IRN, ack, QR typed in by user"| IRNREC[Record IRN]
  IRNREC --> VOIDGUARD[Void refused while IRN active]
```

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Tax calculation | Line taxable value, discounts (percent/amount), CGST = SGST at half rate intra-state, IGST inter-state, tax-inclusive prices, rupee round-off | Implemented | `backend/src/modules/gst/domain/tax-calculator.ts`, `backend/tests/unit/gst.test.ts` |
| Tax calculation | Supply type from organisation state vs place of supply; exports and SEZ always inter-state | Implemented | `tax-calculator.ts` `supplyTypeOf`, `backend/src/modules/sales/services/sales-document.ts` |
| Tax calculation | GST refused on sales when not registered or on composition; on purchases from suppliers who may not charge GST (unless reverse charge) | Implemented | `backend/src/modules/shared/document-lines.ts` (`gst_not_applicable`), `gst-treatment.ts` `supplierMayChargeGst` |
| Reverse charge | Bills and vendor credits marked reverse charge: tax posted to Input GST and Reverse Charge Payable; payable to vendor excludes tax | Implemented | `backend/src/modules/purchases/services/purchase-document.ts`, `backend/src/modules/shared/purchase-posting.ts` |
| Composition / unregistered | Input tax not claimable: tax added to cost; no GST on sales | Implemented | `purchase-posting.ts`, `sales-document.ts`, `backend/src/modules/inventory/services/stock.service.ts` |
| Tax rates | Seeded default list, list, create, rename, (de)activate, change percentage only while unused; no delete | Implemented | `backend/src/modules/gst/services/tax-rate.service.ts`, `constants/tax-rates.ts`, `frontend/src/modules/gst/pages/TaxRatesPage.tsx`, `frontend/e2e/gst.spec.ts` |
| Identifiers | GSTIN format, state, embedded PAN, check character; PAN shape; place-of-supply codes | Implemented | `domain/gst-identifiers.ts`, `validators/gst.schema.ts`, `unit/gst.test.ts` |
| Identifiers | GSTIN checker screen and `POST /gst/gstin-check` (offline only) | Implemented | `controllers/gst.controller.ts`, `frontend/src/modules/gst/components/GstinChecker.tsx` |
| Identifiers | Live GSTIN lookup with GSTN | External Dependency | `dto/gst.dto.ts` (`verifiedWithGstn: false`) |
| Party GST treatment | GSTIN required/forbidden by treatment, PAN and state must match GSTIN, overseas state 96 | Implemented | `domain/gst-treatment.ts` (used by M01/M02) |
| GST summary | Output tax, reverse-charge tax, ITC and net payable per component from the ledger (CSV) | Implemented | `backend/src/modules/reports/services/report.service.ts` `gstSummary`, `frontend/src/modules/gst/pages/GstSummaryPage.tsx` |
| Returns overview | Periods of a GST financial year (monthly or quarterly per Settings) with filing status | Implemented | `services/gst-return.service.ts` `overview`, `domain/return-periods.ts`, `pages/ReturnsPage.tsx` |
| GSTR-1 | B2B, B2CL, B2CS, EXP, CDNR, CDNUR, NIL, HSN summary (B2B/B2C), documents issued, net liability, warnings | Implemented | `domain/gstr1.ts`, `pages/Gstr1Page.tsx`, `unit/gst-returns.test.ts` |
| GSTR-1 | Download offline-tool JSON (draft) and per-section CSV | Implemented | `domain/gst-json.ts`, `controllers/gst-return.controller.ts` |
| GSTR-1 | Amendments (B2BA etc.), advances (AT/ATADJ), cess, reverse-charge B2B outward | Planned | Not modelled in `gstr1.ts` (cess always 0, `reverseCharge: false`) |
| GSTR-3B | 3.1 (a)–(e), 3.2, 4 (ITC), 5 (exempt inward), informational tax payable, reconciliation with the GST ledger, CSV | Implemented | `domain/gstr3b.ts`, `pages/Gstr3bPage.tsx` |
| GSTR-3B | 4A(1) import of goods, 4A(4) ISD, 4B reversals, 4D ineligible ITC, 3.2 UIN holders, blocked credits s.17(5) | Planned | Rows returned as zero with `modelled: false` in `gstr3b.ts`; D-11 in `DECISION_LOG.md` |
| Filing | Record as filed (date, ARN, notes) with a snapshot of the figures; undo; "changed since filed" | Implemented | `gst-return.service.ts` `recordFiling`/`undoFiling`/`changedSections`, `components/returns-shared.tsx` |
| Filing | Filed GSTR-1 period blocks approve/void of invoices and credit notes dated in it | Implemented | `services/document-guard.ts`, `cross-module/gst-returns.test.ts` |
| Filing | Filing the return on the GST portal | External Dependency | Not implemented; B-04 in `backend/docs/decisions/DECISION_LOG.md` |
| e-Invoicing | List of approved B2B/SEZ/export documents without an IRN; INV-01 JSON with problem list; JSON download | Implemented | `services/e-invoice.service.ts`, `domain/e-invoice.ts`, `pages/EInvoicesPage.tsx`, `components/e-invoice.tsx` |
| e-Invoicing | Record IRN, ack number/date, signed QR (manual); record IRN cancellation; void guard | Implemented | `e-invoice.service.ts` `record`/`cancel`/`assertNoActiveIrn` |
| e-Invoicing | IRN generation / cancellation on the IRP | External Dependency | Not implemented; B-04 |
| e-Way bill | Generation or recording | Planned / External Dependency | No code; `report.service.ts` note "e-way bills are not available" |
| TDS / TCS on GST | — | Planned | System accounts exist; no logic (MODULE_IMPLEMENTATION_MATRIX M08) |

## 3. Screens

Routes from [`frontend/src/modules/gst/routes.tsx`](../../frontend/src/modules/gst/routes.tsx). The sidebar shows "GST & Tax" (gst:view) with GST Summary, Tax Rates, GST Returns and e-Invoices.

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| `/gst` | GST summary | Choose a period; see output tax, reverse-charge tax, ITC, net payable per component and other GST-tagged postings; download CSV; filing note; GSTIN checker; link to tax rates | gst:view (CSV: gst:export) |
| `/gst/tax-rates` | Tax rates | List, filter; "New tax rate"; edit name, percentage, active | gst:view (create: gst:create; edit: gst:edit) |
| `/gst/returns` | GST returns | Pick a financial year; see each month/quarter with status (upcoming/current/ended) and GSTR-1 / GSTR-3B filing records; open a return; warnings when not registered or on composition | gst:view |
| `/gst/returns/gstr1?from&to` | GSTR-1 | Sections 4A/4B/6B/6C (B2B), 5 (B2CL), 7 (B2CS), 6A (EXP), 9B (CDNR, CDNUR), 8 (NIL), 12 (HSN), 13 (documents); warnings; download JSON draft and CSV per section; filing card ("Record as filed", "Undo") | gst:view (downloads: gst:export; filing: gst:approve) |
| `/gst/returns/gstr3b?from&to` | GSTR-3B | Tables 3.1, 3.2, 4, 5; tax payable (information); reconciliation with the GST ledger; CSV; filing card | gst:view (CSV: gst:export; filing: gst:approve) |
| `/gst/e-invoices` | e-Invoices | Tabs: Pending (approved documents without IRN), Active, Cancelled; date range; prepare JSON, record IRN, record cancellation; notice "Not connected to the IRP"; notice when e-invoicing is off in Settings | gst:view (record/cancel: gst:edit; JSON download: gst:export) |
| `/gst/filing` | Redirect | Old link, goes to `/gst/returns` | — |

The `EInvoicePanel` ([`components/e-invoice.tsx`](../../frontend/src/modules/gst/components/e-invoice.tsx)) also appears on the invoice and credit note detail pages (`frontend/src/modules/sales/pages/InvoiceDetailPage.tsx`, `CreditNoteDetailPage.tsx`).

## 4. Workflows

### 4.1 Tax on a document (used by M03, M04, M10, M12)
1. The document service decides the supply type. Sales: place of supply = the entered value, else the customer's, else the organisation state. Overseas/SEZ customers or place 96 are always inter-state; otherwise intra-state when the organisation state equals the place of supply. Purchases use the source of supply in the same way.
2. `computeDocumentLines` resolves items and tax rates (active only) and refuses GST that is not allowed (`gst_not_applicable`).
3. `calculateTaxDocument` computes each line and the totals (§6). The server always recomputes; client previews are informational.

### 4.2 Prepare and record a return

```mermaid
sequenceDiagram
  participant U as User
  participant FE as GST returns page
  participant API as gst-return.service
  participant DB as Tenant DB
  U->>FE: open GSTR-1 for a month or quarter
  FE->>API: GET /gst/returns/gstr1?from&to
  API->>DB: approved invoices and credit notes in the period
  API-->>FE: sections, warnings, filing record or null, note
  U->>FE: download JSON draft or CSV
  Note over U: User files on the GST portal outside CORREM BOOKS
  U->>FE: Record as filed, date and ARN
  FE->>API: POST /gst/returns/filings
  API->>DB: exclusive advisory lock, overlap check, snapshot of figures
  API-->>FE: 201 filing, enteredManually true, verifiedWithGstPortal false
```

1. GST → Returns lists the periods of the GST financial year (April–March) in the frequency set in Settings → Organisation (monthly, or quarterly under QRMP). Filing records made under the other frequency are listed too.
2. Opening a period prepares the return live from approved documents (never stored), with warnings (§6).
3. After the period ends, a user with gst:approve records the filing: return type, period, filing date (not in the future, not before the period end), optional ARN (15 letters and digits), notes. The figures prepared at that moment are stored as a JSON snapshot.
4. Afterwards the return page shows the filing record and, if the books changed, `changedSinceFiled: true` with the changed sections.
5. While a GSTR-1 filing record exists for a period, invoices and credit notes dated in it cannot be approved or voided (`gst_period_filed`). "Undo" deletes the record (audited), after which the documents can change again.

### 4.3 e-Invoice (IRN) record
1. Settings → Organisation: e-invoicing must be turned on. Settings allows this only for a regular GST registration (`cross-module/gst-returns.test.ts` "allows e-invoicing only for a regular GST registration"). The organisation must be GST-registered.
2. Approve an invoice or credit note for a customer whose treatment is registered business, composition, SEZ, deemed export or overseas. It appears under e-Invoices → Pending.
3. "Prepare JSON" returns the INV-01 1.1 JSON and the list of problems the IRP would reject (§6). With gst:export it can be downloaded as `e-invoice_<number>_for_IRP_upload.json` (a JSON array with one document).
4. The user uploads it on the IRP **outside the app** and copies back the IRN (64 hex), acknowledgement number (digits) and date, and optionally the signed QR code. "Record IRN" stores them. There is one active record per document, and an IRN is unique per organisation.
5. Voiding the document is refused while the IRN is active (`e_invoice_active`). After cancelling on the IRP (allowed within 24 hours there; not enforced here), the user records the cancellation with the reason code (1 Duplicate, 2 Data entry mistake, 3 Order cancelled, 4 Others) and remarks. The document can then be voided.

## 5. Forms, fields and validation

### 5.1 Tax rate — `TaxRateCreateBody` / `TaxRateUpdateBody` ([`gst.schema.ts`](../../backend/src/modules/gst/validators/gst.schema.ts))

| Field | Type | Required | Rules |
|---|---|---|---|
| name | string | Create: yes | 1–100, unique per organisation (case-insensitive) |
| kind | `gst` \| `exempt` \| `nil_rated` \| `non_gst` \| `zero_rated` | Create: yes | Not changeable after create |
| ratePercent | percent string | Create: yes | 0–100, up to 4 decimals; non-zero only for `gst` (`rate_not_allowed`, DB CHECK `tax_rates_zero_unless_gst`); cannot change once used on an invoice or bill line (409) |
| isActive | boolean | Update only | Inactive rates cannot be used on documents (`tax_rate_inactive`) |

There is no version field and no delete endpoint for tax rates.

### 5.2 GSTIN check — `GstinCheckBody`
| Field | Type | Required | Rules |
|---|---|---|---|
| gstin | string | Yes | Trimmed, upper-cased, max 20; result explains `format`, `state`, `pan` or `checksum` problems |

### 5.3 Return period — `ReturnPeriodQuery`, `ReturnsOverviewQuery`, export queries ([`gst-return.schema.ts`](../../backend/src/modules/gst/validators/gst-return.schema.ts))
| Field | Type | Required | Rules |
|---|---|---|---|
| from, to | ISO date | Yes | Exactly one calendar month, or one GST quarter (Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar), year ≥ 2017 (`return_period_invalid`) |
| fy | integer | No | 2017–2100, start year of the GST financial year; default current |
| format (GSTR-1 export) | `json` \| `csv` | Yes | `csv` needs `section` ∈ b2b, b2cl, b2cs, exp, cdnr, cdnur, nil, hsn, docs (else 400) |
| format (GSTR-3B export) | `csv` | No | Default csv |

### 5.4 Filing record — `FilingBody`
| Field | Type | Required | Rules |
|---|---|---|---|
| returnType | `gstr1` \| `gstr3b` | Yes | |
| from, to | ISO date | Yes | A valid return period |
| filedOn | ISO date | Yes | Not in the future (`filed_on_future`); not before the period end (`filed_on_before_period_end`) |
| arn | string \| null | No | Max 30; spaces removed and upper-cased; must be 15 letters/digits (`arn_invalid`) |
| notes | string \| null | No | Max 1000 |

The organisation must be GST-registered (`gst_not_registered`). Only one record per return type and period, and periods may not overlap (409).

### 5.5 e-Invoice record — `EInvoiceRecordBody`, `EInvoiceCancelBody`
| Field | Type | Required | Rules |
|---|---|---|---|
| documentType | `invoice` \| `credit_note` | Yes | |
| documentId | uuid | Yes | Document of this organisation (404 otherwise) |
| irn | string | Yes | 1–80; spaces removed, lower-cased; must be 64 hex characters (`irn_invalid`; DB CHECK `e_invoice_records_irn`); unique per organisation (409) |
| ackNumber | string | Yes | 1–30; digits only after removing spaces (`ack_number_invalid`) |
| ackDate | string | Yes | `YYYY-MM-DD` or with time (India time unless a zone is given); not before the document date, not more than 5 minutes in the future (`ack_date_invalid`) |
| signedQrCode | string \| null | No | Max 8000; dot-separated base64url segments (`signed_qr_invalid`) |
| version (cancel) | integer | Yes | Optimistic lock |
| reason (cancel) | `1`–`4` | Yes | IRP reason code |
| remarks (cancel) | string | Yes | 1–100 |

### 5.6 Identifier schemas exported to other modules
- `GstinSchema`: upper-cased; format `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][A-Z0-9][0-9A-Z]$`; known state code (not 96/97); valid embedded PAN; base-36 weighted check character.
- `PanSchema`: `^[A-Z]{3}[ABCFGHJLPT][A-Z][0-9]{4}[A-Z]$`.
- `PlaceOfSupplySchema`: a state code that can be a place of supply (01–38 except legacy 25 and 28, plus 96 Other Countries and 97 Other Territory).

## 6. Business rules and calculations

1. **Line tax** ([`tax-calculator.ts`](../../backend/src/modules/gst/domain/tax-calculator.ts)). Gross = quantity × rate, rounded to paise. The discount (percent of gross, or an amount) may not exceed gross. Tax-exclusive: taxable = gross − discount. Intra-state: CGST = SGST = round(taxable × rate / 200). Inter-state: IGST = round(taxable × rate / 100).
2. **Tax-inclusive** prices. The entered amount is the gross. An estimate of the taxable value is used to compute the tax, and taxable = gross − tax, so taxable + tax equals the entered amount exactly and CGST always equals SGST.
3. **Round-off**: optional rounding of the document total to the nearest rupee (half up); the difference is returned as `roundOff`. Reverse-charge purchase documents are not rounded and cannot be tax-inclusive (`purchase-document.ts`).
4. **GST allowed** — sales only when the organisation is GST-registered and not on the composition scheme. Purchases only when the supplier's treatment is registered business, SEZ or deemed export, or the document is reverse charge (`gst-treatment.ts` `supplierMayChargeGst`, `document-lines.ts`). Reverse charge needs a GST registration (`reverse_charge_requires_registration`).
5. **Input tax credit** — when registered and not on composition, purchase tax is debited to Input CGST/SGST/IGST. Otherwise it is added to the cost lines (`purchase-posting.ts`). Reverse charge also credits Reverse Charge Payable per component. Blocked credits (s.17(5)) are not modelled (D-11).
6. **Default tax rates** seeded for each new organisation (`constants/tax-rates.ts`, called from `backend/src/modules/organisation-setup.ts`): GST 0, 0.25, 3, 5, 12, 18, 28, 40 %, Exempt, Nil Rated, Non-GST Supply, Zero Rated (Export / SEZ). The 12% and 28% rates are kept for documents dated before the 22 September 2025 rationalisation. The owner must confirm the active set (D-15).
7. **GSTR-1 classification** ([`gstr1.ts`](../../backend/src/modules/gst/domain/gstr1.ts)):
   - A line is *taxable* for kind `gst` or `zero_rated`, *nil rated*, *exempt*, or otherwise *non-GST* (lines without a tax rate count as non-GST and are warned about).
   - Invoices: overseas → EXP (WPAY if any IGST, else WOPAY). Registered, composition, SEZ or deemed export → B2B (invoice type R, SEWP/SEWOP, DE). Inter-state unregistered with invoice total above the B2CL limit → B2CL. Everything else → B2CS, grouped by place of supply, supply type and rate.
   - **B2CL limit**: ₹1,00,000 for invoices dated from 1 August 2024, ₹2,50,000 before (strictly above).
   - Credit notes: registered → CDNR. Overseas → CDNUR (EXPWP/EXPWOP). Against a B2CL-sized inter-state original (judged on the linked invoice if any) → CDNUR B2CL. Otherwise the note reduces B2CS.
   - Table 8 rows by registered/unregistered × inter/intra-state. HSN summary split B2B/B2C by HSN/SAC, UQC and rate; credit notes reduce it. Services use UQC `NA` without a quantity. Units are mapped to UQC codes ([`uqc.ts`](../../backend/src/modules/gst/domain/uqc.ts)); unknown units are reported as OTH with a warning.
   - Table 13: invoice and credit note series (the number without its trailing digits), from/to, total, cancelled (void), net. Includes void documents; drafts excluded.
   - Documents read: invoices and credit notes dated in the period with status not draft and not void.
8. **GSTR-1 warnings**: `gstin_missing`, `place_of_supply_invalid`, `number_too_long` (> 16 characters), `hsn_missing`, `tax_rate_missing`, `zero_rated_domestic`, `uqc_unknown`, `drafts_in_period`. Registration warnings: `not_registered`, `composition_scheme` (composition taxpayers file CMP-08/GSTR-4), `gstin_missing_org`.
9. **GSTR-3B** ([`gstr3b.ts`](../../backend/src/modules/gst/domain/gstr3b.ts)):
   - 3.1(a) taxable, (b) zero-rated (overseas/SEZ), (c) nil/exempt, (e) non-GST, from invoices less credit notes. 3.1(d) inward supplies under reverse charge, from bills less vendor credits.
   - 3.2: inter-state taxable supplies to unregistered/consumer and composition customers by place of supply. The UIN holders list is always empty.
   - 4A: (2) import of services = reverse charge from overseas vendors; (3) other reverse charge; (5) all other ITC from bills, vendor credits (negative) and expenses with status approved or reimbursed. (1), (4), 4B and 4D are zero and marked `modelled: false`. ITC is nil with warning `itc_not_claimable` when the organisation cannot claim it.
   - 5: (a) composition suppliers and exempt/nil lines, (b) non-GST lines, inter/intra-state.
   - Tax payable (information only): output tax on 3.1(a)+(b) minus net ITC per head, and reverse-charge tax paid in cash. The portal's set-off order is not applied.
   - Reconciliation: output, input and reverse-charge amounts per component compared with the period movement of the GST system accounts (`gst-return.repository.ts` `taxLedger`). Any difference gives the `ledger_difference` warning.
10. **Filing snapshot and lock** — the recorded figures (totals per section) are compared with freshly prepared ones using key-sorted JSON. Recording or undoing a filing takes an exclusive advisory lock; document approve/void takes a shared one (`lockFilings`), so they never interleave.
11. **e-Invoice applicability** (`eInvoiceReasons`): e-invoicing enabled; organisation registered; document approved (invoice not draft/void; credit note open or closed); customer treatment in registered business, composition, SEZ, deemed export, overseas.
12. **e-Invoice JSON** ([`e-invoice.ts`](../../backend/src/modules/gst/domain/e-invoice.ts)): `Version 1.1`; `TranDtls.SupTyp` B2B / SEZWP / SEZWOP / EXPWP / EXPWOP / DEXP; `RegRev 'N'`, `IgstOnIntra 'N'`; `DocDtls.Typ` INV or CRN (credit notes carry the original invoice in `RefDtls`). Exports use buyer GSTIN `URP`, state 96 and PIN 999999. Numbers are written as exact JSON number literals from decimal strings (`gst-json.ts`). Problems listed: missing seller GSTIN/state/address/city/PIN or legal name < 3 characters; missing buyer GSTIN/address/city/PIN (non-export); same GSTIN as the seller; document number not matching `^[A-Za-z1-9][A-Za-z0-9/-]{0,15}$`; line without HSN/SAC or description; quantity with more than 3 decimals; line taxable values not adding up to the total.
13. **GST summary** (Reports module, shown under GST): per component (CGST, SGST, IGST, cess), output tax = credit − debit on `output_*` accounts, reverse charge on `reverse_charge_payable`, ITC = debit − credit on `input_*`, net = output + RCM − ITC. Other GST-tagged ledger lines are listed separately.

## 7. Statuses and transitions

### Filing record
A filing record either exists or not for a return type and period.

```mermaid
stateDiagram-v2
  [*] --> not_recorded
  not_recorded --> recorded: record as filed after period end
  recorded --> not_recorded: undo, audited
```

### e-Invoice record

```mermaid
stateDiagram-v2
  [*] --> active: record IRN
  active --> cancelled: record cancellation
  cancelled --> [*]
```

| State | Allowed actions | Effect on the document |
|---|---|---|
| (no record) | Record IRN (gst:edit), if applicable | Document can be voided |
| active | Record cancellation (gst:edit) | Void of the invoice/credit note refused (`e_invoice_active`); a second record refused (`e_invoice_already_recorded`) |
| cancelled | — (cancel again → `e_invoice_not_active`) | A new IRN may be recorded; void allowed |

DB CHECK `e_invoice_records_cancelled`: status cancelled ⇔ `cancelled_at` set.

### Return period status (derived, `overview`)
`upcoming` (today before the period), `current`, `ended` (after the period end). "Record as filed" is offered only for ended periods.

## 8. Roles and permissions

From [`backend/src/platform/permissions/permissions.ts`](../../backend/src/platform/permissions/permissions.ts): `gst` — admin all, accountant all, viewer view, **staff none**.

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| View tax rates, returns, GSTR-1/3B on screen, e-invoice lists, status and JSON preview | gst:view | ✓ | ✓ | — | ✓ |
| Create tax rate | gst:create | ✓ | ✓ | — | — |
| Edit tax rate; record IRN; record IRN cancellation | gst:edit | ✓ | ✓ | — | — |
| Record / undo a filing | gst:approve | ✓ | ✓ | — | — |
| Download GSTR-1 JSON/CSV, GSTR-3B CSV, e-invoice JSON file, GST summary CSV | gst:export | ✓ | ✓ | — | — |
| GST states list, GSTIN check | signed-in session only | ✓ | ✓ | ✓ | ✓ |

`cross-module/gst-returns.test.ts`: "keeps GST returns away from staff; viewers can read but not record or download". Staff cannot list tax rates, so sales and purchase forms show "Rate from item" for them (`frontend/docs/FRONTEND_BACKEND_API_GAPS.md` G-22).

## 9. API endpoints

All under `/api/v1`, session auth, envelope `{ success, data, meta? }`. File downloads return the file body, not the envelope. Sources: [`gst.routes.ts`](../../backend/src/modules/gst/routes/gst.routes.ts), [`gst-return.routes.ts`](../../backend/src/modules/gst/routes/gst-return.routes.ts).

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/tax-rates?active=true\|false` | gst:view | Tax rates (all by default) |
| POST | `/tax-rates` | gst:create | Add a rate |
| PUT | `/tax-rates/:id` | gst:edit | Rename, (de)activate, change unused percentage |
| GET | `/gst/states` | session | GST state codes `{code, name, placeOfSupply}` |
| POST | `/gst/gstin-check` | session | Offline GSTIN check |
| GET | `/gst/returns?fy=` | gst:view | Periods of a financial year with filing records |
| GET | `/gst/returns/gstr1?from&to` | gst:view | Prepared GSTR-1 |
| GET | `/gst/returns/gstr1/export?from&to&format=json\|csv&section=` | gst:export | `GSTR1_DRAFT_<gstin>_<MMYYYY>.json` or `GSTR1_<MMYYYY>_<section>.csv` |
| GET | `/gst/returns/gstr3b?from&to` | gst:view | Prepared GSTR-3B |
| GET | `/gst/returns/gstr3b/export?from&to` | gst:export | `GSTR3B_<MMYYYY>.csv` |
| POST | `/gst/returns/filings` | gst:approve | Record a filing (201) |
| DELETE | `/gst/returns/filings/:id` | gst:approve | Undo a filing (204) |
| GET | `/gst/e-invoices/pending?from&to&page&pageSize` | gst:view | Documents awaiting an IRN; `meta.eInvoicingEnabled` |
| GET | `/gst/e-invoices?status=active\|cancelled&from&to&page` | gst:view | Recorded IRNs |
| GET | `/gst/e-invoices/documents/:documentType/:id` | gst:view | e-Invoice status of a document |
| GET | `/gst/e-invoices/documents/:documentType/:id/json?format=json\|file` | gst:view (file: gst:export) | INV-01 JSON and problems |
| GET | `/gst/e-invoices/:id` | gst:view | One record |
| POST | `/gst/e-invoices` | gst:edit | Record IRN (201) |
| POST | `/gst/e-invoices/:id/cancel` | gst:edit | Record cancellation |
| GET | `/reports/gst-summary?from&to[&format=csv]` | gst:view (CSV: gst:export) | GST summary from the ledger (Reports module) |

**Main shapes**
- `TaxRate`: `id, name, kind, ratePercent, isActive` (`dto/gst.dto.ts`).
- `GstinCheck`: `gstin, valid, problem, message, stateCode, stateName, pan, verifiedWithGstn: false`.
- `POST /gst/returns/filings`
  ```json
  { "returnType": "gstr1", "from": "2026-11-01", "to": "2026-11-30", "filedOn": "2026-12-11", "arn": "AA2711260123456" }
  ```
  → `Filing { id, returnType, periodStart, periodEnd, arn, filedOn, notes, recordedBy, recordedAt, enteredManually: true, verifiedWithGstPortal: false }`.
- `GET /gst/returns/gstr1` → `{ returnType, period{from,to,kind,label,fp}, gstin, legalName, b2clLimit, b2clLimitCurrent, b2b, b2cl, b2cs, exp, cdnr, cdnur, nil, hsn, documentsIssued, liability, warnings[], filing{…, changedSinceFiled, changedSections[]} | null, preparedAt, note }`.
- `GET /gst/returns/gstr3b` → `{ …period, outward[], interState{unregistered, composition, uinHolders}, itc{available, reversed, net, ineligible}, exemptInward[], taxPayable[], reconciliation[], reconciled, itcClaimable, warnings, filing, note }`.
- `POST /gst/e-invoices`
  ```json
  { "documentType": "invoice", "documentId": "…", "irn": "<64 hex>", "ackNumber": "112610012345678", "ackDate": "2026-12-01T10:15" }
  ```
  → `EInvoiceRecord { id, documentType, documentId, documentNumber, documentDate, documentStatus, documentTotal, customerId, customerName, irn, ackNumber, ackDate, signedQrCode, status, cancelReason, cancelReasonLabel, cancelRemarks, cancelledAt, cancelledBy, recordedBy, recordedAt, version, enteredManually: true, verifiedWithIrp: false }`.
- e-Invoice payload → `{ documentType, documentId, documentNumber, schemaVersion: "1.1", json, problems[{field, message}], ready, note }`.

## 10. Data model

Schemas: [`gst.prisma`](../../backend/prisma/tenant/schema/gst.prisma), [`gst-returns.prisma`](../../backend/prisma/tenant/schema/gst-returns.prisma). GST settings fields live in `org_settings` ([`settings.prisma`](../../backend/prisma/tenant/schema/settings.prisma): `gst_registered`, `composition_scheme`, `gstin`, `state_code`, `e_invoicing_enabled`, `gst_filing_frequency` monthly|quarterly, plus `prices_include_tax`, `round_off_totals`) and are owned by M16.

| Table | Key columns | Notes |
|---|---|---|
| `tax_rates` | name/name_key, kind (`tax_kind`), rate_percent NUMERIC(7,4), is_active | Unique (org, name_key). CHECKs `tax_rates_rate` (0–100), `tax_rates_zero_unless_gst`, `tax_rates_name_key`. Referenced (ON DELETE RESTRICT) by items and every document line |
| `gst_return_filings` | return_type (gstr1, gstr3b), period_start, period_end, arn, filed_on, summary JSON, notes, recorded_by, created_at | Unique (org, return_type, period_start). CHECK `gst_return_filings_period` (end ≥ start). No update; delete = undo |
| `e_invoice_records` | document_type, invoice_id / credit_note_id, irn CHAR(64), ack_number, ack_date, signed_qr_code, status, cancel_reason, cancel_remarks, cancelled_at, recorded_by, cancelled_by, version | Unique (org, irn). CHECKs `e_invoice_records_irn` (`^[0-9a-f]{64}$`), `e_invoice_records_document` (exactly one document id matching the type), `e_invoice_records_cancelled` |

Document lines store their own snapshot of `hsn_sac`, `tax_rate_percent`, taxable and CGST/SGST/IGST amounts; documents store `place_of_supply`, `supply_type`, `gst_treatment`, `customer_gstin` (or vendor fields) and `reverse_charge` (bills, vendor credits). Returns are built from these snapshots, so a later change to a tax rate or customer does not change issued documents.

```mermaid
erDiagram
  TAX_RATES ||--o{ ITEMS : "default for"
  TAX_RATES ||--o{ INVOICE_LINES : "applied on"
  TAX_RATES ||--o{ BILL_LINES : "applied on"
  INVOICES ||--o{ E_INVOICE_RECORDS : "IRN records"
  CREDIT_NOTES ||--o{ E_INVOICE_RECORDS : "IRN records"
  ORG_SETTINGS ||--o{ GST_RETURN_FILINGS : "registration and frequency"
  GST_RETURN_FILINGS {
    string return_type
    date period_start
    date period_end
    string arn
    date filed_on
    json summary
  }
  E_INVOICE_RECORDS {
    string irn
    string ack_number
    datetime ack_date
    string status
  }
```

## 11. Dependencies on other modules

**Exports used elsewhere** ([`index.ts`](../../backend/src/modules/gst/index.ts)):
- `calculateTaxDocument`, `supplyTypeOf` — Sales (M03), Purchases (M04), Expenses (M10), via `shared/document-lines.ts`, `sales-document.ts`, `purchase-document.ts`, `expense.service.ts`.
- `GstinSchema`, `PanSchema`, `PlaceOfSupplySchema` — Customers (M01), Vendors (M02), Employees (M11), sales/purchase/order/recurring validators.
- `gstTreatmentProblems`, `defaultStateCode`, `supplierMayChargeGst`, `FOREIGN_STATE_CODE`.
- `taxRateService` — items (M07), projects (M12), `organisation-setup.ts` (seeding).
- `assertGstAllowsDocumentChange` — Sales `invoice.service.ts` and `credit-note.service.ts` on approve and void.

**Uses**: Settings (M16) for registration, GSTIN, state, frequency and e-invoicing flag; Security (M14) `auditService`; it reads the GST system accounts' ledger movements directly in `gst-return.repository.ts`. The GST summary endpoint belongs to Reports (M09).

Related docs: [M03-sales.md](M03-sales.md), [M04-purchases.md](M04-purchases.md), [M05-accounting.md](M05-accounting.md), [M09-reports.md](M09-reports.md), [M15-integrations-apis.md](M15-integrations-apis.md), [M16-settings.md](M16-settings.md).

**Events**: the GST module emits no outbox events. Audit actions: `tax_rate.created`, `tax_rate.updated`, `gst_return.filing_recorded`, `gst_return.filing_undone`, `invoice.irn_recorded` / `credit_note.irn_recorded`, `invoice.irn_cancellation_recorded` / `credit_note.irn_cancellation_recorded`.

## 12. Notifications, jobs and integrations

- No background jobs, reminders or due-date notifications for GST returns.
- **Not connected**: GST portal / GSP (no filing, no GSTR-2A/2B import, no ITC matching), IRP (no IRN generation or cancellation, no QR generation), e-way bill portal, GSTN taxpayer search. These are listed as not connected on the Integrations page (`frontend/src/modules/integrations/pages/IntegrationsPage.tsx`) and recorded as blocker B-04 ("never to be simulated as successful") in `backend/docs/decisions/DECISION_LOG.md`.
- The downloaded GSTR-1 JSON is a **draft**. The route says to import and validate it in the GST offline tool before uploading it yourself.

## 13. Errors and edge cases

| HTTP | Code (`details.rule`) | When |
|---|---|---|
| 400 | VALIDATION_FAILED / BAD_REQUEST | Schema errors; CSV export without `section`; unknown section |
| 404 | RESOURCE_NOT_FOUND | Tax rate, filing record, e-invoice record, invoice or credit note not in this organisation |
| 409 | CONFLICT | Changing the percentage of a used rate; overlapping filing |
| 409 | DUPLICATE_RECORD | Same rate name; filing already recorded for the period; IRN already recorded |
| 409 | CONCURRENT_UPDATE | Stale `version` on IRN cancellation |
| 422 | rate_not_allowed, tax_rate_unknown, tax_rate_inactive | Tax rates |
| 422 | gst_not_applicable, reverse_charge_requires_registration, reverse_charge_tax_inclusive, organisation_state_required, place_of_supply_required | Document tax (raised in shared/sales/purchase code using this module) |
| 422 | return_period_invalid | Not a month or GST quarter |
| 422 | gst_not_registered | JSON download or filing without GST registration/GSTIN |
| 422 | filed_on_future, filed_on_before_period_end, arn_invalid | Filing |
| 422 | gst_period_filed | Approve/void an invoice or credit note in a filed GSTR-1 period |
| 422 | e_invoice_not_applicable (with `reasons[]`), e_invoice_already_recorded, e_invoice_not_active, e_invoice_active | e-Invoicing |
| 422 | irn_invalid, ack_number_invalid, ack_date_invalid, signed_qr_invalid | IRN entry |

Tax calculator errors (`TaxCalculationError`: quantity ≤ 0, negative rate, rate outside 0–100, discount > 100% or > line amount, no lines) are raised with the line index and turned into 422 `line_invalid` ("Line n: …") by `document-lines.ts`.

## 14. Search, filters, exports and reports

- Tax rates: `active=true` returns active rates only; the Tax rates page filters by status and kind client-side.
- Returns: by GST financial year; each return for one period.
- e-Invoices: pending and recorded lists filter by document date range and status, paginated (max 200).
- Exports: GSTR-1 offline JSON (draft), GSTR-1 CSV per section, GSTR-3B CSV, e-invoice JSON file, GST summary CSV — all need gst:export.
- Reports elsewhere: GST summary (`/reports/gst-summary`, M09) is not a return. Its note says GSTR-1/3B are prepared under GST → Returns and filed by the user.

## 15. Tests

- Backend unit: [`backend/tests/unit/gst.test.ts`](../../backend/tests/unit/gst.test.ts) (GSTIN/PAN, state codes, tax calculation incl. ₹50,000 @ 18% = ₹59,000, discounts, inclusive prices, round-off, errors); [`backend/tests/unit/gst-returns.test.ts`](../../backend/tests/unit/gst-returns.test.ts) (periods, B2CL limits, classification, buildGstr1, exact JSON, UQC, references, e-invoice JSON, buildGstr3b).
- Backend integration: [`backend/tests/integration/master-data.test.ts`](../../backend/tests/integration/master-data.test.ts) (GST fields on parties, tax rates).
- Backend cross-module: [`backend/tests/cross-module/gst-returns.test.ts`](../../backend/tests/cross-module/gst-returns.test.ts) (settings, GSTR-1/3B for November 2026, downloads, permissions, filing records and lock, isolation, e-invoice records and void guard); GST posting is also exercised in `order-to-cash.test.ts`, `procure-to-pay.test.ts`, `expenses.test.ts`.
- Frontend e2e: [`frontend/e2e/gst.spec.ts`](../../frontend/e2e/gst.spec.ts) (summary, GSTIN checker, tax rates), [`frontend/e2e/gst-returns.spec.ts`](../../frontend/e2e/gst-returns.spec.ts) (returns, GSTR-3B filing and undo, e-invoicing flow).

## 16. Known limitations and gaps

1. **No GST portal, IRP, e-way bill or GSTN connection** (External Dependency, B-04). Filing, IRN generation/cancellation and e-way bills happen outside the app. CORREM BOOKS only prepares data and records what the user reports.
2. GSTR-1: no amendments, advances (AT/ATADJ), debit notes, cess, or reverse-charge outward supplies (B2B `reverseCharge` is always N).
3. GSTR-3B: import of goods, ISD, ITC reversals, ineligible ITC, UIN holders and blocked credits (s.17(5), D-11) are not modelled (zero, `modelled: false`).
4. No GSTR-2A/2B reconciliation, GSTR-9, CMP-08 or GSTR-4. Composition taxpayers only get a warning.
5. TDS/TCS under GST: not implemented.
6. The tax rate "used" check only looks at invoice and bill lines. A rate used only on credit notes, vendor credits, expenses or other documents can still have its percentage changed (those documents keep their stored percentage). There is no delete; deactivate instead.
7. HSN/SAC length is not enforced by turnover (items accept 4, 6 or 8 digits; see M07).
8. Default rate list (D-15) needs owner confirmation against current notifications.
