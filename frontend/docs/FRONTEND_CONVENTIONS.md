# CORREM BOOKS frontend — conventions for module code

Read this before adding or changing a module. The reference implementations are
the Customers/Vendors feature (`src/components/party/*`, `src/modules/customers/*`)
and the Dashboard (`src/modules/dashboard/*`). Copy their patterns.

## Ground rules (non-negotiable)

- **Only real backend endpoints.** The typed client (`src/api/client.ts`, types in
  `src/api/schema.d.ts`, generated from `backend/docs/api/openapi.json`) is the
  contract. If something has no endpoint, show `<NotAvailable>` and record a gap
  in `docs/FRONTEND_BACKEND_API_GAPS.md`. Never simulate success, never show fake
  numbers, never leave a button that does nothing, never use `href="#"`.
- **Money is a decimal string.** Show amounts with `<Money value=…/>` or
  `formatMoney`; do arithmetic with `dec()`/`sumAmounts`/`toAmount` from
  `src/utils/money.ts` (decimal.js). Never `Number(amount)` for money; `parseFloat`
  and `toFixed` are lint errors. Numbers are allowed only to draw a chart bar.
- **Backend figures are authoritative.** Totals, taxes, balances and reports come
  from the API. A live preview while editing (`src/utils/tax-preview.ts`,
  `LinesEditor`) is labelled "preview".
- **Permissions.** Pages are mounted with `guarded(resource, action, load)` in the
  module's `routes.tsx`. Inside pages, use `const { can } = useSession()` and hide
  or disable actions the role lacks. The backend enforces the same rules.
- **No secrets, no tokens in storage.** Auth is the `__Host-` session cookie; the
  client sends `X-App-Request: 1` on mutations automatically. Only UI state may be
  kept in the browser: the theme, the sidebar state, hidden table columns, a running
  timesheet timer's start time (`cb.timer.<userId>`) and the `sessionStorage` flag
  that limits automatic reloads. Never business data.
- **Financial mutations are never retried automatically** (query-client config).
  Endpoints that require an `Idempotency-Key` (customer/vendor payments, refunds,
  reimbursements, bank categorisation, bank transfers) get a key from
  `newIdempotencyKey()` created once per submission attempt and reused if the
  user presses the button again after a network failure; make a new one after a
  success. Pass it as `headers: { 'Idempotency-Key': key }`.
- **Optimistic concurrency.** Updates send the record's `version`. On
  `CONCURRENT_UPDATE` tell the user someone else changed it and offer reload.
- **Statutory honesty.** Never show GST filing, IRN, e-way bill or bank feeds as
  working. Payroll is manual: never calculate or imply PF, ESI, professional tax or
  TDS, and never present a payroll run as statutorily compliant (backend D-50,
  B-03). GSTIN checks are offline/structural only ("not verified with the GST
  Network").

## Data access

```ts
import { api, unwrap, unwrapPage, unwrapEmpty } from '@/api/client';
const list = useQuery({ queryKey: ['invoices', 'list', query], queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/invoices', { params: { query }, signal })) });
const one  = useQuery({ queryKey: ['invoices', id], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/invoices/{id}', { params: { path: { id } }, signal })) });
const save = useMutation({ mutationFn: (body) => unwrap(api.POST('/api/v1/invoices', { body })) });
```

- `unwrapPage` returns `{ items, meta: { page, pageSize, total, totalPages } }`.
- Errors are `ApiError` (`src/api/errors.ts`): `code`, `status`, `rule` (422 business
  rule), `fieldIssues` (validation). `asApiError(err)` normalises anything thrown.
  `notify.error(err, 'Could not …')` shows a toast with a safe message.
- Query keys: `[resource, 'list', query]` for lists, `[resource, id]` for a record.
  After a mutation, `setQueryData` the returned record and invalidate the list.
- List state lives in the URL: `useListParams(['status', …], { sort })` + `DataTable`
  (`TableSearch`, `TableFilter`, `DateRangeFilter`). Use `keepPreviousData`.

## UI building blocks (use these, do not re-create them)

| Need | Use |
|---|---|
| Page frame | `PageContainer` (`width="wide" \| "narrow" \| "form"`), `PageHeader` (title, description, breadcrumbs, actions, status) |
| Cards | `Card`, `CardHeader` (title, description, action), `CardBody` |
| Tables | `DataTable` (server-side lists) or `Table/THead/TBody/TFoot/TR/TH/TD` (`numeric` right-aligns) |
| States | `EmptyState`, `ErrorState` (403/404 aware), `NotAvailable`, `NotAvailablePage`, `InlineAlert`, `Skeleton`, `PageLoader` |
| Feedback | `notify.success/error/info`, `ConfirmDialog` (destructive actions always confirm) |
| Display | `Money`, `LedgerAmount`, `StatusBadge`, `DocumentStatus`, `StatTile`, `DescriptionList`, `Badge` |
| Forms | react-hook-form + zod; `FormField` (render-prop gives id/aria props), `FormSection`, `FormActions`, `UnsavedChangesGuard`, `applyServerErrors` |
| Inputs | `Input`, `Textarea`, `NativeSelect`, `Checkbox`, `Switch`, `SearchableSelect`, `CustomerSelect`, `VendorSelect`, `ItemSelect`, `AccountSelect`, `TaxRateSelect`, `StateSelect` |
| Lookups | `useTaxRates`, `useGstStates`, `useOrganisationSettings`, `usePaymentTerms`, `useGstinCheck` |
| Records | `AttachmentsPanel` (entity types in the Attachment schema), `AuditTrail`, `sourceLabel/sourcePath` (journal source → page) |
| Line items | `LinesEditor`, `LinesTable`, `DocumentTotals`, `lineSchema`, `toLineBody`, `fromSavedLine` |
| Menus/tabs | `DropdownMenu*`, `Tabs`, `TabsList` (needs `label`), `TabsTrigger` (`issues` count), `TabsContent` (`keepMounted` in forms) |
| Icons | only from `src/constants/icons.ts` (Lucide 1.x names) |

Styling: Tailwind with the semantic tokens in `src/styles/tokens.css` (`bg-surface`,
`text-foreground`, `text-muted-foreground`, `border-border`, `text-accent`,
`bg-primary`, `text-danger`, `bg-success-soft` …). No raw hex colours. Both themes
must work. Dates: `formatDate`, `formatDateTime`, `todayIso`, `financialYear`.

## Accessibility (WCAG 2.2 AA)

- One `h1` per page (PageHeader). Headings in order.
- Every control has a visible label (`FormField`) or an `aria-label`; icon-only
  buttons need `aria-label`. Required fields: `required` prop on FormField.
- Tables have a caption (`DataTable caption`, `Table caption`).
- Errors are text, linked with `aria-describedby` (FormField does this).
- Don't rely on colour alone (status badges have icons and text).
- Everything works with the keyboard; dialogs trap focus (Radix).

## Module layout

```
src/modules/<module>/
  routes.tsx        export const <name>Routes: RouteObject[] (name fixed by src/app/router/index.tsx)
  api.ts            (optional) typed calls / mappers
  pages/*.tsx       one default-exported component per page (lazy loaded)
  components/*.tsx  module-only components
```

Routes use `handle: { title }` and `guarded(resource, action, () => import(...))`.
Route paths must match `src/app/navigation.ts`. A page that fails to open is
handled by the router's error page (`src/app/router/route-error.tsx`): if its code
cannot load it reloads once, then explains; if it throws while starting it says so.
Both offer Reload page and Go to dashboard. Modules need no handling of their own.

## Checking your work

```
npx tsc --noEmit -p tsconfig.app.json      # whole app must typecheck
npx eslint src/modules/<module> --max-warnings=0
```

Local servers: backend on 127.0.0.1:4100 (AUTH_MODE=dev), Vite on
http://localhost:5180. Sign in at `/dev/sign-in` with a fixture user and a **test
organisation (9001 or 9002) only**. Organisations 15 and 2 are never used.

## Links

- A link that sits inside a sentence is **always underlined**
  (`text-accent underline underline-offset-2 hover:decoration-2`): colour alone does not mark it out
  (WCAG 1.4.1, axe `link-in-text-block`). A link that stands alone (a table cell, a card title, a list
  value) may use `text-accent hover:underline`.
