# CORREM BOOKS — Deployment architecture and procedure

> **Nothing goes live without the owner's approval.** This document describes the deployment files that exist
> (`backend/Dockerfile`, `frontend/Dockerfile`, `frontend/deploy/*`, `deploy/*`). The hand-over checklist for the
> owner's team is [`deploy/README.md`](../deploy/README.md). Last verified 2026-12-23.
>
> **Not yet verified:** the Docker images have never been built. The development machine has no Docker, so the
> first build on the server is the first test of the Dockerfiles and compose files.

## 1. Target topology

```mermaid
flowchart TB
  I[Internet] --> HN[Host Nginx with TLS for books subdomain]
  HN -->|all paths| FEP[127.0.0.1 FRONTEND_PORT]
  subgraph Docker network internal, fixed subnet APP_SUBNET
    FE[frontend: nginx-unprivileged, port 8080, uid 1000]
    BE[backend gateway: node dist/server.js, port 4100, uid 1000]
    WK[worker: node dist/worker.js, uid 1000]
    PG[(postgres 17-alpine)]
    RD[(redis 7.4-alpine, password, AOF)]
    DD[db-dump: nightly pg_dumpall, 14 days kept]
  end
  FEP --> FE
  FE -->|/api and /health| BE
  GWP[127.0.0.1 GATEWAY_PORT] --> BE
  BE --> PG
  BE --> RD
  WK --> PG
  WK --> RD
  DD --> PG
  BE -.->|external network correm-suite| SP[Correm Suite platform]
  FE -.-> SP
```

- Only two ports are published, both on `127.0.0.1`: `FRONTEND_PORT` (frontend Nginx, 8080 inside) and
  `GATEWAY_PORT` (backend, 4100 inside). The databases publish no port.
- `deploy/docker-compose.suite.yml` joins `backend` and `frontend` to the external `correm-suite` network, so
  the platform can make signed calls to `/api/public/suite/...`.
- Every container has `restart: always` and CPU/RAM limits:

| Service | Image | CPU | Memory |
|---|---|---|---|
| postgres | `postgres:17-alpine` | 1.0 | 1024 MB |
| redis | `redis:7.4-alpine` (`--requirepass`, `--appendonly yes`, `maxmemory 256mb`, `noeviction`) | 0.5 | 320 MB |
| backend | `correm-books-backend:${APP_VERSION}` | 1.0 | 768 MB |
| worker | `correm-books-backend:${APP_VERSION}` with `node dist/worker.js` | 0.5 | 512 MB |
| frontend | `correm-books-frontend:${APP_VERSION}` | 0.5 | 128 MB |
| db-dump | `postgres:17-alpine` | 0.25 | 256 MB |

## 2. Images

### Backend (`backend/Dockerfile`)

- Build stage `node:24-bookworm-slim`: `npm ci` (runs `prisma generate`), `npm run build` (Prisma clients + `tsc`),
  then `npm prune --omit=dev`.
- Runtime stage: `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=4100`, `tini` as init, user `1000:1000`. It copies
  `dist/`, `node_modules/` and `prisma/` (needed by `npm run migrate:dist`). `HEALTHCHECK` calls `/health`.
- No secrets are baked in. Configuration comes from the env files made by `deploy/setup-env.sh`.

### Frontend (`frontend/Dockerfile`)

- Build stage: `npm ci`, `npm run build`, then source maps are deleted. Only `VITE_APP_NAME` and `VITE_APP_VERSION`
  are build arguments.
- Runtime stage `nginxinc/nginx-unprivileged:1.27-alpine`, user 1000, port 8080.
  `frontend/deploy/nginx.conf.template` is rendered at start-up and serves:
  - `/health` → backend `/health`;
  - `/api/` → backend (`BACKEND_UPSTREAM`, default `backend:4100`);
  - `/assets/` with `Cache-Control: immutable`;
  - everything else as the single-page app with `no-store`;
  - `*.map` refused.
- Headers on every response: `Content-Security-Policy` (built from `SUITE_FRAME_ORIGINS` and `SUITE_BUBBLE_ORIGIN`),
  HSTS, `nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy` (no camera, microphone or geolocation).
- `frontend/deploy/40-suite-bubble.sh` writes the CSP and the Bubble help loader (`SUITE_BUBBLE_LOADER_URL`) at
  container start.

## 3. Data on the host

| Path | Owner | Content |
|---|---|---|
| `/var/data/correm-books/postgres/` | 1000:1000 | PostgreSQL data (control and organisation databases) |
| `/var/data/correm-books/redis/` | 1000:1000 | Redis append-only file |
| `/var/data/correm-books/files/` | 1000:1000 | Attachments, one folder per organisation (mounted as `DATA_DIR` in backend and worker) |
| `/var/data/correm-books/db-dumps/` | 1000:1000 | Nightly `pg_dumpall` (gzip), files older than 14 days deleted |

## 4. Environment files

`deploy/setup-env.sh` creates `deploy/env/*.env`, which git ignores:

- It generates random secrets on the server: database and Redis passwords, and the field encryption key.
- It reads the suite app secret from the platform's secret file (`SUITE_SECRET_FILE`, at least 32 characters).
- It optionally copies `SMTP_*` from another app's env file. The app sends no e-mail today.
- It never overwrites an existing file and never prints a secret.

Required inputs: `APP_DOMAIN`, `SUITE_URL` (https), `SUITE_SECRET_FILE`, `FRONTEND_PORT`, `GATEWAY_PORT` and
`APP_SUBNET`. Optional: `SUITE_ISSUER`, `SUITE_BUBBLE_ORIGIN` and `SMTP_FROM_ENV`. The owner gives the ports and
the subnet.

The backend refuses to start in production if `APP_BASE_URL` is not https, `TRUST_PROXY < 1`, `LOG_PRETTY=true`,
`AUTH_MODE=dev`, or a secret still holds placeholder text (see [SECURITY.md](SECURITY.md)).

## 5. Procedure (owner's team)

1. **Review** security, organisation isolation, absence of secrets, and the migrations.
2. **Register** the app in the suite (registry and app secret) and add a read-only deploy key.
3. **Create the env files:**
   ```sh
   APP_DOMAIN=books.<domain> SUITE_URL=https://<suite> SUITE_SECRET_FILE=<platform secret file> \
   FRONTEND_PORT=<port> GATEWAY_PORT=<port> APP_SUBNET=10.210.x.0/24 \
   SUITE_BUBBLE_ORIGIN=https://<bubble origin> [SMTP_FROM_ENV=<other app env>] \
   bash deploy/setup-env.sh
   ```
   Check the `SUITE_*` URLs in `deploy/env/backend.env` against the platform's values.
4. **Configure host Nginx and TLS** for the subdomain, sending all paths to `127.0.0.1:<FRONTEND_PORT>`. The backend
   trusts exactly two proxies.
5. **Build, migrate and start** (take a backup first):
   ```sh
   C="docker compose --env-file deploy/env/compose.env -f deploy/docker-compose.prod.yml -f deploy/docker-compose.suite.yml"
   $C build
   $C up -d postgres redis
   # Migrations stop for the owner's OK; in production they need --approve:
   docker compose --env-file deploy/env/compose.env -f deploy/docker-compose.prod.yml run --rm backend npm run migrate:dist -- up --approve
   $C up -d
   curl -fsS http://127.0.0.1:<FRONTEND_PORT>/health && curl -fsS http://127.0.0.1:<GATEWAY_PORT>/health
   ```
6. **List the app as "Coming soon"** in the catalogue and test in a dedicated test organisation, never organisation
   15 or 2.
7. **Go live:** after the owner's OK, switch the app to live with its price.

## 6. Health, backup and rollback

- `GET /health` (frontend and gateway) returns 200 only when the control database is reachable and fully migrated
  and Redis responds. Otherwise it returns 503 with `checks: { database, migrations, redis }`. `GET /health/live` is
  the liveness probe. Container `HEALTHCHECK`s use these.
- The `db-dump` container takes a nightly backup with 14 days kept. The attachments folder must be on the
  backed-up volume.
- **Rollback:** start the previous image tag (`APP_VERSION`). Organisation migrations only add tables and columns.
  But the control database is checked: if it holds a migration the older image does not know, its `/health`
  reports `migrations: error` (503). Undo a migration with `npm run migrate:dist -- down` only with the owner's
  approval. Today there is a single control migration.

## 7. Hand-over facts and open items

| Item | Value / status |
|---|---|
| App name and category | CORREM BOOKS · Finance & Accounting |
| Price per user | To be set by the owner |
| Repository | Currently `github.com/Santosh-Correm/Correm-Books`; the suite rule is the company account `corremcode-byte` (the owner moves or mirrors it) |
| Commit to deploy | The `main` commit the owner approves |
| Ports, subnet, Bubble origin, platform secret file | To be given by the owner |
| Control migration | `20261217000000_control_foundation` |
| Organisation migrations | 11, latest `20261218121120_payroll_pf_wage_components`, all additive with `down.sql` |
| Known issue | Payroll runs whose deductions are all statutory cannot be approved without a deductions account; the fix migration waits for the owner ([TROUBLESHOOTING.md](TROUBLESHOOTING.md#payroll-approval-fails-with-a-value-is-outside-what-this-record-allows)) |
