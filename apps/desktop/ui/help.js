"use strict";

// Help: how to use Centra, by role. Each guide names the page it is about; a guide shows when the
// person's role includes that page, so everyone reads only what applies to them.
const DOCS = [
  {
    id: "start", page: null, title: "Getting started",
    who: "Everyone",
    body: [
      ["p", "Centra is where the group raises, approves and records money: invoices to clients, spending requests, payments, and the books behind them."],
      ["steps", [
        "Sign in with your approved email: Centra sends a 6-digit code. Each sign-in lasts 12 hours.",
        "The first time, set up your profile: name, job title, a photo and how you want notices. Approvers also save a signature.",
        "Top left, Working in shows the company or component you are working in. Choose another from the list; documents and numbers follow it.",
        "The menu shows only the pages for your role here. Switch company and it changes to match.",
        "The bell shows what needs you. Notices also come by email unless you chose otherwise in your profile.",
      ]],
    ],
  },
  {
    id: "home", page: "home", title: "Home",
    who: "Everyone",
    body: [["p", "Your day at a glance: the numbers for your role, what is waiting on you, and what changed recently. The buttons at the top start the work you do most."]],
  },
  {
    id: "request", page: "request", title: "Asking finance for an invoice (invoice tickets)",
    who: "Staff, approvers and finance",
    body: [
      ["p", "When a client should be invoiced, you raise a ticket. Finance drafts the invoice from it, checks it, issues it, and the ticket follows it to the end."],
      ["steps", [
        "Invoice tickets → New invoice ticket.",
        "Client: the client's name (pick a saved one if it appears) and their email.",
        "The work: what was agreed or delivered, the cost centre, and amounts if you know them.",
        "Documents: attach the terms of reference, the proposal, the contract or a delivery note. Drop files on the box, or take a photo on a phone.",
        "Review, then Send to finance. You can save it as a draft instead and send it later.",
      ]],
      ["p", "The ticket moves through: Submitted → Accepted → Invoice drafted → Issued and sent → Paid (or part paid) → Work delivered → Closed. If finance sends it back, you see why at the top: add what they asked and send it again."],
      ["p", "When the work is handed over, open the ticket and press Mark the work delivered."],
      ["finance", "Finance: Accept a ticket, then Draft the invoice. The draft opens on the Invoices page with the client and lines filled in: check it, change anything, and Issue it. The ticket links to the invoice and shows payment as it comes in. Close the ticket when it is paid and delivered."],
    ],
  },
  {
    id: "invoices", page: "invoices", title: "Invoices",
    who: "Finance team (managers can read them)",
    body: [
      ["steps", [
        "New invoice opens a few short steps: client, work, dates, review. Then the draft opens on the page.",
        "Change anything on the page; drafts save by themselves.",
        "Issue invoice gives it its number. Issued invoices never change; correct one with a credit note.",
        "Email to client sends the PDF. Copy in up to five people, and keep Pay online ticked so the client can pay by mobile money, card or bank.",
        "Record a payment when money arrives another way. Online payments are recorded by themselves.",
      ]],
      ["p", "The ? beside NHIL, GETFund, VAT and withholding explains each one."],
    ],
  },
  {
    id: "quotes", page: "quotes", title: "Quotes",
    who: "Finance",
    body: [["p", "Draft a quote, send it (it takes its number then), mark it accepted or declined, and make the invoice from it with one press. The quote and the invoice stay linked."]],
  },
  {
    id: "expenditure", page: "expenditure", title: "Asking to spend money (expenditure requests)",
    who: "Staff, approvers and finance",
    body: [
      ["steps", [
        "Expenditure → New request. Pick a template if you saved one for repeat spending (rent, internet, fuel).",
        "Type: allowance, advance, reimbursement, operational expense, or other.",
        "You: your name and position, your department, and your line manager, chosen from the people in Centra.",
        "Payee: a supplier from the register if they are in it (this brings in their TIN, bank details and withholding tax rate), or a one-off payee; and when the money is needed.",
        "Lines: one per cost, up to 40, and the cost centre it is charged to.",
        "Purpose: why it is needed, and whether the receipts or quotes are attached. Add them under Files.",
        "Review, then submit it from the form.",
      ]],
      ["p", "Who approves, in order:"],
      ["steps", [
        "Your line manager approves it, or sends it back. They decide whether it needs operational oversight.",
        "If it does, or if it would take the cost centre over its budget, the Company MD approves it.",
        "Finance verifies the evidence and the amount.",
        "Finance authorises it (named people sign off first for large amounts).",
        "Finance pays it and records the payment; then it is matched to the bank statement.",
      ]],
      ["p", "Every approval is signed. Sign once under Your profile and Centra uses it each time."],
    ],
  },
  {
    id: "tracker", page: "tracker", title: "The Tracker and approving",
    who: "Staff, approvers and finance",
    body: [
      ["p", "Every request you can see, where it is, and how long it has waited. Needs my action lists what is yours to do."],
      ["p", "Approvers: tick several requests waiting for your step, add one comment, sign once, and they are all approved. You can also approve from a notice under the bell, on a phone."],
    ],
  },
  {
    id: "orders", page: "orders", title: "Purchase orders",
    who: "Staff, approvers and finance",
    body: [["p", "Draft what is to be bought from a supplier. Someone other than you approves it, and it takes its PO number then. Mark it received, then raise the payment request from it: the request is filled in and stays linked to the order."]],
  },
  {
    id: "budget", page: "budget", title: "Budget and cost centres",
    who: "Managers and the Finance team",
    body: [
      ["p", "Cost centres follow the organogram: Company → department (Finance, HR, Legal and administration, Procurement, IT) or service component (Marketing, Technologies, Product Engineering) → optional project. Codes look like GIL-MKT, and a project like GIL-MKT-P001."],
      ["finance", "Finance: press Set up the standard cost centres once per company, then give each a budget. Requests over a cost centre's budget go to the Company MD."],
    ],
  },
  {
    id: "petty", page: "petty", title: "Petty cash",
    who: "Custodians and finance",
    body: [["p", "The custodian records each small payment with its receipt. Finance tops the box back up to its float and counts it; any difference goes to the books."]],
  },
  { id: "statements", page: "statements", title: "Client statements", who: "Managers and the Finance team", body: [["p", "What each client owes, with a statement you can send, reminders, and repeat invoices."]] },
  { id: "suppliers", page: "suppliers", title: "Suppliers", who: "Finance", body: [["p", "The supplier register: TIN, bank and mobile money details, and the withholding tax rate. Requests that pick a registered supplier get the right withholding, certificates and the supplier's account."]] },
  { id: "bank", page: "bank", title: "Bank", who: "Finance", body: [["p", "Import the bank statement and match each line to a payment in or out. Matched expenditure requests become reconciled."]] },
  {
    id: "online", page: "online", title: "Online payments (Paystack)",
    who: "Finance",
    body: [
      ["p", "Clients pay from the Pay online button in the invoice email or from a payment link. Each payment is recorded on its invoice by itself, and Paystack's fee goes to the books as a cost."],
      ["p", "A payment that arrives after the invoice was paid another way is refused: refund it from Online payments. A refund goes back through Paystack and puts the amount back on the invoice as owed. Payouts lists what Paystack paid into the bank, to match on the Bank page."],
    ],
  },
  { id: "payroll", page: "payroll", title: "Payroll, PAYE and SSNIT", who: "Finance", body: [["p", "Import the month's payroll from the payroll system as a CSV. Centra checks it adds up, posts it, and prepares the PAYE return (due the 15th) and the SSNIT schedules (due the 14th)."]] },
  { id: "tax", page: "tax", title: "Tax", who: "Finance", body: [["p", "VAT and withholding: what was charged and withheld, the returns, and the payments to the GRA."]] },
  { id: "books", page: "books", title: "Books", who: "Finance", body: [["p", "The ledger built from every invoice, payment and request: trial balance, profit and loss, balance sheet, journals, accruals, closing a month, and exports for Xero, QuickBooks and Sage."]] },
  { id: "insights", page: "insights", title: "Insights", who: "Managers and the Finance team", body: [["p", "Income, spending and trends across the units you can see."]] },
  { id: "group", page: "group", title: "Group", who: "Managers and the Finance team", body: [["p", "The whole group's figures together, and for admins: adding units and their logos."]] },
  {
    id: "org", page: "org", title: "Organisation, offices and approval chains", who: "Everyone; the HR team and admins keep it",
    body: [
      ["p", "The Organisation page shows how the group is organised: the companies and components, the group functions, and the independent offices (Business Performance, Information Security, Internal Audit), which report to the Board Chairperson."],
      ["steps", [
        "Offices: each leadership office (Head of HR, Company MD, Component Manager…) has a holder. Appoint someone from a date; whoever held it hands over that day. Approvals name the office, so they follow the new holder.",
        "Reporting lines: each person's line manager, and a functional supervisor if they are dual-hatted. Your expenditure requests go to your line manager unless you choose someone else.",
        "Approval chains: who initiates, reviews, recommends and approves each kind of decision, from the group's authority matrix. Use \"Who would approve? Try a case\" to see who it would reach.",
        "Restricted records: personal and pay details kept apart. Only people the top admin names can open someone else's, giving a reason each time; the CISO and Internal Auditor read the access audit.",
      ]],
      ["p", "Your own private details (date of birth, identification, bank, SSNIT, emergency contact) are under Profile. Only you and the named people can see them."],
    ],
  },
  {
    id: "currency", page: "invoices", title: "Invoices in dollars, euros or pounds", who: "Finance",
    body: [
      ["p", "On the invoice, choose the currency next to the discount. Leave the rate blank and Centra uses the Bank of Ghana rate on the day the invoice is issued, or type the rate you agreed. The invoice shows the rate and the tax in cedis, which is what the GRA accounts in."],
      ["p", "Record payments in the invoice's currency, with the rate on the day the money arrived. The books, VAT and reports stay in cedis; a payment at a different rate makes an exchange gain or loss in the books (account 4950). Pay online is for invoices in cedis only."],
    ],
  },
  {
    id: "reading", page: "expenditure", title: "Reading a receipt from a photo", who: "Everyone who raises requests",
    body: [["p", "On a new expenditure request, at Lines, choose Read a receipt or bill from a photo. Centra fills in the supplier and the lines and attaches the photo. Check every line before you go on: a reading can be wrong. A bill in another currency is entered in cedis at today's rate."]],
  },
  {
    id: "passkeys", page: "profile", title: "Passkeys and lock-screen notices", who: "Everyone (web app)",
    body: [
      ["p", "Under Profile, add a passkey to sign in with your fingerprint, face or PIN instead of an emailed code. It also stands in for the authenticator app."],
      ["p", "Turn on lock-screen notices to get approvals and other notices on your phone even with Centra closed. On an iPhone, add Centra to the home screen first and open it from there."],
    ],
  },
  { id: "people", page: "people", title: "People and access", who: "Admins", body: [["p", "Add people and give them one role on each company or component, the same in every module: Staff use Centra, Managers approve and see their company's records, Admins see everything and manage the platform. Tick the module teams they run: Finance, HR or Procurement. The group's top admin can also switch on Developer for the people building Centra: every part of Centra, but not the private vault."]] },
  { id: "settings", page: "settings", title: "Settings", who: "Finance and admins", body: [["p", "Company details printed on documents (legal name, TIN, address, bank, mobile money), the Company MD who gives operational oversight, VAT, the logo and icon, approval rules by amount, and backups."]] },
  {
    id: "profile", page: "profile", title: "Your profile",
    who: "Everyone",
    body: [["p", "Your name, job title and photo; your signature (draw it once, clear it, or sign afresh on any step); which notices come by email; where you are signed in; an authenticator app for a second step at sign-in; and reports by email."]],
  },
  {
    id: "tips", page: null, title: "Getting around faster",
    who: "Everyone",
    body: [["steps", [
      "Ctrl K searches everything: invoices, requests, suppliers, clients and people.",
      "N starts something new on the page you are on; Ctrl S saves; G then C goes to Centra; G then H, T, I, E or P moves between pages; ? lists them all.",
      "Lists have filters and saved views: set the filters, then Save this view.",
      "Appearance in your menu switches between light and dark.",
      "Centra refreshes by itself when colleagues change something you have open.",
      "On a phone, add Centra to the home screen from the browser's menu.",
    ]]],
  },
];

const $h = (id) => document.getElementById(id);

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function render(filter = "") {
  const S = window.DeskShell;
  const q = filter.trim().toLowerCase();
  const finance = S.atLeast("finance");
  const mine = DOCS.filter((d) => !d.page || S.canSee(d.page));
  const shown = mine.filter((d) => !q || JSON.stringify([d.title, d.body]).toLowerCase().includes(q));
  const toc = $h("help-toc");
  toc.replaceChildren(...shown.map((d) => {
    const a = el("a", "", d.title);
    a.href = `#${d.id}`;
    return a;
  }));
  const host = $h("help-docs");
  host.replaceChildren();
  for (const d of shown) {
    const sec = el("section", "dash-panel help-doc");
    sec.id = d.id;
    sec.append(el("h2", "", d.title), el("p", "help-who", `For: ${d.who}`));
    for (const [kind, content] of d.body) {
      if (kind === "p") sec.append(el("p", "", content));
      if (kind === "finance" && finance) sec.append(el("p", "help-finance", content));
      if (kind === "steps") {
        const ol = el("ol", "help-steps");
        for (const s of content) ol.append(el("li", "", s));
        sec.append(ol);
      }
    }
    if (d.page && d.page !== "home") {
      const go = el("a", "cx-btn cx-btn-secondary cx-btn-sm", `Go to ${d.title.split(" (")[0]}`);
      go.href = { invoices: "index.html", suppliers: "payables.html", home: "dashboard.html" }[d.page] || `${d.page}.html`;
      sec.append(go);
    }
    host.append(sec);
  }
  if (!shown.length) host.append(el("p", "muted", "Nothing matches. Try another word."));
  $h("help-lead").textContent = `Guides for what you do in Centra as ${(S.current && S.current.role) || "a user"} on ${(S.current && S.current.name) || "this unit"}: ${mine.length} topics.`;
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  render();
  $h("help-search").oninput = () => render($h("help-search").value);
  if (location.hash) setTimeout(() => document.querySelector(location.hash)?.scrollIntoView({ block: "start" }), 50);
};
