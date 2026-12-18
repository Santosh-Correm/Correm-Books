# Frontend ↔ backend API integration matrix

Date: 2026-12-18. Generated from the code: every `api.GET/POST/PUT/PATCH/DELETE` call in `src/` was
matched against `backend/docs/api/openapi.json`.

## Summary

| | Count |
|---|---|
| Operations in the backend contract | 281 |
| Called through the typed client | 267 |
| Reached another way (see below) | 7 |
| Not used by the browser, by design | 7 |
| Calls to endpoints that do not exist in the contract | **0** |

The typed client (`openapi-fetch` with `src/api/schema.d.ts`) refuses at compile time any path, parameter
or body that is not in the contract, so the frontend cannot invent an endpoint.

## Endpoints reached outside the typed client

| Endpoint | How |
|---|---|
| `GET /api/auth/sso/start` | Browser redirect on 401 and from the sign-in error page (`src/api/session-redirect.ts`) |
| `GET /api/v1/customers/export`, `GET /api/v1/vendors/export` | Download link "Export all as CSV" (shown with the `export` permission) |
| `GET /api/v1/employees/export` | Download link "Export as CSV" in the employee list's actions menu (shown with `employees:export`); the file leaves out PAN and bank account numbers |
| `POST /api/v1/attachments` | Binary upload (`uploadBinary` in `src/api/client.ts`); the backend checks the file type from its bytes |
| `GET /api/v1/attachments/{id}/download` | Download link in the attachments panel |
| `GET /api/auth/sso/callback` | Followed by the browser during suite sign-in; handled by the backend |

## Not used by the browser, by design

| Endpoint | Why |
|---|---|
| `GET /api/public/suite/orgs/{id}/summary`, `…/export`, `DELETE …/delete` | Signed server-to-server calls from Correm Suite, never from a browser |
| `GET /api/v1/invoices/{id}/journal` | The journal tab uses `GET /journals?sourceType=…&sourceId=…`, which works for every document type |
| `GET /api/v1/bank-statement-lines/{id}` | Lines are shown from the paged list |
| `GET /api/v1/attachments/{id}` | Metadata comes from the list; the file from `/download` |
| `GET /api/v1/time-entries/{id}` | A time entry is edited from the row already loaded in the timesheet list |

## Calls by module

Paths are under `/api/v1` unless they start with `/api/`. A module that lists another module's endpoint
uses it for a lookup (for example accounts in a payment form).

| Module or shared folder | Endpoints |
|---|---|
| accounting | `GET /accounting/integrity`, `GET /accounts`, `POST /accounts`, `DELETE /accounts/{id}`, `GET /accounts/{id}`, `PUT /accounts/{id}`, `GET /budgets`, `POST /budgets`, `DELETE /budgets/{id}`, `GET /budgets/{id}`, `PUT /budgets/{id}`, `GET /budgets/{id}/vs-actuals`, `GET /budgets/fiscal-years`, `GET /budgets/prefill`, `GET /customers/{id}`, `GET /journals`, `POST /journals`, `GET /journals/{id}`, `POST /journals/{id}/reverse`, `GET /reports/general-ledger`, `GET /reports/trial-balance`, `GET /settings/organisation`, `GET /vendors/{id}` |
| app: providers | `GET /me`, `GET /settings/preferences/me`, `PUT /settings/preferences/me` |
| app: system-pages | `GET /api/auth/dev/fixtures`, `POST /api/auth/dev/login` |
| automation | `GET /bills`, `GET /expenses`, `GET /invoices` |
| banking | `GET /accounts`, `GET /bank-accounts`, `POST /bank-accounts`, `GET /bank-accounts/{accountId}`, `PUT /bank-accounts/{accountId}/details`, `GET /bank-accounts/{accountId}/reconciliations`, `POST /bank-accounts/{accountId}/reconciliations`, `GET /bank-accounts/{accountId}/statements`, `POST /bank-accounts/{accountId}/statements`, `GET /bank-accounts/{accountId}/transactions`, `DELETE /bank-reconciliations/{id}`, `GET /bank-reconciliations/{id}`, `PUT /bank-reconciliations/{id}`, `POST /bank-reconciliations/{id}/complete`, `PUT /bank-reconciliations/{id}/lines`, `POST /bank-reconciliations/{id}/undo`, `DELETE /bank-statement-lines/{id}`, `POST /bank-statement-lines/{id}/categorize`, `POST /bank-statement-lines/{id}/exclude`, `POST /bank-statement-lines/{id}/match`, `POST /bank-statement-lines/{id}/restore`, `GET /bank-statement-lines/{id}/suggestions`, `POST /bank-statement-lines/{id}/uncategorize`, `GET /bank-transfers`, `POST /bank-transfers`, `GET /bank-transfers/{id}`, `POST /bank-transfers/{id}/void`, `GET /bills`, `GET /invoices` |
| customers | `GET /customers`, `POST /customers`, `DELETE /customers/{id}`, `GET /customers/{id}`, `PUT /customers/{id}`, `GET /customers/{id}/statement`, `POST /customers/{id}/status`, `GET /customers/duplicate-check`, `POST /customers/import` |
| dashboard | `GET /audit-logs`, `GET /bank-accounts`, `GET /invoices`, `GET /reports/cash-flow`, `GET /reports/payables-ageing`, `GET /reports/profit-and-loss`, `GET /reports/receivables-ageing` |
| employees | `GET /employees`, `POST /employees`, `DELETE /employees/{id}`, `GET /employees/{id}`, `PUT /employees/{id}`, `POST /employees/{id}/activate`, `POST /employees/{id}/deactivate`, `GET /employees/{id}/payroll-history`, `GET /employees/departments`, `GET /payroll-runs`, `POST /payroll-runs`, `DELETE /payroll-runs/{id}`, `GET /payroll-runs/{id}`, `PUT /payroll-runs/{id}`, `POST /payroll-runs/{id}/approve`, `POST /payroll-runs/{id}/pay`, `POST /payroll-runs/{id}/void`, `GET /payroll-runs/defaults` |
| expenses | `GET /accounts`, `GET /customers/{id}`, `GET /expenses`, `POST /expenses`, `DELETE /expenses/{id}`, `GET /expenses/{id}`, `PUT /expenses/{id}`, `POST /expenses/{id}/approve`, `POST /expenses/{id}/reimbursement`, `POST /expenses/{id}/reimbursement/void`, `POST /expenses/{id}/reject`, `POST /expenses/{id}/submit`, `POST /expenses/{id}/void`, `GET /journals`, `GET /tax-rates`, `GET /vendors/{id}` |
| gst | `POST /gst/gstin-check`, `GET /reports/gst-summary`, `GET /settings/organisation`, `GET /tax-rates`, `POST /tax-rates`, `PUT /tax-rates/{id}` |
| inventory | `GET /accounts`, `GET /items`, `POST /items`, `DELETE /items/{id}`, `GET /items/{id}`, `PUT /items/{id}`, `POST /items/{id}/status`, `GET /tax-rates` |
| projects | `GET /accounts`, `GET /customers/{id}`, `GET /projects`, `POST /projects`, `DELETE /projects/{id}`, `GET /projects/{id}`, `PUT /projects/{id}`, `POST /projects/{id}/activate`, `POST /projects/{id}/deactivate`, `POST /projects/{id}/invoice`, `POST /projects/{id}/staff`, `DELETE /projects/{id}/staff/{staffId}`, `PUT /projects/{id}/staff/{staffId}`, `GET /projects/{id}/summary`, `POST /projects/{id}/tasks`, `DELETE /projects/{id}/tasks/{taskId}`, `PUT /projects/{id}/tasks/{taskId}`, `GET /projects/staff-options`, `GET /time-entries`, `POST /time-entries`, `DELETE /time-entries/{id}`, `PUT /time-entries/{id}` |
| purchases | `GET /accounts`, `GET /bills`, `POST /bills`, `DELETE /bills/{id}`, `GET /bills/{id}`, `PUT /bills/{id}`, `POST /bills/{id}/approve`, `GET /bills/{id}/returnable-quantities`, `POST /bills/{id}/void`, `GET /items/{id}`, `GET /purchase-orders`, `POST /purchase-orders`, `DELETE /purchase-orders/{id}`, `GET /purchase-orders/{id}`, `PUT /purchase-orders/{id}`, `POST /purchase-orders/{id}/bill`, `POST /purchase-orders/{id}/close`, `POST /purchase-orders/{id}/issue`, `POST /purchase-orders/{id}/reopen`, `POST /purchase-orders/{id}/void`, `GET /purchase-returns`, `POST /purchase-returns`, `DELETE /purchase-returns/{id}`, `GET /purchase-returns/{id}`, `PUT /purchase-returns/{id}`, `POST /purchase-returns/{id}/mark-returned`, `POST /purchase-returns/{id}/vendor-credit`, `POST /purchase-returns/{id}/void`, `GET /recurring-bills`, `POST /recurring-bills`, `DELETE /recurring-bills/{id}`, `GET /recurring-bills/{id}`, `PUT /recurring-bills/{id}`, `POST /recurring-bills/{id}/generate`, `POST /recurring-bills/{id}/resume`, `POST /recurring-bills/{id}/stop`, `GET /vendor-credits`, `POST /vendor-credits`, `DELETE /vendor-credits/{id}`, `GET /vendor-credits/{id}`, `PUT /vendor-credits/{id}`, `POST /vendor-credits/{id}/applications`, `DELETE /vendor-credits/{id}/applications/{subId}`, `POST /vendor-credits/{id}/approve`, `POST /vendor-credits/{id}/refunds`, `POST /vendor-credits/{id}/refunds/{subId}/void`, `POST /vendor-credits/{id}/void`, `GET /vendor-payments`, `POST /vendor-payments`, `GET /vendor-payments/{id}`, `POST /vendor-payments/{id}/allocations`, `POST /vendor-payments/{id}/void`, `GET /vendors/{id}` |
| reports | `GET /reports/balance-sheet`, `GET /reports/cash-flow`, `GET /reports/customer-balances`, `GET /reports/general-ledger`, `GET /reports/gst-summary`, `GET /reports/payables-ageing`, `GET /reports/profit-and-loss`, `GET /reports/purchases-by-vendor`, `GET /reports/receivables-ageing`, `GET /reports/sales-by-customer`, `GET /reports/trial-balance`, `GET /reports/vendor-balances`, `GET /settings/organisation` |
| sales | `GET /accounts`, `GET /credit-notes`, `POST /credit-notes`, `DELETE /credit-notes/{id}`, `GET /credit-notes/{id}`, `PUT /credit-notes/{id}`, `POST /credit-notes/{id}/applications`, `DELETE /credit-notes/{id}/applications/{subId}`, `POST /credit-notes/{id}/approve`, `POST /credit-notes/{id}/refunds`, `POST /credit-notes/{id}/refunds/{subId}/void`, `POST /credit-notes/{id}/void`, `GET /customer-payments`, `POST /customer-payments`, `GET /customer-payments/{id}`, `POST /customer-payments/{id}/allocations`, `POST /customer-payments/{id}/void`, `GET /customers/{id}`, `GET /delivery-challans`, `POST /delivery-challans`, `DELETE /delivery-challans/{id}`, `GET /delivery-challans/{id}`, `PUT /delivery-challans/{id}`, `POST /delivery-challans/{id}/deliver`, `POST /delivery-challans/{id}/invoice`, `POST /delivery-challans/{id}/issue`, `POST /delivery-challans/{id}/reopen`, `POST /delivery-challans/{id}/return`, `POST /delivery-challans/{id}/void`, `GET /estimates`, `POST /estimates`, `DELETE /estimates/{id}`, `GET /estimates/{id}`, `PUT /estimates/{id}`, `POST /estimates/{id}/accept`, `POST /estimates/{id}/convert`, `POST /estimates/{id}/decline`, `POST /estimates/{id}/mark-sent`, `GET /invoices`, `POST /invoices`, `DELETE /invoices/{id}`, `GET /invoices/{id}`, `PUT /invoices/{id}`, `POST /invoices/{id}/approve`, `POST /invoices/{id}/mark-sent`, `POST /invoices/{id}/void`, `GET /items/{id}`, `GET /recurring-invoices`, `POST /recurring-invoices`, `DELETE /recurring-invoices/{id}`, `GET /recurring-invoices/{id}`, `PUT /recurring-invoices/{id}`, `POST /recurring-invoices/{id}/generate`, `POST /recurring-invoices/{id}/resume`, `POST /recurring-invoices/{id}/stop`, `GET /sales-orders`, `POST /sales-orders`, `DELETE /sales-orders/{id}`, `GET /sales-orders/{id}`, `PUT /sales-orders/{id}`, `POST /sales-orders/{id}/close`, `POST /sales-orders/{id}/confirm`, `POST /sales-orders/{id}/invoice`, `POST /sales-orders/{id}/reopen`, `POST /sales-orders/{id}/void` |
| security | `GET /audit-logs`, `GET /audit-logs/{id}`, `GET /sessions`, `DELETE /sessions/{id}` |
| settings | `GET /audit-logs`, `PUT /settings/lock-date`, `GET /settings/number-series`, `PUT /settings/number-series/{documentType}`, `GET /settings/organisation`, `PUT /settings/organisation`, `POST /settings/payment-terms`, `DELETE /settings/payment-terms/{id}`, `PUT /settings/payment-terms/{id}`, `PUT /settings/preferences/me` |
| shared: common | `GET /attachments`, `DELETE /attachments/{id}`, `GET /audit-logs`, `GET /journals` |
| shared: forms | `GET /accounts`, `GET /customers`, `POST /gst/gstin-check`, `GET /gst/states`, `GET /items`, `GET /settings/organisation`, `GET /settings/payment-terms`, `GET /tax-rates`, `GET /vendors` |
| shared: layout | `POST /api/auth/logout`, `GET /bills`, `GET /customers`, `GET /estimates`, `GET /expenses`, `GET /invoices`, `GET /items`, `GET /vendors` |
| shared: party | `GET /bills`, `GET /credit-notes`, `GET /customer-payments`, `GET /estimates`, `GET /expenses`, `GET /invoices`, `GET /purchase-orders`, `GET /sales-orders`, `GET /vendor-credits`, `GET /vendor-payments` |
| shared: trade | `GET /accounts`, `GET /bills`, `GET /bills/{id}`, `GET /customers/{id}`, `GET /invoices`, `GET /invoices/{id}`, `GET /items/{id}`, `GET /vendors/{id}` |
| vendors | `GET /vendors`, `POST /vendors`, `DELETE /vendors/{id}`, `GET /vendors/{id}`, `PUT /vendors/{id}`, `GET /vendors/{id}/statement`, `POST /vendors/{id}/status`, `GET /vendors/duplicate-check`, `POST /vendors/import` |

## Request rules applied to every call

- Same-origin requests with the `__Host-` session cookie; mutations add `X-App-Request: 1`.
- 401 → suite sign-in; 403 `NO_ACCESS` (no seat or subscription) → the suite's "No access" page; 410 → "Organisation deleted"; 404 → not found (also for other organisations' ids).
- Errors show the backend message and request id; field errors from `VALIDATION_FAILED` are placed on the form fields.
- `CONCURRENT_UPDATE` (someone else saved first) asks the user to reload; nothing is overwritten.
- Reads are retried at most twice, and only after network errors or 5xx (never 4xx); **mutations are never retried automatically**.
- `Idempotency-Key` is sent on customer and vendor payments, refunds, reimbursements, bank categorisation and transfers; it is reused when the user retries and renewed after success or `IDEMPOTENCY_KEY_REUSED`.
