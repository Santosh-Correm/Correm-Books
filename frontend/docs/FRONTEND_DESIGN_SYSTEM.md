# CORREM BOOKS design system

The visual language follows Correm HRMS; workflows follow Zoho Books. No Zoho or HRMS source code, logos
or protected assets are used. How the HRMS values were obtained, and what could not be inspected, is in
`REFERENCE_UI_AUDIT.md`. Values marked **[HRMS]** were sampled from the owner's HRMS screenshots; the rest
were chosen here to fit them and to meet WCAG 2.2 AA.

Source files: `src/styles/tokens.css` (light), `src/styles/themes.css` (dark), `src/styles/globals.css`.
Components use **semantic names only** (Tailwind classes such as `bg-surface`, `text-muted-foreground`,
`border-border`), never raw colour values.

## Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--brand-navy` | `#2b3565` [HRMS] | — | Logo disc |
| `--brand-amber` | `#edb550` [HRMS] | — | Logo letter, active navigation bar |
| `--background` | `#f5f6fa` [HRMS] | `#0f141f` | App background |
| `--surface` | `#ffffff` [HRMS] | `#161c2a` | Header, sidebar, cards |
| `--surface-muted` | `#f5f6fa` [HRMS] | `#121826` | Inner panels |
| `--surface-hover` | `#eef0f4` [HRMS] | `#212a3d` | Hover, active navigation |
| `--surface-elevated` | `#ffffff` | `#1b2233` | Menus, dialogs |
| `--foreground` | `#283237` [HRMS] | `#e8ebf1` | Headings, primary text |
| `--foreground-secondary` | `#4a5567` [HRMS] | `#c3cad7` | Body text, navigation labels |
| `--muted-foreground` | `#5f6b80` (HRMS `#677489` darkened for 4.5:1) | `#98a2b5` | Hints, secondary figures |
| `--border` | `#e3e8ef` [HRMS] | `#2a3347` | Dividers, card borders |
| `--border-strong` | `#cdd5e0` [HRMS] | `#3a4560` | Dashed empty tiles |
| `--input` | `#878f9e` [HRMS] | `#6b768c` | Form control outlines (≥ 3:1) |
| `--primary` | `#2b3565` | `#4d5cab` | Primary buttons |
| `--accent` | `#3162c2` [HRMS] | `#7ea3ef` | Links, focus ring, active navigation, figures |
| `--success` / `-soft` | `#377847` / `#edf9f1` [HRMS] | `#6cc785` / `#16301f` | Paid, approved, connected |
| `--warning` / `-soft` | `#8a5300` / `#fdf3e1` | `#f0c069` / `#33280f` | Overdue, draft notes, previews |
| `--danger` / `-soft` | `#b2313e` [HRMS] / `#fdeef0` | `#f08a94` / `#3a1a1f` | Errors, void, destructive actions |
| `--info` / `-soft` | `#315ebd` [HRMS] / `#e8effc` | `#8fb1f2` / `#1c2a47` | Information notes |
| `--chart-1…5` | `#3162c2 #edb550 #377847 #b2313e #6b5bb5` | `#7ea3ef #edb550 #6cc785 #f08a94 #b4a6f0` | Chart series |
| `--chart-budget` / `--chart-actual` | `#257de0` / `#ef590d` | `#338ced` / `#e76624` | Budget vs Actuals bars (3:1 or more on surface and background, in the contrast test) |

Status is never shown by colour alone: every badge pairs colour with an icon and a word. The text and
control pairs above (18), the two Budget vs Actuals bar colours (3:1 against surface and background) and
the sign-in panel's text (below) are checked for contrast in both themes by
`src/styles/__tests__/contrast.test.ts`.

Statuses added on 2026-12-18 use the existing tones (`src/components/data-display/status-badge.tsx`):
*delivered* and *credited* success, *returned* info (with a return icon), *stopped* warning (a recurring
profile makes nothing while stopped) and *unbilled* neutral.

### Sign-in panel

The pages shown without a session have a dark brand panel, styled after the Correm HRMS sign-in page. Its
colours are defined in `tokens.css` only and stay the same in both themes:

| Token | Value (both themes) | Use |
|---|---|---|
| `--auth-panel` | `#1c1d21` | Panel background |
| `--auth-panel-foreground` | `#f5f6fa` | Product name and tagline on the panel |
| `--auth-panel-muted` | `#c5cad4` | Highlight text and footer on the panel |
| `--auth-panel-tile` | `#252b47` | Navy-tinted tiles behind the amber highlight icons |

Panel text on the panel (15.6:1) and muted text on the panel (10.2:1) are in the contrast unit test.
The amber icons on their tiles (7.5:1) are calculated from the values, not tested.

## Themes

Light, dark and "system" (follows the operating system), chosen in the account menu at the bottom of the
sidebar or in My preferences (there is no theme button in the header). The choice is applied at once and
saved to the user's preferences in the backend (`PUT /settings/preferences/me`), so it follows the user to
other browsers. If saving fails, the user is told the change applies in this browser only.

## Typography

`'Inter Variable', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`. Inter is
self-hosted (`@fontsource-variable/inter`, SIL Open Font License). The HRMS font could not be identified
with certainty from the screenshots, so Inter is a close, legally usable match, not a copy. Figures in
tables use tabular numbers so amounts line up.

| Use | Size / weight |
|---|---|
| Page title (`h1`) | 24 px semibold (dashboard greeting 30 px medium) |
| Section and card titles | 16 px semibold |
| Body and table text | 14 px regular |
| Labels, hints, table headers | 12–13 px; table headers uppercase |

## Shape, depth, layout, motion

| Token | Value |
|---|---|
| `--radius-sm` / `-md` / `-lg` | 6 px / 8 px [HRMS buttons, inputs] / 12 px [HRMS cards, tiles] |
| `--shadow-button` | `0 1px 2px rgb(16 24 40 / .08), 0 1px 3px rgb(16 24 40 / .06)` |
| `--shadow-popover` | `0 8px 24px rgb(16 24 40 / .12), 0 2px 6px rgb(16 24 40 / .06)` |
| `--header-height` | 56 px |
| `--sidebar-width` / `-collapsed` | 256 px / 72 px |
| Spacing | Tailwind's 4 px scale |
| `--duration-fast` / `-base`, `--ease` | 120 ms / 200 ms, `cubic-bezier(0.2, 0, 0, 1)`; motion is removed under `prefers-reduced-motion` |
| z-index | sidebar 30 · header 40 · overlay/dialog 50 · popover 60 · toast 70 |

## Shell

HRMS layout: white header (menu toggle, logo, page title, role pill, search, notifications) and a
left sidebar grouped by section (Overview, Contacts, Sales & Purchases, Finance, …) with an amber bar on
the active item. The **account menu lives only at the bottom of the sidebar** (name and e-mail when
expanded, avatar on the collapsed rail, and at the bottom of the phone drawer); it holds preferences,
organisation profile, sessions, theme and sign-out.

- Expanded: 256 px; labels truncate and "soon" tags never shrink, so nothing widens the sidebar
  (no horizontal scrolling at any zoom).
- Collapsed rail: 72 px; 44 × 44 px icon buttons with 6 px between them, short centred dividers between
  groups, tooltips on hover and focus, the amber bar on the active module, dimmed icons for modules that
  are not available yet. Since 2026-12-18 no module icon is dimmed; only two sub-pages, Stock &
  Warehouses and Returns & e-Invoicing, carry the "soon" tag.
- Phones and tablets: the same navigation in a drawer.

Ctrl+K opens the command palette (pages and live record search).

## Components

| Folder | Components |
|---|---|
| `ui/` | Button, Input, Label, Checkbox, Badge, Card, Dialog, AlertDialog, DropdownMenu, Popover, Tabs, Tooltip, Table, Skeleton, Separator, Progress (Radix primitives, shadcn-style) |
| `layout/` | AppHeader, AppSidebar, CommandPalette, NotificationsPanel, ProfileMenu, Page (title, breadcrumbs, actions), Logo, UserAvatar |
| `data-display/` | DataTable (server paging, sorting, filters in the URL), Money, StatTile, StatusBadge / DocumentStatus, DescriptionList |
| `forms/` | FormField (label, hint, error wiring), SearchableSelect, entity selects (party, item, account, tax rate, state, payment terms), server-error mapping |
| `feedback/` | Empty, error (with request id), not-found, no-permission and loading states; NotAvailablePage; toasts |
| `common/` | LinesEditor with live tax preview, JournalEntries, AttachmentsPanel, AuditTrail, source links |
| `party/`, `trade/` | Whole page families: contacts, and every sales/purchase document and payment, driven by configuration |

## Page patterns

- **List**: title and primary action, status tabs/filters, search, server-paged table, empty state with the
  next step, CSV export where the backend offers it.
- **Form**: sections, required marks, inline errors linked to their fields, an error summary, a sticky
  action bar ("Save as draft", "Save and approve"), and a prompt before leaving with unsaved changes.
- **Detail**: number, status badge and party; context actions (only those the status and role allow);
  printable document view; tabs for journal, payments, attachments and history.
- **Not available yet**: says what is missing and why, and links to what does exist. No dead buttons.
- **Sign-in and other pages without a session** (`src/layouts/AuthLayout.tsx`: development sign-in,
  sign-in error, no access, deleted organisation): a split layout. On the left, from 1024 px wide, the dark
  brand panel with the logo, the line "Your business books, in one workspace." and three highlights that
  name only features that exist. On the right, the page title, the form or message, and a light/dark switch
  that is kept in this browser only. There is no password form: the development sign-in picks a test user
  and organisation, and outside development mode the page offers only "Continue with Correm Suite".
- **A page that cannot open** (`src/app/router/route-error.tsx`): replaces only the page, so the header and
  sidebar keep working. If the page's code could not be loaded, it reloads once (a `sessionStorage` flag
  stops a second reload of the same address within 30 seconds), then says "This page could not be opened"
  with Reload page and Go to dashboard. Other failures say "Something went wrong on this page". The
  router's developer screen is never shown.
