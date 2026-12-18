# Frontend accessibility report

Date: 2026-12-18. Target: **WCAG 2.2 level AA**. This report says what was built, what was tested, what
was found and fixed, and what has **not** been tested. Automated checks find only part of what WCAG
covers, so passing them is not a claim of full conformance.

## Automated results (latest run)

| Check | Scope | Result |
|---|---|---|
| axe-core, tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` (`e2e/accessibility.spec.ts`) | 44 routes plus the first record of customers, invoices, payments received and bills, in the **light and dark** themes (96 page checks), Chrome desktop 1440×900, real backend data | **0 violations** |
| Colour contrast unit tests (`src/styles/__tests__/contrast.test.ts`) | 18 text/background and control pairs × 2 themes, computed from the CSS files | **36/36 pass** (text ≥ 4.5:1, large text and controls ≥ 3:1) |
| Keyboard (`e2e/keyboard.spec.ts`) | Focus goes to the page heading after navigation; skip link moves focus to the main content; Ctrl+K palette opens and navigates; leaving a changed form asks first | **Pass** |
| Small screen (`e2e/mobile.spec.ts`, Pixel 7 profile) | Navigation opens as a drawer listing the modules; lists cause no horizontal page scrolling | **Pass** |

Routes in the axe run: dashboard; customers (list, new); vendors; sales invoices (list, new), estimates,
orders, credit notes, payments (list, new); purchase bills (list, new), orders, vendor credits, payments;
items (list, new); expenses (list, new); chart of accounts; journals (list, new); trial balance; GST
summary, tax rates; banking, new transfer; reports centre, profit and loss, receivables ageing; settings,
organisation, preferences, payment terms, numbering; security, audit log; automation; integrations; the employee
and project lists (built 2026-12-18); and the "not available" pages for GST filing and stock.

The feature specs of 2026-12-18 run the same axe check (`expectAccessible` in `e2e/support.ts`) on the pages
they open, in the test user's saved theme (light; these specs do not switch theme). Their results are in
`FRONTEND_TEST_REPORT.md`.

| Spec | Pages checked with axe |
|---|---|
| `e2e/recurring-bills.spec.ts` | New recurring bill form, recurring bill detail |
| `e2e/purchase-returns.spec.ts` | New purchase return form, purchase return detail |
| `e2e/budgets.spec.ts` | Budget form, Budget vs Actuals, budgets list |
| `e2e/employees-payroll.spec.ts` | Employee detail, payroll run detail (draft), pay statement, payroll summary |
| `e2e/projects-timesheets.spec.ts` | Projects list, new project form, log time dialog, project detail, timesheets list, weekly timesheet |

Before every scan, `expectAccessible` waits (up to 5 seconds) for finite animations and transitions to
finish, such as a toast fading in or out or a dialog opening, so that axe measures the page as the user
sees it at rest and not text that is still half transparent. Endless animations (loading spinners) are
not waited for.

## Built in

- **Structure.** Landmarks (`header`, `nav "Main"`, `aside "Sidebar"`, `main`), one `h1` per page, a
  "Skip to main content" link, page titles that change with the route, breadcrumbs.
- **Focus.** After navigation focus moves to the page heading so screen-reader users hear where they are;
  a visible focus ring (`:focus-visible`) on every control; Radix dialogs and menus trap focus, close on
  Escape and return focus to the control that opened them.
- **Forms.** Every control has a visible label; required fields carry a visual mark and `aria-required`;
  errors appear next to the field and are linked with `aria-describedby` and `aria-invalid`, and a message
  at the top of the form says that fields need attention. Backend validation errors are placed on the
  matching fields.
- **Status and data.** Status is never colour alone (icon + word). Tables use real `<th scope="col">`
  headers; the paging status and the form totals preview are polite live regions. Charts are hidden from
  assistive technology and repeated as a visually hidden table.
- **Motion and themes.** Animation is switched off under `prefers-reduced-motion`. Light, dark and system
  themes are each contrast-checked.
- **Names.** Icon-only buttons have accessible names; visible text is part of each control's name (fixes
  for WCAG 2.5.3 "Label in name").
- **Sign-in pages** (development sign-in, sign-in error, no access, deleted organisation; restyled on
  2026-12-18). The page is a `main` landmark with one `h1`; the dark brand panel beside it is an `aside`
  labelled "About CORREM BOOKS", shown only on screens 1024 px and wider, with its decorative shapes and
  icons hidden from assistive technology. The theme switch is a button named "Switch to dark theme" or
  "Switch to light theme". The development sign-in fields have visible labels and are marked required.
  There is no password field.
- **A page that cannot open** (`src/app/router/route-error.tsx`) shows an alert (`role="alert"`) with one
  heading and plain words ("This page could not be opened", or "Something went wrong on this page") and
  two real controls, Reload page and Go to dashboard. It replaces only the page, so the header, sidebar
  and skip link keep working, and it never shows the router's developer screen.
- **Pages added on 2026-12-18.** The timesheet timer is a `role="timer"` element with a polite
  announcement once a minute. The budget grid moves between rows with Arrow Up, Arrow Down and Enter, like
  a spreadsheet. The Budget vs Actuals chart is hidden from assistive technology and repeated as a
  visually hidden table, like the dashboard charts. The new statuses (delivered, credited, returned,
  stopped, unbilled) use the same icon-and-word badges.

## Issues found by the tests and fixed

| Issue | Fix |
|---|---|
| Dashboard chart: focusable SVG inside an `aria-hidden` wrapper (axe `aria-hidden-focus`) | Recharts' keyboard layer turned off there (`accessibilityLayer={false}`); the data is in the hidden table |
| Header search button named "Search (Ctrl+K)" while showing "Search" (label in name) | Name now comes from the visible text |
| Profile menu button in the sidebar footer named differently from its visible text | Visible name plus a visually hidden "Account menu:" prefix |
| Collapsed sidebar links had no styling, focus box or active state (their class names were lost inside the tooltip wrapper) | Class names computed as plain text; 44 × 44 px targets with spacing |
| "soon" tags in the sidebar used `aria-label` on a non-interactive element | Replaced by visually hidden text "(not available yet)" |
| HRMS muted text `#677489` was below 4.5:1 on the app background | Darkened one step to `#5f6b80` |
| Leaving a form right after saving asked "leave without saving?" | Navigation after a successful save is marked and no longer blocked |
| Links inside sentences were marked out by colour only (axe `link-in-text-block`, found on a voided payment's page; same pattern on Automation and Payment terms) | Such links are always underlined; rule added to `FRONTEND_CONVENTIONS.md` |

## Not tested (honest limits)

- **No manual screen-reader pass** (NVDA, JAWS, VoiceOver, TalkBack) has been done.
- **Zoom and reflow** at 200 % and 400 % / 320 CSS px wide were not tested; the phone test used a
  412 px wide viewport.
- **Target size** (2.5.8) and **dragging** (2.5.7) were not measured by hand. The app has no
  drag-only interactions.
- Dialogs and menus were checked by the keyboard tests and by Radix's own behaviour, but axe was run on
  pages, not on every open dialog.
- Printed documents (print view) were not checked for accessibility.
- **Pages added on 2026-12-18 are axe-checked in both themes** (`e2e/accessibility.spec.ts`): the lists
  and new-record forms of recurring invoices, delivery challans, recurring bills, budgets, employees,
  payroll runs and projects, the purchase returns list and the weekly timesheet, plus the first record
  of delivery challans, recurring invoices and projects. Not axe-checked: the edit forms of these
  records and the payroll run summary (they reuse the same form and table components).
- **Signed-out pages and the route error page are axe-checked**: `/dev/sign-in`, `/no-access`,
  `/auth/error` and `/organisation-deleted` in both themes, and the "This page could not be opened" page
  in `e2e/route-errors.spec.ts`. The sign-in panel colours (`--auth-panel*`) are in the contrast unit
  test (15.6:1 and 10.2:1); the amber icons on their tiles (7.5:1) are calculated, not tested.

Recommended before going live: one manual screen-reader pass of the invoice and payment workflows, and a
400 % zoom check of the list, form and detail page patterns.
