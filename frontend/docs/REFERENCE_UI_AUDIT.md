# Reference UI audit — Correm HRMS → CORREM BOOKS

Date: 2026-12-17.

## What was inspected, and how

| Source | Access | Used for |
|---|---|---|
| Correm HRMS, employee dashboard (`hrms.corremadvisory.com/employee`) | **Three screenshots supplied by the owner**: sidebar expanded, sidebar collapsed (twice). No authenticated browser session was available to this build, so no other HRMS page was opened. | Visual language: layout, sidebar, header, cards, colours, type scale, states |
| Zoho Books India, getting-started page | One screenshot supplied by the owner | Functional reference only (module grouping: Items, Sales, Purchases, Time Tracking, Banking, Accountant, Reports, Documents). No Zoho logo, artwork or interface asset is reused. |

**Limitation:** HRMS forms, tables, dropdowns, dialogs, profile menu and mobile layout were **not** visible
in the screenshots. Those components follow the observed tokens (colours, radii, borders, type) and
standard accessible patterns (Radix primitives) rather than an inspected HRMS original. The font family
could not be identified with certainty from pixels; Inter (SIL Open Font License, self-hosted) is used as a
close, legally loadable sans-serif.

## Measured tokens

Colours were **sampled from the screenshot pixels** (most frequent colour in each region), not guessed.
Sizes were measured at the screenshots' 2× pixel density and are given in CSS pixels.

| Token | Value | Where it appears in HRMS |
|---|---|---|
| Brand navy | `#2b3565` | Logo disc, primary button (Refresh) |
| Brand amber | `#edb550` | Logo letter, active-nav bar, icon inside the primary button |
| Primary blue | `#3162c2` | Active nav text and icon, links ("Details", "View calendar"), progress fill, key figures |
| App background | `#f5f6fa` | Main area, search field, inner panels |
| Surface | `#ffffff` | Header, sidebar, cards |
| Hover / active surface | `#eef0f4` | Active nav item, role badge |
| Border | `#e3e8ef` | Header bottom, sidebar edge, cards, solid tiles |
| Border, dashed (empty) | `#cdd5e0` | Stat tiles whose value is 0 |
| Input border | `#878f9e` | Search field outline (≥ 3:1 against white) |
| Text, primary | `#283237` | Greeting, card titles |
| Text, secondary | `#4a5567` | Nav labels, body, badge text |
| Text, muted | `#677489` | Group headings, captions, "Updated …" |
| Success | `#377847` on `#edf9f1` | "Present" pill, check icon |
| Danger | `#b2313e`; badge `#c83e48` | Absent icon; notification count |
| Info | `#315ebd` | "On leave" icon |
| Progress track | `#e3e6ed` | Progress bar track |
| Avatar | `#3162c2` on `#dde7fd` | User initials |

| Geometry | Value |
|---|---|
| Header | 56 px high, white, 1 px bottom border |
| Sidebar | 256 px expanded, 72 px collapsed (icons only, separators between groups), white, 1 px right border |
| Nav item | 40 px high, 12 px outer margin; active: `#eef0f4` fill, blue label and icon, 3 px amber bar on the left edge |
| Group heading | Small muted label above each group ("Work", "Time off", "Files", "Pay") |
| Content padding | 40 px left and right on desktop |
| Card | White, 1 px border, radius ≈ 10–12 px, no visible shadow |
| Inner panel | `#f5f6fa` fill, 1 px border, radius ≈ 8 px |
| Stat tile | Radius ≈ 12 px; solid border when it has a value, dashed when the value is 0 |
| Primary button | Navy fill, white label, amber leading icon, ≈ 36 px high, radius ≈ 8 px, soft shadow |
| Search | 40 px pill, `#f5f6fa` fill, `#878f9e` outline, leading search icon, `Ctrl` `K` key hints |
| Header left | Hamburger · logo disc · app name with small version · divider · page title · role pill |
| Page intro | Date line (small, bold) · large greeting (≈ 40 px) · role/subtitle · right-aligned inline stats · "Updated … (cached)" · Refresh |
| Sidebar footer | Avatar with initials · name · e-mail · chevron (opens the profile menu) |

## How the patterns map to CORREM BOOKS

| HRMS pattern | CORREM BOOKS use |
|---|---|
| Grouped sidebar ("Work", "Time off", "Files", "Pay") | Groups Overview, Contacts, Sales & Purchases, Finance, Products & Compliance, Insights, Operations, Administration |
| Collapsed rail with separators and tooltips | Same; a module with sub-pages opens its overview page when collapsed |
| Greeting + inline stats + Refresh | Dashboard: greeting, organisation, financial year, "Updated …", Refresh |
| Cards with title and a blue text link on the right | Every dashboard and detail card ("View all", "Details") |
| Stat tiles, dashed when zero | Summary tiles (receivables, payables, cash …) |
| Status pill with icon + text | Document status badges (never colour alone) |
| Role pill next to the page title | The user's CORREM BOOKS role (Admin, Accountant, Staff, Viewer) |
