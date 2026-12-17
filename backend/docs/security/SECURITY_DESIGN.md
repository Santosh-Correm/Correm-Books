# Security design — CORREM BOOKS backend

How the Correm Suite security rules are met, where the code is, and which test proves it.

## 1. Identity, session and access

| Rule | Implementation | Proof |
|---|---|---|
| No login screen or local sign-up; identity comes from the suite | `/api/auth/sso/start` → suite authorise URL; `/api/auth/sso/callback` verifies the suite's signed assertion (issuer, audience = `APP_ID`, expiry, single-use `jti`, nonce bound to the login state) — `src/platform/sso` | `tests/integration/sso.test.ts` |
| Session cookie | `__Host-cb_session`; `HttpOnly; Secure; Path=/; SameSite=Lax`; a random 256-bit token, stored only as its SHA-256 hash; idle (`SESSION_IDLE_MINUTES`) and absolute (`SESSION_ABSOLUTE_HOURS`) expiry; list and revoke own sessions — `src/platform/session` | `session.test.ts` |
| No tokens in browser storage | The API never returns the session token in a body | `session.test.ts` |
| Mock authentication can never run in production | `AUTH_MODE=dev` is refused when `NODE_ENV=production`, and also unless `HOST` and `APP_BASE_URL` are loopback (§2) | `tests/unit/config.test.ts` |
| Unknown user → 401, never data | Session middleware before every `/api/v1` route | `access-control.test.ts`, `foundation.test.ts` |
| No seat / subscription → suite *No access* page | Seat check at sign-in and re-checked every `SEAT_RECHECK_SECONDS` (grace `SEAT_GRACE_SECONDS` when the suite is unreachable); `403 NO_ACCESS` with `details.noAccessUrl` | `access-control.test.ts` |
| Permissions checked in the backend | `requirePermission(resource, action)` per route; role from the suite mapped to app roles (DECISION_LOG ADR-009); permission shown as `x-permission` in OpenAPI; denials logged as security events | `access-control.test.ts`, OTC/P2P, `foundation.test.ts` (every route declares its permission) |
| Organisation never taken from the client | The organisation is the session's; ids from another organisation are `404` (routes) or the same `422 *_unknown` as a random id (bodies) | `tenant-isolation.test.ts`, OTC |
| Deleted organisation → 410, data gone | Signed `POST /api/public/suite/orgs/{id}/delete` drops the tenant database, marks the organisation deleted; later requests get `410` | `suite-lifecycle.test.ts` |

## 2. Configuration rules (enforced at start-up)

`src/config/env.ts` validates every variable; the process refuses to start if any rule fails:

* `AUTH_MODE=dev` is forbidden with `NODE_ENV=production`, and requires `HOST` and `APP_BASE_URL` to be loopback.
* `AUTH_MODE=sso` requires `SUITE_ISSUER`, `SUITE_SSO_AUTHORIZE_URL`, `SUITE_PLATFORM_URL`,
  `SUITE_NO_ACCESS_URL`, `SUITE_LOGOUT_URL` and `SUITE_APP_SECRET` (≥ 32 characters).
* Production: `APP_BASE_URL` and every CORS origin must be `https://`; `TRUST_PROXY ≥ 1` (behind Nginx);
  `LOG_PRETTY=false`; `SUITE_APP_SECRET`, `DATA_ENCRYPTION_KEY`, `DATABASE_URL`, `REDIS_URL` must not contain
  placeholder text (`change-me`, `replace-me`, `placeholder`, `example-secret`).
* `DATA_ENCRYPTION_KEY` must be `<id>:<base64 of 32 bytes>`.
* `PROTECTED_ORG_IDS` (default `15,2`, the company organisations) are refused by the test harness and by
  test-payment logic; tests use organisations 9001/9002 only.

Secrets live only in the server's environment file (`.env`, never committed; `.env.example` holds placeholders).

## 3. Request protection

| Control | Implementation |
|---|---|
| CSRF | Every POST/PUT/PATCH/DELETE must have a same-origin `Origin`/`Referer` or `X-App-Request: 1`, else `403 CSRF_REJECTED` (`src/common/security/csrf.ts`) |
| CORS | Off by default (same origin); explicit allow-list `CORS_ALLOWED_ORIGINS` |
| Headers | Helmet: CSP for API responses `default-src 'none'; frame-ancestors 'none'`, HSTS, `nosniff`, no `X-Powered-By`; suite frame origins allowed only for pages |
| Rate limits | Per minute, Redis-backed: auth, API (per user and organisation), suite calls; `429` with `Retry-After` |
| Body limits | JSON only, size-limited (`413`, `415`) |
| Validation | Every body, query and path parameter is validated by a strict Zod schema (unknown fields refused) before the controller |
| Errors | Uniform envelope with request id; internal errors are logged and never returned with stack or SQL |

## 4. App-to-platform calls

Signed with HMAC-SHA256 over a canonical string (method, path with query, timestamp, nonce, body hash) with
the app secret; ±`SUITE_SIGNATURE_MAX_SKEW_SECONDS`; nonce single use (stored); caller must be in
`SUITE_TRUSTED_CALLERS`. Being on the internal network is never accepted as proof. The exact header contract
is an assumption until the platform confirms it (DECISION_LOG B-02); it is isolated in
`src/platform/signed-requests/signing.ts`.

## 5. Data protection

| Control | Implementation |
|---|---|
| Tenant isolation | One PostgreSQL database per organisation; each tenant database pins its organisation id once (`org_identity`, immutable) and every row carries it |
| Sensitive fields | Vendor/customer bank account numbers: AES-256-GCM with a key derived by HKDF from `DATA_ENCRYPTION_KEY`; key id stored with the ciphertext; old keys in `DATA_ENCRYPTION_PREVIOUS_KEYS` still decrypt (rotation). Only the last four digits are returned or exported |
| Logs | Pino with redaction of passwords, secrets, tokens, cookies, authorisation headers and account numbers; tokens masked |
| Audit log | Append-only (database triggers refuse UPDATE, DELETE and TRUNCATE); actor, action, entity, field changes, request id |
| Ledger | Posted journals are append-only (CB001); corrections are reversals |
| Uploads | Not implemented yet. When added: per-organisation folder under `DATA_DIR`, type from file bytes, random names, size limit, served only after login |

## 6. Compliance boundaries

The backend never reports a GST filing, IRN, e-way bill, GSTIN verification, bank connection or payment
as successful unless a real, configured integration returned that result. None of these integrations exist
yet. `POST /gst/gstin-check` is a structural check and says so in its response. Payroll is not implemented.
