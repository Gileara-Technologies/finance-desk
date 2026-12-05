# Centra system upgrade — the plan

**Status (5 December 2026): complete.** Phase 0, Phase 1 (Centra HR), Phase 2 (Centra Procurement, including Purchase orders), Phase 3 (all 25 Centra Finance & shared pages, all routes on Hono with Zod contracts), and Phase 4 (clean-up: `legacy.ts`, `shell.js`, and all old HTML/JS/CSS pages deleted, with Worker redirects kept for old `.html` bookmarks) are done.
Written 3 December 2026.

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
- **Detail changes (migration 0029):** people ask HR to change their own details from My record.
  HR officers for their company are notified and approve, or decline with a reason, on the Detail
  changes page. The values before and after are kept, and nobody approves their own request.
  4 more server tests.

*Step 2, contracts and documents (migration 0030):*
- **Contracts:** each person's contracts (type, reference, dates, probation), kept by HR officers
  where they work, never for their own. Whether a contract is upcoming, in force or ended follows
  from its dates, and contracts may not overlap. HR decides renewal (not renewing needs a reason),
  extends the end date, and confirms probation.
- **Personnel file:** documents in R2, checked like attachments (type, size, really a PDF). Each has
  one of four tiers: standard, managers and HR, HR only, or restricted. The server enforces them.
  Opening someone else's restricted document needs a vault grant and a reason, and is logged with
  the vault's reads. A document someone adds to their own file waits for HR to verify it.
- **Alerts:** each morning, before the digest. A contract still undecided gets an alert 60, 30 and
  7 days before it ends. A probation not yet confirmed gets one 14 days before and on the day; this
  one also goes to the line manager. A document gets one 30 days before it expires and again once
  it has expired; this one also goes to the person. Each alert goes out once.
- **Screens:** Contracts and Documents on the employee record and My record. HR also gets a
  Contracts and documents page listing what is due. 10 more server tests.

*Step 3, leave (migration 0031):*
- **Kinds of leave:** annual (15 days a year, with a balance), sick, maternity (84 calendar days),
  paternity, compassionate, study and unpaid. The group HR admin edits them.
- **Entitlement policies:** set for the group or one company, and for every employment category or
  just one. Each gives days a year, yearly or monthly accrual, and how many days carry over. The
  most specific one applies.
- **Ledger:** balances come from a ledger and are never overwritten. It holds the entitlement
  (prorated in the year someone joins), carry-over in and out, days that expire, leave taken, leave
  returned, and HR adjustments with a name and reason. Each automatic entry is written once.
- **Requests:** Centra counts working days, leaving out weekends and public holidays, and allows half
  days. It shows the balance and who decides before the request is sent. Requests follow the
  approval chains: Leave; Unpaid leave over 14 days; and Leave, independent offices. Nobody decides
  their own request. Where a step has nobody, HR officers stand in, and where there are none either,
  the request cannot be sent. People can withdraw a request that is still waiting, and HR or the
  person can cancel approved leave that hasn't started; the days go back.
- **Holidays:** Ghana's 2026 public holidays are seeded from a secondary source. HR must check them
  against the government's notice and add Eid dates and moved days as they are announced. A holiday
  can also be for one company only.
- **Screens:** My leave (balances, ask for leave, my requests), Leave to approve, a month calendar of
  the leave each person can see, and Leave settings. The employee record has a Leave card with the
  ledger and balance adjustments. 12 more server tests.

*Step 4, onboarding, exits and assets (migration 0032):*
- **Checklists:** onboarding and exit steps are set for the group, and a company can add its own.
  Each step has an owner (HR officers, the employee, their line manager, or an office such as Head
  of IT) and is due a number of days from the start or leaving date. A checklist copies the steps
  when it starts, so later changes don't rewrite it. Where an owner has nobody, HR officers stand in,
  and HR can hand any step to a named person. Each person moves their own steps (not started, in
  progress, done, blocked with a reason); only HR waives, with a reason.
- **Onboarding** starts by itself when HR adds someone who joined in the last 30 days or later; HR
  can also start one by hand. People added long after they joined get none.
- **Exit:** HR starts it with the last day and a reason. It completes only when every step is done
  or waived, every item is returned, lost or written off, and the leaving date has come. Completing
  it marks the person as left from that date. It warns when people still report to the leaver.
  Cancelling it (a resignation withdrawn) needs a reason.
- **Assets:** HR issues equipment from Finance's fixed asset register (one holder at a time, only
  for the person's company) or a loose item such as a key, with condition and an optional return
  date, and records it as returned, lost or written off.
- **Alerts:** each morning, a step overdue goes once to whoever does it, and an item not back by its
  date goes once to HR and the person.
- **Screens:** My tasks for everyone; on the employee record, Onboarding and exit, and Equipment and
  items held; for HR, Onboarding and exits (who is joining and leaving, items not back) and
  Checklist settings. 10 more server tests.

*Step 5, pay (migration 0033):*
- **Pay on the record:** salary, allowances and pay details sit behind the vault. Opening them needs
  a reason and goes in the access log. HR records pay directly the first time; after that, a change
  is proposed and goes through the pay change chain, taking effect from its date once approved.
- **Salary bands** by grade and company. The record shows where a salary sits in its band and flags
  pay outside it.
- **Payroll from HR:** for a month and company, the preview works out gross pay, SSNIT and PAYE from
  HR records (joiners and leavers pro-rated, unpaid leave deducted). Preparing it produces a CSV for
  Finance's payroll. The PAYE table in use is shown, and must be checked against GRA before go-live.
- **HR approvals** page for pay changes, vacancies, offers, probation and disciplinary decisions.
  8 more server tests.

*Step 6, recruitment and performance (migration 0034):*
- **Vacancies:** a manager asks for one, and it opens once its chain agrees. A budgeted vacancy ends
  with the company MD; an unbudgeted one ends with the CEO. Candidates move through the stages
  (applied, screening, interview, assessment) to an offer.
- **Offers:** HR makes the offer. One outside the grade's band goes to the CEO instead of the MD. An
  accepted offer becomes a new employee, with pay from the offer and onboarding started.
- **Reviews:** HR admins start a cycle for everyone with a line manager. The employee writes their
  part, the reviewer theirs, and the employee acknowledges it. Probation reviews at 30, 60 and 90
  days start with the reviewer. The 90-day review's recommendation goes through the probation chain,
  and confirming it records the confirmation date on the contract.
- **Goals** for each person, with progress. Screens: Recruitment, Reviews and goals, Performance,
  and a Reviews and goals card on the record. 8 more server tests.

*Step 7, cases, attendance and insight (migration 0035):*
- **Cases:** grievances, harassment complaints, whistleblowing (optionally anonymous) and
  disciplinary cases, each seen only by the person who raised it, the investigator and vault
  holders. A vault holder not on the case gives a reason, which is logged. Disciplinary action goes
  through the disciplinary chain (the suspension chain when it suspends) before it stands.
- **Attendance:** people clock in and out; late is judged from the company's working day and grace
  minutes. HR sees everyone by day, corrects a day (the original is kept with who changed it and
  why), and imports a time clock CSV.
- **HR dashboard** on the HR home for HR officers: headcount, joiners and leavers, turnover, open
  vacancies, leave and attendance today, reviews, and alerts for contracts ending and steps overdue.
- **Reports:** 12, each downloadable as CSV. Payroll cost and the access audit need a vault grant,
  and running them is logged. 9 more server tests.

**Before deploying:** apply migrations 0029 to 0035 to the live database.

*Release pieces:*
- **Front door:** `/` and `/hr` open the new app. The old `hub.html` and `hr.html` are now redirect
  pages (`door.js`), so old links, sign-in and sign-out land there. Finance and Procurement stay on
  the old pages until they move.
- **Phone menu:** a menu button in the header opens the module's menu in a slide-in panel.
- **Desktop:** the window opens `next/index.html`, and the build copies `apps/web/dist` into
  `ui/next/`. The new app calls the configured server with the saved token (`lib/platform.ts`),
  uses `#` addresses, saves files under Documents/FinanceDesk/Centra HR and offers updates.
  Passkeys stay web-only.
- **Leavers:** completing an exit closes their sign-in and sessions, ends their reporting lines and
  offices from the day after their last day, and tells HR who now has no line manager.

Still to come in Phase 1:
- checking the PAYE table and SSNIT rates against GRA and SSNIT before payroll is used for real
- saving a file from the new app in the desktop (CSV and documents go through the same save
  commands as the old pages, but haven't been tried from the new app)

*Desktop check (3 December 2026):* a release-style Windows build, run against the local server,
opened the new app's sign-in. Signing in with a code reached the hub and HR, showed the profile
photo, and left the old pages (Organisation) signed in with the same token. `hub.html` led back to
the new home. Note: `tauri dev` serves pages from `127.0.0.1:1430`, which is not an allowed origin,
so test the desktop with `pnpm tauri build --debug --no-bundle` instead.

**Phase 2: Centra Procurement (release 0.18)**
Built in React (docs/PROCUREMENT-0.18-PLAN.md): requisitions, sourcing, approvals, suppliers,
framework agreements and policy, all on Hono. Left: the Purchase orders page (`orders.html`) moves
into Centra Procurement (item 14 below).

**Phase 3: Centra Finance, page by page**
Smallest and simplest first, so the shared parts are proven before the big pages. Each page moves
with its routes: the routes leave `legacy.ts` for Hono with contracts, the React page replaces the
old one, the old address becomes a door to the new page, and the page's tests still pass.

**Phase 4: Clean-up**
Playwright runs the main flows against the new pages; then the old `ui/` pages, `shell.js` and
`legacy.ts` are deleted, and the Worker loses its per-address switch.

### What is left (4 December 2026)

25 old pages (about 14,000 lines of old JavaScript) and 214 old-style routes in 54 areas.

**First, the shared parts the Finance pages need** (built with the Tracker, done):
- Centra Finance's own menu in the shell; pages not moved yet stay plain links to the old ones.
- Calls for a named unit (the old pages send `X-Unit` per call; the Tracker acts across units).
- Signing with the saved signature (the HR signature pad, plus "use my saved signature").
- Saved views for lists, and CSV export in the browser and the desktop.
- Short notes after an action (toasts). Finance routes live in `apps/server/src/finance/routes.ts`,
  mounted at `/api` ahead of the old table; Finance contracts in `packages/contracts/src/finance.ts`.

**Then the pages, in this order** (old script size in lines):

| # | Page | Old file | Lines | Status |
|---|---|---|---|---|
| 1 | Tracker | tracker.js | 259 | Done: `/finance/tracker`, routes on Hono |
| 2 | What's new | changes.js | 7 | Done: `/changes`, reads changelog.json and the same last-seen record |
| 3 | Help | help.js | 232 | Done: `/help`, guides filtered by role, search, `?topic=` links |
| 4 | Finance home | dashboard.js | 196 | Done: `/finance`, one Hono route (`GET /api/finance/home`) instead of six calls |
| 5 | Insights | insights.js | 258 | Done: `/finance/insights`, route on Hono with a checked query, chart with a table view |
| 6 | Group | group.js | 157 | Done: `/finance/group`, routes on Hono (`finance/group-budget.ts`) |
| 7 | Budget | budget.js | 280 | Done: `/finance/budget`, routes on Hono (`finance/group-budget.ts`) |
| 8 | Client statements | statements.js | 249 | Done: `/finance/statements`, routes on Hono (`finance/receivables.ts`) |
| 9 | Online payments | online.js | 121 | Done: `/finance/online`, routes on Hono (`finance/receivables.ts`) |
| 10 | Petty cash | petty.js | 129 | Done: `/finance/petty`, routes on Hono (`finance/petty-payroll.ts`) |
| 11 | Payroll | payroll.js | 128 | Done: `/finance/payroll`, routes on Hono (`finance/petty-payroll.ts`) |
| 12 | Tax | tax.js | 205 | Done: `/finance/tax`, routes on Hono (`finance/tax-payables.ts`) |
| 13 | Suppliers and bills | payables.js | 351 | Done: `/finance/payables`, routes on Hono (`finance/tax-payables.ts`) |
| 14 | Purchase orders (to Procurement) | orders.js | 240 | Done: `/procurement/orders`, routes on Hono (`finance/orders-quotes.ts`) |
| 15 | Bank | bank.js | 461 | Done: `/finance/bank`, routes on Hono (`finance/bank.ts`) |
| 16 | Books | books.js | 596 | Done: `/finance/books`, routes on Hono (`finance/books.ts`) |
| 17 | Company settings | settings.js | 352 | Done: `/finance/settings`, routes on Hono (`finance/settings.ts`) |
| 18 | People and access | people.js | 519 | Done: `/people`, routes on Hono (`finance/people.ts`) |
| 19 | Profile | profile.js | 573 | Done: `/profile`, routes on Hono (`finance/profile.ts`) |
| 20 | Organisation | org.js | 698 | Done: `/org`, routes on Hono (`finance/org.ts`) |
| 21 | Quotes | quotes.js | 237 | Done: `/finance/quotes`, routes on Hono (`finance/orders-quotes.ts`) |
| 22 | Invoice tickets | request.js | 396 | Done: `/finance/request`, routes on Hono (`finance/tickets-core.ts`) |
| 23 | Expenditure | expenditure.js | 1,358 | Done: `/finance/expenditure`, `/api/expenses*` on Hono with checked bodies, step-by-step new request, form PDF |
| 24 | Invoices | app.js | 2,210 | Done: `/finance/invoices`, routes on Hono in `finance/invoices.ts` with contracts |
| 25 | Pay an invoice (public) | pay.js | 72 | Done: `/pay/$token` public React route with contracts |

**Phase 4 (Done):** `legacy.ts`, `shell.js`, and all legacy HTML/JS/CSS pages are deleted; Worker redirects keep old `.html` bookmarks working, and the desktop loads only the React app (`next/index.html`).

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

All four were decided on 3 December 2026 as recommended, including shadcn/ui with today's look:
Radix-based parts whose code lives in `apps/web/src/components/ui`, styled with Tailwind and
today's colours, module accents and dark mode.
