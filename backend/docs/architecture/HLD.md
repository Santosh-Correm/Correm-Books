# High-level design

## Place in the Correm Suite

CORREM BOOKS is one app of the Correm Suite. Nginx gives it its own subdomain. The central platform owns
sign-in (SSO), organisations, seats, the app registry and the operator console. The app has **no login
screen**: it accepts the suite's signed sign-in assertion, then keeps its own `__Host-` session cookie
(HttpOnly, Secure, SameSite). Calls between the platform and the app are signed with the app secret in both
directions. Nothing is trusted for coming from inside the server.

```
browser ──▶ nginx ──▶ frontend (static) ──▶ /api ──▶ backend (this repository)
                                               │
                     suite platform ◀─signed──┤──signed─▶ suite platform (lifecycle, export, delete)
                                               │
                      PostgreSQL: control DB + one DB per organisation
                      Redis: rate limits, job queue        Disk: <DATA_DIR>/orgs/<id>/
```

## Processes

| Process | Entry | Does |
|---|---|---|
| API | `src/server.ts` | HTTP API (`/api/auth`, `/api/v1`, `/public/suite`), health at `/health` |
| Worker | `src/worker.ts` | Delivers outbox events to handlers, runs background jobs (BullMQ on Redis). Repeating jobs on the `maintenance` queue (`src/jobs/schedulers/schedules.ts`): outbox sweep, housekeeping, and `recurring.sweep` every 15 minutes, which makes the due recurring invoices and bills of every active organisation as the system actor |
| Migrator | `npm run migrate` | Control and per-organisation migrations; production waits for owner approval |

## Request path (`/api/v1`)

1. Request id, structured log (tokens masked), security headers, `no-store`.
2. CORS allow-list. CSRF guard: a mutation must come from the app's origin or carry `X-App-Request: 1`, else 403.
3. JSON body limit 1 MB. Attachment uploads use their own raw-body parser with a configured size limit.
4. Session from the `__Host-` cookie, or 401 (never data). The organisation comes from the session.
   Deleted organisation → 410. No seat or subscription → the suite's "No access" page (403 `NO_ACCESS`).
5. Role → permission check per route (`resource:action`) on the server. Attachments also check the
   permission of the record they belong to; invoicing a project also needs `sales:create`. Employees and
   payroll are their own resources, for admin and accountant only (D-49).
6. Validation (zod). Controller → service → repository on the organisation's own database.
7. Envelope `{ success, data, meta }` or `{ success:false, error:{ code, message, details, requestId } }`.
   Stack traces never leave the server.

## Business modules

`src/modules/<module>` with routes · controllers · services · repositories · validators · dto · domain ·
events. Modules use each other **only through `index.ts`**. The dependency graph (in
[CROSS_MODULE_COMMUNICATION_AUDIT.md](../audit/CROSS_MODULE_COMMUNICATION_AUDIT.md)) is acyclic:
customers never import sales, and accounting never imports its dependants.

How modules communicate:

| Mechanism | Used for |
|---|---|
| Direct call through `index.ts`, inside the caller's transaction (`TxContext`) | Anything that must be atomic: posting a document, applying a payment, creating an invoice from an order, categorising a bank line as a payment, making a draft invoice from a project (`invoiceService.createIn`) |
| Read-only lookup | Projects read employees only through `employeeLookup`, exported by the employees module's `index.ts` (id, number, name, active). Budgets, inside accounting, read posted ledger lines with `accountMonthlyTotals` |
| Posting service (single ledger writer) | Every journal entry: idempotency key per document action, balanced, lock date, reversal with hooks. Payroll approval and payment post through it like any document |
| Scheduled job (`recurring.sweep`) | The worker calls the sales and purchases recurring services for each active organisation; they create documents through the normal invoice and bill services, at most once per profile and occurrence date |
| Reversal hooks (`postingService.onReverse`) | Accounting tells banking before a reversal (refuse reconciled entries, release statement lines) without depending on it |
| Transactional outbox (`emitEvent`) | Facts for other parts and future integrations (`sales.invoice.approved`, `documents.attachment.added`, …), written in the same transaction, delivered at least once, handled at most once |

## Money and the ledger

- Decimal arithmetic only (`decimal.js`, 40 digits, half-up), stored as `NUMERIC(20,4)`, shown with 2 decimals.
- Documents compute their totals on the server. GST is CGST+SGST within a state and IGST across states,
  by place or source of supply. Reverse charge and composition follow D-rules in the decision log.
- A document moves money only when approved. Approval posts one journal entry through the posting
  service. Voiding posts a reversal dated on the document date. Database triggers keep the ledger
  balanced, append-only and closed before the lock date.
- Non-posting documents (estimates, sales and purchase orders) feed posting documents through line links.
  Delivery challans, purchase returns, recurring profiles and project time also post nothing themselves:
  they make draft invoices, bills or vendor credits, which post when approved.
- Payroll is manual (D-50, B-03): the user types each earning and deduction; approval posts Dr salary
  expense / Cr net pay payable / Cr deductions payable, payment posts Dr payable / Cr bank or cash, and void
  reverses what was posted. No PF, ESI, professional tax or TDS is calculated.
- Budget vs Actuals is computed in SQL from posted ledger lines (reversals included), never in the browser.

## Data and files

See [DATABASE_DESIGN.md](../database/DATABASE_DESIGN.md). Organisation deletion (signed platform call)
drops the organisation database and its file folder. Afterwards the organisation gets 410.

## Deployment (target)

A Docker image runs as a non-root user (uid 1000) with `restart: always` and RAM/CPU limits. Only
`127.0.0.1:<frontend port>` and `127.0.0.1:<gateway port>` are published, and databases publish no port.
Data lives under `/var/data/correm-books/`, owned by 1000:1000, with a nightly backup and health checks.
Configuration comes from server environment files only. Nothing goes live without the owner's approval.
The container files are not yet written. Docker is not available on the development machine to verify them.
