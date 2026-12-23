# CORREM BOOKS — Local setup and configuration

> For development machines. Production is in [DEPLOYMENT.md](DEPLOYMENT.md). Last verified 2026-12-23 against
> `scripts/dev.mjs`, `backend/.env.example`, `backend/src/config/env.ts`, `frontend/.env.example` and `frontend/vite.config.ts`.

## 1. Requirements

| Tool | Version | Notes |
|---|---|---|
| Node.js | 24 (engines: `>=22.12` in backend and frontend, `>=20.12` at the root) | |
| PostgreSQL | 16 or later (18 used in development, 17 in the production compose file) | The app creates one database per organisation, so its user needs `CREATEDB`. |
| Redis | 7 (Memurai works on Windows) | Rate limits and BullMQ queues. |
| Google Chrome | current | Only for the Playwright browser tests (`channel: 'chrome'`). |

## 2. First-time setup

```bash
# backend
cd backend
npm install                 # postinstall generates both Prisma clients
cp .env.example .env        # fill in the values (section 4)
npm run migrate -- up       # control database, then every organisation database

# frontend
cd ../frontend
npm ci
cp .env.example .env.local  # optional; only VITE_ values reach the browser
```

For tests, also create `backend/.env.test` from `.env.example` (test database names, `NODE_ENV=test`,
`AUTH_MODE=dev`). The integration tests refuse to run against a database that does not look like a test database.

## 3. Running

From the repository root:

```bash
npm run dev
```

`scripts/dev.mjs` starts PostgreSQL and Redis if they are stopped (the project-local setup in `.local/`). It then
starts the API, the worker and the web app, waits until each is ready and prints:

```text
  CORREM BOOKS is running (local development)
  Open the app  http://localhost:5180  (sign in as a development user)
  API           http://127.0.0.1:4100  health: ok
  Web -> API    connected
  Worker        running
```

| Command | What it does |
|---|---|
| `npm run dev` | Start everything (web app on port 5180, API on 4100) |
| `npm run dev -- --web-port 5190` / `--api-port 4200` | Use other ports |
| `npm run dev -- --no-worker` | Start without the worker. Recurring documents are then not created on schedule; "Create due now" on a profile still works. |
| `npm run dev:stop` | Stop an app left running by an earlier `npm run dev` |
| `npm run dev:stop -- --services` | Also stop the project's PostgreSQL and Redis |

- It never applies migrations. If the API reports pending migrations, check them with `npm run migrate -- status`
  in `backend/` and apply them with `npm run migrate -- up`.
- It refuses `NODE_ENV=production`.
- One log with lines labelled `[api]`, `[worker]` and `[web]`; database and Redis addresses and passwords are masked.

Running the parts separately:

```bash
cd backend && npm run dev          # API (tsx watch src/server.ts)
cd backend && npm run dev:worker   # worker (tsx watch src/worker.ts)
cd frontend && npm run dev         # Vite on 5173, proxies /api to BACKEND_URL
```

If the web app runs on a port other than the one in `APP_BASE_URL`, start the backend with a matching
`APP_BASE_URL` (for example `http://localhost:5180`) so its sign-in redirects come back to the right address.

### Signing in locally

- With `AUTH_MODE=dev`, `/dev/sign-in` offers fixture users of the **test organisations 9001 and 9002 only**
  (admin, accountant, staff, viewer). The backend allows dev mode only with a loopback `HOST` and a localhost
  `APP_BASE_URL`, and never with `NODE_ENV=production`.
- With `AUTH_MODE=sso`, sign-in goes through the Correm Suite configured in the `SUITE_*` variables.
- Organisations 15 and 2 are the company's own and are never used for development or tests (`PROTECTED_ORG_IDS`).

## 4. Backend environment (`backend/.env`)

All variables are validated at start-up by `backend/src/config/env.ts`. The process refuses to start with an
invalid value or an unsafe combination. Real values live only in env files on the machine and are never committed.

| Group | Variables | Notes |
|---|---|---|
| Server | `NODE_ENV`, `HOST`, `PORT`, `APP_BASE_URL`, `TRUST_PROXY`, `LOG_LEVEL`, `LOG_PRETTY`, `APP_NAME` | Production: `APP_BASE_URL` https, `TRUST_PROXY ≥ 1`, `LOG_PRETTY=false`. |
| PostgreSQL | `DATABASE_URL` (control DB), `TENANT_DB_PREFIX` (default `cb_t_`), `TENANT_POOL_SIZE`, `TENANT_POOL_MAX_ACTIVE`, `TENANT_POOL_IDLE_MS`, `DB_STATEMENT_TIMEOUT_MS`, `DB_TRANSACTION_TIMEOUT_MS`, `DB_TRANSACTION_MAX_WAIT_MS`, `DB_SLOW_QUERY_MS`, `SHADOW_DATABASE_URL` (migration tooling only) | Organisation databases are `<prefix><id>` on the same server. |
| Redis / jobs | `REDIS_URL`, `REDIS_KEY_PREFIX`, `OUTBOX_BATCH_SIZE`, `OUTBOX_MAX_ATTEMPTS`, `OUTBOX_LEASE_SECONDS`, `JOB_CONCURRENCY` | |
| Files | `DATA_DIR` (default `.local/data`), `ATTACHMENT_MAX_BYTES` (default 10 MB, at most 25 MB) | One folder per organisation under `DATA_DIR/orgs/<id>/`. |
| Suite SSO | `AUTH_MODE` (`sso` default, `dev` for local only), `SUITE_ISSUER`, `SUITE_SSO_AUTHORIZE_URL`, `SUITE_SSO_JWKS_URL`, `SUITE_PLATFORM_URL`, `SUITE_NO_ACCESS_URL`, `SUITE_LOGOUT_URL`, `SUITE_APP_SECRET` (≥ 32 chars), `SUITE_FRAME_ORIGINS`, `SUITE_BUBBLE_ORIGIN`, `SUITE_SIGNATURE_MAX_SKEW_SECONDS`, `SUITE_TRUSTED_CALLERS` | `sso` requires the issuer, authorise, platform, no-access and logout URLs and the app secret. |
| Sessions and seats | `SESSION_IDLE_MINUTES` (30), `SESSION_ABSOLUTE_HOURS` (12), `SEAT_RECHECK_SECONDS` (300), `SEAT_GRACE_SECONDS` (900) | |
| Encryption | `DATA_ENCRYPTION_KEY` (`<id>:<base64 of 32 bytes>`), `DATA_ENCRYPTION_PREVIOUS_KEYS` | Generate with `node -e "console.log('k1:' + require('crypto').randomBytes(32).toString('base64'))"`. |
| Limits and policy | `RATE_LIMIT_AUTH_PER_MINUTE` (30), `RATE_LIMIT_API_PER_MINUTE` (600), `RATE_LIMIT_SUITE_PER_MINUTE` (60), `CORS_ALLOWED_ORIGINS`, `TEST_PAYMENTS_BLOCKED_ORGS`, `PROTECTED_ORG_IDS` (`15,2`) | |

Production also refuses placeholder text (`CHANGE_ME` and similar) in `SUITE_APP_SECRET`, `DATA_ENCRYPTION_KEY`,
`DATABASE_URL` and `REDIS_URL`.

## 5. Frontend environment (`frontend/.env.local`)

| Variable | Reaches the browser | Purpose |
|---|---|---|
| `VITE_APP_NAME` | yes | Product name shown in the app |
| `VITE_APP_VERSION` | yes | Version shown in the logo tooltip |
| `BACKEND_URL` | no | Target of the Vite development proxy for `/api` (default `http://127.0.0.1:4100`) |

Only values that are safe to publish may start with `VITE_`: they are compiled into the bundle.

## 6. Useful commands

| Where | Command | Purpose |
|---|---|---|
| backend | `npm run typecheck`, `npm run lint` | Static checks |
| backend | `npm run test:unit`, `npm run test:integration`, `npm test` | Tests (see [TESTING.md](TESTING.md)) |
| backend | `npm run migrate -- verify|status|up|down|new <name> --target tenant|control` | Migrations |
| backend | `npm run docs:api` | Regenerate `backend/docs/api/openapi.json` and the route register after route changes |
| backend | `npm run check` | Generate, typecheck, lint, verify migrations, all tests, build |
| frontend | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` | Static checks, unit tests, production build |
| frontend | `npm run test:e2e` | Playwright against a running app (`E2E_BASE_URL`) |
| frontend | `npm run api:types` | Regenerate `src/api/schema.d.ts` from the backend's `openapi.json` |

Problems at start-up are covered in [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
