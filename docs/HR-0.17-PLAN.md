# Centra HR 0.17: what goes live, and what is still to build

Decided 3 December 2026. 0.17 goes live when seven things work properly. Payroll, PAYE, SSNIT and
payslips are not part of it: the group pays people as plain compensation, and those come later.

| # | Area | Today | 0.17 needs |
|---|---|---|---|
| 1 | Leave | Built (step 3); **plan step 5**: HR records leave for staff without a sign-in, and an acting manager decides leave while the manager is away | Done |
| 2 | Onboarding and offboarding | Built (step 4), leavers' access closed on exit; a signed new contract starts onboarding and a signed termination starts the exit (plan step 2) | Done |
| 3 | Capacity development | **Built (plan step 4)**: training needs agreed by the line manager, courses (some mandatory), sessions, booking and nominating, attendance and outcomes, certificates with expiry, compliance, reminders and reports | Done |
| 4 | Reporting lines (line management) | **Built (plan step 1)**: positions, lines on staff records, acting managers, team moves, change requests, org chart | Done |
| 5 | Employee data and records | Built (steps 1 and 2); position and managers on the record (plan step 1) | Done |
| 6 | Contracts | **Built (plan step 2)**: templates, drafts, approval chains, signing in Centra or by emailed link, the signed PDF filed, renewal, amendment and termination applied | Done; an accepted offer drafts the contract (plan step 3) |
| 7 | Requesting a role, through to hiring | **Built (plan step 3)**: request with position and requirements, advert, Open roles, careers page per company, CVs, interview panel, offer to contract | Done |

Built in steps 5 to 7 but outside the seven: pay records, reviews, attendance, cases, the dashboard
and reports. Pay keeps the compensation record and approved pay changes; the payroll preview, PAYE
table and payroll cost report are taken out of the screens until payroll is in scope (done in plan
step 5: the server keeps them, the screens don't show them).

The order below builds the foundation first: positions and lines are used by contracts, role
requests and approvals.

---

## A. Positions and reporting lines (area 4)

**Why it changes.** Reporting lines today join two Centra sign-ins. A driver or cleaner with no
sign-in cannot have a line manager, and a line ends when a sign-in is switched off. Lines move to
staff records; the sign-in, where there is one, is found from the record.

**Positions.** Each company keeps a list of positions: job title, grade, department, the position
it reports to, and a job description. A person holds a position from a date. Vacancies are raised
for a position (an existing one, or a new one that HR adds when the request is approved).

**Lines.**
- Each person has one line manager (operational) and may have functional managers, each from a
  date, with a reason. Changes are kept as history, never overwritten.
- A line can't loop (A reports to B who reports to A), and a person can't manage themselves.
- **Team move:** move everyone under one manager to another in one step, with one date and reason.
- **Acting manager:** for a period (leave, a vacancy), someone stands in. Leave approvals, review
  steps and checklist steps go to them for that period.
- Who changes lines: HR officers for the companies they keep records for. A manager can ask for a
  change for someone in their team; HR approves it.
- Everyone affected is told: the person, the old manager and the new one.

**Screens.** Reporting lines (HR): the org chart per company, people with no line manager, team
moves. My team (managers). The record shows position, line manager and functional managers.

**Moving over.** The old Organisation page keeps offices and org units. Its line editing moves
to HR. Existing lines are copied to staff records where the sign-in matches one.

**Built (3 December 2026).** Migration 0036, `apps/server/src/hr/lines.ts`, the Reporting lines
page (`/next/hr/lines`) and My team (`/next/hr/team`), tested in `test/lines.test.ts`.
- Existing lines were copied onto staff records where the sign-in matched one; a record that gains
  a sign-in later picks up its lines by itself.
- Lines between functional managers replace each other per function; only the operational line is
  checked for loops.
- An acting manager stands in for leave approvals, checklist steps, probation reminders and
  Finance's line-manager approvals. Review cycles still assign the manager, since a review outlasts
  most cover periods.
- A manager may name their own acting manager; HR may name one for anyone where they keep records.
- The old Organisation page still sets lines between sign-ins (they now fill in the staff records
  too). Its line editing can be taken out once HR uses the new page.
- Not yet: vacancies naming a position (part of C).

## B. Contracts (area 6)

**Templates.** HR admins keep contract templates per company and contract type, plus letters:
offer, renewal, amendment, termination, confirmation of probation. A template is text with fields
filled from the record and the request: name, staff ID, position, grade, department, start and end
dates, probation, compensation, line manager, place of work, signatory.

**One path for every contract document:**
1. **Draft:** HR starts it from a template. Centra fills the fields; HR can edit the text.
2. **Approve:** it goes through its approval chain (below). Nobody can sign before it is approved.
3. **Sign:** first the employee, then the company signatory (the company's MD, or the office set in
   the template). Each signs with their drawn signature. Someone without a Centra sign-in (a new
   hire) gets a one-time signing link by email, valid for 7 days.
4. **File:** Centra makes the signed PDF, with each signature, name, date and a reference, and puts
   it in the personnel file. The contract record becomes active.

A copy signed on paper can still be uploaded instead of step 3, with a reason.

**The four kinds of change:**
- **New contract:** from an accepted offer, or HR directly. Signing completes the hire and starts
  onboarding.
- **Renewal:** alerts at 90, 60 and 30 days before a fixed-term contract ends (already there). The
  line manager recommends renewing or ending, with a reason. A renewal is a new contract linked to
  the one before, through the path above.
- **Change (amendment):** a new position, grade, compensation, place or hours from a date. The
  signed amendment applies the job change or pay change on its date.
- **Termination:** resignation, end of contract, dismissal (from a disciplinary case), redundancy
  or mutual agreement, with the notice period and last day. Dismissal and redundancy need their
  approval chain. The letter is signed through the same path, and the exit checklist starts by
  itself.

**Approval chains** (set in the authority matrix): renewal and amendment go to Head of HR, then the
company MD. Dismissal and redundancy go to Head of HR, Head of Legal, then the MD. A change in
compensation follows the pay change chain.

**Built (3 December 2026).** Migration 0037, `src/hr/contractdocs.ts`, `test/contractdocs.test.ts`
(13 tests), and the screens Contract documents, a document's page, Contract templates and the public
signing page `/next/sign/<link>`.
- Four plain starter templates (new contract, renewal, amendment, termination) are added for the
  group; HR admins rewrite them or add each company's own. Fields are written `{{basic}}`; a
  document can't go forward while any is left unfilled.
- References run `CTR-26-0001` per year.
- Chains: a new contract follows "Employment contract"; renewal and amendment their own (Head of
  HR, then the MD); an amendment with pay the salary change chain; dismissal and redundancy Head of
  HR, Head of Legal, then the MD. Resignation, end of contract, mutual agreement and retirement go
  straight to signing. A declined or withdrawn document goes back to HR as a draft with the note.
- The employee signs first, in Centra or through the emailed link (one link works at a time; HR
  can send a fresh one); then the template's signatory. The signed PDF is filed in the personnel
  file as HR only, and the change is applied: the contract goes on the record, the old one is
  marked renewed or ended, the job and pay change from the amendment's date, onboarding or the exit
  starts.
- Pay in a document is set only by the Company MD or someone with vault access, and other HR
  keepers see such a document without its wording.
- The line manager recommends renewing or not (Contract documents page); the 60, 30 and 7 day
  alerts go to them too until they have.
- Where a template names the Company MD and the employer is the holding company, its CEO signs.
- Not yet: offer letters and probation confirmation letters as templates; drafting the new contract
  from an accepted offer (part of C); a termination does not yet cut short a renewal already signed
  to start after the last day.

## C. Requesting a role, through to hiring (area 7)

Already working: a manager requests a role; it goes through the budgeted or unbudgeted chain;
candidates move through the stages; an offer within or outside the band; hiring creates the record.

**New:**
- **The request** names a position (or asks for a new one), the job description, requirements, how
  many, the closing date, and whether to advertise inside the group first.
- **The advert:** once approved, HR prepares the advert (summary, duties, requirements, how to
  apply) and publishes it.
- **Inside Centra:** everyone sees Open roles and can apply with a note and a CV. The line manager
  is told about internal applicants.
- **The company's careers page:** each company has a public page, hosted by Centra, listing its
  open roles, with an application form (name, email, phone, CV as PDF or Word up to 5 MB, a note,
  and consent to how the details are used). The company's website links to it. No sign-in is
  needed. The applicant gets an acknowledgement email. Spam is held back by rate limits and a
  hidden field.
- Applications go straight into the pipeline, marked internal or careers page.
- **Interview panel:** HR names the interviewers. Each records a score and notes, and the scores
  sit together on the application.
- **Offer to contract:** an accepted offer drafts the new contract (B), signed by link before the
  person has a sign-in. Signing completes the hire and starts onboarding.
- The advert comes down when the role is filled, cancelled or past its closing date.

**Built (3 December 2026).** Migration 0038, `src/hr/hiring.ts` (advert, Open roles, CVs, panel,
careers page), changes in `src/hr/recruit.ts` and `src/hr/contractdocs.ts`, `test/hiring.test.ts`
(17 tests). Screens: Open roles, My interviews, the advert and panel on the vacancy page, and the
public careers pages at `/careers/<company>` (redirected to `/next/careers/<company>`). Choices made
while building:
- The careers page is per company (legal unit), so `gileara-technologies` roles show at
  `/careers/gileara`.
- A request with no position makes one when it is approved.
- The advert stays published but stops showing past the closing date or while the role is on hold;
  filling or cancelling the role takes it down.
- Hiring a careers or HR-added candidate creates the record and drafts a new contract; hiring an
  employee records the job change and drafts an amendment. Either goes to signing with no second
  approval, because the offer chain already approved the terms. If the template has blanks Centra
  can't fill (the starter asks for the company's address and the hours), the contract waits as a
  draft for HR to finish and send. Onboarding starts when the new contract is signed.
- CVs are PDF or Word (.docx) up to 5 MB; older .doc files are refused. The careers form allows 10
  applications per connection each 15 minutes, and a hidden field catches robots.

## D. Capacity development (area 3)

**Training needs.** Raised by the person, their manager, or from a review (a needs field is added
to reviews). Each has a kind (skill, compliance, development), a priority and a target date. The
line manager agrees it, then HR plans it.

**Training plan and sessions.**
- HR keeps courses: title, provider (internal or external), whether it is mandatory and for whom
  (company, department or position), and how long its certificate stays valid.
- Sessions have a date, place or link, capacity and facilitator.
- People are booked from agreed needs or directly by HR. A person can nominate themselves; their
  manager agrees.
- Those booked are told; attendance is marked; completion is recorded with the outcome.

**Certificates.** Uploaded to the personnel file and linked to the course, with an expiry date.
The person and HR are reminded 60 and 30 days before a certificate lapses. A mandatory course with
no certificate, or one that has lapsed, shows on the dashboard.

**Screens and reports.** My training (needs, bookings, certificates); Training (HR: needs to plan,
courses, sessions, compliance); training on the record. Reports: training completed, and
mandatory training compliance by company and department.

**As built (step 4).**
- A need someone raises for themselves waits for their line manager; with no line manager on
  record it goes to HR. One a manager or HR raises is agreed already. The training a reviewer names
  in a review becomes an agreed need with the review as its source.
- A course with no company belongs to the whole group and needs HR on the whole group to keep it.
  A course reaches people in its company and the companies under it.
- A nomination does not hold a seat; booking does. HR can't book their own training, and is not
  offered themselves. Attendance can be recorded once the session has started.
- A pass or completion counts as holding the course, valid for the course's months from the
  completion date. A certificate linked to the course counts the same way, with its own expiry
  (by default the course's months from completion). The latest expiry wins.
- "Lapsing soon" means within 60 days. Certificates linked to a course are reminded 60 and 30 days
  ahead and when they lapse; other documents stay at 30 days. HR can also file a certificate for
  outside training straight into the personnel file and name its course.
- Cancelling a session cancels its places, tells those booked, and puts their needs back to plan.

## E. Small links to what is built (areas 1, 2, 5)

- HR records leave for staff without a sign-in.
- Acting managers (A) approve leave in the manager's place.
- Onboarding starts when the new contract is signed; the exit starts from a termination (B).
- The payroll preview, PAYE table and payroll cost report come out of the screens.

**As built (step 5).**
- HR records leave from the Leave section of a person's record ("Record leave"). It is filed as
  approved, "Recorded by HR", and the days come off the balance. Earlier dates, even last year's,
  are allowed so leave already taken can go in; overlaps and balances are still checked. Nobody
  records their own leave this way. A person with a sign-in is told.
- A leave request is routed when it is made: if the line manager has an acting manager that day,
  the acting manager is on the step. A request already waiting when the cover starts can be decided
  by the acting manager while the cover lasts; the decision reads "X, acting for Y". The acting
  manager is told of new steps waiting for the manager they cover.
- The pay page is now "Pay": salary bands only. The payroll cost report is off the reports list.
- Checked on the web, at phone size and in a debug Windows build of the desktop app (built with
  `pnpm tauri build --debug --no-bundle`, since `tauri dev` serves from an origin the server does
  not allow): the HR menu, Pay, Training and Record leave all show as on the web.

## Build order and checks

1. Positions and reporting lines on staff records, with the old lines copied over.
2. Contract templates, approval and signing, then renewal, amendment and termination.
3. Role requests with positions, adverts, Open roles, careers pages and the interview panel.
4. Capacity development.
5. The small links, the pay trims, the docs, then a full check on the web, a phone and the desktop.

Each step comes with its migration, server tests and screens, like steps 1 to 7.

## Settled after step 5

- **No Company MD at the holding company.** The holding company is the Board, then the Board of
  Executives (the Managing Directors and the heads of the group's service units), so it has no
  Company MD office. For its own staff, an HR step that names the Company MD (contracts, vacancies,
  offers, probation, leave, reviews, promotions, discipline, onboarding tasks) goes to the head of
  the person's group unit: Head of HR for HR staff, Head of Finance for Finance staff, and so on.
  Where that head is the person themselves, or nobody holds the office, it goes to the Chairperson /
  CEO, then the Board Chairperson. The same person may see that staff member's pay. Subsidiaries
  keep their own Company MD; a vacant MD office there still stops the step. Finance chains are
  unchanged. (`companyMdFor` in `src/org.ts`; `test/leave.test.ts`.) Contracts for holding staff are
  still signed by the Chairperson / CEO.
- **Careers on the companies' own websites.** Instead of posting jobs in each website's own CMS,
  the site's careers page loads one script from Centra. It lists the roles HR publishes for that
  company and takes applications, with the CV, straight into Centra. Nothing on the site needs a
  Centra sign-in, and Centra keeps no website passwords. The public careers API
  (`/careers/api/<company>`) answers any website for this; nothing else in Centra does. Setup for
  whoever runs each site: [CAREERS-ON-YOUR-SITE.md](CAREERS-ON-YOUR-SITE.md). The hosted page at
  `centra.gileara.org/careers/<company>` stays as a link for any site that can't take the script.
  (`src/hr/careers-embed.txt`; `test/hiring.test.ts`.)
- **Company addresses and working hours:** the owner fills them in each company's settings, so an
  accepted offer's contract can go straight to signing.

- **Reviews, attendance and cases stay visible in 0.17.** They are built and tested, and probation
  reviews tie into contracts, so people can start using them from the first live release.

Nothing is left to settle for 0.17.
