# Centra UX principles and layout rules

Written 2026-12-05 after the layout review. Every page in `apps/web` follows these. When a page breaks a rule, fix the page, not the rule.

## What the owner has asked for

- Keep the look and behaviour of 0.16 (dark sidebar, Centra colours, the sheet and wizard layouts), not a set of stacked cards.
- Phones get stacked cards for tables, a drawer menu, and sheets that rise from the bottom.
- Nothing scrolls sideways by accident. A page never gets wider than the screen.
- No empty holes in a layout. If a row has room, something fills it or the row shrinks.

## Principles

1. **One pattern per job.** Sections of a page are tabs; filters are a toolbar; actions are buttons. Do not invent a fourth way to do the same job.
2. **Show the data first.** A page opens on its numbers or its list. Explanations come below the data, or behind a "What is this?" link.
3. **Cards are for a single thing.** One summary, one record, one notice. A grid of cards holding a list of records is the wrong shape: use a list or a table.
4. **Read left to right, top to bottom.** Title, then the one sentence of what the page is for, then the tabs, then the filters, then the data, then the actions that act on the data.
5. **Primary action is one.** A page has at most one filled (primary) button in view. Export, Print and Save PDF are secondary.
6. **Tables become cards on a phone.** Every table has real `th` headers so the phone can label each cell. Cells with no header are not shown on the phone.
7. **Forms ask one thing per step.** Long forms use the wizard: one step on screen, Back and Next at the foot, the current step named above.
8. **Errors say what to do next.** "Use a number for the discount" beats "Invalid value".

## Page design concept

Every page is built from the same five zones, in this order. On a phone they stack; on a desktop they widen.

| Zone | What goes in it | Phone (under 640px) | Desktop |
|---|---|---|---|
| 1. Heading | Title and one sentence | Full width | Actions may sit to the right |
| 2. Sections | Tabs | Own row, swipes sideways, no scrollbar | One row |
| 3. Fields | Search, selects, dates (`cx-fields`) | Two columns; search and a lone last field span both | One line, wraps |
| 4. Actions | Buttons for this page (`cx-actions`) | Two equal columns; a lone last button spans both | One line |
| 5. Records | Table or list | A plain divided list inside its card, never a box inside a box | Table |

Fields: the name sits in the field's outline (`cx-field`, built into `Field`), not above or beside it.

Buttons on a phone (`cx-actions`): two to a row. With an odd number, the last takes the whole row. The main button goes last. A group that stands on the page by itself sits in a panel (`cx-panel`).

Rules for records on a phone:

- The first column is the record's heading. It has no label.
- Each other column is one line: label on the left, value on the right. Long or rich values go under their label.
- An empty value takes no line.
- A message row ("Nothing this month") is plain text, with no label.
- A totals row is a shaded summary that names each figure.
- Row buttons sit together on their own line at the foot of the record, aligned right.

List and document pages (Invoices, Expenditure): a phone shows **either** the list **or** the open record, with a "Back to list" button. A desktop shows both side by side.

## Layout patterns

| Job | Pattern | Component / rule |
|---|---|---|
| Sections of one page | Underlined tab row, one line, sideways scroll if needed | `SectionTabs` (`components/ui/section-tabs.tsx`) |
| Filter and act on a list | Bar with filters in a grid and actions on the right | `Toolbar` (`components/ui/toolbar.tsx`) |
| Phone table | Stacked cards, one labelled line per column | `stack-table` rule in `styles.css`, applied by the shell |
| Long input | Wizard, one step at a time | `.cx-wizard` pattern from 0.16 |
| Notices, unit list | Popover that stays inside the screen | `collisionPadding` on the popover; width `min(24rem, 100vw - 1rem)` |
| Page width | Sections never wider than the screen on a phone | `main > *` rule in `styles.css` |

## Grid and wrap rules

- A `grid` with no column count is `minmax(0, 1fr)`. Give it an explicit `grid-cols-*` when the layout needs more.
- On a phone a two-column field grid: an odd last field spans two columns (`Toolbar` does this). Never leave a hole.
- Buttons in a row wrap onto their own line. They never sit beside a field that wraps.
- Tab labels never wrap. Long labels shorten, or the row scrolls.

## Touch and size

- Buttons and tabs are at least 36px high on a phone. Fields are 36px or taller.
- One primary and one secondary style. Danger is red and always needs a confirm step.
- Text stays at 14px or larger in forms; 12px only for labels and hints.

## Checking a page

Before a page is called done, check it at 375px (phone) and 1280px (desktop) in the preview:

1. No horizontal scroll on the page.
2. No empty space in a row or grid.
3. Tabs on one line; filters and actions in their places.
4. Every table reads as cards on the phone, with a label on each cell.
5. One primary action in view.

## Where this comes from

- 0.16 reference: `theme.css`, `shell.css`, `expenditure.css` at tag `v0.16.0`.
- Current shared pieces: `apps/web/src/components/ui/`, `apps/web/src/styles.css`.
