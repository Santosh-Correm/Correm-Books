# CORREM BOOKS — Security and audit controls

> How the Correm Suite security rules are met, where the code is, and which test proves it. Last verified
> 2026-12-23 against `backend/src/app.ts`, `backend/src/platform/*`, `backend/src/common/security/*` and
> `backend/src/config/env.ts`. Consolidates `backend/docs/security/SECURITY_DESIGN.md` (kept as the detailed
> note, with rule-by-rule test references). User-facing screens: [M14-security-users.md](modules/M14-security-users.md).

## 1. Identity and sign-in

- **No login screen.** The app has no password, sign-up or login screen of its own. Identity comes from Correm Suite.
- **Sign-in flow** (`backend/src/platform/sso/sso.routes.ts`):
  - `GET /api/auth/sso/start` redirects to the suite's authorise URL with a one-time `state` and `nonce`. The state
    is bound to this browser by the short-lived `__Host-cb_sso` cookie.
  - `GET /api/auth/sso/callback` verifies the signed assertion: issuer, audience = app id, expiry, nonce and single
    use (`used_assertions`). It also checks the organisation's seat, creates a server-side session and redirects back.
- **Development sign-in.** `AUTH_MODE=dev` registers fixture sign-in routes for the test organisations 9001 and 9002.
  The configuration refuses it with `NODE_ENV=production`, and unless both `HOST` and `APP_BASE_URL` are loopback.
  Mock authentication therefore cannot be switched on in production.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as CORREM BOOKS gateway
  participant S as Correm Suite
  B->>A: GET /api/auth/sso/start?returnTo=/sales/invoices
  A->>B: 302 to suite authorise URL with state and nonce, Set-Cookie __Host-cb_sso
  B->>S: sign in to the suite if needed
  S->>B: 302 to /api/auth/sso/callback with signed assertion
  B->>A: GET callback with assertion and __Host-cb_sso
  A->>A: verify issuer, audience, expiry, nonce, single use, state
  A->>S: seat and subscription check
  alt no seat
    A->>B: 302 to suite No access page
  else ok
    A->>B: Set-Cookie __Host-cb_session HttpOnly Secure SameSite, 302 to returnTo
  end
```

## 2. Sessions

| Property | Value |
|---|---|
| Cookie | `__Host-cb_session` (`backend/src/platform/session/cookies.ts`): `HttpOnly; Secure; Path=/; SameSite=Lax`, no `Domain`. Only `__Host-` cookies are ever issued. |
| Token | Random, 256-bit; only its SHA-256 hash is stored (`sessions` in the control database). Never returned in a response body. |
| Expiry | Idle `SESSION_IDLE_MINUTES` (30), absolute `SESSION_ABSOLUTE_HOURS` (12). Ended sessions are purged after 30 days by the housekeeping job. |
| Browser storage | No token or secret is stored in `localStorage` or `sessionStorage`. Only UI preferences live there (theme, sidebar, hidden columns, timer start). |
| Sign-out | `POST /api/auth/logout` ends the session, clears the cookie and returns `redirectTo` (the suite logout URL), which the web app opens. |
| Own sessions | `GET /api/v1/sessions` and `DELETE /api/v1/sessions/{id}`: users list and revoke their own sessions (Security & Users). |

## 3. Access checks on every business request (`/api/v1`)

1. **Session** (`requireSession`): none or expired → `401 UNAUTHENTICATED`. No data is ever returned without a session.
2. **Organisation and seat** (`requireOrganisationAccess`):
   - a deleted organisation → `410 ORGANISATION_DELETED`;
   - no seat or subscription → `403 NO_ACCESS` with the suite "No access" URL.
   - Seats are re-checked every `SEAT_RECHECK_SECONDS`. If the suite cannot be reached, `SEAT_GRACE_SECONDS` of grace
     applies.
3. **Permission** (`requirePermission(resource, action)`) on every route, on the server. Denials are recorded as
   security events.
4. **Organisation scope:** the organisation always comes from the session, never from the client. An id belonging
   to another organisation returns `404`, or the same `422 *_unknown` that a random id would get.

## 4. Roles and permissions

The suite sends each member's role. `mapSuiteRole` (`backend/src/platform/permissions/permissions.ts`) maps it to an
app role. An unknown suite role gets **viewer**.

| Suite role | App role |
|---|---|
| owner, admin, administrator, superadmin | admin |
| accountant, finance | accountant |
| member, user, staff, employee | staff |
| viewer, readonly, guest, anything else | viewer |

Actions: `view`, `create`, `edit`, `delete`, `approve`, `export`.

| Resource | admin | accountant | staff | viewer |
|---|---|---|---|---|
| customers, vendors, items, sales, purchases, expenses, projects, documents | all | all | view, create, edit | view |
| banking, accounting, gst | all | all | — | view |
| employees, payroll | all | all | — | — |
| reports | all | view, export | — | view |
| approvals | all | view, approve | view | view |
| settings | all | view | view | — |
| integrations | all | view | — | — |
| audit | all | view, export | — | — |
| users | all | view | — | — |

Extra rules:

- `POST /projects/{id}/invoice` needs `projects:create` **and** `sales:create`.
- A recurring profile that approves automatically can be set, changed or resumed only with `sales:approve` /
  `purchases:approve`.
- Attachments also check the permission of the record they belong to.
- Employee and payroll data are visible to admin and accountant only. Projects read employees only through a lookup
  that exposes id, number, name and active flag.
- The frontend hides pages and actions by permission (`frontend/src/app/route-guards/require-permission.tsx`). This
  is a convenience only; the backend enforces every check.
- Organisation-specific custom roles are not implemented. The role mapping awaits owner confirmation (decision log
  ADR-009).

## 5. Request protection

| Control | Implementation |
|---|---|
| CSRF | Every POST/PUT/PATCH/DELETE under `/api` must have a same-origin `Origin`/`Referer` (or an allow-listed origin), or `X-App-Request: 1`. Otherwise it gets `403 CSRF_REJECTED`, recorded as a `csrf.rejected` security event (`backend/src/common/security/csrf.ts`). Only `/api/public/suite/` is exempt, because those calls are signed. |
| CORS | Same origin by default. Explicit allow-list `CORS_ALLOWED_ORIGINS` (https only in production). |
| Security headers | API: Helmet with CSP `default-src 'none'; frame-ancestors 'none'`, HSTS, `nosniff`, no `X-Powered-By`, `Cache-Control: no-store` on `/api`. Web app (Nginx): CSP allowing only the suite frame origins and the Bubble origin, HSTS, `nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy`. |
| Rate limits | Redis-backed, per minute: `/api/auth` 30 per IP, `/api/v1` 600 per session or IP, `/api/public/suite` 60 per IP → `429 RATE_LIMITED` with `Retry-After`. |
| Body limits | JSON only, 1 MB (`413`). Attachments use their own raw-body parser with `ATTACHMENT_MAX_BYTES`. |
| Validation | Every body, query and path parameter is checked by a strict Zod schema (unknown fields refused) before the controller runs. |
| Errors | Uniform envelope with `requestId`. Stack traces and SQL never leave the server. |
| Idempotency | Money-moving requests require an `Idempotency-Key` (`backend/src/common/idempotency`). The posting service keys every journal by document action, so a retry cannot post twice. |

## 6. Calls between the app and the platform

- Requests are signed with HMAC-SHA256 over a canonical string (method, path with query, timestamp, nonce, body hash)
  using `SUITE_APP_SECRET` (`backend/src/platform/signed-requests`).
- The timestamp must be within `SUITE_SIGNATURE_MAX_SKEW_SECONDS`. The nonce is single use (`signed_request_nonces`).
  The caller must be listed in `SUITE_TRUSTED_CALLERS`.
- Being on the internal network is never accepted as proof.
- The exact header contract is an assumption until the platform confirms it (decision log B-02).

## 7. Data protection

| Control | Implementation |
|---|---|
| Tenant isolation | One PostgreSQL database per organisation, plus `organisation_id` on every row tied to the immutable `org_identity` row. Tests: `tenant-isolation.test.ts`. |
| Organisation deletion | Signed `DELETE /api/public/suite/orgs/{id}/delete` drops the organisation database and its file folder and records the deletion. Afterwards the organisation gets `410`. |
| Sensitive fields | Vendor bank account numbers and employee salary account numbers are AES-256-GCM encrypted. The key is derived from `DATA_ENCRYPTION_KEY`, and its key id is stored with the ciphertext. Older keys in `DATA_ENCRYPTION_PREVIOUS_KEYS` still decrypt, which allows rotation. Only the last four digits are returned or exported. |
| Employee data | PAN, bank details and pay appear in the audit log only as "changed", never as values. The employee CSV export holds no PAN, bank numbers or pay, and is itself audited. |
| Uploads | Stored on disk in a per-organisation folder under `DATA_DIR`. The type is checked from the file's bytes, the file gets a random name with no extension, and size (10 MB default) and count (10 per record) limits apply. Files are served only to a signed-in user of that organisation who may view the record. |
| Secrets | Only in server env files (`deploy/setup-env.sh` generates them on the server). `.env.example` files hold placeholders, and production refuses placeholder values. |
| Logs | pino redacts passwords, secrets, tokens, cookies, authorisation headers and account numbers. |
| Frontend | No `dangerouslySetInnerHTML` (lint rule), no `href="#"`, and only safe-to-publish `VITE_` variables in the bundle. |

## 8. Audit

| Log | Where | Content |
|---|---|---|
| Business audit log | `audit_log` in each organisation database. Append-only: database triggers refuse UPDATE, DELETE and TRUNCATE. | Actor (user or system), action, entity, changed fields, request id. Shown in Security & Users → Audit log and on record history tabs. |
| Security events | `security_events` in the control database | Sign-ins, CSRF rejections, permission denials, signature failures, seat problems; with severity. |
| Ledger | `journal_entries` / `journal_lines` | Append-only (CB001). Corrections are reversals, never edits. |

## 9. Compliance boundaries

The backend never reports any of these as successful unless a real, configured integration returned that result,
and none of these integrations exist:

- a GST filing, IRN or e-way bill;
- GSTIN verification with the government;
- a bank connection;
- a collected payment.

What exists instead:

- `POST /gst/gstin-check` is a structural (checksum) check and says so.
- GST returns are prepared; the user files them and records the filing.
- E-invoice IRNs are recorded by the user.
- Payroll's statutory deductions are calculated only from rates the organisation enters and confirms, are off by
  default, and are labelled as not verified for statutory compliance.

## 10. Security testing

| Area | Tests |
|---|---|
| SSO, sessions | `backend/tests/integration/sso.test.ts`, `session.test.ts`, `frontend/e2e/session.spec.ts` |
| Access control, roles | `access-control.test.ts`, `foundation.test.ts` (every route declares its permission), `frontend/e2e/roles.spec.ts` |
| Isolation | `tenant-isolation.test.ts` |
| CSRF, CORS, headers, rate limits | `foundation.test.ts`, `rate-limit.test.ts` |
| Signing, lifecycle | `tests/unit/signing.test.ts`, `suite-lifecycle.test.ts` |
| Config rules | `tests/unit/config.test.ts` |
| Encryption, file types | `tests/unit/crypto.test.ts`, `file-type.test.ts` |
| Idempotency | `idempotency.test.ts` |
