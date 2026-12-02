"use strict";

// Client balances, and a statement per client between two dates, as a table and a PDF.
const st = { clients: [], current: null, statement: null };
const $s = (id) => document.getElementById(id);
const amt = (v) => (v === "" || v === undefined ? "" : Number(v).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const longDay = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

function row(cells, classes = []) {
  const tr = document.createElement("tr");
  cells.forEach((c, i) => {
    const td = document.createElement("td");
    if (classes[i]) td.className = classes[i];
    if (c instanceof Node) td.append(c);
    else td.textContent = c ?? "";
    tr.append(td);
  });
  return tr;
}

async function loadClients() {
  st.clients = (await window.DeskShell.call("GET", "/api/clients/balances")).clients;
  paintClients();
}

function paintClients() {
  const q = $s("st-search").value.trim().toLowerCase();
  const body = $s("st-clients").querySelector("tbody");
  body.replaceChildren();
  for (const c of st.clients.filter((x) => !q || x.name.toLowerCase().includes(q))) {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "quiet";
    open.textContent = "Statement";
    open.onclick = () => openStatement(c.name);
    const overdue = Number(c.overdue) > 0 ? Object.assign(document.createElement("span"), { className: "chip bad", textContent: amt(c.overdue) }) : "-";
    body.append(row([c.name, amt(c.invoiced), amt(c.received), amt(c.owed), overdue, open], ["wrap", "num", "num", "num", "num", ""]));
  }
  if (!body.children.length) {
    const tr = row([q ? "No client matches that." : "No issued invoices on this unit yet."]);
    tr.firstChild.colSpan = 6;
    tr.firstChild.className = "muted";
    body.append(tr);
  }
}

async function openStatement(name) {
  st.current = name;
  $s("st-panel").hidden = false;
  await loadStatement();
  $s("st-panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function loadStatement() {
  const q = new URLSearchParams({ client: st.current, from: $s("st-from").value, to: $s("st-to").value });
  const s = await window.DeskShell.call("GET", `/api/clients/statement?${q}`);
  st.statement = s;
  $s("st-title").textContent = s.client;
  $s("st-lead").textContent = `${longDay(s.from)} to ${longDay(s.to)}`;
  const kpis = $s("st-kpis");
  kpis.replaceChildren();
  for (const [label, value, sub] of [
    ["Opening balance", s.opening, `On ${longDay(s.from)}`],
    ["Invoiced", s.invoiced, "In this period"],
    ["Paid", s.paid, "In this period"],
    ["Owed at the end", s.closing, `On ${longDay(s.to)}`],
  ]) {
    const box = document.createElement("div");
    box.className = "kpi";
    box.innerHTML = '<div class="kpi-label"></div><div class="kpi-value"></div><div class="kpi-sub"></div>';
    box.children[0].textContent = label;
    box.children[1].textContent = `GHS ${amt(value)}`;
    box.children[2].textContent = sub;
    kpis.append(box);
  }
  const body = $s("st-lines").querySelector("tbody");
  body.replaceChildren(row([longDay(s.from), "Opening balance", "", "", "", amt(s.opening)], ["", "", "", "num", "num", "num"]));
  for (const l of s.lines) body.append(row([longDay(l.date), l.kind === "invoice" ? `Invoice${l.detail ? ` · ${l.detail}` : ""}` : `Payment · ${l.detail}`, l.reference, amt(l.debit), amt(l.credit), amt(l.balance)], ["", "wrap", "", "num", "num", "num"]));
}

async function savePdf() {
  const s = st.statement;
  if (!s) return;
  $s("st-status").textContent = "Preparing the statement…";
  const where = await window.DeskShell.saveDocPdf("Statements", `Statement-${s.client}-${s.to}.pdf`, {
    title: "Statement of account",
    subtitle: `${longDay(s.from)} to ${longDay(s.to)}`,
    facts: [["Client", s.client], ["Statement date", longDay(s.to)], ["Opening balance", `GHS ${amt(s.opening)}`], ["Amount owed", `GHS ${amt(s.closing)}`]],
    tables: [
      {
        headers: ["Date", "Details", "Invoice", "Invoiced (GHS)", "Paid (GHS)", "Balance (GHS)"],
        align: ["l", "l", "l", "r", "r", "r"],
        widths: [1.1, 2.4, 1.3, 1.2, 1.2, 1.2],
        rows: [[longDay(s.from), "Opening balance", "", "", "", amt(s.opening)], ...s.lines.map((l) => [longDay(l.date), l.kind === "invoice" ? "Invoice" : `Payment${l.detail ? `, ${l.detail}` : ""}`, l.reference, amt(l.debit), amt(l.credit), amt(l.balance)])],
        footer: [["", "Totals for the period", "", amt(s.invoiced), amt(s.paid), amt(s.closing)]],
      },
      {
        title: "What is owed, by age",
        headers: ["Not yet due", "1-30 days late", "31-60 days", "61-90 days", "Over 90 days", "Total owed"],
        align: ["r", "r", "r", "r", "r", "r"],
        rows: [[amt(s.ageing.current), amt(s.ageing.d30), amt(s.ageing.d60), amt(s.ageing.d90), amt(s.ageing.older), amt(s.closing)]],
      },
      ...(s.open.length ? [{
        title: "Open invoices",
        headers: ["Invoice", "Issued", "Due", "Days late", "Owed (GHS)"],
        align: ["l", "l", "l", "r", "r"],
        rows: s.open.map((o) => [o.number, longDay(o.issuedOn), longDay(o.dueDate), o.daysOverdue ? String(o.daysOverdue) : "-", amt(o.owed)]),
      }] : []),
    ],
    notes: ["Please pay any amount owed to the bank or mobile money account shown on the invoices, quoting the invoice number. If this statement does not agree with your records, tell us and we will check it together."],
  });
  $s("st-status").textContent = window.DeskAuth.isWeb() ? "Downloaded the statement." : `Saved and opened ${where}.`;
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  $s("st-from").value = `${today.slice(0, 4)}-01-01`;
  $s("st-to").value = today;
  $s("st-search").oninput = paintClients;
  $s("st-from").onchange = () => loadStatement().catch((e) => { $s("st-status").textContent = e.message; });
  $s("st-to").onchange = $s("st-from").onchange;
  $s("st-pdf").onclick = () => savePdf().catch((e) => { $s("st-status").textContent = e.message; });
  await loadClients();
  const wantedClient = new URLSearchParams(location.search).get("name");
  if (wantedClient) {
    history.replaceState(null, "", location.pathname);
    await openStatement(wantedClient).catch((e) => { $s("st-status").textContent = e.message; });
  }
  if (window.DeskShell.atLeast("finance")) await loadReminders().catch((e) => { $s("rem-status").textContent = e.message; });
  await loadRecurring().catch((e) => { $s("rec-status").textContent = e.message; });
  await loadCreditNotes().catch(() => undefined);
  window.DeskShell.addExport([
    {
      label: "Client balances",
      run: async () => ({
        name: "Client-balances",
        headers: ["Client", "Invoiced (GHS)", "Received (GHS)", "Owed (GHS)", "Overdue (GHS)", "Open invoices", "Oldest due date"],
        rows: st.clients.map((c) => [c.name, Number(c.invoiced), Number(c.received), Number(c.owed), Number(c.overdue), c.openInvoices, c.oldestDue || ""]),
      }),
    },
    {
      label: "Credit notes this year",
      run: async () => ({
        name: "Credit-notes",
        headers: ["Credit note", "Date", "Invoice", "Client", "Reason", "Before tax (GHS)", "NHIL (GHS)", "GETFund (GHS)", "VAT (GHS)", "Amount (GHS)", "Refunded (GHS)", "Refund method", "Refund reference"],
        rows: (st.credits || []).map((c) => [c.number, c.issuedOn, c.invoiceNumber, c.client, c.reason, Number(c.taxable), Number(c.nhil), Number(c.getfund), Number(c.vat), Number(c.amount), Number(c.refund), c.refundMethod, c.refundReference]),
      }),
    },
    {
      label: "This statement",
      run: async () => {
        if (!st.statement) throw new Error("Open a client's statement first.");
        const s = st.statement;
        return {
          name: `Statement-${s.client}`,
          headers: ["Date", "Kind", "Invoice", "Details", "Invoiced (GHS)", "Paid (GHS)", "Balance (GHS)"],
          rows: [[s.from, "Opening balance", "", "", "", "", Number(s.opening)], ...s.lines.map((l) => [l.date, l.kind, l.reference, l.detail, l.debit ? Number(l.debit) : "", l.credit ? Number(l.credit) : "", Number(l.balance)])],
        };
      },
    },
  ]);
};

/** Overdue invoices, each with a Remind button that opens the email to check and send. */
async function loadReminders() {
  const data = await window.DeskShell.call("GET", "/api/reminders");
  $s("rem-panel").hidden = false;
  const body = $s("rem-table").querySelector("tbody");
  body.replaceChildren();
  for (const r of data.invoices) {
    const remind = document.createElement("button");
    remind.type = "button";
    remind.className = "quiet";
    remind.textContent = "Remind";
    remind.onclick = () => window.DeskShell.emailInvoiceDialog(r.id, "reminder", {
      onSent: async (sent) => {
        await loadReminders();
        $s("rem-status").textContent = `Reminder about ${sent.number} sent to ${sent.to}.`;
      },
    }).catch((e) => { $s("rem-status").textContent = e.message; });
    const last = r.lastSentAt ? `${window.DeskShell.ago(r.lastSentAt)}${r.lastOpenedAt ? ", opened" : ""}` : "Never";
    body.append(row([r.number, r.client + (r.email ? "" : " (no email on the invoice)"), String(r.daysLate), amt(r.balance), last, remind], ["", "wrap", "num", "num", "", ""]));
  }
  if (!data.invoices.length) {
    const tr = row(["Nothing is overdue."]);
    tr.firstChild.colSpan = 6;
    tr.firstChild.className = "muted";
    body.append(tr);
  }
}

/** Recurring invoices on this unit, with Stop, Start and Make it now. */
async function loadRecurring() {
  const data = await window.DeskShell.call("GET", "/api/recurring");
  const finance = window.DeskShell.atLeast("finance");
  $s("rec-panel").hidden = !data.schedules.length && !finance;
  const body = $s("rec-table").querySelector("tbody");
  body.replaceChildren();
  for (const r of data.schedules) {
    const act = document.createElement("div");
    act.className = "row-actions";
    const btn = (label, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "quiet";
      b.textContent = label;
      b.onclick = () => fn().catch((e) => { $s("rec-status").textContent = e.message; });
      act.append(b);
    };
    if (finance && r.active) {
      btn("Make it now", async () => {
        const done = await window.DeskShell.call("POST", `/api/recurring/${r.id}/run`);
        $s("rec-status").textContent = done.numbers.length ? `Issued ${done.numbers.join(", ")}.` : `Made a draft${done.note ? `: ${done.note}` : ". Open Invoices to check and issue it."}`;
        await loadRecurring();
      });
      btn("Stop", async () => {
        await window.DeskShell.call("PUT", `/api/recurring/${r.id}`, { active: false });
        $s("rec-status").textContent = `Stopped repeating ${r.sourceNumber}.`;
        await loadRecurring();
      });
    } else if (finance && !r.active && (!r.endsOn || r.endsOn >= new Date().toISOString().slice(0, 10))) {
      btn("Start again", async () => {
        await window.DeskShell.call("PUT", `/api/recurring/${r.id}`, { active: true });
        await loadRecurring();
      });
    }
    const how = `${r.everyLabel}${r.autoIssue ? ", issued" : ", as drafts"}${r.endsOn ? ` until ${longDay(r.endsOn)}` : ""}`;
    const last = r.lastRunOn ? `${r.lastNumber} on ${longDay(r.lastRunOn)}${r.lastError ? ` (${r.lastError})` : ""}` : "Not yet";
    body.append(row([r.sourceNumber, r.client, how, r.active ? longDay(r.nextOn) : "Stopped", last, amt(r.amount), act], ["", "wrap", "wrap", "", "wrap", "num", ""]));
  }
  if (!data.schedules.length) {
    const tr = row(["No invoices repeat yet. Open an issued invoice and press Repeat."]);
    tr.firstChild.colSpan = 7;
    tr.firstChild.className = "muted";
    body.append(tr);
  }
}

async function loadCreditNotes() {
  const year = new Date().getFullYear();
  const data = await window.DeskShell.call("GET", `/api/credit-notes?from=${year}-01-01&to=${year}-12-31`);
  st.credits = data.creditNotes;
  $s("cn-panel").hidden = !data.creditNotes.length;
  const body = $s("cn-table").querySelector("tbody");
  body.replaceChildren();
  for (const c of data.creditNotes) body.append(row([c.number, longDay(c.issuedOn), c.invoiceNumber, c.client, c.reason, amt(c.amount), Number(c.refund) ? amt(c.refund) : "-"], ["", "nowrap", "", "wrap", "wrap", "num", "num"]));
}
