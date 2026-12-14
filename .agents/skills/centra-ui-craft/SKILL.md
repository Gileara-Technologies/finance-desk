---
name: centra-ui-craft
description: Centra's $1M SaaS (Linear / Stripe / Discord) UI/UX design principles, layout contracts, action-budget rules, and mandatory visual/geometry validation pipeline. Read and follow before building, editing, or shipping any UI under apps/web/src/.
---

# Centra UI/UX Craft & Visual Validation Pipeline

Centra is a desktop-first enterprise operating system (Tauri 2 + Web). Every screen must feel like a **$1M+ SaaS desktop application** (Linear, Stripe Dashboard, Discord) — crisp, calm, scannable, aligned to the pixel, and verified visually before release.

---

## 1. Architecture 2 — Attio / Stripe Layered Split (Official Zero-Card Standard)

Centra uses **Architecture 2 (Attio / Stripe Layered Split)**: a flat, continuous `bg-surface` hairline canvas with **zero card soup**. Never wrap KPIs, filter toolbars, tables, activity feeds, or side context panels in floating rounded `<Card>` boxes.

### Canonical Page Anatomy
```tsx
<PageShell>
  <PageHeader title="…" subtitle="…" actions={…} />
  <PageBody flush>
    <StatStrip cols={4}>
      <MetricTile label="…" value="…" tone="accent" />
    </StatStrip>
    <FilterBar actions={…}>{/* search & filters */}</FilterBar>
    <SplitCanvas
      rail={
        <InspectorRail>
          <InspectorSection title="Context">{/* secondary metadata / quick links */}</InspectorSection>
        </InspectorRail>
      }
    >
      <DataGrid id="…" columns={…} rows={…} rowKey={…} />
      {/* or <FlatSection title="…" padded={false|true}>…</FlatSection> */}
    </SplitCanvas>
  </PageBody>
</PageShell>
```

### Shared Primitives (`@/components/layout` & `@/components/data-grid`)
- **`PageShell`**: Continuous `bg-surface` canvas (`flex flex-col bg-surface`).
- **`PageBody flush`**: Edge-to-edge zero-padding flex column (`flex min-h-0 flex-1 flex-col`) for flush bands. Omit `flush` only for narrow form/settings pages (`maxWidth="3xl"` / `"4xl"`).
- **`StatStrip` + `MetricTile`**: Single continuous hairline KPI band (`divide-border`, `border-b`, `px-1 md:px-4`, zero gap, zero rounded boxes). `MetricTile` (`px-5 py-4 md:px-6`) aligns the first/last KPI onto the exact `px-6 md:px-10` vertical rail, with a crisp `6px` colored status dot next to the uppercase eyebrow label ONLY for non-default tones (`accent`, `ok`, `warn`, `danger`) and subtle value tinting for `warn`/`danger` (never top-edge pseudo-element bars that glitch on 2×2 wrap), lifted eyebrow contrast (`text-text/65`), `tabular-nums`, and `title` tooltips.
- **`FilterBar`**: Flush horizontal toolbar strip (`border-b border-border bg-surface-2/40 px-6 py-3 md:px-10`) with `min-w-[220px] flex-1` on filter controls and NO `shrink-0` on `actions`.
- **`DataGrid`**: Defaults to `flush={true}` (edge-to-edge `border-b border-border bg-surface` with `px-6 py-2.5 md:px-10` utility bar and `first:pl-6 md:first:pl-10` / `last:pr-6 md:last:pr-10` edge gutters on table cells so rows never stick to viewport sides). Pass `flush={false}` ONLY for rare embedded tables inside dialogs.
- **`SplitCanvas` + `InspectorRail` + `InspectorSection`**: Primary flat canvas on the left (`min-w-0 flex-1 flex flex-col`) paired with a `320px` hairline-divided right rail (`bg-surface-2/35 lg:border-l`, `InspectorSection` `px-6 py-5`) for secondary context, reporting lines, quick links, and metadata.
- **`FlatSection`**: Borderless primary canvas section (`border-b border-border last:border-b-0`) with a crisp `px-6 py-3.5 md:px-10` header bar and full-bleed (`padded={false}`, with rows aligned to `px-6 md:px-10`) or padded (`padded={true}`, `px-6 py-5 md:px-10 md:py-6`) body — replaces `<Card>` around lists and activity feeds.
- **Discord-style `<Dialog>` (`@/components/ui/dialog`)**: Fixed-chrome modal (`max-h-[88vh]`, `size`: `"sm"` `440px` / `"md"` `540px` / `"lg"` `680px`) with a sticky header, independently scrollable body, and a pinned Discord-style `footer` bar (`border-t border-border bg-surface-2/60 px-5 py-3`). Always pass modal action buttons (`Cancel` on left, primary submit on right) via the `footer` prop instead of rendering them loose inside the scrollable body.
- **`<StepModal>` (`@/components/ui/step-modal`)**: Use `<StepModal>` for multi-section or continuous-filling create/edit workflows (e.g., invoices, bills, quotes, transfers, journal entries) instead of cramming long scrolling forms into a single dialog. Provides a numbered horizontal step rail under the header, per-step `validate()` / `canNext` gating with an inline alert banner, and a pinned `Cancel`/`Back` + `Continue`/`finishLabel` footer that automatically resets to `initialStep` on reopen.
- **`<SettingsLayout>` (`@/components/layout/SettingsLayout`)**: Paystack-style nested settings layout with a sticky `210px` left sub-navigation column (`border-r border-border/70 pr-5`) grouped under subtle uppercase headings (`Company`, `Workspace`, `Organisation`, `Access & Security`, etc.), icon + label items with `text-accent font-medium bg-[var(--cx-accent-tint)]/60` active highlight, and a focused right content column (`max-w-3xl`, or `wide` `max-w-5xl` for tables/org charts). Collapses cleanly into a horizontal scrollable pill strip on mobile (`< md`) with zero overflow. Use on all multi-section Settings/Policy/Organisation routes instead of long vertical scrolls or clipping horizontal tab bars.

### Paystack v2 Additions (Visual Calm & Progressive Disclosure)
- **Charts-First Overviews (`@/components/charts`)**: Lead executive and module overview pages with calm, data-dense visualizations (area/bar/donut charts styled with Centra's `--cx-*` CSS tokens and `tabular-nums` tooltips) paired directly with KPI strips, rather than walls of text or repetitive summary cards.
- **Zero Instructional Subtitle Bloat**: Keep `PageHeader` subtitles to **6–10 words max** (concise identity or scope, never multi-sentence instructions or legal disclaimers). Put contextual caveats inline where the user acts.
- **`FilterTrigger` (Dashed) → `FilterChip` (Solid) Pattern**: Inactive filter triggers render as subtle dashed outlines (`FilterTrigger`); once a value is active, they transition into crisp solid-outline `FilterChip` pills with an inline clear button so active filters stand out immediately without toolbar clutter.
- **Nested `<SettingsLayout>` Sub-Navigation**: Replace sprawling 1,000-line settings pages and overflow-prone horizontal tab rows with `<SettingsLayout>` grouped left sub-navigation.
- **Command Center AI**: Surface AI assistance through the unified Command Center (`Cmd/Ctrl+K` or dedicated trigger) rather than scattering floating AI widgets or promotional banners across workspaces.

---

## 2. Non-Negotiable Layout Laws (Zero-Slop Contract)

### A. Zero Overlap & Zero Squished Flex Siblings
1. **Never put `shrink-0` on a wide action group beside a `min-w-0` title without `flex-wrap` on the parent row.**
2. **Minimum Title Column Width**: Every `PageHeader` title block must preserve at least `min-w-[220px] flex-1`. When total width is tight, the `actions` cluster MUST wrap cleanly onto its own aligned row (`flex-wrap gap-x-4 gap-y-2.5`) — NEVER crush the title, badge, or subtitle.
3. **Never place `shrink-0` wide badges inside a narrow flex row without `overflow-hidden` or clean wrapping.** Metadata like dates belong in the `subtitle` line (`Sunday 13 December · A service of …`), NOT as a fat pill colliding next to `<h1>`.
4. **Zero Unintended Horizontal Overflow**: `document.documentElement.scrollWidth <= document.documentElement.clientWidth`, and every `<header>`, `<nav>`, popover, and card must satisfy `el.scrollWidth <= el.clientWidth + 1` (except intentionally scrollable tables/tablists marked `overflow-x-auto`).

### B. Strict Header Action Budget (Progressive Disclosure)
A cluttered header with 4–5 verbose buttons screams amateur UI. Follow Linear & Stripe's action budget:
- **Maximum 1 Primary CTA** (`variant="primary"`, short 2–3 word verb+noun like `New invoice`, `New task`, `New request`).
- **Maximum 1–2 Secondary Actions** (`variant="secondary"`, concise 1–2 word labels like `Export`, `Import`).
- **3+ Create/Secondary Actions → Use a Split / Dropdown Menu (`+ New ▾` or `More ▾`)** via Radix `DropdownMenu` (`<ActionMenu>` in `@/components/layout`). Never dump 4 long buttons (`New expenditure request`, `Ask finance for an invoice`, `New invoice`, `New quote`) side by side in a header.
- **No Raw HTML `<a href>` for Internal App Routes**: Always use TanStack Router `<Link>` or `navigate()` so transitions are instant with zero reload flash.

### C. Typography, Hierarchy & Rhythm
- **One clear H1 per page**: `16px–18px`, `font-semibold`, `tracking-[-0.02em]`, `leading-6`.
- **Subtitle / Meta**: `12.5px`, `text-muted`, sentence case, max 1 concise line (combine date + entity cleanly with `·`).
- **Numbers & Money**: ALWAYS `tabular-nums`, right-aligned in tables, never wrapping mid-number (`whitespace-nowrap`).
- **All-Round "No-Cross Territory" Whitespace Law**: `PageHeader` inner content and `PageBody` (BOTH default AND `flush`) enforce an unbreakable all-round whitespace perimeter (`mx-auto w-full max-w-[1360px] px-7 py-6 sm:px-10 sm:py-7 lg:px-14 lg:py-8`). **No element, hairline border, KPI strip, filter bar, table, or inspector rail may ever cross into that outer margin** — every page has calm whitespace on all four sides (top, right, bottom, left), with `gap-6`/`gap-7` between vertical sections and `gap-8 lg:gap-10` between `SplitCanvas` columns. Crisp `1px` `border-border` hairlines live strictly inside the safe-zone perimeter, with zero mushy drop-shadows.
- **Balanced Container Widths**:
  - Data registers, tables, dashboards, Kanban boards: **full workspace width** (`max-w-[1440px]` or full-bleed inside the inset canvas — never cramped `max-w-4xl` on a 1440px desktop monitor).
  - Forms & Settings: `max-w-3xl` / `max-w-4xl` left-aligned or centered cleanly so inputs never stretch 1200px wide.

### D. Visual Craft Details ($1M SaaS Polish)
- **Optical Alignment**: Icons beside text are `14px–16px` (`h-3.5 w-3.5` or `h-4 w-4`) with consistent stroke weight and `shrink-0`.
- **Interactive Affordance**: Every clickable tile, row, or button has a clear hover state, active state (`active:translate-y-[0.5px]`), and visible keyboard focus ring.
- **Empty & Loading States**: Never render bare `"Loading…"` or `"No items."` text floating in space. Use `<EmptyState>` with a subtle icon tile, concise headline, 1-line guidance, and primary CTA.
- **Per-Module Theme Harmony**: Respect Centra's CSS custom properties (`--cx-bg`, `--cx-surface`, `--cx-surface-2`, `--cx-border`, `--cx-text`, `--cx-muted`, `--cx-primary`, `--cx-accent`, `--cx-module`). Never hardcode raw hex colors that break Light/Dark or per-module palettes.

---

## 3. Mandatory UI/UX Validation Pipeline (Gate Before Release)

No UI change in Centra may be marked complete or deployed to production until it passes **all 4 gates**:

1. **Gate 1 — Type & Unit Integrity**:
   - `pnpm --filter @finance-desk/web check` (`0` errors)
   - `pnpm --filter @finance-desk/web test` (all pass)
2. **Gate 2 — Automated Geometry & Layout Audit (`scripts/ui-audit.mjs`)**:
   - Renders the live app at **Desktop (`1440×900`)**, **Compact Laptop (`1180×760`)**, and **Mobile (`390×844`)** in Dark and Light themes.
   - Programmatically inspects every rendered route for:
     - **0 bounding-box overlaps** between sibling elements inside `<header>`, toolbars, and action bars
     - **0 horizontal page overflows** (`scrollWidth > clientWidth`)
     - **0 squished headings** (`h1` rendered width < `140px` or height > 2 lines on desktop)
     - **0 clipped buttons** (`button.scrollWidth > button.clientWidth + 2`)
     - **0 header action-budget violations** (> 3 visible buttons in `<header>`)
3. **Gate 3 — Visual Screenshot Inspection**:
   - Captures full-viewport screenshots of audited pages and inspects them visually for hierarchy, whitespace balance, contrast, alignment, and polish.
4. **Gate 4 — Sandbox Deployment & Verification**:
   - Deploy to `--env sandbox`, rebuild `apps/desktop/ui/next`, and verify live on the sandbox URL before ever touching production.
