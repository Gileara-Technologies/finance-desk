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
