# CORREM BOOKS

CORREM BOOKS is the accounting app of **Correm Suite** for Indian businesses. It covers:
- sales and purchases with GST;
- stock in several warehouses;
- banking and reconciliation;
- double-entry accounting with budgets;
- expenses, payroll, projects and timesheets;
- financial and GST reports.

Each organisation's books are kept in its own database. People sign in through Correm Suite: the app has no login
screen of its own.

| | |
|---|---|
| Backend | Node.js 24, TypeScript, Express 5, Zod 4, Prisma 7 on PostgreSQL (one database per organisation), BullMQ on Redis — [`backend/`](backend/) |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, Radix UI, React Router 8, TanStack Query and Table — [`frontend/`](frontend/) |
| API | 330 operations, `/api/v1` business API with session cookie, per-route permissions — [API reference](docs/API-REFERENCE.md) |
| Status (2026-12-23) | Feature-complete for the scope below and tested in development; **not deployed**. Going live needs the owner's approval. |

## What it does — and what it does not

| Area | In the app | Not connected (stated honestly in the UI and API) |
|---|---|---|
| GST | Tax rates, CGST/SGST/IGST by place of supply, reverse charge, GSTR-1 and GSTR-3B prepared from the books, "Mark as filed" with ARN, e-invoice JSON with a manually recorded IRN | Filing on the GST portal, IRN generation on the IRP, e-way bills |
| Banking | Bank and cash accounts, CSV statement import, matching, categorising, transfers, reconciliation | Live bank feeds |
| Payments | Recording payments received and made, refunds, advances | A payment gateway (nothing is collected) |
| Payroll | Employees, payroll runs, pay statements. PF, ESI, professional tax and TDS are calculated **only** from rates the organisation enters and confirms (off by default) | Verified statutory compliance, statutory filings |
| Communication | — | E-mail sending, PDF generation (browser print only) |

Every feature and its status, with source evidence, is in [docs/FEATURE-INVENTORY.md](docs/FEATURE-INVENTORY.md).

## Documentation

### Product and functional

| Document | Content |
|---|---|
| [PRODUCT-OVERVIEW.md](docs/PRODUCT-OVERVIEW.md) | What CORREM BOOKS is, who uses it, the 16 modules, main workflows, boundaries |
| [COMPLETE-MODULE-CATALOG.md](docs/COMPLETE-MODULE-CATALOG.md) | All 16 modules with their submodules, screens, routes and status |
| [FEATURE-INVENTORY.md](docs/FEATURE-INVENTORY.md) | Module → submodule → feature coverage matrix with status and source evidence; gap report |
| [FUNCTIONAL-REQUIREMENTS.md](docs/FUNCTIONAL-REQUIREMENTS.md) | Functional requirements per module, as implemented |
| [USER-GUIDE.md](docs/USER-GUIDE.md) | How to use each screen and workflow |
| [ADMIN-GUIDE.md](docs/ADMIN-GUIDE.md) | Organisation set-up, roles, settings, payroll settings, lock date, audit, data lifecycle |
| [ACCOUNTING-WORKFLOWS.md](docs/ACCOUNTING-WORKFLOWS.md) | Double-entry postings of every document, reversals, lock date, GST and INR rules |
| [Module documents](docs/modules/) | One complete document per module (M01–M16) |

### Technical

| Document | Content |
|---|---|
| [SYSTEM-ARCHITECTURE.md](docs/SYSTEM-ARCHITECTURE.md) | Components, processes, request pipeline, folder structure, tenancy, jobs |
| [DATABASE-DESIGN.md](docs/DATABASE-DESIGN.md) | Control and organisation databases, tables per module, ER diagram, database rules, migrations |
| [API-REFERENCE.md](docs/API-REFERENCE.md) | Conventions, errors, and all 330 endpoints with permissions |
| [SECURITY.md](docs/SECURITY.md) | SSO, sessions, roles and permissions, CSRF, isolation, encryption, audit |
| [SETUP.md](docs/SETUP.md) | Local installation and environment configuration |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | Docker images, compose topology, data, procedure, health and backups |
| [TESTING.md](docs/TESTING.md) | Test layers, how to run them, latest results, gaps |
| [TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Start-up problems, error codes, known issues |

### Detailed references kept from development

- Backend: [`backend/README.md`](backend/README.md), [`backend/docs/`](backend/docs/):
  - API specification and `openapi.json`;
  - generated route register;
  - audits and the module implementation matrix;
  - decision log (`DECISION_LOG.md`: decisions D-xx, blockers B-xx, ADRs);
  - security, database and test notes.
- Frontend: [`frontend/docs/FRONTEND_README.md`](frontend/docs/FRONTEND_README.md) and the other `frontend/docs/` files:
  - design system and conventions;
  - route, module and API-integration matrices;
  - the API gap register (`FRONTEND_BACKEND_API_GAPS.md`);
  - accessibility and test reports, known limitations.
- Deployment hand-over: [`deploy/README.md`](deploy/README.md). In-app help text for the suite assistant:
  [`docs/BUBBLE_HELP.md`](docs/BUBBLE_HELP.md).

Where an older note disagrees with `docs/`, the documents in `docs/` were verified against the code on 2026-12-23
and take precedence.

## Run it locally

Needs Node 24, PostgreSQL and Redis (Memurai on Windows). Before the first run:
- fill in `backend/.env` from `backend/.env.example`;
- run `npm install` in `backend/` and in `frontend/`;
- apply the database migrations with `npm run migrate -- up` in `backend/`.

From this folder:

```bash
npm run dev        # starts PostgreSQL/Redis if needed, then API (4100), worker and web app (5180)
npm run dev:stop   # stops an app left running
```

Open http://localhost:5180 and sign in as a development user (test organisations 9001 and 9002 only).
Full instructions and every environment variable: [docs/SETUP.md](docs/SETUP.md). Browser tests:
`cd frontend` then `E2E_BASE_URL=http://localhost:5180 npm run test:e2e`.

## Ground rules

- **No production login of its own.** Identity comes from Correm Suite SSO. The development sign-in can only run
  in development mode on a local machine.
- **Sessions and secrets:**
  - no session token or secret is stored in the browser;
  - the session is a `__Host-` HttpOnly, Secure, SameSite cookie;
  - secrets live only in server env files.
- **Money:**
  - never a floating-point number: decimal strings in the API, `NUMERIC` in the database, decimal.js in code;
  - the ledger is append-only, and corrections are reversals.
- **Database:** changes come only through additive migrations with an undo file. Anything destructive needs the
  owner's written approval.
- **Test organisations:** organisations 15 and 2 (the company's own) are never used for testing; tests use 9001 and
  9002.
- **Going live:** nothing is deployed or made live without the owner's approval.
