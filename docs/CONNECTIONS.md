# Centra — how the modules connect

Centra houses the AFH group's operations: **Centra Finance**, **Centra HR** and **Centra
Procurement** today, and further modules as the group grows. Each module is its own system with its
own home page, menu and look. You enter them from **Centra**, the central dashboard. Underneath they
are one system: data entered once moves to wherever it is needed.

This document is the map every release builds against: the shared records, who owns what, and the
hand-offs where the modules meet.

---

## 1. The shape

```
                        ┌───────────────────────────────┐
     sign in once  ───► │  Centra  (the central hub)    │  notices · search · profile
                        │  tiles: Finance · HR · Proc.  │  people & access · organisation
                        └───────┬──────────┬──────────┬─┘
                                │          │          │
                      ┌─────────▼──┐ ┌─────▼─────┐ ┌──▼──────────────┐
                      │  Finance   │ │    HR     │ │  Procurement    │   each: own home, menu,
                      │            │ │           │ │                 │   colour and address
                      └─────┬──────┘ └─────┬─────┘ └──────┬──────────┘
                            │   hand-offs  │   hand-offs  │
                      ┌─────▼──────────────▼──────────────▼──────────┐
                      │  The shared core (one database)              │
                      │  people · organisation · cost centres ·      │
                      │  suppliers · assets · approvals · files ·    │
                      │  comments · activity · notices               │
                      └──────────────────────────────────────────────┘
```

- **Addresses:** `centra.gileara.org` is the hub; `/finance`, `/hr` and `/procurement` open each
  module and can be bookmarked.
- **Access:** a person sees the tiles for the modules they hold a role in, on the companies where
  they hold it. A company can switch a module off.
- **New modules** plug in the same way: a tile, a home page, a menu, a role ladder, and their
  hand-offs listed here.

---

## 2. Three rules

1. **Kept once.** Each piece of information lives in one place. A person's name, a cost centre,
   a supplier's bank details: every module reads the same record, nobody keeps a copy.
2. **Owned by one module.** Others read it; only the owner changes it. HR owns salaries; Finance
   owns the books; Procurement owns purchase orders. There is never a question of which copy is right.
3. **Crossing over is a hand-off.** When work moves from one module to another, the sender creates
   a hand-off in the receiver's inbox. Both sides see it, its state (sent, accepted, returned, done)
   and a link to the record on the other side. Modules never reach into each other's records directly,
   so each can grow without breaking the others.

---

## 3. The shared core

| Record | Owner | Read by | Notes |
|---|---|---|---|
| **People** | Hub (People and access); HR owns the employment details | All | One person, one record: employee in HR, payee and approver in Finance, requester and buyer in Procurement |
| **Organisation**: companies, components, org units, departments, offices and holders, reporting lines | Hub (Organisation page), kept by HR officers and admins | All | Decides who approves anything in any module |
| **Approval chains** | Hub | All | One engine; each module's areas (expenditure, leave, requisitions…) are chains in it |
| **Cost centres and budgets** | Finance | HR, Procurement | Headcount costs, requisitions and expenditure charge the same budgets |
| **Suppliers** | Procurement (vetting, contracts); Finance (bank, tax and withholding details) | All | One register; Procurement can block a supplier from being paid |
| **Assets** | Finance (register, depreciation) | HR (who holds it), Procurement (where it came from) | Created when goods are received |
| **Restricted records** | Hub (vault) | HR, Finance payroll | Bank, SSNIT, TIN: read by payroll, logged |
| **Files, comments, activity, notices** | Hub | All | Same everywhere; the activity trail follows a record across modules |

---

## 4. The hand-offs

### HR → Finance

| Hand-off | What moves | Finance does |
|---|---|---|
| **Payroll run** | HR closes the month by the 20th: pay from each person's compensation, allowances, unpaid leave and absence, new joiners and leavers | Checks and approves it; Centra posts the journal, makes the bank payment batch, the payslips, the PAYE return (15th) and the SSNIT schedules (14th) |
| **Pay change** | An approved salary change, from its effective date | Picks it up in the next payroll; nothing is re-typed |
| **Leave owed** | Days of leave earned and not taken, with their cost | Posts the leave liability at year end |
| **Exit clearance** | A leaver's last day | Settles their staff advances, petty cash and expenses before the final pay; HR sees "cleared" |
| **Staff advance and loan** | An approved salary advance | Pays it and deducts it through payroll |

### Procurement → Finance

| Hand-off | What moves | Finance does |
|---|---|---|
| **Commitment** | An approved purchase order | The budget shows it as committed straight away, before anything is spent |
| **Supplier invoice** | The supplier's invoice, matched to the order and the goods received (three-way match) | Pays it in a payment batch; withholding and the books follow |
| **Goods received (assets)** | Items worth recording as assets | Adds them to the asset register and starts depreciation |
| **New supplier** | A vetted supplier | Confirms the bank and tax details before the first payment |

### Finance → HR and Procurement

| Hand-off | What moves |
|---|---|
| **Budget check** | A vacancy, requisition or order over its cost centre's budget is flagged and goes to the approver the chain names |
| **Payment made** | The supplier sees paid on the order; the employee sees paid on the payslip or expense |

### HR → Procurement

| Hand-off | What moves | Procurement does |
|---|---|---|
| **New joiner's kit** | An accepted offer and a start date | Raises the requisitions for the laptop, phone and access card set out for the role |
| **Department head changes** | A new office holder | Requisitions and orders waiting on the old holder move to the new one |

### Procurement → HR

| Hand-off | What moves |
|---|---|
| **Asset issued** | Goods received for a person go onto their record in HR (and come back at exit) |

### Everything → the hub

- **Waiting for you:** every module's approvals and hand-offs, in one list, with a count on each tile.
- **Search** finds people, invoices, requests, orders and staff records across the modules you can see.

---

## 5. What exists today and what comes when

| Connection | Status |
|---|---|
| People, organisation, offices, reporting lines, approval chains, restricted vault | Built (0.16) |
| Expenditure goes to the line manager from the reporting lines; oversight to the office in the chain | Built (0.16) |
| Cost centres and budgets shared | Built (Finance); HR and Procurement read them from 0.17 and 0.18 |
| Payroll imported into Finance from a CSV | Built (0.15); replaced by the HR payroll hand-off in 0.17 |
| Hub with module tiles and a combined "waiting for you" | 0.16 |
| Hand-off inbox (sent, accepted, returned, done) | 0.17, built with its first user: the payroll run |
| HR → Finance: payroll run, pay changes, exit clearance, leave owed | 0.17 |
| Procurement → Finance: commitments, three-way match, assets, suppliers | 0.18 |
| HR ↔ Procurement: joiner's kit, assets issued | 0.18 |

---

## 6. Brand

| Module | Logo | Colour |
|---|---|---|
| Centra (the hub) | `brand/centra-*` | Teal and gold, `#2198b0` |
| Centra Finance | `brand/finance-*` | Green and gold, `#1f9d68` |
| Centra HR | `brand/hr-*` | Coral and amber, `#d9693e` |
| Centra Procurement | `brand/procurement-*` | Violet and sky, `#6d5ce8` |

Every logo keeps the navy outer ring of the Centra mark; the middle ring takes the module's colour.
Each comes as a stacked logo, a wide logo for headers, a mark on its own, and white versions for
dark backgrounds (in `apps/desktop/ui/brand/`, with PNG copies in `docs/brand/`).
