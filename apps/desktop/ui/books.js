"use strict";

// The books of the unit's legal company (or the group, consolidated): statements, trial balance,
// account ledgers, manual journals, and closing months.
const bk = { tab: "pl", data: null, accounts: [], journals: [], periods: null };
const $k = (id) => document.getElementById(id);
const amount = (v) => {
  const n = Number(v || 0);
  const text = Math.abs(n).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `(${text})` : text;
};
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const say = (t) => { $k("books-status").textContent = t || ""; };

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function row(cells, className = "", numFrom = 1) {
  const tr = el("tr", className);
  cells.forEach((c, i) => {
    const td = el("td", i >= numFrom ? "num" : "");
    if (c instanceof Node) td.append(c);
    else td.textContent = c ?? "";
    tr.append(td);
  });
  return tr;
}

function scopeQuery() {
  return $k("books-scope").value === "group" ? "&scope=group" : "";
}

function showControls() {
  const t = bk.tab;
  $k("scope-wrap").hidden = !["pl", "bs", "tb", "ledger"].includes(t);
  $k("from-wrap").hidden = !["pl", "ledger", "close"].includes(t);
  $k("to-wrap").hidden = !["pl", "bs", "tb", "ledger", "close"].includes(t);
  $k("books-audit").hidden = t !== "close";
  $k("books-board").hidden = !["pl", "bs"].includes(t);
  $k("to-wrap").firstChild.textContent = t === "bs" || t === "tb" ? "As at " : "To ";
  $k("account-wrap").hidden = t !== "ledger";
  $k("year-wrap").hidden = t !== "close";
  $k("books-pdf").hidden = !["pl", "bs", "tb"].includes(t);
  $k("books-journal").hidden = t !== "journals";
  $k("books-asset").hidden = t !== "assets";
  $k("books-depreciate").hidden = t !== "assets";
  $k("books-adjust").hidden = t !== "adjust";
  $k("books-export").hidden = !["journals", "tb", "close"].includes(t);
}

/** Statement lines (with their accounts underneath) as table rows. */
function sectionRows(title, lines, total, totalLabel) {
  const out = [row([title, ""], "section")];
  for (const l of lines) {
    out.push(row([l.line, amount(l.amount)]));
    if (l.accounts && l.accounts.length > 1) for (const a of l.accounts) out.push(row([`${a.code} ${a.name}`, amount(a.amount)], "sub"));
  }
  if (!lines.length) out.push(row(["None", ""], "sub"));
  out.push(row([totalLabel, amount(total)], "total"));
  return out;
}

async function load() {
  showControls();
  const view = $k("books-view");
  const from = $k("books-from").value;
  const to = $k("books-to").value;
  say("");
  if (bk.tab === "pl") {
    const d = await window.DeskShell.call("GET", `/api/books/pl?from=${from}&to=${to}${scopeQuery()}`);
    bk.data = d;
    const t = el("table", "statement");
    t.append(...sectionRows("Income", d.income, d.totalIncome, "Total income"), ...sectionRows("Expenses", d.expenses, d.totalExpenses, "Total expenses"), row([Number(d.profit) >= 0 ? "Profit for the period" : "Loss for the period", amount(d.profit)], "grand"));
    view.replaceChildren(el("p", "muted small", `${d.company} · ${day(d.from)} to ${day(d.to)}`), t);
  } else if (bk.tab === "bs") {
    const d = await window.DeskShell.call("GET", `/api/books/balance-sheet?at=${to}${scopeQuery()}`);
    bk.data = d;
    const t = el("table", "statement");
    t.append(...sectionRows("Assets", d.assets, d.totalAssets, "Total assets"), ...sectionRows("Liabilities", d.liabilities, d.totalLiabilities, "Total liabilities"), ...sectionRows("Equity", d.equity, d.totalEquity, "Total equity"), row(["Liabilities and equity", amount(Number(d.totalLiabilities) + Number(d.totalEquity))], "grand"));
    view.replaceChildren(el("p", "muted small", `${d.company} · as at ${day(d.at)}${d.balanced ? "" : " · does not balance: check the trial balance"}`), t);
  } else if (bk.tab === "tb") {
    const d = await window.DeskShell.call("GET", `/api/books/trial-balance?to=${to}${scopeQuery()}`);
    bk.data = d;
    const t = el("table", "group-table");
    const head = el("thead");
    head.append(row(["Code", "Account", "Debit", "Credit"], "", 2));
    const body = el("tbody");
    for (const r of d.rows) {
      const name = el("button", "linkish", r.name);
      name.type = "button";
      name.onclick = () => openLedger(r.code);
      body.append(row([r.code, name, Number(r.debit) ? amount(r.debit) : "", Number(r.credit) ? amount(r.credit) : ""], "", 2));
    }
    const foot = el("tfoot");
    foot.append(row(["", "Total", amount(d.totals.debit), amount(d.totals.credit)], "", 2));
    t.append(head, body, foot);
    const wrap = el("div", "table-scroll");
    wrap.append(t);
    view.replaceChildren(el("p", "muted small", `${d.company} · as at ${day(d.to)} · ${d.balanced ? "debits equal credits" : "does not balance"}`), wrap);
  } else if (bk.tab === "ledger") {
    const code = $k("books-account").value || "1090";
    const d = await window.DeskShell.call("GET", `/api/books/ledger?code=${code}&from=${from}&to=${to}${scopeQuery()}`);
    bk.data = d;
    const t = el("table", "group-table");
    const head = el("thead");
    head.append(row(["Date", "Source", "Details", "Debit", "Credit", "Balance"], "", 3));
    const body = el("tbody");
    body.append(row([day(d.from), "", "Opening balance", "", "", amount(d.opening)], "muted", 3));
    for (const r of d.rows) body.append(row([day(r.date), `${r.kind} ${r.ref}`.trim(), r.memo, r.debit ? amount(r.debit) : "", r.credit ? amount(r.credit) : "", amount(r.balance)], "", 3));
    body.append(row([day(d.to), "", "Closing balance", "", "", amount(d.closing)], "total", 3));
    t.append(head, body);
    const wrap = el("div", "table-scroll");
    wrap.append(t);
    view.replaceChildren(el("p", "muted small", `${d.company} · ${d.account.code} ${d.account.name}`), wrap);
  } else if (bk.tab === "journals") {
    const d = await window.DeskShell.call("GET", "/api/books/journals");
    bk.journals = d.journals;
    const t = el("table", "group-table");
    const head = el("thead");
    head.append(row(["Date", "Journal", "What for", "Lines", "Amount", ""], "", 4));
    const body = el("tbody");
    for (const j of d.journals) {
      const total = j.lines.reduce((s, l) => s + Number(l.debit || 0), 0);
      const lines = j.lines.map((l) => `${l.code} ${Number(l.debit) ? "Dr" : "Cr"} ${amount(Number(l.debit) || Number(l.credit))}`).join(" · ");
      const actions = el("div");
      if (!j.reversedBy && !j.reverses) {
        const b = el("button", "quiet", "Reverse");
        b.type = "button";
        b.onclick = () => reverse(j);
        actions.append(b);
      } else actions.append(el("span", "chip", j.reverses ? "Reversal" : "Reversed"));
      body.append(row([day(j.date), j.number, j.memo, lines, amount(total), actions], "", 4));
    }
    if (!d.journals.length) {
      const tr = row(["No journals yet. Most entries post themselves from the register; journals are for what it cannot know, like depreciation or paying withholding to the GRA."]);
      tr.firstChild.colSpan = 6;
      tr.firstChild.className = "muted";
      body.append(tr);
    }
    t.append(head, body);
    const wrap = el("div", "table-scroll");
    wrap.append(t);
    view.replaceChildren(wrap);
  } else if (bk.tab === "assets") {
    const d = await window.DeskShell.call("GET", "/api/books/assets");
    bk.assets = d;
    const t = el("table", "group-table");
    const head = el("thead");
    head.append(row(["Asset", "Acquired", "Cost", "Per month", "Depreciation", "Book value", ""], "", 2));
    const body = el("tbody");
    for (const a of d.assets) {
      const name = el("div");
      name.append(el("strong", "", a.name), el("div", "muted small", [a.category, a.serial, a.location, a.disposedOn ? `Disposed ${a.disposedOn}` : ""].filter(Boolean).join(" · ")));
      const act = el("div");
      if (!a.disposedOn) {
        const b = el("button", "quiet", "Dispose");
        b.type = "button";
        b.onclick = () => dispose(a);
        act.append(b);
      }
      body.append(row([name, day(a.acquiredOn), amount(a.cost), amount(a.monthly), amount(a.depreciation), amount(a.bookValue), act], a.disposedOn ? "muted" : "", 2));
    }
    if (!d.assets.length) {
      const tr = row(["No fixed assets yet. Add vehicles, computers, furniture and equipment the company owns."]);
      tr.firstChild.colSpan = 7;
      tr.firstChild.className = "muted";
      body.append(tr);
    }
    const foot = el("tfoot");
    foot.append(row(["Assets in use", "", amount(d.totals.cost), "", amount(d.totals.depreciation), amount(d.totals.bookValue), ""], "", 2));
    t.append(head, body, foot);
    const wrap = el("div", "table-scroll");
    wrap.append(t);
    view.replaceChildren(el("p", "muted small", `${d.company}. Straight-line depreciation from the month after each asset was acquired. ${d.lastRun ? `Last charged for ${d.lastRun}.` : "Not charged yet."}`), wrap);
  } else if (bk.tab === "adjust") {
    const d = await window.DeskShell.call("GET", "/api/books/adjustments");
    bk.adjust = d;
    const t = el("table", "group-table");
    const head = el("thead");
    head.append(row(["What for", "Kind", "Account", "Dated", "Amount", "Released", "Left", ""], "", 4));
    const body = el("tbody");
    for (const a of d.adjustments) {
      const name = el("div");
      name.append(el("strong", "", a.memo), el("div", "muted small", a.journals.map((j) => `${j.number} (${day(j.date)})`).join(" · ")));
      const kind = a.kind === "accrual" ? "Accrual, reverses on the 1st" : `Prepayment over ${a.months} months`;
      const act = el("div");
      if (a.kind === "prepayment" && !a.stopped && !a.finished) {
        const b = el("button", "quiet", "Stop");
        b.type = "button";
        b.onclick = () => stopAdjustment(a);
        act.append(b);
      }
      if (a.behind) act.append(el("span", "chip warn", `${a.behind} release${a.behind === 1 ? "" : "s"} waiting`));
      if (a.stopped) act.append(el("span", "chip", "Stopped"));
      else if (a.finished) act.append(el("span", "chip ok", "Done"));
      body.append(row([name, kind, `${a.account} ${a.accountName}`, day(a.date), amount(a.amount), amount(a.released), a.kind === "prepayment" ? amount(a.remaining) : "", act], a.finished || a.stopped ? "muted" : "", 4));
    }
    if (!d.adjustments.length) {
      const tr = row(["None yet. Accrue a cost that belongs to this month but has no bill yet, or spread a payment made in advance (rent, insurance) over the months it covers."]);
      tr.firstChild.colSpan = 8;
      tr.firstChild.className = "muted";
      body.append(tr);
    }
    t.append(head, body);
    const wrap = el("div", "table-scroll");
    wrap.append(t);
    view.replaceChildren(el("p", "muted small", `${d.company}. An accrual books the cost now (Dr the expense, Cr accruals) and reverses itself on the first day of next month, so the real bill is not counted twice. A prepayment moves an advance payment to Prepayments and releases an equal part back to the expense at each month end. Each step is an ordinary journal.`), wrap);
  } else if (bk.tab === "close") {
    const d = await window.DeskShell.call("GET", `/api/books/periods?year=${$k("books-year").value}`);
    bk.periods = d;
    const grid = el("div", "months-grid");
    const now = new Date().toISOString().slice(0, 7);
    for (const m of d.months) {
      const card = el("div", `month-card${m.closed ? " closed" : ""}`);
      card.append(el("strong", "", new Date(`${m.month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" })));
      card.append(el("span", `chip ${m.closed ? "ok" : m.month < now ? "warn" : ""}`, m.closed ? "Closed" : m.month < now ? "Open" : "Not ended"));
      if (m.unmatchedBankLines) card.append(el("span", "muted small", `${m.unmatchedBankLines} bank line${m.unmatchedBankLines === 1 ? "" : "s"} not matched`));
      if (m.closed) card.append(el("span", "muted small", `By ${m.closedBy} on ${String(m.closedAt).slice(0, 10)}`));
      else if (m.note) card.append(el("span", "muted small", m.note));
      if (m.month < now) {
        const b = el("button", m.closed ? "quiet" : "fd-btn", m.closed ? "Reopen" : "Close month");
        b.type = "button";
        b.hidden = m.closed && !window.DeskShell.atLeast("admin");
        b.onclick = () => (m.closed ? reopen(m) : close(m));
        card.append(b);
      }
      grid.append(card);
    }
    view.replaceChildren(el("p", "muted small", `${d.company}. Closing a month stops anything dated in it from being added, changed or reversed: invoices, payments, paid requests, bank matches, VAT payments and journals.${d.authorisedNotPaid ? ` ${d.authorisedNotPaid} authorised request${d.authorisedNotPaid === 1 ? " is" : "s are"} waiting to be paid.` : ""}`), grid);
  }
}

function openLedger(code) {
  $k("books-account").value = code;
  switchTab("ledger");
}

function switchTab(tab) {
  bk.tab = tab;
  for (const b of $k("books-tabs").querySelectorAll("button")) b.classList.toggle("on", b.dataset.tab === tab);
  load().catch((e) => say(e.message));
}

async function close(m) {
  const label = new Date(`${m.month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const done = await window.DeskShell.formDialog(`Close ${label}?`, `Nothing dated in ${label} can be added, changed or reversed after this. ${m.unmatchedBankLines ? `${m.unmatchedBankLines} bank line${m.unmatchedBankLines === 1 ? " is" : "s are"} still not matched. ` : ""}An admin can reopen it if something must change.`, [
    { name: "note", label: "Note (optional)", attrs: { maxlength: "200", placeholder: "Bank reconciled, VAT filed" } },
  ], "Close month", (v) => window.DeskShell.call("POST", "/api/books/periods", { month: m.month, action: "close", note: v.note }));
  if (done) await load();
}

async function reopen(m) {
  const done = await window.DeskShell.formDialog("Reopen this month?", "Records dated in it can change again until it is closed. The reason is kept in the activity log.", [
    { name: "note", label: "Why it must reopen", attrs: { required: "", maxlength: "200" }, focus: true },
  ], "Reopen", (v) => window.DeskShell.call("POST", "/api/books/periods", { month: m.month, action: "reopen", note: v.note }));
  if (done) await load();
}

async function reverse(j) {
  const done = await window.DeskShell.formDialog(`Reverse ${j.number}?`, "A reversing journal is posted with every line swapped. The original stays in the books.", [
    { name: "date", label: "Date of the reversal", type: "date", value: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }), attrs: { required: "" } },
  ], "Reverse", (v) => window.DeskShell.call("POST", `/api/books/journals/${j.id}/reverse`, v));
  if (done) await load();
}

/** A journal: a date, what it is for, and lines that balance. */
function newJournal() {
  const dialog = el("dialog", "cx-dialog pay-dialog wide-dialog");
  const form = el("form", "dialog-form");
  form.style.display = "block";
  dialog.append(el("h2", "", "New journal"), el("p", "cx-muted", "For what the register cannot post itself: depreciation, accruals and prepayments, paying withholding to the GRA, or classifying a bank line. Debits must equal credits."));
  const date = Object.assign(el("input"), { type: "date", required: true, value: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }) });
  const memo = Object.assign(el("input"), { required: true, maxLength: 200, placeholder: "Depreciation for November" });
  const f1 = el("label", "field");
  f1.append("Date", date);
  const f2 = el("label", "field");
  f2.append("What it is for", memo);
  const grid = el("div", "journal-lines");
  for (const h of ["Account", "Debit", "Credit", "Note", ""]) grid.append(el("span", "head", h));
  const totals = el("p", "muted small");
  const options = bk.accounts.filter((a) => a.code !== "2900").map((a) => [a.code, `${a.code} ${a.name}`]);
  const lines = [];
  const recount = () => {
    const dr = lines.reduce((s, l) => s + (Number(l.debit.value.replaceAll(",", "")) || 0), 0);
    const cr = lines.reduce((s, l) => s + (Number(l.credit.value.replaceAll(",", "")) || 0), 0);
    totals.textContent = `Debits ${amount(dr)} · Credits ${amount(cr)}${Math.abs(dr - cr) > 0.004 ? ` · difference ${amount(dr - cr)}` : " · balanced"}`;
  };
  const addLine = () => {
    const code = el("select");
    for (const [v, t] of options) code.append(new Option(t, v));
    const debit = Object.assign(el("input"), { inputMode: "decimal", placeholder: "0.00" });
    const credit = Object.assign(el("input"), { inputMode: "decimal", placeholder: "0.00" });
    const note = Object.assign(el("input"), { maxLength: 120 });
    const drop = Object.assign(el("button", "quiet", "✕"), { type: "button", title: "Remove line" });
    const entry = { code, debit, credit, note, nodes: [code, debit, credit, note, drop] };
    drop.onclick = () => {
      if (lines.length <= 2) return;
      entry.nodes.forEach((n) => n.remove());
      lines.splice(lines.indexOf(entry), 1);
      recount();
    };
    debit.oninput = credit.oninput = recount;
    lines.push(entry);
    grid.append(...entry.nodes);
  };
  addLine();
  addLine();
  const more = Object.assign(el("button", "quiet", "Add a line"), { type: "button" });
  more.onclick = addLine;
  const note = el("p", "status-line");
  const actions = el("div", "cx-dialog-actions");
  const cancel = Object.assign(el("button", "cx-btn cx-btn-secondary", "Cancel"), { type: "button" });
  const ok = Object.assign(el("button", "cx-btn cx-btn-primary", "Post journal"), { type: "submit" });
  cancel.onclick = () => dialog.close();
  actions.append(cancel, ok);
  form.append(f1, f2, grid, more, totals, note, actions);
  dialog.append(form);
  form.onsubmit = async (event) => {
    event.preventDefault();
    ok.disabled = true;
    try {
      const made = await window.DeskShell.call("POST", "/api/books/journals", {
        date: date.value,
        memo: memo.value,
        lines: lines.map((l) => ({ code: l.code.value, debit: l.debit.value, credit: l.credit.value, note: l.note.value })),
      });
      dialog.close();
      await load();
      say(`Posted ${made.number}.`);
    } catch (err) {
      note.textContent = err.message;
      ok.disabled = false;
    }
  };
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  recount();
  memo.focus();
}

function statementPdf() {
  const d = bk.data;
  const rowsOf = (title, lines, total, label) => [
    [title.toUpperCase(), ""],
    ...lines.flatMap((l) => [[l.line, amount(l.amount)], ...(l.accounts && l.accounts.length > 1 ? l.accounts.map((a) => [`    ${a.code} ${a.name}`, amount(a.amount)]) : [])]),
    [label, amount(total)],
  ];
  if (bk.tab === "pl") {
    return { name: `Profit-and-loss-${d.to}.pdf`, spec: { title: "Profit and loss", subtitle: `${d.company} · ${day(d.from)} to ${day(d.to)}`, tables: [{ headers: ["", "GHS"], align: ["l", "r"], widths: [4, 1.2], rows: [...rowsOf("Income", d.income, d.totalIncome, "Total income"), ...rowsOf("Expenses", d.expenses, d.totalExpenses, "Total expenses")], footer: [[Number(d.profit) >= 0 ? "Profit for the period" : "Loss for the period", amount(d.profit)]] }] } };
  }
  if (bk.tab === "bs") {
    return { name: `Balance-sheet-${d.at}.pdf`, spec: { title: "Balance sheet", subtitle: `${d.company} · as at ${day(d.at)}`, tables: [{ headers: ["", "GHS"], align: ["l", "r"], widths: [4, 1.2], rows: [...rowsOf("Assets", d.assets, d.totalAssets, "Total assets"), ...rowsOf("Liabilities", d.liabilities, d.totalLiabilities, "Total liabilities"), ...rowsOf("Equity", d.equity, d.totalEquity, "Total equity")], footer: [["Liabilities and equity", amount(Number(d.totalLiabilities) + Number(d.totalEquity))]] }] } };
  }
  return { name: `Trial-balance-${d.to}.pdf`, spec: { title: "Trial balance", subtitle: `${d.company} · as at ${day(d.to)}`, tables: [{ headers: ["Code", "Account", "Debit (GHS)", "Credit (GHS)"], align: ["l", "l", "r", "r"], widths: [0.8, 3, 1.2, 1.2], rows: d.rows.map((r) => [r.code, r.name, Number(r.debit) ? amount(r.debit) : "", Number(r.credit) ? amount(r.credit) : ""]), footer: [["", "Total", amount(d.totals.debit), amount(d.totals.credit)]] }] } };
}

async function savePdf() {
  const { name, spec } = statementPdf();
  say("Preparing the PDF…");
  const where = await window.DeskShell.saveDocPdf("Books", name, {
    ...spec,
    notes: ["Prepared by Centra from its register: invoices, payments received, paid expenditure requests, VAT payments, matched bank lines and journals. Unaudited."],
    signatures: ["Prepared by", "Approved by"],
  });
  say(window.DeskAuth.isWeb() ? `Downloaded ${name}.` : `Saved and opened ${where}.`);
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  if (!window.DeskShell.atLeast("finance")) {
    document.querySelector(".dash-main").innerHTML = '<header class="dash-hello"><h1>Books</h1><p class="muted">This needs the finance role on this unit.</p></header>';
    return;
  }
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  $k("books-from").value = `${today.slice(0, 4)}-01-01`;
  $k("books-to").value = today;
  const years = $k("books-year");
  for (let y = Number(today.slice(0, 4)); y >= Number(today.slice(0, 4)) - 4; y--) years.append(new Option(String(y), String(y)));
  const chart = await window.DeskShell.call("GET", "/api/books/accounts");
  bk.accounts = chart.accounts;
  $k("books-company").textContent = `Books · ${chart.company}`;
  for (const a of chart.accounts) $k("books-account").append(new Option(`${a.code} ${a.name}`, a.code));
  $k("books-account").value = "1090";
  for (const b of $k("books-tabs").querySelectorAll("button")) b.onclick = () => switchTab(b.dataset.tab);
  for (const id of ["books-scope", "books-from", "books-to", "books-account", "books-year"]) $k(id).onchange = () => load().catch((e) => say(e.message));
  $k("books-pdf").onclick = () => savePdf().catch((e) => say(e.message));
  $k("books-journal").onclick = newJournal;
  $k("books-board").onclick = () => boardPack().catch((e) => say(e.message));
  $k("books-audit").onclick = () => downloadAuditPack().catch((e) => say(e.message));
  $k("books-asset").onclick = () => addAsset().catch((e) => say(e.message));
  $k("books-depreciate").onclick = () => depreciate().catch((e) => say(e.message));
  $k("books-adjust").onclick = () => newAdjustment().catch((e) => say(e.message));
  $k("books-export").onclick = () => exportBooks().catch((e) => say(e.message));
  await load();
  window.DeskShell.addExport([
    {
      label: "What is on screen",
      run: async () => {
        const d = bk.data;
        if (bk.tab === "tb") return { name: `Trial-balance-${d.to}`, headers: ["Code", "Account", "Type", "Debit (GHS)", "Credit (GHS)"], rows: d.rows.map((r) => [r.code, r.name, r.type, Number(r.debit), Number(r.credit)]) };
        if (bk.tab === "ledger") return { name: `Ledger-${d.account.code}-${d.to}`, headers: ["Date", "Source", "Reference", "Details", "Debit (GHS)", "Credit (GHS)", "Balance (GHS)"], rows: d.rows.map((r) => [r.date, r.kind, r.ref, r.memo, r.debit ? Number(r.debit) : "", r.credit ? Number(r.credit) : "", Number(r.balance)]) };
        if (bk.tab === "journals") return { name: "Journals", headers: ["Date", "Journal", "What for", "Account", "Debit (GHS)", "Credit (GHS)", "Note"], rows: bk.journals.flatMap((j) => j.lines.map((l) => [j.date, j.number, j.memo, l.code, Number(l.debit) || "", Number(l.credit) || "", l.note || ""])) };
        const sections = bk.tab === "pl" ? [["Income", d.income], ["Expenses", d.expenses]] : [["Assets", d.assets], ["Liabilities", d.liabilities], ["Equity", d.equity]];
        return { name: bk.tab === "pl" ? `Profit-and-loss-${d.to}` : `Balance-sheet-${d.at}`, headers: ["Section", "Line", "Account", "Amount (GHS)"], rows: sections.flatMap(([s, lines]) => lines.flatMap((l) => (l.accounts && l.accounts.length ? l.accounts.map((a) => [s, l.line, `${a.code} ${a.name}`, Number(a.amount)]) : [[s, l.line, "", Number(l.amount)]]))) };
      },
    },
  ]);
};

async function addAsset() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const made = await window.DeskShell.formDialog("Add a fixed asset", "Adding it moves its cost into Property, plant and equipment with a journal. Depreciation starts the month after it was acquired.", [
    { name: "name", label: "Asset", attrs: { required: "", maxlength: "120", placeholder: "Dell laptop for the finance office" }, focus: true },
    { name: "category", label: "Kind", options: [["Equipment", "Equipment"], ["Computers", "Computers"], ["Vehicles", "Vehicles"], ["Furniture and fittings", "Furniture and fittings"], ["Buildings", "Buildings"], ["Other", "Other"]] },
    { name: "acquiredOn", label: "Acquired on", type: "date", value: today, attrs: { required: "", max: today } },
    { name: "cost", label: "Cost (GHS)", attrs: { required: "", inputmode: "decimal" } },
    { name: "residual", label: "Worth at the end (GHS)", value: "0", attrs: { inputmode: "decimal" } },
    { name: "lifeMonths", label: "Useful life (months)", value: "36", attrs: { required: "", inputmode: "numeric" }, hint: "Computers often 36, vehicles 48 to 60, furniture 60 to 120." },
    { name: "source", label: "Paid for", options: [["expense", "Through an expenditure request in Centra"], ["cash", "Outside Centra"], ["opening", "Before Centra (brought forward)"]] },
    { name: "serial", label: "Serial or registration number", attrs: { maxlength: "80" } },
    { name: "location", label: "Where it is", attrs: { maxlength: "120" } },
  ], "Add asset", (v) => window.DeskShell.call("POST", "/api/books/assets", v), { wide: true });
  if (made) {
    await load();
    say(`Added. Capitalised with ${made.journal}.`);
  }
}

async function depreciate() {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const done = await window.DeskShell.formDialog("Charge depreciation", "One journal for the month: Dr Depreciation, Cr Accumulated depreciation. A month is never charged twice.", [
    { name: "month", label: "Month", type: "month", value: `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}`, attrs: { required: "" } },
  ], "Charge", (v) => window.DeskShell.call("POST", "/api/books/assets/depreciate", v));
  if (done) {
    await load();
    say(`Charged GHS ${amount(done.total)} on ${done.assets} asset${done.assets === 1 ? "" : "s"} for ${done.month} (${done.journal}).`);
  }
}

async function dispose(a) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const done = await window.DeskShell.formDialog(`Dispose of ${a.name}`, `Its book value is GHS ${amount(a.bookValue)}. Proceeds above that are a gain; below it, a loss.`, [
    { name: "date", label: "Sold or scrapped on", type: "date", value: today, attrs: { required: "", max: today } },
    { name: "proceeds", label: "Amount received (GHS)", value: "0", attrs: { inputmode: "decimal" } },
  ], "Dispose", (v) => window.DeskShell.call("POST", `/api/books/assets/${a.id}/dispose`, v));
  if (done) {
    await load();
    say(`Disposed of (${done.journal}).${Number(done.gain) ? ` Gain GHS ${amount(done.gain)}.` : ""}${Number(done.loss) ? ` Loss GHS ${amount(done.loss)}.` : ""}`);
  }
}

/** Every record of the company for the period, as CSV files in one ZIP, for the auditors. */
async function downloadAuditPack() {
  const from = $k("books-from").value;
  const to = $k("books-to").value;
  say("Preparing the audit pack…");
  let res;
  try {
    res = await fetch(`${window.DeskAuth.server}/api/books/audit-pack?from=${from}&to=${to}`, { headers: { ...window.DeskAuth.headers(), "X-Unit": window.DeskShell.unitId() } });
  } catch {
    throw new Error("Can't reach the server. Check the internet connection and try again.");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The audit pack could not be made.");
  const name = (/filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "") || [])[1] || `Audit-pack-${from}-to-${to}.zip`;
  const bytes = new Uint8Array(await res.arrayBuffer());
  const where = await window.DeskAuth.saveFile(window.DeskShell.folder("Books"), name, bytes, "application/zip");
  say(window.DeskAuth.isWeb() ? `Downloaded ${name}.` : `Saved and opened ${where}.`);
}

/**
 * The board pack: one PDF with the headline figures, profit and loss, balance sheet, cash and
 * the forecast, receivables, budget against actual, projects, and staff advances.
 */
async function boardPack() {
  const from = $k("books-from").value;
  const to = $k("books-to").value;
  const group = $k("books-scope").value === "group";
  const scope = group ? "&scope=group" : "";
  say("Preparing the board pack…");
  const get = (path) => window.DeskShell.call("GET", path).catch(() => null);
  const [pl, bs, cash, clients, budget, projects, advances] = await Promise.all([
    get(`/api/books/pl?from=${from}&to=${to}${scope}`),
    get(`/api/books/balance-sheet?at=${to}${scope}`),
    get(`/api/cash?scope=${group ? "group" : "company"}`),
    group ? null : get("/api/clients/balances"),
    group ? null : get(`/api/budget?year=${to.slice(0, 4)}`),
    group ? null : get("/api/projects"),
    group ? null : get("/api/advances"),
  ]);
  if (!pl || !bs) throw new Error("The figures could not be loaded.");
  const line = (list, name) => Number((list.find((l) => l.line === name) || {}).amount || 0);
  const revenue = Number(pl.totalIncome);
  const owed = clients ? clients.clients.reduce((s, c) => s + Number(c.owed), 0) : line(bs.assets, "Trade receivables");
  const overdue = clients ? clients.clients.reduce((s, c) => s + Number(c.overdue), 0) : null;
  const statementRows = (title, lines, total, label) => [[title.toUpperCase(), ""], ...lines.map((l) => [`    ${l.line}`, amount(l.amount)]), [label, amount(total)]];
  const tables = [
    {
      title: "Headlines",
      headers: ["", "GHS"],
      align: ["l", "r"],
      widths: [4, 1.4],
      rows: [
        ["Income in the period", amount(revenue)],
        ["Expenses in the period", amount(pl.totalExpenses)],
        [Number(pl.profit) >= 0 ? "Profit in the period" : "Loss in the period", amount(pl.profit)],
        ["Profit margin", revenue ? `${((Number(pl.profit) / revenue) * 100).toFixed(1)}%` : "-"],
        ["Cash in the books today", cash ? amount(cash.opening) : "-"],
        ["Lowest cash in the next 13 weeks (if all requests in approval are paid)", cash ? `${amount(cash.lowest.amount)} (week of ${day(cash.lowest.week)})` : "-"],
        ["Owed by clients", amount(owed)],
        ...(overdue !== null ? [["of which overdue", amount(overdue)]] : []),
        ...(advances ? [["Staff advances not yet accounted for", amount(advances.outstanding)]] : []),
      ],
    },
    { title: "Profit and loss", headers: ["", "GHS"], align: ["l", "r"], widths: [4, 1.4], rows: [...statementRows("Income", pl.income, pl.totalIncome, "Total income"), ...statementRows("Expenses", pl.expenses, pl.totalExpenses, "Total expenses")], footer: [[Number(pl.profit) >= 0 ? "Profit for the period" : "Loss for the period", amount(pl.profit)]] },
    { title: `Balance sheet at ${day(to)}`, headers: ["", "GHS"], align: ["l", "r"], widths: [4, 1.4], rows: [...statementRows("Assets", bs.assets, bs.totalAssets, "Total assets"), ...statementRows("Liabilities", bs.liabilities, bs.totalLiabilities, "Total liabilities"), ...statementRows("Equity", bs.equity, bs.totalEquity, "Total equity")] },
  ];
  if (cash) {
    tables.push({ title: "Cash forecast: the next 13 weeks", headers: ["Week of", "Clients pay", "Authorised to pay", "Taxes due", "Cash at week end", "If approvals are paid"], align: ["l", "r", "r", "r", "r", "r"], rows: cash.weeks.map((w) => [day(w.start), amount(w.inflow), amount(w.outflow), amount(w.tax), amount(w.closing), amount(w.closingIfApproved)]) });
  }
  if (clients && clients.clients.length) {
    tables.push({ title: "Largest amounts owed by clients", headers: ["Client", "Owed", "Overdue", "Open invoices"], align: ["l", "r", "r", "r"], widths: [3, 1.2, 1.2, 1], rows: clients.clients.slice(0, 10).map((c) => [c.name, amount(c.owed), amount(c.overdue), String(c.openInvoices)]) });
  }
  if (budget && budget.lines.length) {
    tables.push({ title: `Budget ${budget.year} against actual`, headers: ["Line", "Year", "To date", "Committed", "Spent", "Left to date"], align: ["l", "r", "r", "r", "r", "r"], widths: [2.4, 1, 1, 1, 1, 1], rows: budget.lines.filter((l) => l.kind === "spend").map((l) => [l.name, amount(l.amount), amount(l.toDate), amount(l.committed), amount(l.spent), amount(l.leftToDate)]) });
  }
  if (projects && projects.projects.some((p) => p.active)) {
    tables.push({ title: "Projects and cost centres", headers: ["Code", "Name", "Budget", "Income", "Spent", "Margin"], align: ["l", "l", "r", "r", "r", "r"], widths: [1, 2.4, 1, 1, 1, 1], rows: projects.projects.filter((p) => p.active).map((p) => [p.code, p.name, amount(p.budget), p.kind === "project" ? amount(p.income) : "", amount(p.spent), p.kind === "project" ? amount(p.margin) : ""]) });
  }
  const name = `Board-pack-${to}.pdf`;
  const where = await window.DeskShell.saveDocPdf("Books", name, {
    title: "Board pack",
    subtitle: `${pl.company} · ${day(from)} to ${day(to)}`,
    facts: [["Period", `${day(from)} to ${day(to)}`], ["Prepared", day(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }))], ["Scope", group ? "The group, consolidated" : pl.company], ["Basis", "Centra's register; unaudited"]],
    tables,
    notes: [
      "Figures come from Centra's own records: invoices, payments received, paid expenditure requests, VAT payments, matched bank lines and journals.",
      cash ? cash.assumptions : "",
    ].filter(Boolean),
    signatures: ["Prepared by", "Reviewed by"],
  });
  say(window.DeskAuth.isWeb() ? `Downloaded ${name}.` : `Saved and opened ${where}.`);
}

/** A new accrual (reverses next month) or prepayment (released month by month). */
async function newAdjustment() {
  const accounts = (bk.adjust && bk.adjust.accounts) || (await window.DeskShell.call("GET", "/api/books/adjustments")).accounts;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const [y, m] = today.split("-").map(Number);
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const made = await window.DeskShell.formDialog("New accrual or prepayment", "An accrual is a cost of this month with no bill yet. A prepayment is a payment made in advance for several months; record it after the payment itself.", [
    { name: "kind", label: "Kind", options: [["accrual", "Accrual: book a cost now, reverse it next month"], ["prepayment", "Prepayment: spread a payment over the months it covers"]] },
    { name: "memo", label: "What for", attrs: { required: "", maxlength: "150", placeholder: "e.g. November electricity, or office rent for 2027" }, focus: true },
    { name: "account", label: "Expense account", options: accounts.map((a) => [a.code, `${a.code} ${a.name}`]), value: "5400" },
    { name: "amount", label: "Amount (GHS)", attrs: { required: "", inputmode: "decimal" } },
    { name: "date", label: "Date", type: "date", value: today > monthEnd ? today : today, hint: "For an accrual, the last day of the month it belongs to (or today). For a prepayment, the day it was paid." },
    { name: "months", label: "Months it covers (prepayments only)", type: "number", value: "12", attrs: { min: "2", max: "36" } },
  ], "Post it", (v) => window.DeskShell.call("POST", "/api/books/adjustments", { ...v, months: Number(v.months) }));
  if (!made) return;
  say(made.kind === "accrual" ? `Accrued ${amount(made.amount)}; it reverses on ${day(made.journals[1] ? made.journals[1].date : "")}.` : `Prepayment posted; ${made.journals.length - 1} of ${made.months} releases posted so far.`);
  await load();
}

async function stopAdjustment(a) {
  const ok = await window.DeskShell.formDialog(`Stop "${a.memo}"?`, `What is left (${amount(a.remaining)}) is released to ${a.accountName} today, and nothing more after. Use this when the contract ends early.`, [], "Stop and release the rest", () => window.DeskShell.call("POST", `/api/books/adjustments/${a.id}/stop`));
  if (!ok) return;
  say(`Stopped. ${amount(a.remaining)} released today.`);
  await load();
}

/** The books as a CSV another accounting system imports: Xero, QuickBooks, Sage or plain. */
async function exportBooks() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const v = await window.DeskShell.formDialog("Export to accounting software", "Every entry in the dates chosen, as journals in that system's import format. Set up the same account codes there first (export the chart of accounts).", [
    { name: "format", label: "For", options: [["xero", "Xero (manual journals)"], ["quickbooks", "QuickBooks Online (journal entries)"], ["sage", "Sage 50 (audit trail import)"], ["generic", "Any other system (plain CSV)"], ["chart", "The chart of accounts"]] },
    { name: "from", label: "From", type: "date", value: $k("books-from").value || `${today.slice(0, 4)}-01-01` },
    { name: "to", label: "To", type: "date", value: $k("books-to").value || today },
  ], "Export", (x) => x);
  if (!v) return;
  let res;
  try {
    res = await fetch(`${window.DeskAuth.server}/api/books/export?format=${v.format}&from=${v.from}&to=${v.to}`, { headers: { ...window.DeskAuth.headers(), "X-Unit": window.DeskShell.unitId() } });
  } catch {
    throw new Error("Can't reach the server. Check the internet connection and try again.");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The export could not be made.");
  const name = (/filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "") || [])[1] || `Books-${v.format}.csv`;
  const where = await window.DeskAuth.saveFile(window.DeskShell.folder("Exports"), name, new Uint8Array(await res.arrayBuffer()), "text/csv");
  say(`${window.DeskAuth.isWeb() ? `Downloaded ${name}` : `Saved and opened ${where}`}.${v.format === "xero" ? " The tax rate column says Tax Exempt; change it if your Xero uses another name." : ""}`);
}
