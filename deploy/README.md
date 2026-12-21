# CORREM BOOKS — deployment and hand-over

Nothing goes live without the owner's OK. This folder holds what the suite deploy
script needs to run CORREM BOOKS like every other suite app.

## Hand-over facts

| Item | Value |
|---|---|
| App name | CORREM BOOKS |
| Short description | Accounting for Indian businesses: sales, purchases, stock and warehouses, GST returns (prepared, filed by the user), banking, payroll with organisation-entered statutory rates, projects and reports. |
| Category | Finance & Accounting |
| Price per user | **To be set by the owner** |
| Repository | Currently `github.com/Santosh-Correm/Correm-Books` — the suite rule is the company account `corremcode-byte`: the owner moves or mirrors it there. |
| Commit to deploy | The `main` commit the owner approves after review (not yet chosen). |
| Ports | `127.0.0.1:<FRONTEND_PORT>` → frontend (Nginx, 8080 inside), `127.0.0.1:<GATEWAY_PORT>` → backend gateway (4100 inside). **Both numbers are given by the owner.** Databases publish no port. |
| Internal network | Fixed subnet `APP_SUBNET` — **the owner assigns a free one** (e.g. `10.210.x.0/24`). |
| Data folder | `/var/data/correm-books/` owned by `1000:1000`: `postgres/`, `redis/`, `files/` (attachments, one folder per organisation), `db-dumps/` (nightly `pg_dumpall`, 14 days kept). |
| Health | `GET /health` on the frontend (port FRONTEND_PORT) and on the gateway (GATEWAY_PORT): 200 only when the app, PostgreSQL and Redis are ready. |
| Migrations | Control: `20261217000000_control_foundation`. Organisation databases: 11 migrations, the latest `20261218120722_stock_gst_payroll_and_budgets` and `20261218121120_payroll_pf_wage_components` (both add tables/columns/enum values only, each with a `down.sql`). |

## Files

- `../backend/Dockerfile` — gateway (`node dist/server.js`) and worker (`node dist/worker.js`); non-root uid 1000.
- `../frontend/Dockerfile` — built app on Nginx (uid 1000); writes the page CSP (suite frame + Bubble) and the Bubble loader at start-up (`../frontend/deploy/40-suite-bubble.sh`).
- `docker-compose.prod.yml` — postgres, redis, backend, worker, frontend, db-dump; `restart: always`, CPU/RAM limits on every container, only the two ports published on 127.0.0.1.
- `docker-compose.suite.yml` — joins backend and frontend to the external `correm-suite` network.
- `setup-env.sh` — creates `deploy/env/*.env` (git-ignored): random secrets made on the server, the suite app secret read from the platform's secret file, SMTP copied from an existing app if given. Prints no secret; never overwrites an existing file.

## Going live (owner's team)

1. Review the code: security, organisation isolation, no secrets, migrations.
2. Add a read-only deploy key; register the app in the suite (registry + secret).
3. Run setup-env:
   ```sh
   APP_DOMAIN=books.<domain> SUITE_URL=https://<suite> SUITE_SECRET_FILE=<platform secret file> \
   FRONTEND_PORT=<port> GATEWAY_PORT=<port> APP_SUBNET=10.210.x.0/24 \
   SUITE_BUBBLE_ORIGIN=https://<bubble origin> [SMTP_FROM_ENV=<other app env>] \
   bash deploy/setup-env.sh
   ```
   Check the `SUITE_*` URLs in `deploy/env/backend.env` against the platform's values.
4. Add the Nginx site and SSL for the subdomain, sending **all** paths to `127.0.0.1:<FRONTEND_PORT>`
   (the frontend forwards `/api` to the gateway; the backend trusts exactly two proxies).
5. Build and start (backup first):
   ```sh
   docker compose --env-file deploy/env/compose.env -f deploy/docker-compose.prod.yml -f deploy/docker-compose.suite.yml build
   docker compose --env-file deploy/env/compose.env -f deploy/docker-compose.prod.yml -f deploy/docker-compose.suite.yml up -d postgres redis
   # Migrations stop for the owner's OK; in production they need --approve:
   docker compose --env-file deploy/env/compose.env -f deploy/docker-compose.prod.yml run --rm backend npm run migrate:dist -- up --approve
   docker compose --env-file deploy/env/compose.env -f deploy/docker-compose.prod.yml -f deploy/docker-compose.suite.yml up -d
   curl -fsS http://127.0.0.1:<FRONTEND_PORT>/health && curl -fsS http://127.0.0.1:<GATEWAY_PORT>/health
   ```
6. Add the app to the catalog as "Coming soon" and test in a test organisation (never organisation 15 or 2).
7. Owner's OK → switch it to live with its price.

## Still needed from the owner

- Front-end and gateway port numbers, and a free internal subnet.
- The Bubble origin / `bubble-loader.js` URL, and the platform's secret file path.
- The price per user, and moving the repository to `corremcode-byte`.
- The images have not yet been built on a machine with Docker (the development machine has none): the first build on the server is the first test of the Dockerfiles.

## Known issue waiting for the owner

- **Payroll runs whose deductions are all statutory cannot be approved.** A database rule from an earlier
  migration (`payroll_runs_deductions_account`) requires a "deductions account" on every approved run with
  deductions, even when every deduction is PF, ESI, professional tax or TDS, which have their own payable
  accounts. Approving such a run shows "A value is outside what this record allows". The browser test
  `e2e/payroll-statutory.spec.ts` fails at this step until it is fixed.
  - Fix: one migration that drops that rule. The service already checks it correctly (a deductions account is
    required only for non-statutory deductions), and posting refuses an unbalanced journal. Dropping a rule is
    not additive, so the migration guard refuses it until the owner signs the file
    (`-- migrate:destructive-approved-by: <name, date>`).
  - Until then: choose a liability account in the run's "Deductions payable account" before approving; statutory
    amounts still go to their own payable accounts.
