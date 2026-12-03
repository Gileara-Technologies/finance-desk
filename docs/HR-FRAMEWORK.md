# Centra HR — the framework

How Centra's HR module is built: what it learns from established HR systems, what it does
differently for the AFH group, its data model, roles, workflows and screens, and the order to
build it. It turns the HR section of [V1-PLAN.md](V1-PLAN.md) into something to build from, and
follows the group's own HR design (the AFH Group HRIS workbooks: organisational structure registry,
reporting relationships, HR authority matrix, the registers, and the restricted HR and compensation
vault).

---

## 1. Measured against established HR systems

Compared with the systems organisations usually choose from: enterprise suites (**Workday HCM**,
**SAP SuccessFactors**), mid-market HR platforms (**BambooHR**, **HiBob**, **Personio**), and
broad business suites with an HR app (**Zoho People**, **Odoo HR**, **Sage HR**).

### What every serious HR system has, and what Centra does with it

| Capability | How established systems do it | Centra 1.0 |
|---|---|---|
| **Employee record** | One record per person: personal, job, pay, documents; changes kept with effective dates (Workday's "effective dating" is the reference) | ✅ Employee record, and every job, pay or placement change saved as a dated change, never overwritten (section 4) |
| **Org structure** | Org chart from managers; enterprise suites add positions, cost centres, matrix lines | ✅ Org units, positions, offices with holders, two reporting lines (operational and functional), independent offices. Stronger than mid-market tools, which usually keep one manager line |
| **Self-service** | Employees update details, request leave, see payslips; managers approve on a phone | ✅ Employee and manager self-service, inside the same Centra they already use for requests |
| **Approval workflows** | Configurable approval chains (Workday business processes, Personio and HiBob workflows) | ✅ The authority matrix as approval chains: initiate, review, recommend, approve, record-keeper; conditions; dual approval (section 6) |
| **Leave and absence** | Policies per group, accrual, carry-over, calendar, public holidays | ✅ Leave types, policies per company and category, accrual and carry-over as a ledger, calendar, Ghana public holidays |
| **Attendance** | Clock-in, timesheets, device imports (varies widely) | ✅ Daily sign-in and device import; timesheets per project later |
| **Onboarding and offboarding** | Checklists with owners and due dates; pre-boarding portal | ✅ The 8-step onboarding and 7-step exit checklists from the HRIS, with owners, evidence and statuses |
| **Documents** | Personnel file, e-signature, expiry tracking | ✅ Personnel file with four access tiers, expiry and verification; Centra's signature pad for signing |
| **Recruitment (ATS)** | Vacancies, careers page, candidate pipeline, interview scorecards, offers | ✅ Vacancies through the matrix, candidates, interview stages, assessments, offers within salary bands; a public careers page later |
| **Performance** | Goals or OKRs, review cycles, 360 feedback, calibration | ✅ Review cycles, goals, probation reviews at 30, 60 and 90 days, benchmark ratings, calibration by the Business Performance Officer; 360 feedback later |
| **Learning** | Course catalogues, mandatory training tracking | ◐ Training needs and completions recorded on reviews; a course catalogue later |
| **Compensation** | Salary bands, merit cycles, change approvals | ✅ Bands and grades, pay change requests with dual approval |
| **Payroll** | Often a partner or separate product (BambooHR, HiBob, Personio integrate rather than run payroll in many countries) | ✅ **Built in, for Ghana**: PAYE bands, SSNIT Tier 1 and 2, payslips, and the books posted by Finance. Most systems leave this to a local partner |
| **Assets** | Equipment assignment (BambooHR, Odoo) | ✅ Assets held per person, cleared at exit, linked to Finance's fixed asset register |
| **Reports and analytics** | Headcount, turnover, absence, diversity; dashboards | ✅ HR dashboard and governance alerts from the HRIS design; headcount, turnover, absence, leave liability, cost by department |
| **Security and privacy** | Field-level permissions, audit logs, data protection | ✅ Restricted vault, access tiers, every read logged, quarterly access audit (Ghana Data Protection Act, 2012) |
| **Mobile** | App or responsive web | ✅ Centra's web app on phones, with lock-screen notices |

### Where Centra goes further, because it is one system for the group

1. **Finance and HR are the same system.** Payroll posts to the books, departments are cost
   centres, assets are fixed assets, leave liability shows in the accounts, staff advances and
   expenses are cleared at exit. Elsewhere these are integrations, if at all.
2. **Built on the organogram.** Holding company, independent offices, group functions,
   subsidiaries and components, with operational and functional lines kept apart, as AFH's governance
   requires. Mid-market systems assume one company and one manager.
3. **The authority matrix is the engine.** Approvals follow the group's own matrix (who initiates,
   reviews, recommends, approves, keeps the record) rather than a generic manager-then-HR route.
4. **Ghana first.** SSNIT, PAYE, Tier 2, Ghana Card, National Service personnel, the Labour Act and
   Ghana's public holidays are built in, not bought as add-ons.

### Lessons taken from them

- **Effective dating** (Workday): store changes with the date they take effect, so the record on
  any past date can be shown, and future-dated changes (a promotion from next month) apply themselves.
- **Positions apart from people** (SuccessFactors, Workday): a position exists before it is filled,
  so vacancies, headcount and budgets are planned on positions.
- **Self-service first** (BambooHR, HiBob): employees keep their own details current; HR verifies.
- **Policies, not hard-coded rules** (Personio): leave and approval rules are settings HR can change.
- **Leave as a ledger** (most mature systems): balances are the sum of accruals, adjustments and
  leave taken, never a number someone overwrites.

---

## 2. Design principles

1. **Never overwrite.** Job, pay, placement, manager and status changes are dated entries; the
   current record is the latest one in effect.
2. **People, positions and offices are separate.** A person holds a position; some positions hold an
   office (Head of HR, Company MD). Approvals name offices.
3. **Least access.** Everyone sees their own record; managers see their reports; HR sees what its
   tier allows; restricted data is read only with a reason and is logged.
4. **One approvals engine** for HR, Finance and Procurement, configured from the authority matrix.
5. **Everything has an owner and a date.** Tasks, alerts and approvals show who must act and by when.
6. **Statutory by default.** Ghana's rules are the defaults; each company can be stricter or more
   generous (as with 90 days' maternity leave).

---

## 3. Roles and access

### HR roles (per company or component, as in V1-PLAN)

| Role | Sees | Does |
|---|---|---|
| **Employee** | Their own record, leave, payslips, documents, reviews, assets | Updates their details (verified by HR), requests leave, signs documents, completes self-reviews and onboarding tasks |
| **Manager** | Their direct and indirect reports (from reporting lines), not pay or restricted data | Approves leave and timesheets, writes reviews, starts requests (vacancy, probation confirmation, transfer) |
| **HR officer** | Employee records, contracts, leave, onboarding, documents up to "HR admin only" | Keeps records, runs checklists, verifies documents and self-service changes |
| **HR admin** | Everything except the restricted vault unless granted | Sets policies, leave types, checklists, approval chains, salary bands; grants HR roles |
| **Restricted vault access** | Restricted tier (pay, IDs, bank, disciplinary) | Granted to named people only (Head of HR, CISO, compliance, as the vault's classification says); every read logged |

### Access tiers on data (from the HRIS documents register)

1. **Standard employee access**: name, job, department, work contact, photo, manager.
2. **Manager and HR**: leave, attendance, reviews, onboarding tasks.
3. **HR admin only**: contracts, personal contact details, documents.
4. **Restricted vault (C-suite and legal)**: date of birth, home address, identification, bank,
   SSNIT and TIN, compensation and its changes, disciplinary and grievance files, confidential notes.

Each field and document carries its tier. The server enforces it; the screen only hides what the
server would refuse.

---

## 4. The data model

New tables, alongside Centra's existing companies (`entities`), people (`users`), roles
(`memberships`, which gain a module), payroll, assets and attachments.

### Organisation

| Table | Holds |
|---|---|
| `org_units` | ID (e.g. ORG-GLB-FNC-05), name, parent, Centra company it sits in, legal employing entity, classification (parent, independent office, group function, subsidiary, component, business unit), governance line, status |
| `departments` | The shared department list; each linked to its cost centre |
| `positions` | Title, org unit, department, grade, reports-to position, budgeted or not, headcount; filled or vacant |
| `offices` | Leadership offices (Head of HR, COO, Company MD per subsidiary, Component Manager per component…) |
| `office_holders` | Who holds an office, from and to (with stand-ins from today's stand-in feature) |

### People

| Table | Holds |
|---|---|
| `employees` | Staff ID (AFH-YY-NNNN), former IDs, link to the Centra user, names and preferred name, work email and phone, photo |
| `employee_ids` | The group-wide counter for staff IDs, so a number is never issued twice |
| `employment` (dated) | Effective date, employing entity, org unit, component, department, position, job title, category, status, work location, operational manager, functional supervisor, reporting type, board reporting officeholder, independent office flag, reason for the change |
| `contracts` | Type, reference, start, end, probation months and review date, renewal status and decision, approval, document, signatures |
| `restricted_records` | Date of birth, address, identification type and number (Ghana Card), bank and branch, account, SSNIT, TIN, emergency contacts, confidential notes, tier, last reviewed |
| `compensation` (dated) | Grade, basic, allowances, currency, pay frequency, effective date |
| `pay_changes` | Current and proposed, variance, type, reason, effective date, approval chain, payroll-applied flag |
| `salary_bands` | Grade, minimum, midpoint, maximum, per company |

### Time

| Table | Holds |
|---|---|
| `leave_types` | Name, default days, paid or not, needs a document, counts weekends or not |
| `leave_policies` | Per company and category: entitlement, accrual (yearly or monthly), carry-over limit and expiry |
| `leave_ledger` | Every accrual, adjustment, carry-over, expiry and leave taken, per person per type; the balance is the sum |
| `leave_requests` | Type, dates, days, handover note, covering colleague, document, approval chain, status |
| `holidays` | Ghana public holidays per year, and company days off |
| `attendance` | Day, in, out, source (sign-in, device import), lateness, absence |

### Lifecycle

| Table | Holds |
|---|---|
| `checklist_templates` | Onboarding and exit steps, each with the responsible office or department and days from start |
| `checklist_tasks` | Per person: step, owner, due, completed, status (not started, in progress, completed, blocked, waived), evidence |
| `asset_assignments` | Asset (from Finance's asset register, or an item), person, issued, condition, expected and actual return, clearance status |
| `documents` | Category, title, tier, expiry or review date, status, verified by; the file itself in Centra's file storage |

### Talent

| Table | Holds |
|---|---|
| `vacancies` | Position, hiring manager, budgeted or not, job description, approval chain, status |
| `candidates` | Person applying (kept apart from employees), source, CV |
| `applications` | Candidate and vacancy, stage, interview status, assessment result, selection decision, notes |
| `offers` | Pay within the band, start date, status, approval chain, signed letter |
| `review_cycles` | Mid-year, annual, probation (30, 60, 90 days) |
| `reviews` | Person, reviewer, period, rating, achievements, improvements, objectives, training needs, signatures |
| `goals` | Person, cycle, goal, weight, progress |

### Employee relations

| Table | Holds |
|---|---|
| `cases` | Disciplinary (warning, suspension), grievance, harassment, whistleblower; restricted tier; investigator; outcome; approval chain |

### The engine and the audit

| Table | Holds |
|---|---|
| `approval_chains` | Governance area, conditions, ordered steps (initiate, review, recommend, approve), each held by an office or a relationship (operational manager, functional supervisor), and the record-keeper |
| `approval_steps` | Per request: the step, who acted, decision, comment, signature, date |
| `restricted_reads` | Who read which restricted record, when, and why |
| `hr_alerts` | Governance alerts: domain, trigger, person, deadline, status, owner, escalation office, priority |

---

## 5. Workflows

Every workflow runs on the approvals engine; the chains below are the authority matrix's, loaded as
the starting settings.

| Workflow | Starts | Chain (from the matrix) | Ends with |
|---|---|---|---|
| **Vacancy** | Department head | HR (job description and grade) → Finance (budget) → Subsidiary MD if budgeted, Chairperson/CEO if not | A vacancy open for candidates |
| **Recruitment and offer** | Hiring manager | HR lead → Head of Legal and Head of Finance → Subsidiary MD → Chairperson/CEO for group roles | Offer letter signed; candidate becomes an employee with a staff ID |
| **Contract** | Head of HR | Head of Legal → Subsidiary MD → the employing entity's signatory and the Head of HR (two signatures) | Contract in force; expiry alerts set |
| **Onboarding** | Employee record created | Checklist owners | Centra account opened; 90-day review scheduled |
| **Probation** | Day 30, 60, 90 | Line manager → HR lead → Head of HR → Subsidiary MD or COO | Confirmed, extended (up to 3 months with an improvement plan) or ended |
| **Leave** | Employee | Line manager → HR operations (entitlement) → department head or subsidiary MD; independent offices to the Board Chairperson; unpaid over 14 days adds Head of HR and MD | Leave in the calendar and the ledger; payroll told if unpaid |
| **Details change** | Employee (self-service) | HR officer verifies | Record updated, with the old value kept |
| **Pay change** | Subsidiary MD or department head | Head of HR and Head of Finance → COO or remuneration committee → Chairperson/CEO; two approvals | New compensation from its effective date; payroll flag |
| **Promotion** | Department head or MD | Head of HR (grade review, needs "exceeded benchmark") → COO or functional head → CEO or MD | New position and pay, dated |
| **Transfer** | Releasing or receiving head | Head of HR and releasing MD → receiving MD → COO and CEO; 30 days' notice | New employment entry with the new entity or component; same staff ID |
| **Performance review** | Review cycle | Line manager → HR or department head → Business Performance Officer and functional head → MD or CEO for executives | Signed review; rating feeds promotions |
| **Disciplinary** | Line manager | HR lead and Head of Legal → Head of HR or disciplinary committee → MD (written) or COO (suspension) | Outcome on file, restricted |
| **Grievance** | Employee or HR | Head of HR and Head of Legal → grievance and ethics committee → CEO or audit committee | Resolution, restricted |
| **Exit** | Resignation or termination (termination through its own chain) | Exit checklist owners | Assets cleared, final pay, relieving letter, Centra account closed |
| **Payroll** | Payroll specialist, by the 20th | Head of HR → Head of Finance → MD for the entity → CEO for disbursement | Payslips, PAYE and SSNIT, books posted |

---

## 6. The approvals engine

The same engine serves HR, Finance (expenditure, purchase orders, payments) and Procurement.

- **A chain** is a list of steps for a governance area. Each step names who acts: an **office**
  (Head of HR), a **relationship** (the person's operational manager or functional supervisor), or
  a **role** (anyone with HR officer on that company).
- **Conditions** choose the chain or skip steps: the person's category or level (subsidiary staff,
  group, executive), budgeted or not, an amount, days (unpaid leave over 14), an independent office.
- **Step kinds:** initiate, review, recommend, approve, and **dual** (two named offices must both
  approve). Each signed with Centra's signature, with stand-ins honoured.
- **Record-keeper:** the office that owns the record afterwards, shown on it.
- **Changing a chain** is itself recorded, with who changed it and when.

---

## 7. Screens

### For everyone (self-service)
- **Me:** my record, job, manager, contract, documents, assets, payslips, leave balances.
- **Request leave** (in steps), **my leave** and the team calendar.
- **My tasks:** onboarding steps, documents to sign, reviews to complete.
- **My reviews and goals.**
- **Update my details** (sent to HR to verify).

### For managers
- **My team:** reports, who is away today, probation and reviews due.
- **Approvals** (the existing Tracker, now with HR items) on desktop and phone.

### For HR
- **HR dashboard:** the workforce figures and governance alerts from the HRIS dashboard, by entity.
- **People:** the employee directory and records, with tier-aware fields.
- **Org chart and structure:** org units, positions, offices and holders, both reporting lines.
- **Contracts**, **Leave** (requests, balances, policies, holidays), **Attendance**.
- **Onboarding and exit** boards, **Assets**, **Documents** (with compliance and expiries).
- **Recruitment** (vacancies, pipeline, offers), **Performance** (cycles, reviews, calibration).
- **Pay** (bands, pay changes), **Payroll** (the existing page, now fed from HR).
- **Cases** (restricted), **Access audit** (restricted).
- **HR settings:** leave types and policies, checklists, approval chains, salary bands, ID format.

---

## 8. Reports

Headcount by entity, department and category; joiners and leavers; turnover; absence and leave
taken; leave liability (days owed and their cost, posted to the books); contracts expiring;
probation outcomes; recruitment time to hire and acceptance rate; review completion and rating
spread; documents compliance; payroll cost by department and cost centre; the quarterly
restricted-access audit.

---

## 9. Connections with Finance and Procurement

| HR | Connects to |
|---|---|
| Departments | Cost centres and budgets (one list) |
| Positions and vacancies | Headcount budget (unbudgeted roles need the CEO) |
| Compensation and payroll | Payroll posting, PAYE and SSNIT returns, bank payment batches |
| Leave balances | Leave liability in the books at year end |
| Assets held | Fixed asset register; equipment bought through Procurement is assigned in HR |
| Exit | Staff advances, petty cash and expenses cleared by Finance before final pay |
| Offices and reporting lines | Approvers for expenditure, requisitions and payments |

---

## 10. Build order

**0.16 (shared core):**

1. Per-module roles (Finance as today; HR roles granted).
2. Org units, departments, positions, offices and holders, reporting lines; the org chart.
3. The approvals engine, with today's expenditure route moved onto it; the authority matrix loaded.
4. Restricted records and read logging.

**0.17 (HR), in this order:**

1. Employees and dated employment; staff IDs; self-service details. (No import: the HRIS workbooks
   hold the design only, no staff data, so HR adds people in Centra.)
2. Contracts and expiry alerts; documents with tiers.
3. Leave: types, policies, ledger, requests, calendar, holidays.
4. Onboarding and exit checklists; assets.
5. Compensation, salary bands, pay changes; payroll worked out from HR.
6. Recruitment; performance and probation reviews.
7. Cases; attendance; the HR dashboard, alerts and reports.

Each step is usable on its own, so HR can start using records and leave before recruitment and
reviews arrive.
