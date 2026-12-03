# Centra 1.0 — the plan

Centra 1.0 houses the AFH group's operations: **Centra Finance, Centra HR and Centra Procurement**,
each its own system with its own home, menu and look, entered from **Centra**, the central
dashboard. Underneath they are one system: data entered once moves to wherever it is needed (the
payroll HR runs is posted and paid by Finance; an approved purchase order is committed against the
budget). More modules join the same way as the group grows. How they connect is in
[CONNECTIONS.md](CONNECTIONS.md). The move of the screens to React and of the server to a proper
router and shared contracts is planned in [UPGRADE-PLAN.md](UPGRADE-PLAN.md).

Decided with the owner on 2 December 2026:

- Everything still open goes into 1.0, **except GRA E-VAT integration** (waiting on GRA) and the
  **signed Windows installer** (the owner is arranging the certificate; we add the signing step
  when it arrives).
- We get there in **steps**, each one live and used before the next: 0.16 → 0.17 → 0.18 → 1.0.
- Access is **a role per module**: a person can be an HR officer with no finance access, or a
  finance clerk who only raises requisitions.
- Reading receipts and supplier invoices uses **Cloudflare Workers AI**.
- HR includes core HR, leave and attendance, performance and recruitment. Procurement runs the
  full cycle.

---

## 1. The path to 1.0

| Release | Theme | What goes in | Done when |
|---|---|---|---|
| **0.16** | Foundations | The suite's shared core (modules, per-module roles, the organisation from the organogram), and every remaining finance item (section 4) | Finance people use it daily for two weeks with no blocking issue |
| **0.17** | HR | Core HR, leave and attendance, performance, recruitment (section 2) | Every employee has a record and has taken leave through Centra |
| **0.18** | Procurement | Requisition to payment, supplier vetting and contracts (section 3) | One full purchase has gone requisition → quotes → PO → goods received → matched → paid |
| **1.0** | Polish and proof | Browser tests of every key flow, a security review, speed with real data, Help for every module, a restore drill | A week of use with no new defects above minor |

Each release keeps the earlier ones working: no step breaks what people already use.

---

## 2. The shared core (0.16)

What every module stands on, so the three feel like one system.

### The hub and the modules

- **Centra** is the central dashboard you land on after signing in: a tile for each module you hold
  a role in (Finance, HR, Procurement, and later ones), what is waiting for you in each, notices,
  search, your profile, and the group-wide pages (People and access, Organisation).
- Clicking a tile enters that module: **Centra Finance**, **Centra HR** or **Centra Procurement**,
  each with its own home page, menu, colour and address (`/finance`, `/hr`, `/procurement`). A
  "Centra" button goes back to the hub.
- A company can switch a module on or off (e.g. Fortitier on Finance only at first).
- Where the modules meet, data moves by **hand-offs** (CONNECTIONS.md), never by re-typing.

### Roles per module

Each person holds a role **per module, per company or component**. Today's single role becomes the
Finance role, so nothing changes for anyone on day one.

| Module | Roles, lowest to highest |
|---|---|
| Finance | viewer · staff · approver · finance · admin (as today) |
| HR | employee · manager · HR officer · HR admin |
| Procurement | requester · buyer · approver · procurement admin |

- **Employee** (HR) is everyone with a staff record: they see their own record, payslips and leave.
- **Manager** sees and approves for the people who report to them, found from the reporting lines.
- A **group admin** grants roles; HR admins grant HR roles, procurement admins grant procurement roles.

### The organisation, from the organogram and the HR registers

Modelled on the group's HR system (the AFH Group HRIS workbooks: organisational structure registry,
reporting relationships and the HR authority matrix):

- **Org units**, each with an ID, a parent, its legal employing entity and a classification:
  - the **parent company** (AFH Global Holdings Limited)
  - **independent offices**: Business Performance, Information Security (CISO), Internal Audit. These report to the Board Chairperson and never through operational management.
  - **group functions**: Executive & Operations, Technology, Finance, Legal & Compliance, Human Resources, Administration, Procurement, Communications, Internal IT
  - **subsidiaries**: Gileara, Fortitier Logistics, Salvation Inc
  - **operational components and business units**: Gileara Technologies, Marketing, Product Engineering; Fortitier Operations, Fleet & Supply Chain; Salvation Inc Operations

  Centra's companies and components stay as they are; group functions and independent offices become org units inside AFH.
- **Departments** (the shared list: Executive Office, HR, Finance & Accounting, Legal & Compliance,
  Administration & Facilities, Procurement & Supply Chain, IT, Marketing & Communications, Product
  Development, Engineering & Infrastructure, Logistics & Fleet, Internal Audit & Security). They
  double as cost centres, so a department, a cost centre and a budget are the same thing.
- **Offices and officeholders.** Leadership roles are offices, each held by a named person: Chairperson/CEO, COO, CTO, Head of Finance, Head of Legal, Head of HR, Head of Administration, Head of Procurement, Communications Head, Head of IT, Business Performance Officer, CISO, Internal Auditor, Company MD (one per subsidiary), Component Manager (one per component), Subsidiary HR Lead.

  Approvals name an office, not a person. When the holder changes, nothing else does. Today's "Company MD" setting becomes the first office.
- **Two reporting lines per person**, as the registers keep them:
  - an **operational manager** (component manager → company MD → COO)
  - a **functional supervisor** for dual-hatted subsidiary staff (e.g. a Gileara accountant's functional head is the Head of Finance)

  Each relationship has a type, the group function it belongs to, and start and end dates.
- **Line managers come from here.** Expenditure requests, leave, requisitions and appraisals go to
  the operational manager without anyone choosing; the functional supervisor is copied or asked
  where the rules say so.
- An **org chart** page drawn from it, showing both lines and the independent offices.

### The authority matrix: approval chains as settings

The group's HR authority matrix sets, for each kind of decision, who **initiates**, **reviews**,
**recommends** and **approves**, and who **keeps the record**. Centra adopts that shape for every
approval in all three modules:

- Each **governance area** (recruitment, vacancy creation, offers, contracts, probation, leave,
  performance, salary changes, promotions, transfers, disciplinary, termination, disputes, payroll
  changes, HR policy; and on the finance side expenditure, purchase orders, payments) has a chain of
  steps, each step held by an office.
- Steps can depend on **conditions** written in the matrix: subsidiary staff versus group or
  executive roles; within budget versus unbudgeted; an amount; unpaid leave over 14 days; an
  independent office (which goes to the Board Chairperson).
- **Dual approval** where the matrix demands it (compensation changes; off-cycle pay needs both the
  Head of Finance/CFO and the CEO).
- The 15 HR areas are loaded from the matrix as it stands; admins change a chain in Settings, and
  the change is recorded.
- Today's expenditure route (line manager, then Company MD, then finance) becomes the first chain
  expressed this way, so it can be adjusted without new code.

### Restricted records and access audit

- Personal and pay data live apart from the ordinary employee record, in a **restricted vault**:
  home address, date of birth, identification, bank details, statutory and tax references,
  emergency contacts, confidential HR notes, compensation and its changes.
- Each item has an **access tier**: restricted vault (C-suite and legal), HR admin only, manager and
  HR, standard employee access. The person always sees their own.
- **Every read** of a restricted record is logged; a **quarterly access audit** report lists who
  looked at what, for the CISO and Internal Audit.

### Shared everywhere

The approvals engine (steps, signatures, stand-ins, amount rules), documents, comments, notices,
search, the activity log, the Tracker and Help all work across the three modules.

---

## 3. HR (0.17)

The full design (benchmark against established HR systems, data model, roles, workflows, screens
and build order) is in [HR-FRAMEWORK.md](HR-FRAMEWORK.md).

Built on the group's HR system design (the HRIS master database and the restricted HR and
compensation vault), so the registers, lists and rules HR already set out become working screens.

### Employees

- **Staff IDs: AFH-YY-NNNN**, e.g. AFH-26-0042: the group code, the two-digit year the person
  first joined, and a number counted across the whole group, never reused. The ID never changes:
  not on a transfer between companies, a change of category (intern to permanent), or rejoining
  after leaving, so contracts, payslips, SSNIT and GRA records always match. Company, category and
  department are shown beside the ID, not inside it. IDs already issued in the old formats
  (AFH-GIL-PRM-0001, EMP-GIL-035) are kept as a "former ID" on the record and found by search.
- **The employee record** (the master register): name and preferred name, work email and phone,
  category, employment status, job title, department, business unit, subsidiary, legal employing
  entity, operational manager, functional supervisor, reporting type, board reporting officeholder,
  independent office flag, work location, start date, contract dates, probation end.
- **Employer:** the legal employing entity. Gileara's components (Technologies, Marketing, Product
  Engineering) are not separate employers: their staff are employed by Gileara and placed in a
  component.
- **Categories:** permanent, contract, intern, National Service personnel, part-time.
  **Statuses:** active, probationary, notice period, on leave, suspended, resigned, terminated.
- **Self-service:** staff fill in their own details on joining (with the data privacy and accuracy
  declaration) and ask for changes later; HR verifies before anything changes.
- **History:** promotions, transfers and pay changes kept, never overwritten.

### Contracts

- Contract types: permanent, fixed term, probationary, internship, National Service, part-time,
  independent consultant.
- Probation length and review date; contract end date; expiry alerts at 60, 30 and 14 days, and
  when expired.
- Renewal: the status (in force, under review, renewal proposed, approved, expired) and the decision
  (renew on the same terms, revised terms or promotion, transition to permanent, extend, non-renewal,
  pending performance review), approved by the authority matrix chain.
- Execution needs two signatures: the employing entity's authorised director and the Group Head of
  HR. Contracts and offer letters are drafted from templates.

### Leave and absence

- Leave types and default days, as set by HR: annual 20, sick 14, maternity 90 (confirmed by the
  owner: above the Labour Act's 12 weeks, by policy), paternity 10,
  bereavement 5, study or exam 5, casual or personal 3, unpaid. Each company can adjust them.
- **Requests** carry the dates, a handover note, the covering colleague, and a supporting document
  for medical, study or statutory leave.
- **The route, from the matrix:** the employee asks; the line manager reviews; HR operations checks
  the entitlement; the department head or subsidiary MD approves. Independent offices go to the
  Board Chairperson. Unpaid leave over 14 days also needs the Head of HR and the subsidiary MD.
- Balances, a leave calendar per department, Ghana public holidays, and attendance (daily sign-in
  or a clocking import). Unpaid leave and absence flow into payroll.

### Onboarding and exit

- Checklists, each item with a responsible person and department, a due date, evidence, and a
  status (not started, in progress, completed, blocked, waived):
  - **Onboarding:** pre-arrival preparation and welcome pack → day 1 verification and statutory
    forms → IT hardware and system access → HR policy induction and code of conduct → health and
    safety orientation → team briefing → 30-day check-in and goals → 90-day probation review.
  - **Exit:** exit notification and acceptance → handover and knowledge transfer → IT access
    revoked → company assets returned → financial clearance (expenses and advances settled) → exit
    interview → relieving letter and final settlement.
- The Centra account is opened on day 1 and closed when IT access is revoked.

### Equipment and assets

- What each person holds: laptops, phones and SIMs, access cards and keys, vehicles and fuel cards,
  office equipment, uniforms and safety equipment. Serial number, condition when issued and returned.
- Clearance at exit: cleared, disputed (with a payroll deduction pending), or waived by management.
  Linked to the fixed asset register in Finance.

### Documents

- The personnel file: contract, appointment letter, ID, CV, certificates, policy acknowledgements,
  performance reviews, disciplinary and exit documents.
- Each with an access level (the four tiers above), an expiry or review date, a status (active,
  expired, pending verification, archived), and who verified it.
- A compliance figure: the share of personnel files fully verified, and alerts for what is missing
  or expired (for example a medical fitness certificate).

### Performance and training

- Review periods (mid-year, annual) and the probation reviews at 30, 60 and 90 days; extensions up
  to 3 months with a performance improvement plan.
- The review: rating against the benchmark (exceeded, met, below), achievements, areas for
  improvement, development objectives, training needed and completed, next review date. Signed by
  both, calibrated by the Business Performance Officer.
- A rating of "exceeded benchmark" is needed for a promotion across grade bands, as the matrix says.

### Recruitment

- **Vacancies** need an approved job description and grade; within budget the subsidiary MD
  approves, unbudgeted roles go to the Chairperson/CEO.
- **Candidates** from internal transfer, website, LinkedIn, referral, agency, campus or job boards,
  through interview (scheduled, recommended or not, rescheduled, cancelled, no-show), assessment
  (exceeded, met, below benchmark) and selection (selected, alternate, on hold, unsuccessful).
- **Offers** (drafting, extended, accepted, declined, rescinded) must sit within the salary bands;
  anything outside goes to the Chairperson. An accepted offer becomes an employee and starts
  onboarding.

### Compensation and payroll

- Pay changes are requests: current and proposed pay, the difference, the reason, the effective
  date, through the matrix chain with dual approval, and a flag when payroll has applied it.
- Payroll cut-off on the 20th; off-cycle additions need both the Head of Finance and the CEO.
- Centra **works out the payroll** from HR records (basic, allowances, deductions), with PAYE on
  Ghana's bands and SSNIT Tier 1 and Tier 2, payslips emailed to staff, and the same posting to the
  books as now. The CSV import stays for companies that keep another payroll system.

### Disciplinary, grievances and disputes

- Warnings, suspensions and outcomes, following the code of conduct, kept in the restricted vault.
- Grievances, harassment and whistleblower cases go to the Head of HR and Head of Legal, with an
  independent investigator where the matrix requires one.

### HR dashboard and alerts

- The workforce at a glance: contracts in force, the recruitment pipeline, offers accepted, leave
  waiting, personnel file compliance; and the same by entity.
- **Governance alerts**, each with an owner, an escalation authority, a deadline and a priority:
  contracts expiring or expired, assets not returned at exit, documents unverified, probation
  reviews due, vacancies stuck, leave awaiting approval.

### Bringing the current HR data in

- The registers in the HRIS workbooks (employees, contracts, recruitment, onboarding and exit
  tasks, leave, training, assets, documents) import into Centra from their spreadsheets in one
  step, checked before anything is saved. The Google Forms they come from are replaced by Centra's
  own forms.

## 4. Procurement (0.18)

Today's purchase orders and supplier register become the start of a full cycle.

1. **Requisition:** staff ask for goods or services. It goes to the line manager, then budget is
   checked against the cost centre.
2. **Quotes:** the buyer asks suppliers for quotes (by email from Centra). Above a set amount,
   three quotes are needed. Quotes are compared side by side, and the choice is recorded with its
   reason.
3. **Purchase order:** made from the chosen quote, approved by amount, and sent to the supplier.
4. **Goods received:** the requester or stores confirms what arrived, in full or in part.
5. **Three-way match:** the supplier's invoice is checked against the PO and what was received.
   Differences are held for the buyer. A matched invoice becomes a payment request automatically.
6. **Payment:** through today's expenditure flow and payment batches, with withholding tax.

Also:

- **Supplier vetting:** registration documents, tax clearance, bank details confirmed, approval
  before first use, and a rating after each order.
- **Contracts:** framework agreements with suppliers, their value used so far, and expiry reminders.
- **Reports:** spend by supplier, department and category; how long each step took.

---

## 5. Finance items still open (0.16)

| Item | What it means |
|---|---|
| Multi-currency | Invoices and supplier bills in USD and other currencies, with the Bank of Ghana rate on the day, exchange gains and losses in the books, and reports in cedis |
| Reading receipts | Take a photo of a receipt or supplier invoice; Workers AI fills in the supplier, date, lines and amounts for the person to check |
| Passkeys | Sign in with the device's fingerprint, face or PIN instead of an emailed code |
| Lock-screen notifications | Web push to phones and desktops, for approvals and anything waiting on you |
| Speed with real data | Lists load a page at a time; search uses indexes; the Tracker no longer stops at 500 |
| Security review | Every route checked against every role, including the newest (search, live changes, tickets, refunds, templates); rate limits on all of them |
| Error reporting | Errors on people's screens reach the server, with a list for admins, so problems are known before anyone reports them |
| Backups proven | The separate backups storage created, and a night's backup restored into a test database |
| Loose ends | Delete abandoned ticket drafts; retire the old proforma code; print purchase orders with signature lines and sign their approval; check every page on a phone |
| Desktop window | Opens maximised (done) |

---

## 6. Moving today's data

- Every Centra user becomes an **employee record** (name, title, photo, signature come across).
  HR fills in the rest.
- Every current role becomes that person's **Finance role**; HR and Procurement roles start empty
  and are granted.
- The standard **cost centres** become the company's **departments and components**.
- **Suppliers** and **purchase orders** carry over into Procurement unchanged.
- Expenditure requests already in progress finish on their current route.

---

## 7. Decisions the owner will be asked, as each step starts

- **HR:** leave carry-over rules; the salary bands; who holds each office. (Settled on
  2 December 2026: staff IDs are AFH-YY-NNNN; Gileara's components employ through Gileara;
  maternity leave is 90 days.)
- **Payroll:** confirm the PAYE bands and allowances to use, and which companies move from the
  import to Centra working out pay.
- **Procurement:** the amount above which three quotes are needed; who approves purchase orders at
  which amounts; whether goods received is confirmed by the requester or by stores.
- **Performance:** the review calendar and rating scale.

---

## 8. Not in 1.0

- GRA E-VAT integration (waiting on GRA).
- The signed Windows installer (owner arranging the certificate; the signing step is added when it
  arrives).
