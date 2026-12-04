# Centra Procurement 0.18: Gileara's procurement governance, and the system that runs it

Drafted 4 December 2026. Gileara has had no written procurement governance. This document proposes
one (Part 1) and describes how Centra runs it (Parts 2 and 3). The owner settled the ten choices in
Part 4 on 4 December 2026, so Part 1 is **the adopted policy**. Every amount, office and rule marked ▲
can still be changed on Centra's Procurement policy page (or, for chains, the Organisation page)
without a new release.

Two categories of purchase: **goods** (equipment, supplies, devices, furniture, stock) and
**services** (consultancy, software and subscriptions, maintenance, cleaning, security, transport,
events, audit and legal). Works (building and civil works), when they happen, follow the goods rules
with the works withholding rate.

Five methods: **Request for Quotation (RFQ)**, **Request for Tender (RFT) / Invitation to Tender
(ITT)**, **Request for Proposal (RFP)**, **Direct procurement / single sourcing**, and **Framework
agreements**, with call-offs under them.

---

## Part 1. The Gileara Procurement Policy (proposed)

### 1.1 What it is for, and who it binds

- Gileara Technologies and its subsidiaries are private companies. The Public Procurement Act, 2003
  (Act 663), as amended by Act 914 (2016), applies to public entities and does not bind them. This
  policy borrows its tested practice: competition by default, methods chosen by value, written
  justification for exceptions, evaluation committees, and records kept. It is the group's own rule,
  not a legal requirement.
- The policy binds every company in the group, every employee, and anyone spending the group's
  money. A company may be stricter, never looser.
- Principles: value for money (whole-life cost, not lowest price), fairness and transparency to
  suppliers, accountability (every decision recorded with who and why), segregation of duties, and
  compliance with Ghana's tax law.

### 1.2 Roles in procurement

The roles come from Centra's one role model (Staff, Manager, Admin, plus the Procurement and Finance
teams) and the group's offices on the Organisation page.

| Role | Who | Does |
|---|---|---|
| Requester | Any staff | States the need: what, why, when, roughly how much, which cost centre |
| Line manager | The requester's operational manager | Confirms the need is real and in budget |
| Procurement team | People with the Procurement team tick | Runs sourcing: chooses the method, invites suppliers, records bids, raises orders, vets suppliers, keeps the policy |
| Head of Procurement | Office `head_procurement` | Reviews every award; owns the supplier list and the policy |
| Evaluation panel | Named for each RFQ over the panel threshold, every RFT and RFP | Scores bids after declaring any conflict of interest |
| Head of Finance / Finance team | Office `head_finance`, Finance team tick | Confirms budget on large requisitions; matches invoice to order and receipt; pays |
| Company MD | Office `company_md` | Approves awards in its band for its company |
| Chairperson / CEO | Office `ceo` | Approves large awards and large direct purchases |
| Board of Directors | Recorded by the Board Chair (`board_chair`) | Approves the largest awards (the holding company has no MD; Board, then Executive) |
| Receiver | The requester, or stores | Confirms goods arrived or the service was delivered |

### 1.3 Segregation of duties (enforced by Centra)

1. The requester does not approve their own requisition.
2. The person who ran the sourcing does not approve the award.
3. Nobody on the approval chain for an award scores the bids for it.
4. An evaluator with a declared conflict of interest does not score.
5. The buyer who raised the order does not confirm receipt; the requester or stores do.
6. Procurement does not pay. Finance pays, through the existing expenditure route and payment batches.
7. Whoever enters or changes a supplier's bank details does not confirm them; a second person
   confirms them by calling the supplier on a number from an independent source.

### 1.4 Choosing the method (value bands ▲)

The value is the **estimated total for the whole need, VAT included**, in Ghana cedis. Splitting
one need into smaller purchases to fall under a band is a breach of this policy. Centra flags
repeat requisitions to the same supplier for the same thing within 30 days ▲.

| Band | Estimated value (GHS) ▲ | Default method | Minimum quotes or bids ▲ | Panel |
|---|---|---|---|---|
| Micro | up to 2,000 | Petty cash or a single quote (Finance's petty cash, outside Procurement) | 1 | No |
| Small | 2,000 – 20,000 | RFQ | 3 written quotes | No; the buyer compares them |
| Medium | 20,000 – 200,000 | RFQ, with a closing date | 3 written quotes | Yes, at least 2 people, not the requester alone |
| Large | over 200,000 | RFT / ITT (open, or invited to at least 5 suppliers ▲) | 3 bids | Yes, at least 3 people, with a bid-opening record |

**RFP instead of RFQ or RFT** for services where the quality of the approach matters more than
price: consultancy, software build, audit, legal, design, training delivery. It is open from the
Small band upward. Proposals are scored on quality and cost (QCBS): quality 70 / cost 30 ▲, with a
technical pass mark of 70 out of 100 ▲. Proposals under the pass mark are not price-compared.

**Fewer quotes than the minimum** are acceptable only when the market truly has fewer suppliers and
the buyer records who was approached and why it fell short. The award then follows the direct
procurement chain.

**Framework call-off.** Where a valid framework agreement covers the need, the requester or buyer
calls off from it with no new competition, up to the framework's per-order limit ▲ and while its
total ceiling lasts.

### 1.5 Direct procurement / single sourcing

Allowed only on one of these grounds, stated and evidenced on the requisition:

1. **Sole source**: only one supplier can provide it (proprietary, patent, exclusive dealer).
2. **Compatibility or continuation**: additional parts or services from the original supplier where
   a change would cause incompatibility or disproportionate cost.
3. **Emergency**: a genuine, unforeseeable urgency where any delay causes loss or danger. It may be
   ordered first and approved after, within 5 working days ▲: the Company MD ratifies it, and over
   GHS 200,000 the full award chain applies (both through the direct-award chain in 1.7). Poor
   planning is not an emergency.
4. **Specialist or confidential**: a named expert or work that cannot be put to the market for
   security or confidentiality reasons.
5. **Failed competition**: an RFQ or RFT that drew no responsive bids.

Direct purchases follow a stricter chain than competed ones (1.7), and the Procurement report lists
every one, its ground and its value each quarter.

### 1.6 Framework agreements

- Set up through competition (an RFQ or RFT whose award says "framework"), with one or more suppliers.
- Term up to 2 years ▲, extendable once by 1 year if performance is satisfactory.
- Fixed rates or a price schedule, a per-order limit, and a total ceiling.
- Centra warns 60 days ▲ before expiry and when 80% ▲ of the ceiling is used.
- Typical uses: stationery, IT consumables, fuel, travel, printing, cleaning, security, recurring
  consultancy.

### 1.7 Approval authority (who approves an award) ▲

Awards are approved on Centra's approvals engine; the chains are editable on the Organisation page.

| Award value (GHS) ▲ | Competed (RFQ, RFT, RFP, call-off) | Direct / single source |
|---|---|---|
| up to 20,000 | Head of Procurement | Head of Procurement, then Company MD |
| 20,000 – 200,000 | Head of Procurement, then Company MD | Head of Procurement, Head of Finance, then Company MD |
| 200,000 – 1,000,000 | Head of Procurement, Head of Finance, then Chairperson / CEO | Head of Procurement, Head of Finance, then Chairperson / CEO |
| over 1,000,000 | As above, then the holding company's Board of Directors | As above, then the holding company's Board of Directors |

Requisitions: up to 50,000 ▲, the line manager approves. Over 50,000, the line manager, then Finance
confirms the budget, then the Company MD. A requisition over its cost centre's budget needs the
Company MD whatever its value (the existing expenditure rule, decided 1 December 2026).

Where an office is vacant, the Procurement team stands in and the chain shows it.

### 1.8 Conflicts of interest and ethics

- Everyone who evaluates or approves a sourcing event declares, in Centra, whether they or a close
  relation has an interest in any bidder (ownership, employment, directorship, gift or hospitality,
  family). A "yes" removes them from scoring that event. The declaration is kept with the event.
- Suppliers declare related parties when they are vetted: any director, owner or employee related to
  a Gileara employee. The Companies Act, 2019 (Act 992) separately requires directors to disclose
  interests in company transactions.
- Gifts: staff may not accept gifts or hospitality from bidders during a sourcing event. Outside
  one, anything over GHS 500 ▲ is declared to the Head of Procurement.
- Bids are confidential until award. Evaluators see prices only after technical scoring on an RFP.

### 1.9 Suppliers: vetting, the approved list, and performance

A supplier must be **approved** before an order is placed with it. It may bid while prospective.

Vetting checks, each recorded with the document and, where it has one, its expiry date:

| Check | Required for | Notes |
|---|---|---|
| Business registration (Office of the Registrar of Companies) | Every company and business name | Certificate of incorporation or business name registration |
| TIN or Ghana Card PIN | Every supplier | The Ghana Card PIN serves as the TIN for individuals |
| GRA Tax Clearance Certificate | Orders over GHS 20,000 ▲ | Issued electronically by GRA; has an expiry date |
| SSNIT clearance | Suppliers with employees, orders over GHS 20,000 ▲ | Has an expiry date |
| VAT registration | When the supplier charges VAT | Needed for the VAT on its invoice to be claimed |
| Bank confirmation | Every supplier paid by bank or MoMo | A bank letter or a cancelled cheque, confirmed by a second person (1.3, rule 7) |
| Sector licence | Where the trade needs one | For example, security, transport or pharmaceuticals |
| Related-party declaration | Every supplier | (1.8) |

Supplier statuses: **Prospective → Approved → Suspended or Debarred**. Centra warns 30 days ▲ before
a tax or SSNIT clearance expires. An award to a supplier whose clearance has expired is blocked
until it is renewed.

After each order is received, the receiver rates the supplier on quality, timeliness and service
(1 to 5). The supplier's average is shown when it bids again. Debarment is decided by the Head of
Procurement and the Head of Legal, with the reason recorded.

### 1.10 Receiving, matching and paying

- Goods: the receiver records what arrived against each order line, with the date. Partial
  deliveries are allowed. Rejected items are recorded with the reason.
- Services: the requester confirms the service was delivered (a completion certificate) for the
  period or milestone.
- **Three-way match:** before Finance pays, the supplier's invoice must agree with the order and
  the receipt. Tolerance: 2% or GHS 500 ▲, whichever is lower. Beyond it, the buyer resolves it with
  the supplier or raises an order change approved like the original.
- Payment uses the existing expenditure request raised from the order, then Finance's payment
  batches. Withholding tax is deducted at payment by the rate on the supplier record: currently
  3% for goods, 5% for works and 7.5% for services for resident suppliers, as Centra Finance already
  holds them. Finance confirms the current rates with GRA each budget year. The VAT Act, 2025
  (Act 1151) changed VAT from 1 January 2026 (the COVID-19 levy went; VAT, NHIL and GETFund make a 20%
  effective rate). The supplier's VAT invoice must show its TIN for the VAT to be claimed.

### 1.11 Records, review and audit

- Every requisition, invitation, bid, declaration, score, approval, order, receipt and rating is kept
  in Centra for at least 6 years ▲, the period Ghana's tax law expects business records to be kept.
- The Internal Auditor (an independent office) sees every procurement record read-only.
- A quarterly report covers spend by method, direct purchases and their grounds, savings against
  estimates, supplier performance, and expiring frameworks and clearances.
- The policy is reviewed every year by the Head of Procurement and approved by the CEO.
- Supplier data is personal data in part (sole traders, contacts). It is kept under the Data
  Protection Act, 2012 (Act 843): only what procurement needs, seen only by those who need it.

---

## Part 2. How Centra runs it

### 2.1 The flow

```
Requisition ──approve (chain by value)──▶ Sourcing event ──bids──▶ Evaluation ──▶ Award ──approve (chain by value and method)──▶ Purchase order
  (Staff)          line manager, MD          RFQ / RFT / RFP        panel with      Procurement     Head of Procurement … Board       (existing PO,
                                             direct / call-off       declarations    recommends                                        now linked)
                                                                                                                                        │
                    Finance pays ◀── payment request from the PO ◀── three-way match ◀── received / completed (requester or stores) ◀┘
```

### 2.2 Records

| Record | Holds |
|---|---|
| Procurement policy (per legal company, falling back to the group) | Bands, quote minimums, panel sizes, QCBS weights, tolerances, vetting thresholds, reminder periods |
| Requisition `PR-<PREFIX>-YYYY-NNN` | Category (goods or services), title, why it is needed, lines with estimated prices, cost centre or project, needed by, the suggested method, the direct-procurement ground and evidence if any, status, its approval |
| Sourcing event `RFQ/RFT/RFP/DP/CO-<PREFIX>-YYYY-NNN` | Method, category, scope or specification, criteria and weights, closing date, suppliers invited, panel, declarations, bids, scores, recommendation, award, its approval |
| Bid | Supplier, amount, received date, documents, responsive or not, technical score per evaluator, the price score, the total |
| Declaration | Event, person, conflict yes or no, detail, when |
| Supplier vetting | Status, categories, each check with document and expiry, who confirmed the bank details, related parties, rating |
| Framework agreement `FA-<PREFIX>-YYYY-NNN` | Supplier, category, term, per-order limit, ceiling, rates, what has been called off |
| Purchase order (existing) | Now linked to the requisition, event and framework it came from; receipt per line; rating |

### 2.3 Who sees and does what

| | Staff | Manager | Procurement team | Finance team | Admin |
|---|---|---|---|---|---|
| Raise a requisition | ✓ | ✓ | ✓ | ✓ | ✓ |
| See own requisitions | ✓ | ✓ | ✓ | ✓ | ✓ |
| See the team's requisitions, approve on the chain | | ✓ | | | ✓ |
| Run sourcing, record bids, raise orders | | | ✓ | | ✓ |
| Score bids (when named on the panel) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Vet and approve suppliers | | | ✓ | | ✓ |
| Confirm bank details (second person) | | | ✓ | ✓ | ✓ |
| Frameworks | read | read | ✓ | read | ✓ |
| Procurement policy | read | read | ✓ | read | ✓ |
| Pay (existing expenditure route) | | | | ✓ | ✓ |

### 2.4 Approvals

The approvals engine gains three areas, each with chains by value (1.7):

- `requisition`: chains by amount and over budget.
- `award`: chains by amount, competed.
- `award_direct`: chains by amount, for direct procurement and fallbacks.

Procurement requests run on their own runner (`proc_flows`), in the same shape as HR's: the chain
is copied onto the request when it starts, nobody decides their own request, and the Procurement
team stands in for a vacant office.

### 2.5 Technology

The same build as Centra HR (docs/UPGRADE-PLAN.md, Phase 2): routes on Hono under `/api/procurement`,
requests checked against `@finance-desk/contracts`, typed queries with Drizzle, screens in the React
app under `/next/procurement`. The old `procurement.html` placeholder is replaced; `/procurement`
opens the new home. Purchase orders and suppliers stay in their tables, so Finance's pages keep
working.

---

## Part 3. Build order

| Step | What | Done when |
|---|---|---|
| 1 | Policy, supplier vetting, requisitions with approval, sourcing events for all five methods (bids, declarations, scoring, award with approval), orders raised from awards, frameworks and call-offs, the Procurement inbox and home | **This release (built 4 December 2026)** |
| 2 | Receipt per order line, service completion certificates, supplier ratings, the three-way match on the payment request | Finance pays only matched invoices within tolerance |
| 3 | Reminders (clearances, frameworks, overdue deliveries), splitting detection, the quarterly report, exports | The quarterly report is produced from Centra |
| 4 | Supplier portal: suppliers receive invitations by email link and submit quotes and documents themselves | Bids arrive without being re-typed |
| 5 | Move the old Purchase orders and Suppliers pages to React, and retire them | The old pages redirect |

Existing data: suppliers already in the register start as **Approved (carried over)**, with their
checks marked "not yet recorded", so nothing in use stops. Existing purchase orders keep working;
they simply have no requisition or event behind them.

---

## Part 4. Decisions for the owner (settled 4 December 2026)

The owner took the proposed default on all ten. They are what Centra ships with.

| # | Decision | Settled |
|---|---|---|
| 1 | Value bands (1.4) | Micro up to GHS 2,000; small up to 20,000; medium up to 200,000; large above. |
| 2 | Award authority (1.7) and requisitions | The four award bands as in 1.7, stricter for direct awards. Requisitions over GHS 50,000 go to Finance and the Company MD as well as the line manager. |
| 3 | Board approval | The holding company's Board of Directors approves any award over GHS 1,000,000, in any company. The Board Chair records the decision. |
| 4 | RFP scoring | Quality 70 / cost 30, technical pass mark 70. |
| 5 | Supplier clearances | GRA Tax Clearance and SSNIT clearance required for awards from GHS 20,000. |
| 6 | Who receives | The requester confirms receipt. A stores role can be added later. |
| 7 | Match tolerance | 2% or GHS 500, whichever is lower. |
| 8 | Emergency purchases | Regularised within 5 working days. The Company MD ratifies; over GHS 200,000 the full award chain applies. |
| 9 | Gifts and hospitality | Declare everything; refuse anything over GHS 500. |
| 10 | Record keeping | 6 years. Finance to confirm the GRA retention period with the accountant. |

Sources consulted for the Ghana context (checked 4 December 2026; secondary sources disagree in
places, so Finance confirms rates with GRA): GRA's VAT page (gra.gov.gh) on the VAT Act, 2025 (Act
1151); GRA's electronic tax clearance certificate service; Public Procurement Authority materials on
Act 663 and its thresholds (ppa.gov.gh); published withholding tax tables for 2026.
