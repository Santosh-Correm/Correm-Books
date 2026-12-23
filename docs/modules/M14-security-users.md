# M14 Security & User Management

> Status: Partially Implemented (authentication, sessions, permissions, audit and tenant isolation are implemented; users, roles and seats are managed in Correm Suite; custom roles are not built; the suite contracts are unverified) · Backend: `backend/src/modules/security`, `backend/src/platform`, `backend/src/common/security` · Frontend: `frontend/src/modules/security`, `frontend/src/app/route-guards` · Last verified: 2026-12-23 against commit c837457

## 1. Overview and purpose

This module covers who may use CORREM BOOKS, how they sign in, what each role may do, and how changes are traced.

**What is in Correm Suite and what is local.** The suite owns identity: people, organisations, membership, roles and seats. CORREM BOOKS has **no login screen, no user or role API, and no way to add, remove or change users** ([`SecurityPage.tsx`](../../frontend/src/modules/security/pages/SecurityPage.tsx), "Users and roles" card). Locally, CORREM BOOKS keeps:

| Local (control database) | Source of truth |
|---|---|
| `users`: a local map of the platform user id, e-mail and name, updated at each sign-in | Suite (SSO assertion) |
| `memberships`: the last known suite role and seat per user and organisation, re-checked with the platform every `SEAT_RECHECK_SECONDS` | Suite platform access API |
| `organisations`: one row per platform organisation, with the name of its own database | Suite (created at first sign-in) |
| `sessions`: server-side sessions, storing only the SHA-256 of the cookie token | CORREM BOOKS |
| `security_events`: sign-ins, denied access, rejected requests, deletions | CORREM BOOKS |
| Role → permission matrix (code, not data) | CORREM BOOKS ([`permissions.ts`](../../backend/src/platform/permissions/permissions.ts)) |

The audit log (`audit_log`) lives in each organisation's own database.

## 2. Submodules and features

| Submodule | Feature | Status | Evidence |
|---|---|---|---|
| Authentication | Sign-in through Correm Suite SSO: state + nonce, `__Host-cb_sso` state cookie, signed JWT assertion (HS256 app secret or JWKS), single-use `jti`, safe `returnTo` | Implemented. External Dependency: the assertion contract is assumed (BLOCKER B-01). | `backend/src/platform/sso/sso.routes.ts`, `assertion.ts`, `return-to.ts`, `backend/tests/integration/sso.test.ts` |
| Authentication | Development sign-in (`AUTH_MODE=dev`): fixture users and organisations; refused in production and off loopback | Implemented (development only) | `backend/src/platform/auth/dev-auth.routes.ts`, `dev-fixtures.ts`, `backend/src/config/env.ts` (`unsafeSettings`) |
| Authentication | Sign-out: revoke the session, clear the cookie, return the suite logout URL | Implemented | `backend/src/platform/auth/logout.routes.ts` |
| Sessions | Server-side session in an HttpOnly Secure SameSite=Lax `__Host-cb_session` cookie; idle (default 30 min) and absolute (default 12 h) expiry | Implemented | `backend/src/platform/session/*`, `backend/tests/integration/session.test.ts`, `frontend/e2e/session.spec.ts` |
| Sessions | List my active sessions in this organisation; sign out one remotely | Implemented | `backend/src/modules/security/routes/security.routes.ts`, `frontend/src/modules/security/components/SessionsCard.tsx`, `frontend/e2e/security.spec.ts` |
| Organisation access | Organisation exists (else 410), user is a member with a seat (else 403 `NO_ACCESS` → suite No-access page), seat re-check with grace, fail closed | Implemented. External Dependency: the platform access contract is assumed (BLOCKER B-02). | `backend/src/platform/permissions/access.middleware.ts`, `backend/src/platform/seat-access/*`, `backend/tests/integration/access-control.test.ts` |
| Organisation access | First sign-in creates and migrates the organisation's own database | Implemented | `backend/src/platform/organisation/tenant-provisioner.ts`, `backend/src/platform/auth/login.service.ts` |
| Permissions | Four app roles mapped from suite roles; resource × action matrix enforced on every endpoint; `GET /me` returns the permission list for the UI | Implemented | `backend/src/platform/permissions/permissions.ts`, `backend/tests/unit/permissions.test.ts`, `frontend/e2e/roles.spec.ts` |
| Permissions | Frontend route guard and permission-aware navigation (the backend checks again) | Implemented | `frontend/src/app/route-guards/require-permission.tsx`, `frontend/src/app/router/lazy.ts` (`guarded`), `frontend/src/app/navigation.ts` |
| Permissions | Organisation-specific custom roles | Planned | Comment in `permissions.ts`; `MODULE_IMPLEMENTATION_MATRIX.md` M14 |
| Users & roles | Add, remove or change users, roles and seats | External Dependency (Correm Suite) | No endpoint; *Not available* card in `SecurityPage.tsx` |
| Tenant isolation | Database per organisation; `org_identity` singleton row pinned by trigger; every business row has an `organisation_id` FK; other organisations' ids → 404 | Implemented | `backend/prisma/tenant/schema/platform.prisma`, `backend/prisma/tenant/migrations/20261217000000_tenant_foundation/migration.sql`, `backend/tests/integration/tenant-isolation.test.ts` |
| Request protection | CSRF guard (same origin, or `X-App-Request: 1`; foreign `Origin` and cross-site `Sec-Fetch-Site` refused) | Implemented | `backend/src/common/security/csrf.ts`, `backend/src/app.ts`, `frontend/src/api/client.ts` |
| Request protection | CORS allow-list (empty by default), security headers (helmet; API CSP `default-src 'none'`), page CSP for the suite frame and Bubble | Implemented | `backend/src/common/security/cors.ts`, `headers.ts`, `frontend/deploy/40-suite-bubble.sh` |
| Request protection | Rate limits: auth 30/min per IP, API 600/min per session (or IP), suite 60/min per IP; in memory | Implemented | `backend/src/common/security/rate-limit.ts`, `backend/tests/integration/rate-limit.test.ts` |
| Request protection | Signed server-to-server calls (HMAC-SHA256, timestamp skew, single-use nonce, allowed callers) | Implemented. External Dependency (B-02). | `backend/src/platform/signed-requests/*`, `backend/tests/unit/signing.test.ts` |
| Data protection | Field encryption AES-256-GCM with key id and rotation for bank, vendor-bank and salary account numbers | Implemented | `backend/src/common/security/crypto.ts`, `backend/tests/unit/crypto.test.ts` |
| Audit | Append-only audit log of business changes (actor, action, record, field changes, request id, IP); list with filters; one entry | Implemented | `backend/src/modules/security/*`, `frontend/src/modules/security/pages/AuditLogPage.tsx`, `AuditEntryDialog.tsx`, `frontend/e2e/security.spec.ts` |
| Audit | Audit export (`audit:export` exists in the role map) | Planned | No export endpoint |
| Security events | Recorded in the control database (12 event types defined; `organisation.provisioned` is defined but never recorded, as provisioning only writes an application log line) | Partially Implemented: written, but there is no API or screen to read them | `backend/src/platform/security-events/security-events.service.ts` |
| Housekeeping | Purge expired SSO states, used assertions and nonces; delete sessions ended more than 30 days ago | Implemented | `backend/src/platform/housekeeping.ts` (job in M13) |
| My account | Name, e-mail, organisation, role, sign-in method, session expiry, app version; my permission matrix | Implemented | `SecurityPage.tsx`, `PermissionMatrix.tsx` |
| MFA, password policy, IP allow-lists | — | External Dependency (sign-in is in Correm Suite) | No code |

## 3. Screens

| Route | Screen | What the user can do | Permission |
|---|---|---|---|
| (any page) | Session gate | Loads `GET /api/v1/me`. A 401, a 403 `NO_ACCESS` or a 410 redirects (to the suite sign-in, the suite No-access page, or the "organisation deleted" page); other errors show a full-page error with Retry | — |
| `/auth/error?reason=…` | Sign-in error page (system page) | Shown after a rejected SSO callback or a rate-limited sign-in | — |
| `/dev/sign-in` | Development sign-in (only when `AUTH_MODE=dev`) | Pick a fixture user and organisation | — |
| `/security` | Security & Users | **My account** card. **Audit log** card (a button, or "Your role cannot view the audit log"). **My permissions · <role>**: the role summary and a resource × action matrix. **My sessions**: device and browser, IP, last active, "This session" marker, and a **Sign out** button with a confirmation dialog for any session. **Users and roles**: a *Not available* notice. | Signed in |
| `/security/audit-log` | Audit log | Table, newest first, 25 per page. Filters: record type (with suggestions), record ID, action (with suggestions), from and to dates. Opens an entry dialog with its changes and metadata, a link to the record and "filter by this record". | `audit:view` |

Role summaries shown on `/security`:

- admin: "Full access to every area, including settings and exports."
- accountant: "Records and approves transactions, runs and exports reports; can view settings."
- staff: "Creates and edits day-to-day records; cannot approve, delete or see reports."
- viewer: "Read-only access to records and reports."

## 4. Workflows

### 4.1 Sign-in through Correm Suite

1. The browser calls any `/api/v1` endpoint and gets 401. `frontend/src/api/client.ts` sends it to `/api/auth/sso/start?returnTo=<path>`.
2. `/sso/start` creates a 32-byte `state` and `nonce`. It stores the SHA-256 of the state with the nonce and `returnTo` in `sso_states` (TTL 10 min), sets the `__Host-cb_sso` cookie, and redirects (302) to `SUITE_SSO_AUTHORIZE_URL?app=<APP_ID>&redirect_uri=<APP_BASE_URL>/api/auth/sso/callback&state&nonce`.
3. The suite signs the user in and redirects to `/api/auth/sso/callback?token=<JWT>&state=…`.
4. The callback checks, in order:
   - SSO is enabled
   - `token` and `state` are present
   - the cookie state equals the query state (constant-time compare)
   - the state is consumed once (a conditional update) and has not expired
   - the JWT verifies: issuer `SUITE_ISSUER`, audience `APP_ID`, algorithm, `maxTokenAge` 300 s, clock tolerance 60 s, required claims, nonce equal to the stored one
   - the `jti` was not used before (`used_assertions` insert)

   Any failure records `sso.callback_rejected` and redirects to `/auth/error?reason=sso_failed`.
5. `LoginService.complete` upserts the user.
   - Without a seat, it records `login.no_access`, updates the membership if the organisation exists (never creating an organisation database), and redirects to `SUITE_NO_ACCESS_URL`.
   - With a seat, it provisions the organisation if needed, upserts the membership, creates the session, writes the audit entry `session.created` in the organisation database, and records `login.succeeded`.
6. The callback sets `__Host-cb_session` (Max-Age = absolute lifetime) and redirects to `returnTo` (same-origin path only; never `/api/…`).

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as CORREM BOOKS API
  participant S as Correm Suite
  participant C as Control DB
  participant T as Organisation DB
  B->>A: GET /api/v1/... without session
  A-->>B: 401 UNAUTHENTICATED
  B->>A: GET /api/auth/sso/start?returnTo
  A->>C: insert sso_states hash, nonce, returnTo
  A-->>B: 302 to suite authorize, set __Host-cb_sso
  B->>S: sign in
  S-->>B: 302 to callback with token and state
  B->>A: GET /api/auth/sso/callback
  A->>C: consume state once, insert used jti
  A->>A: verify JWT iss aud exp nonce
  alt no seat
    A-->>B: 302 suite No-access page
  else seat
    A->>C: upsert user, membership, provision organisation, create session
    A->>T: audit session.created
    A-->>B: 302 returnTo, set __Host-cb_session
  end
```

### 4.2 Every `/api/v1` request

1. CSRF guard (mounted on `/api`, before body parsing and before the rate limiter): only for POST, PUT, PATCH and DELETE.
2. Rate limit: `RATE_LIMIT_API_PER_MINUTE`, keyed by a hash of the session cookie, else by IP.
3. `requireSession`: the cookie token matches `^[A-Za-z0-9_-]{43}$`, its hash is found, and the session is not revoked and not expired. `last_seen_at` and the idle expiry move at most once a minute. Else 401.
4. `requireOrganisationAccess`:
   - The organisation is `deleted` or `deleting` → 410.
   - There is no membership → 403 `NO_ACCESS` (`not_a_member`).
   - `ensureSeat`: the cached seat answer is used if younger than `SEAT_RECHECK_SECONDS` (default 300). Otherwise the platform is asked (`GET {SUITE_PLATFORM_URL}/api/apps/{APP_ID}/access?user&org`, signed, 3 s timeout). If the platform cannot be reached, a positive answer younger than `SEAT_GRACE_SECONDS` (default 900) is honoured; otherwise 503. A lost seat records `access.seat_revoked` and returns 403 `NO_ACCESS` (`no_seat`).
   - The suite role is mapped to the app role, and the organisation database is attached to `req.tenant`.
5. `requirePermission(resource, action)` on each endpoint. If it fails: 403 `FORBIDDEN` and the event `access.denied` with the resource, action, role and path.

```mermaid
flowchart LR
  R[Request /api/v1] --> CS{Mutating?}
  CS -- yes --> CG{CSRF guard}
  CG -- reject --> E403c[403 CSRF_REJECTED]
  CS -- no --> RL{Rate limit}
  CG -- ok --> RL
  RL -- over --> E429[429 RATE_LIMITED]
  RL -- ok --> SE{Session valid?}
  SE -- no --> E401[401 UNAUTHENTICATED]
  SE -- yes --> OR{Organisation live?}
  OR -- no --> E410[410 ORGANISATION_DELETED]
  OR -- yes --> ST{Member with seat?}
  ST -- no --> E403n[403 NO_ACCESS]
  ST -- yes --> PM{Role has permission?}
  PM -- no --> E403f[403 FORBIDDEN]
  PM -- yes --> H[Handler on organisation DB]
```

### 4.3 Remote sign-out of a session

1. The `/security` page lists `GET /api/v1/sessions`: live sessions of the same user in the same organisation.
2. "Sign out" → confirm → `DELETE /api/v1/sessions/:id`.
3. The backend finds the session only if it is owned by the caller (else 404). It revokes it with reason `user_signed_out_session`, writes the audit entry `session.revoked`, and records the event `session.revoked`. If it was the caller's current session, it also clears the cookie.
4. The next request from the revoked session gets 401 (`frontend/e2e/security.spec.ts`).

### 4.4 Sign-out

`POST /api/auth/logout` revokes the current session (reason `logout`), records `logout`, clears the cookie, and returns `{ redirectTo: SUITE_LOGOUT_URL or "/" }`. It is safe to call without a session.

## 5. Forms, fields and validation

**Audit log filters** ([`security.schema.ts`](../../backend/src/modules/security/validators/security.schema.ts)):

| Field | Type | Required | Rules |
|---|---|---|---|
| `entityType` | string | No | ≤ 100; exact match |
| `entityId` | string | No | ≤ 100; exact match |
| `action` | string | No | ≤ 100; exact match |
| `from` | date-time | No | Inclusive lower bound on `occurred_at` |
| `to` | date-time | No | Exclusive upper bound |
| `page`, `pageSize` | int | No | 1–100 000; 1–200 (default 50; the screen uses 25) |

**Session id / audit id**: `id` must be a UUID.

**SSO** ([`sso.routes.ts`](../../backend/src/platform/sso/sso.routes.ts)):

- `/sso/start` takes `returnTo` (≤ 512).
- `/sso/callback` takes `token` (≤ 8 192) and `state` (≤ 128).
- The assertion claims ([`assertion.ts`](../../backend/src/platform/sso/assertion.ts)) are:

| Claim | Rule |
|---|---|
| `sub` | 1–128 chars (platform user id) |
| `jti` | 8–200 |
| `nonce` | 16–200; must equal the stored nonce |
| `exp`, `iat` | integers |
| `email` | e-mail, ≤ 320 |
| `name` | 1–200 |
| `org_id` | `^[A-Za-z0-9_-]{1,64}$` or a positive integer |
| `org_name` | 1–300 |
| `role` | 1–64 |
| `seat` | boolean |

**Development sign-in**: `POST /api/auth/dev/login` takes `{ user: 1–64, organisation: 1–64 }`.

**Signed requests** ([`signing.ts`](../../backend/src/platform/signed-requests/signing.ts)):

| Header | Rule |
|---|---|
| `X-Suite-App` | `^[a-z0-9-]{2,40}$` |
| `X-Suite-Timestamp` | 9–11 digits |
| `X-Suite-Nonce` | `^[A-Za-z0-9_-]{16,128}$` |
| `X-Suite-Signature` | `v1=<64 hex>` |

**Startup configuration rules** ([`env.ts`](../../backend/src/config/env.ts)):

- `AUTH_MODE=dev` is refused in production, and also when `APP_BASE_URL` or `HOST` is not loopback.
- `AUTH_MODE=sso` requires `SUITE_ISSUER`, `SUITE_SSO_AUTHORIZE_URL`, `SUITE_PLATFORM_URL`, `SUITE_NO_ACCESS_URL`, `SUITE_LOGOUT_URL` and `SUITE_APP_SECRET` (≥ 32 chars).
- In production, CORS origins must be https.

## 6. Business rules and calculations

1. **Suite role → app role** (`mapSuiteRole`, case-insensitive):

   | Suite role | App role |
   |---|---|
   | owner, admin, administrator, superadmin | admin |
   | accountant, finance | accountant |
   | member, user, staff, employee | staff |
   | viewer, readonly, guest | viewer |
   | anything else | viewer (least privilege) |

   This mapping awaits owner confirmation (ADR-009).
2. **Session lifetime**:
   - The idle expiry is now + `SESSION_IDLE_MINUTES` (5–1440, default 30), capped at the absolute expiry.
   - The absolute expiry is creation + `SESSION_ABSOLUTE_HOURS` (1–168, default 12).
   - The token is 32 random bytes, base64url. Only its SHA-256 is stored.
3. **Cookies** are always `__Host-` prefixed: `Path=/`, no Domain, `HttpOnly`, `Secure`, `SameSite=Lax`. Any other name, or a value outside `^[A-Za-z0-9_-]{1,256}$`, is refused ([`cookies.ts`](../../backend/src/platform/session/cookies.ts)).
4. **Seat check**: re-check after `SEAT_RECHECK_SECONDS` (0–3600, default 300); grace `SEAT_GRACE_SECONDS` (0–86 400, default 900); fail closed. Concurrent re-checks for the same user and organisation share one platform call.
5. **CSRF** ([`csrf.ts`](../../backend/src/common/security/csrf.ts)):
   - GET, HEAD and OPTIONS pass, and so does `/api/public/suite/…`, which is signed instead.
   - An `Origin` listed in `CORS_ALLOWED_ORIGINS` passes.
   - Otherwise the request is refused with 403 `CSRF_REJECTED` (and the event `csrf.rejected`) when:
     - the `Origin` differs from the app origin (the origin of `APP_BASE_URL`), or
     - `Sec-Fetch-Site` is not `same-origin` or `none`, or
     - there is no `Origin` and no `X-App-Request: 1`.
6. **Rate limits**: a fixed one-minute window, in memory, per gateway process.

   | Route | Limit | Key |
   |---|---|---|
   | `/api/auth` | 30 per minute (`RATE_LIMIT_AUTH_PER_MINUTE`) | IP. A browser page load over the limit is redirected (303) to `/auth/error?reason=rate_limited`. |
   | `/api/v1` | 600 per minute | Session hash, else IP |
   | `/api/public/suite` | 60 per minute | IP |

   Responses carry the `RateLimit` headers (draft-8).
7. **Signed requests**:
   - Canonical string = `v1\n<app>\n<METHOD>\n<path?query>\n<timestamp>\n<nonce>\n<sha256(body)>`, signed with HMAC-SHA256 using `SUITE_APP_SECRET`.
   - The timestamp may differ by up to `SUITE_SIGNATURE_MAX_SKEW_SECONDS` (default 300). The caller must be in `SUITE_TRUSTED_CALLERS` (default `platform`).
   - The nonce is stored only after the signature checks out, and a replayed nonce is refused. All failures return 401 `SIGNATURE_INVALID` and record the event `signature.rejected`.
8. **Audit log** ([`audit.service.ts`](../../backend/src/modules/security/services/audit.service.ts)):
   - Modules call `auditService.record(tx, …)` inside their own transaction, so the change and its audit entry commit together.
   - `diffFields` stores only the fields that changed, as `{ field: { from, to } }`.
   - The table is append-only: UPDATE, DELETE and TRUNCATE raise SQLSTATE `CB001`, which the API maps to 409.
9. **Security events** never throw. A failed write is logged. Events with severity other than `info` are also written to the application log as warnings.
10. **Tenant isolation**:
    - Every organisation has its own PostgreSQL database (`REVOKE ALL … FROM PUBLIC` at creation).
    - `org_identity` holds one immutable row (`singleton` CHECK, triggers against UPDATE, DELETE and TRUNCATE).
    - Every business table has an `organisation_id` FK to it, and every query filters by `organisation_id`.
11. **Field encryption** (`FieldEncryptor`, [`crypto.ts`](../../backend/src/common/security/crypto.ts)):
    - AES-256-GCM with a key derived by HKDF from `DATA_ENCRYPTION_KEY`, a random 96-bit IV and a key id.
    - `DATA_ENCRYPTION_PREVIOUS_KEYS` lets old values still be decrypted after a key rotation.
    - Bank account numbers keep only the last 4 digits in clear.

## 7. Statuses and transitions

Session (control `sessions`):

```mermaid
stateDiagram-v2
  [*] --> active: SSO or dev sign-in
  active --> active: request, idle expiry moved at most once a minute
  active --> revoked: logout or remote sign-out or organisation deleted
  active --> expired: idle or absolute expiry passed
  revoked --> purged: 30 days after end, housekeeping
  expired --> purged: 30 days after end, housekeeping
```

Organisation (control `organisations.status`): `provisioning` → `active` → `deleting` → `deleted`. A deleted organisation answers 410 everywhere.

Membership seat (`seat_status`): `active` ↔ `none`, set at sign-in and by each re-check.

| Object | Action | Who |
|---|---|---|
| Session | Revoke own session | The owner (any role) |
| Session | Revoke all sessions of an organisation | Suite lifecycle delete (signed) |
| Membership | Role or seat change | Correm Suite only (picked up at the next sign-in or re-check) |

## 8. Roles and permissions

Resources: customers, vendors, items, sales, purchases, expenses, banking, accounting, gst, reports, projects, employees, payroll, approvals, documents, settings, integrations, audit, users. Actions: view, create, edit, delete, approve, export.

The full matrix ([`permissions.ts`](../../backend/src/platform/permissions/permissions.ts); "all" = view, create, edit, delete, approve, export):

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

Actions of this module:

| Action | Permission key | admin | accountant | staff | viewer |
|---|---|---|---|---|---|
| `GET /me`, see my account and permissions | signed in | ✓ | ✓ | ✓ | ✓ |
| List and revoke my own sessions | signed in | ✓ | ✓ | ✓ | ✓ |
| View the audit log and entries | `audit:view` | ✓ | ✓ | ✗ | ✗ |
| Export the audit log (no endpoint yet) | `audit:export` | ✓ | ✓ | ✗ | ✗ |
| Manage users (no endpoint; Correm Suite) | `users:*` | — | — | — | — |

Employee and payroll data are confidential: admin and accountant only (ADR-009 / D-49 pending owner approval). The resources `users`, `approvals` and `integrations` are not checked by any backend endpoint. `approvals` and `integrations` gate frontend routes only. `GET /me` returns the full list as `permissions: { resource: action[] }`. The frontend uses it only to shape the UI (`useSession().can`).

## 9. API endpoints

Envelope: `{ "success": true, "data": …, "meta"? }` or `{ "success": false, "error": { code, message, details, requestId } }`.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/auth/sso/start?returnTo` | none (rate-limited) | Redirect to the suite (or to `/dev/sign-in` in dev) |
| GET | `/api/auth/sso/callback?token&state` | none | Verify the assertion, create the session, redirect |
| POST | `/api/auth/logout` | session optional | Revoke the session; returns `{ redirectTo }` |
| GET | `/api/auth/dev/fixtures` | dev mode only | Test users and organisations |
| POST | `/api/auth/dev/login` | dev mode only | Sign in as a fixture user; returns `{ redirectTo }` |
| GET | `/api/v1/me` | session + seat | Current user, organisation, role, permissions, session, app, suite URLs |
| GET | `/api/v1/audit-logs` | `audit:view` | Page of entries, newest first |
| GET | `/api/v1/audit-logs/:id` | `audit:view` | One entry |
| GET | `/api/v1/sessions` | session + seat | My active sessions in this organisation, most recent first |
| DELETE | `/api/v1/sessions/:id` | session + seat (owner only) | Remote sign-out → 204 |

Response shapes ([`security.dto.ts`](../../backend/src/modules/security/dto/security.dto.ts)):

- `Me`:
  - `user: { id, name, email }`, `organisation: { id, name }`, `role`
  - `permissions: Record<resource, action[]>`
  - `session: { id, authMethod, idleExpiresAt, absoluteExpiresAt }`
  - `app: { id, name, version }`
  - `suite: { noAccessUrl, logoutUrl }`
- `AuditEntry`: `{ id, occurredAt, actorType, actorUserId, actorName, action, entityType, entityId, requestId, ip, changes: { field: { from, to } } | null, metadata | null }`
- `Session`: `{ id, current, authMethod, createdAt, lastSeenAt, idleExpiresAt, ip, userAgent }`

The suite lifecycle endpoints (`/api/public/suite/…`) are covered in [M15-integrations-apis.md](M15-integrations-apis.md).

## 10. Data model

Control database ([`backend/prisma/control/schema.prisma`](../../backend/prisma/control/schema.prisma)):

| Table | Key columns | Notes |
|---|---|---|
| `organisations` | `id`, `platform_org_id` (unique), `name`, `status`, `db_name` (unique, null once deleted), `provisioned_at`, `deleted_at` | Never hard-deleted |
| `users` | `id`, `platform_user_id` (unique), `email`, `display_name`, `last_login_at` | Local map of the suite identity |
| `memberships` | `user_id`, `organisation_id` (unique pair), `suite_role`, `seat_status`, `checked_at` | Cascade on user or organisation |
| `sessions` | `id` uuid, `token_hash` (unique), `user_id`, `organisation_id`, `auth_method` (`sso`/`dev`), `idle_expires_at`, `absolute_expires_at`, `revoked_at`, `revoke_reason`, `ip`, `user_agent` | |
| `sso_states` | `state_hash` PK, `nonce`, `return_to`, `expires_at`, `consumed_at` | |
| `used_assertions` | `jti` PK, `issuer`, `expires_at` | |
| `signed_request_nonces` | `nonce` PK, `app_id`, `expires_at` | |
| `security_events` | `id` bigint, `occurred_at`, `event_type`, `severity` (`info/warning/critical`), `organisation_id`, `user_id`, `ip`, `request_id`, `details` JSON | |
| `organisation_deletions` | `organisation_id`, `platform_org_id`, `requested_by`, `requested_at`, `completed_at`, `summary` | Counts only |

Organisation database:

| Table | Key columns | Notes |
|---|---|---|
| `org_identity` | `organisation_id` PK, `platform_org_id`, `singleton` | Immutable (triggers), CHECKs |
| `audit_log` | `id` uuid v7, `organisation_id`, `occurred_at`, `actor_type` (`user/system/platform`), `actor_user_id`, `actor_name`, `action`, `entity_type`, `entity_id`, `request_id`, `ip`, `changes`, `metadata` | Append-only triggers; CHECK `action` and `entity_type` 1–100 chars; indexes (org, entity_type, entity_id) and (org, occurred_at) |

```mermaid
erDiagram
  users ||--o{ memberships : has
  organisations ||--o{ memberships : has
  users ||--o{ sessions : opens
  organisations ||--o{ sessions : scopes
  organisations ||--o{ organisation_deletions : records
  org_identity ||--o{ audit_log : "organisation_id"
```

`security_events.organisation_id` and `user_id` are plain columns, with no foreign key.

## 11. Dependencies on other modules

- **Used by every module**: `requirePermission` and the tenant context (`req.tenant.db`, `role`), `actorOf(req)` for audit actors, and `auditService.record` (exported from `modules/security/index.ts`).
- **Uses**: `TenantProvisioner` and `TenantDatabaseManager` (`backend/src/database`), and the platform access provider (HTTP, or fixtures in dev).
- **Frontend**: `SessionGate` and `useSession().can` in `frontend/src/app/providers/session.tsx`; `RequirePermission` and `guarded()` for routes; navigation items with a `permission`.
- **Events emitted**: no outbox events. Security events go to `security_events` (control):

  | Group | Event types |
  |---|---|
  | Sign-in and sessions | `login.succeeded`, `login.no_access`, `sso.callback_rejected`, `session.revoked`, `logout` |
  | Refused requests | `csrf.rejected`, `access.denied`, `access.seat_revoked`, `signature.rejected` |
  | Organisation lifecycle | `organisation.provisioned`, `organisation.deleted`, `organisation.exported` |

## 12. Notifications, jobs and integrations

- Job `housekeeping` (every 10 min, see [M13-automation-approvals.md](M13-automation-approvals.md)) purges expired security state.
- **External**:
  - Correm Suite SSO (`SUITE_SSO_AUTHORIZE_URL`, `SUITE_ISSUER`, `SUITE_APP_SECRET` or `SUITE_SSO_JWKS_URL`)
  - The platform access API (`SUITE_PLATFORM_URL`)
  - The No-access and logout URLs

  These contracts are **assumed** in code comments (BLOCKER B-01 for the assertion, B-02 for signed calls and access) and are unverified against the live suite.
- **Not connected**:
  - No alerting or e-mail on security events.
  - No SIEM export.
  - No MFA or password handling (the suite owns sign-in).

## 13. Errors and edge cases

| Code | HTTP | When |
|---|---|---|
| `UNAUTHENTICATED` | 401 | No, unknown, revoked or expired session. The frontend redirects to SSO, except on `/api/auth/dev/` calls. |
| `NO_ACCESS` | 403 | Not a member or no seat. `details: { reason, noAccessUrl? }`; the frontend redirects to `noAccessUrl`. |
| `FORBIDDEN` | 403 | Role lacks the permission |
| `CSRF_REJECTED` | 403 | "This request was blocked because it did not come from CORREM BOOKS." |
| `ORGANISATION_DELETED` | 410 | Organisation `deleting` or `deleted` |
| `RATE_LIMITED` | 429 | Over the limit |
| `SERVICE_UNAVAILABLE` | 503 | Seat re-check failed outside the grace period; SSO not configured ("Sign-in is not configured.") |
| `SIGNATURE_INVALID` | 401 | Signed route: missing, malformed, stale, bad, unknown-caller or replayed signature |
| `RESOURCE_NOT_FOUND` | 404 | Audit entry not in this organisation; session not owned by the caller or already revoked |
| `CONFLICT` | 409 | A write to an append-only table (`CB001`) |

Edge cases:

- The SSO callback never returns JSON. Every failure redirects to `/auth/error?reason=…`: `sso_failed`, `organisation_deleted` or `forbidden`.
- A replayed assertion or a used state is rejected, with reasons `assertion_replayed` and `state_invalid_or_used`.
- Revoking your own current session also clears the cookie.

## 14. Search, filters, exports and reports

- **Audit log**: exact-match filters on record type, record ID and action, plus a date range. Paginated. Newest first (`occurred_at desc, id desc`).
  - The entry dialog links to the record page when the role may open it (`recordPath` in [`audit-meta.ts`](../../frontend/src/modules/security/audit-meta.ts)).
  - There is no full-text search (gap G-39) and no export.
- **Sessions**: no filter.
- **Security events**: no listing.

## 15. Tests

- Backend unit: `backend/tests/unit/permissions.test.ts`, `signing.test.ts`, `security-helpers.test.ts`, `crypto.test.ts`, `config.test.ts`
- Backend integration:
  - `sso.test.ts`, `session.test.ts`, `access-control.test.ts`, `tenant-isolation.test.ts`
  - `rate-limit.test.ts`, `foundation.test.ts` (CSRF, headers, CORS), `suite-lifecycle.test.ts`
  - All under `backend/tests/integration/`.
- Frontend e2e:
  - `frontend/e2e/security.spec.ts`: security page, remote sign-out, audit log filters and entry.
  - `session.spec.ts`, `roles.spec.ts`, `auth.setup.ts`
- Frontend unit: `frontend/src/utils/__tests__/dates-permissions.test.ts`

## 16. Known limitations and gaps

1. Users, roles and seats can only be managed in Correm Suite. CORREM BOOKS has no user API.
2. There are no organisation-specific custom roles. The four-role matrix and the suite role mapping await owner confirmation (ADR-009).
3. The SSO assertion and the platform access / signed-request contracts are assumed (B-01, B-02). They have not been verified against the live suite.
4. Security events are written but cannot be read from the app (no endpoint, no screen).
5. The `audit:export` and `users:*` permissions exist but no endpoint uses them.
6. Rate limits are in memory per process. A shared store is needed if the gateway runs as more than one container (comment in `rate-limit.ts`).
7. The audit log filters are exact match only (G-39).
8. The OpenAPI document is served only outside production (`/api/docs/openapi.json`).
