---
description: Mandatory UI/UX design craft and visual validation gate for Centra (apps/web/src). Apply whenever creating, modifying, or reviewing any UI component, layout, stylesheet, or route page.
---

# Centra UI Quality Gate

Whenever you create or modify UI code under `apps/web/src/`:

1. **Read `.agents/skills/centra-ui-craft/SKILL.md` first** and obey every layout law:
   - Zero overlapping elements or squished flex siblings (never pair `shrink-0` wide action groups with non-wrapping `PageHeader` rows).
   - Header action budget: max **1 primary CTA + 1–2 concise secondary buttons**; fold 3+ actions into `<ActionMenu>` (`+ New ▾` or `More ▾`).
   - Put dates and secondary context in `subtitle`, never as wide pills beside `<h1>`.
   - Use `tabular-nums` for all numbers/currency and TanStack Router `<Link>` for internal navigation.
2. **Never ship UI changes blind.** Before declaring any UI task complete or deploying:
   - Run `pnpm --filter @finance-desk/web check` and `pnpm --filter @finance-desk/web test`.
   - Run the automated geometry + screenshot validation pipeline (`node scripts/ui-audit.mjs` or browser inspection across desktop `1440×900`, laptop `1180×760`, and mobile `390×844`) and visually inspect screenshots for alignment, hierarchy, contrast, and zero overlap.
   - Fix every violation found before reporting completion.
3. **Filters and actions go in `FilterBar`.** It owns their arrangement at every width (`.cx-filter` in `styles.css`): give fields no widths of their own and do not hand-roll a filter row.
4. **Run the layout check** (`apps/web/scripts/layout-check.js`) at 375, 700, 1024, 1280 and 1600 wide. Paste it into the console of the running app; an empty `window.layoutReport` is a pass. It does not open pop-up forms or single records, so look at those yourself.
5. **A table never overflows its box.** `lib/fitTables.ts` (run by the shell) wraps cells, then moves the least important columns under the row title. Write a plain `<table>` or `DataGrid` with a single header row, put the row's name in the first column, and set no minimum widths to force a scroll. The layout check reports `overflow` for any table that does not fit; that is a failure, not something to scroll.
6. **Stacked cards are 16px apart on a phone and 24px from 768px up, set by the parent with `gap`.** Use `PageBody`, `SplitCanvas` or `InspectorRail`, or wrap in `flex flex-col gap-4 md:gap-6`. `apps/web/scripts/card-gap-check.js` lists any two stacked cards closer than 12px; the list must be empty at 375 and 1280.
