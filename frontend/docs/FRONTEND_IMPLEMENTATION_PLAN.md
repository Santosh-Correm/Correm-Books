# Frontend implementation plan

## Ground rules

- **Backend is the source of truth.** Types come from `backend/docs/api/openapi.json` (`npm run api:types`).
  Totals, tax, postings and balances shown as final are always the backend's numbers. Line previews in forms
  use decimal arithmetic and are labelled "Preview" until the backend has saved the document.
- **No fake data or fake success.** A missing capability gets a "Not available yet" page
  (`FRONTEND_BACKEND_API_GAPS.md`); an error is shown with the backend's message and request id.
- **Security:** no tokens in browser storage (the session is the backend's `__Host-` HttpOnly cookie);
  the browser keeps only UI state: the theme, the sidebar state, hidden table columns, a running
  timesheet timer's start time (`cb.timer.<userId>`) and a `sessionStorage` flag that limits automatic
  reloads. Every mutation sends `X-App-Request: 1`; a 401 sends the browser to `/api/auth/sso/start`; no
  own login or password screen (the development fixture sign-in exists only when the backend runs with
  `AUTH_MODE=dev`; otherwise the page offers only "Continue with Correm Suite").
  Money-moving requests send an `Idempotency-Key` that is reused on retry and never auto-retried.
- **Permissions:** navigation and actions are hidden or disabled from `/me` permissions; the backend still
  checks every call.
- **Payroll is manual:** amounts are entered by hand; no PF, ESI, professional tax or TDS is calculated and
  payroll is never presented as statutorily compliant (backend D-50, B-03).

## Architecture

```text
frontend/src/
  api/           typed client (openapi-fetch), error mapping, query keys, generated schema
  app/           App, providers, router (with its error page), route guards
  components/    ui/ (shadcn-style primitives on Radix), layout/, data-display/, forms/, feedback/, common/
  layouts/       AppLayout, AuthLayout (dev sign-in, errors)
  modules/<m>/   pages/, components/, hooks/ (TanStack Query), schemas/ (zod), routes.tsx, index.ts
  styles/        tokens.css, themes.css, globals.css, utilities.css
  utils/         money (decimal.js), dates (date-fns, IST), permissions, cn()
```

Each module owns its `routes.tsx`; the app router only lists modules. Lists use server-side pagination,
search and filters through URL search params (deep-linkable).

## Phases

| Phase | Output |
|---|---|
| 1 Audit | This plan, `REFERENCE_UI_AUDIT.md`, `FRONTEND_BACKEND_API_GAPS.md`, `FRONTEND_MODULE_ROUTE_MATRIX.md` |
| 2 Design system | Tokens from the HRMS screenshots, light/dark themes, Inter, Lucide icon map, primitives |
| 3 Shell | Sidebar (expanded/collapsed/mobile drawer), header, command palette, notifications panel, profile menu, theme, guards, error pages (on 2026-12-18: sign-in pages restyled after the HRMS sign-in; a route error page, where a page whose code cannot load reloads once and then explains) |
| 4 Dashboard | Real report data, charts, quick actions |
| 5 Modules | Customers → Vendors → Items → Sales → Purchases → Accounting → Banking → Expenses → GST → Reports → Security → Settings → unavailable modules. **Added and done on 2026-12-18** (backend, frontend and tests), replacing their "Not available yet" pages: recurring invoices, delivery challans, recurring bills, purchase returns, budgets with Budget vs Actuals, employees and manual payroll (M11), projects and timesheets (M12). Still not available: stock and warehouses, GST returns and e-invoicing |
| 6 Accessibility & responsive | axe checks, keyboard paths, contrast tests for both themes, mobile/tablet |
| 7 QA | typecheck, lint, unit/component tests, Playwright against the real backend (dev mode, test organisations 9001/9002 only), production build |
| 8 Handover | README, design system, implementation/API matrices, accessibility and test reports, known limitations |
