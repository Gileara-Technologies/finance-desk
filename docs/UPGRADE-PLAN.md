# Centra system upgrade — the plan

**Status: proposed, waiting on the owner's decisions (end of this page).** Written 3 December 2026.

## Why

Centra's screens are 28 plain HTML pages with about 14,800 lines of hand-written JavaScript. The
shared menu and layout file (`shell.js`) alone is 3,500 lines, and Invoices (`app.js`) is 2,200.
That was quick to start with. It will not carry three modules, then more:

- Every screen builds its own HTML by hand, so the same table, form, dialog and list are written
  again and again, each slightly different.
- Nothing checks that a screen sends what the server expects. A renamed field shows up only when
  someone clicks.
- Page addresses end in `.html`, and every page reloads the whole menu.

The server side is sound: Cloudflare Workers, D1 and R2 fit Centra well, and there are 185 server
tests. But its front door is weak. `index.ts` is one 1,243-line function with about 316 `if`
branches that match paths by hand, and request bodies are checked by hand in each module.

So the upgrade is: **a real framework for the screens, a proper router and shared, checked
contracts for the server, and keep the platform.**

## The new stack

### Screens (frontend)

| Part | Choice | Why |
|---|---|---|
| Framework | **React 19 + TypeScript** | The most widely used; easy to hire for; large library of parts |
| Build | **Vite** | Fast; makes a static bundle that both the web and the Tauri desktop app can load |
| Pages and addresses | **TanStack Router** | A file for each page, clean addresses (`/finance/invoices`), and links checked by TypeScript |
| Server data | **TanStack Query** | Caching, refresh, loading and error states, and retry, done once |
| Look and parts | **Tailwind CSS + shadcn/ui** (built on Radix) | Accessible dialogs, menus, tables and forms whose code we own; today's colours, module accents and dark mode carry over as design tokens |
| Forms | **React Hook Form + Zod** | The same rules check the form on screen and the request on the server |
| Tables | **TanStack Table** | Sorting, filtering and paging for the long lists (invoices, tracker, people) |
| Tests | **Vitest + Testing Library**, **Playwright** for whole flows | Unit tests per screen, plus a few end-to-end runs (sign in, raise a request, approve it) |

**Why not Next.js.** Next.js is built around its own server, which renders pages, runs server
components and provides API routes. Centra already has its server (the Worker), and the Tauri
desktop app can only load a static bundle. Next's static export would drop most of what Next
offers, and running Next on Cloudflare too would mean two servers to keep in step. Centra sits
behind a sign-in, so it gains nothing from search engines. React + Vite with TanStack Router gives
the parts of Next that matter here (file-based pages, clean addresses, code split by page) without
a second server.

### Server (backend)

The platform stays: **Cloudflare Workers, D1, R2, scheduled jobs and Workers AI**. Upgrades:

| Part | Choice | What changes |
|---|---|---|
| Router | **Hono** | Replaces the hand-written path matching in `index.ts`. Sign-in, unit, rate limits and error reporting become middleware, written once |
| Contracts | **Zod schemas in a new `packages/contracts`** | Each endpoint's request and answer is defined once, checked on the server, and gives the screens their types |
| Typed client | **Hono's RPC client** | Screens call the server through typed functions, so a renamed field is a compile error, not a bug report |
| Database access | **Drizzle ORM** for D1, adopted gradually | Typed queries; new HR tables are written with it first. The existing SQL migrations stay as they are, and old queries move over only when they are touched |

The business logic modules (`store.ts`, `ledger.ts`, `approvals.ts`, `payroll`…) stay as they
are; Hono handlers call them. `packages/core` (money, tax, currency, PDFs) is unchanged and is used
by the new screens just as by the old.

### Repository layout after

```
apps/web          new React app  → builds into apps/server/public; Tauri loads the same build
apps/server       Worker: Hono routes, business modules, migrations
apps/desktop      Tauri shell only (src-tauri); the old ui/ folder shrinks to nothing
packages/core     money, tax, currency, PDFs (unchanged)
packages/contracts Zod schemas shared by server and web
```

## How we move: one piece at a time, never a big rewrite

The old pages and the new app run side by side on the same address and share the same sign-in, so
Centra keeps working every day of the move. Each step ships in a normal release.

**Rules while both exist**
- One sign-in: the new app reads the same session, so moving between old and new pages needs no
  second sign-in.
- One look: the new app uses today's colours and layout, so people barely notice which pages are
  new.
- No new features in an old page once its module's turn has started. Fix bugs only.
- The Worker decides per address: moved pages are served by the new app, the rest by the old
  `.html` files. Old `.html` addresses redirect to the new ones, so bookmarks and emailed links keep
  working.

**Phase 0: Foundations (before HR, about 2 weeks)**
1. Hono router in the Worker with the same routes and answers. All 185 server tests must pass
   unchanged. This step is safe because the tests prove nothing moved.
2. `packages/contracts` with the schemas for the endpoints the shell needs (me, units, modules,
   notifications).
3. `apps/web`: the shell (Centra hub, module menus, sign-in with Google and passkeys, unit picker,
   notifications, dark mode), deployed at the same address.
4. The deploy workflow builds `apps/web`; Tauri points at its build.

**Phase 0 status (3 December 2026): built, not yet released.**
- The Worker runs on Hono (`apps/server/src/app.ts`). CORS, errors, sign-in and rate limits are
  middleware; health, sign-in, payment-link and webhook routes are Hono routes. Notices
  (`/api/notifications`) are the first `/api` routes moved and checked against the contracts. Every
  other `/api` route still runs from the old table (`legacy.ts`) behind the new middleware, and
  moves to Hono module by module. All 185 old server tests pass unchanged, plus 2 new ones.
- `packages/contracts` holds the Zod schemas for the shell (profile and units, notices, tracker).
  The screens use a small typed client built from these schemas (`apps/web/src/lib/api.ts`) instead
  of Hono's RPC client. It gives the same type checking, and it works whatever order routes move in.
- `apps/web` is the React app: sign-in (emailed code, authenticator app, passkey), the shell (menu,
  unit picker, notices, light/dark), and the Centra hub. It is served at **/next/** beside the old
  pages. It shares the old pages' sign-in cookie, unit choice and theme, so moving between the two
  needs nothing. People keep using the old hub until the new app takes over the front door with HR.
- CI and the deploy workflow typecheck the contracts and build the web app; `pnpm build:web` copies
  it into the deploy.
- **Not done in Phase 0:** the desktop app keeps loading the old pages. The new app needs the
  desktop's sign-in token and server address before Tauri can load it. That comes with HR (0.17),
  before the new app becomes the front door. The phone layout's menu also comes then.

**Working on the new app:** start the local Worker (`pnpm --dir apps/server dev`), then
`pnpm --dir apps/web dev` and open http://localhost:5173/next/. Requests to `/api` and `/auth` go to
the Worker. Add a page as a file under `apps/web/src/routes/`; add an endpoint's schema to
`packages/contracts` before calling it.

**Phase 1: Centra HR, built new in React (release 0.17)**
HR has no old screens to port, so it is built only in the new app. It is the proof that the
stack works, and it uses Drizzle for its new tables.

*Progress (3 December 2026):* the employee register (HR-FRAMEWORK 0.17 step 1) is built:
- **Data:** migration 0028 (employees, dated employment, the staff ID counter), with Drizzle queries.
- **Staff IDs:** AFH-YY-NNNN, issued by the server and never reused.
- **Access:** HR officers and admins keep the records for their companies, line managers see their
  reports, and everyone sees their own record. A record links to its Centra sign-in by work email.
- **Routes:** `/api/hr/*`, Hono routes from the start, with contracts in `packages/contracts/src/hr.ts`.
- **Screens:** under `/next/hr`: HR home, My record, People (search, company and status filters),
  Add an employee, and the employee record with job history, change details and record a job
  change. The shell takes HR's colour and menu. 12 server tests.

Still to come in Phase 1:
- the rest of step 1: self-service detail changes verified by HR, and importing the HRIS registers
- HR-FRAMEWORK steps 2 to 7
- the desktop app loading the new app
- the phone menu
- the new app taking over the front door

**Phase 2: Centra Procurement (release 0.18)**
Built in React. Purchase orders, quotes and requests move from the old pages.

**Phase 3: Centra Finance, page by page**
Smallest and simplest first, so the shared parts are proven before the big pages:
tracker → budget → payables → bank → books → settings → people → profile → organisation →
expenditure → invoices (the largest, last).

**Phase 4: Clean-up**
Delete the old `ui/` pages and `shell.js`, and remove the per-address switch in the Worker.

The clean-addresses change discussed earlier is not needed as separate work: the new router gives
clean addresses as each page moves.

## Risks and how they are handled

| Risk | Handling |
|---|---|
| Two systems to maintain during the move | Bug fixes only in old pages; the move is ordered so each module is done before the next starts |
| The new pages behave differently from the old | Playwright runs the main flows against both before an old page is removed |
| The desktop app breaks | The Tauri build loads the same static bundle; the release workflow builds it on every tag, as today |
| The server router change breaks something | Phase 0 step 1 changes no answers and is checked by the existing 185 tests |
| Slow first load on poor connections | Each page's code is loaded only when it is opened; the shell is small |

## Decisions for the owner

1. **React + Vite + TanStack Router, not Next.js** (recommended, for the reasons above).
2. **Order:** Phase 0 foundations first, then HR built new in React as 0.17 (recommended), rather
   than building HR in plain pages and porting it later.
3. **Drizzle ORM** for new tables, adopted gradually (recommended), or keep hand-written SQL.
4. **shadcn/ui with today's look**, or a fresh visual design while we are at it. A fresh design
   adds design time to Phase 0.
