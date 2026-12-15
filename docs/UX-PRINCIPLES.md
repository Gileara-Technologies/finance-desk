# Centra UX principles and layout rules

Written 2026-12-05 after the layout review. Every page in `apps/web` follows these. When a page breaks a rule, fix the page, not the rule.

## What the owner has asked for

- Keep the look and behaviour of 0.16 (dark sidebar, Centra colours, the sheet and wizard layouts). Page content sits in cards on a tinted background (decision of 2026-12-14); sidebars stay as they are.
- Phones keep real, sortable tables that fit their card, plus a drawer menu, and sheets that rise from the bottom.
- Nothing scrolls sideways by accident. A page never gets wider than the screen.
- No empty holes in a layout. If a row has room, something fills it or the row shrinks.

## Principles

1. **One pattern per job.** Sections of a page are tabs; filters are a toolbar; actions are buttons. Do not invent a fourth way to do the same job.
2. **Show the data first.** A page opens on its numbers or its list. Explanations come below the data, or behind a "What is this?" link.
3. **Cards are for a single thing.** One summary, one record, one notice. A grid of cards holding a list of records is the wrong shape: use a list or a table.
4. **Read left to right, top to bottom.** Title, then the one sentence of what the page is for, then the tabs, then the filters, then the data, then the actions that act on the data.
5. **Primary action is one.** A page has at most one filled (primary) button in view. Export, Print and Save PDF are secondary.
6. **Tables stay tables.** At every width, records are a table with real `th` headers that sort it (owner decision 2026-12-14). A table is never wider than its card: cells wrap, then the least important columns move under the row's title (`lib/fitTables.ts`, owner decision 2026-12-15). Only a table that is a form (line items) stacks into fields.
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
| 5. Records | Table or list | A table that fits its card, never a box inside a box | Table |

Fields: the name sits in the field's outline (`cx-field`, built into `Field`), not above or beside it.

Buttons on a phone (`cx-actions`): two to a row. With an odd number, the last takes the whole row. The main button goes last. A group that stands on the page by itself sits in a panel (`cx-panel`).

Line-item forms on a phone stack: the first column heads the line, each other field keeps its label, and the row buttons sit at its foot.

List and document pages (Invoices, Expenditure): a phone shows **either** the list **or** the open record, with a "Back to list" button. A desktop shows both side by side.

## Layout patterns

| Job | Pattern | Component / rule |
|---|---|---|
| Sections of one page | Underlined tab row, one line, sideways scroll if needed | `SectionTabs` (`components/ui/section-tabs.tsx`) |
| Filter and act on a list | Bar with filters in a grid and actions on the right | `Toolbar` (`components/ui/toolbar.tsx`) |
| Any table | Real table that fits its box, sortable headings | `fitTables` and `sortTables` (`lib/`), applied by the shell |
| Long input | Wizard, one step at a time | `.cx-wizard` pattern from 0.16 |
| Notices, unit list | Popover that stays inside the screen | `collisionPadding` on the popover; width `min(24rem, 100vw - 1rem)` |
| Page width | Sections never wider than the screen on a phone | `main > *` rule in `styles.css` |

## Grid and wrap rules

- A `grid` with no column count is `minmax(0, 1fr)`. Give it an explicit `grid-cols-*` when the layout needs more.
- On a phone a two-column field grid: an odd last field spans two columns (`Toolbar` does this). Never leave a hole.
- Buttons in a row wrap onto their own line. They never sit beside a field that wraps.
- Tab labels never wrap. Long labels shorten, or the row scrolls.

## Card spacing

- Cards, stat strips and filter bars that stack are **16px apart on a phone and 24px from 768px up**. The parent sets it with `gap`; a card never carries its own margin to make room.
- Use the layout parts that already carry the gap: `PageBody`, `SplitCanvas` (both columns) and `InspectorRail`. A page that needs its own wrapper around cards uses `flex flex-col gap-4 md:gap-6`.
- Tiles inside one stat strip are 12px apart on a phone and 16px from 640px up. They are one group, not separate cards.
- A card inside a card is a step down: 12px corners, no shadow, and no second header bar.
- Check: paste `apps/web/scripts/card-gap-check.js` into the console of the running app at 375 and 1280 wide. It lists every pair of stacked cards less than 12px apart. An empty list is a pass.

## Spacing and type scale

- Inside a card: header `px-5 py-3` (`md:px-6`), body `px-5 py-4` (`md:px-6`). Use `Card`, `FlatSection` or `InspectorSection`; do not write a card by hand.
- Between stacked cards: see Card spacing. Between a label and its field: 6px. Between fields in a form: 16px. Between table rows: set by the grid.
- Corners: cards 16px, boxes inside a card 12px, controls 8px.
- Shadows only on things that float (menus, dialogs, toasts) and on the invoice and expenditure paper sheets.
- Text sizes: 11px (meta and badges, the floor), 12px (labels, hints), 13px (dense tables), 14px (body and card titles), 16px (page titles). No other sizes; Tailwind `text-xs`, `text-[13px]`, `text-sm`, `text-base` cover them.
- Card titles are 14px semibold. A section is never larger than the page title.
- Words: sentence case everywhere ("Fixed assets"), "and" rather than "&", "Unit" for the company or component a record belongs to, "Overview" for each module's first page ("Home" for Centra).

## Page headers

- A page title carries no count badge. The stat tiles or the list itself already show the number. A badge in the header is only for something that needs action ("3 waiting", "5 unread") and is left out when it is zero.

## Touch and size

- Buttons and tabs are at least 36px high on a phone. Fields are 36px or taller.
- One primary and one secondary style. Danger is red and always needs a confirm step.
- Text stays at 14px or larger in forms; 12px only for labels and hints.

## Checking a page

Before a page is called done, check it at 375px (phone) and 1280px (desktop) in the preview:

1. No horizontal scroll on the page.
2. No empty space in a row or grid.
3. Tabs on one line; filters and actions in their places.
4. No table is wider than its card at any width.
5. One primary action in view.
6. Stacked cards are not closer than 12px (the card spacing check).

## Where this comes from

- 0.16 reference: `theme.css`, `shell.css`, `expenditure.css` at tag `v0.16.0`.
- Current shared pieces: `apps/web/src/components/ui/`, `apps/web/src/styles.css`.
