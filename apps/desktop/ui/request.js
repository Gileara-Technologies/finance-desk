"use strict";

// Invoice tickets: staff ask finance for an invoice, with the supporting documents. Finance accepts,
// drafts the invoice (it opens on the Invoices page to check and issue), and the ticket follows the
// invoice through payment and delivery to closing.
const tk = { list: [], stages: [], current: null, clients: [], centres: [], files: null, comments: null };
const $t = (id) => document.getElementById(id);
const S = () => window.DeskShell;
const gh = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayOf = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const STEP_SAID = { submitted: "Sent to finance", resubmitted: "Sent to finance again", accepted: "Accepted by finance", returned: "Sent back", declined: "Declined", invoiced: "Invoice drafted", delivered: "Work delivered", closed: "Closed", reopened: "Reopened" };
const STATUS_SAID = { draft: "Draft", waiting: "With finance", returned: "Back with you", declined: "Declined", accepted: "Accepted", invoiced: "Invoiced", delivered: "Delivered", closed: "Closed", proforma: "Proforma (old)", issued: "Issued (old)" };

function node(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function button(label, cls, work) {
  const b = node("button", cls, label);
  b.type = "button";
  b.onclick = async () => {
    if (b.disabled) return;
    b.disabled = true;
    try {
      await work();
    } catch (err) {
      S().toast(err.message, "warn");
    } finally {
      b.disabled = false;
    }
  };
  return b;
}

const linesTotal = (lines) => (lines || []).reduce((t, l) => t + (Number(String(l.quantity || "1").replace(/,/g, "")) || 0) * (Number(String(l.unitPrice || "0").replace(/,/g, "")) || 0), 0);
const isMine = (t) => String(t.requestedBy).toLowerCase() === String(S().email).toLowerCase();

async function loadList() {
  const d = await S().call("GET", "/api/invoice-requests");
  tk.list = d.requests;
  tk.stages = d.stages || [];
  paintList();
}

function matches(t) {
  const q = $t("ticket-search").value.trim().toLowerCase();
  const f = document.querySelector("#ticket-filters [data-f=stage]").value;
  if (q && !`${t.number || ""} ${t.clientName} ${t.description}`.toLowerCase().includes(q)) return false;
  if (f === "mine") return isMine(t);
  if (f === "finance") return t.status === "waiting" || t.status === "accepted";
  if (f === "invoiced") return t.status === "invoiced" || t.status === "delivered";
  if (f === "unpaid") return t.invoiceStatus === "issued" && t.payment !== "paid";
  if (f === "closed") return t.status === "closed" || t.status === "declined";
  return true;
}

function paintList() {
  const host = $t("ticket-list");
  const rows = tk.list.filter(matches);
  host.replaceChildren();
  if (!rows.length) host.append(node("p", "list-empty", tk.list.length ? "No ticket matches." : "No tickets yet."));
  for (const t of rows) {
    const b = node("button", "ticket-item");
    b.type = "button";
    b.setAttribute("role", "listitem");
    b.setAttribute("aria-current", String(tk.current && tk.current.id === t.id));
    const top = node("span", "ticket-item-top");
    top.append(node("strong", "", t.clientName || "No client yet"), node("span", "muted small", t.number || "Draft"));
    const stage = t.stage >= 0 ? tk.stages[t.stage] : STATUS_SAID[t.status];
    const pill = node("span", `pill t-${t.status}`, stage || STATUS_SAID[t.status] || t.status);
    b.append(top, node("span", "ticket-item-what", t.description || "Nothing written yet"), pill);
    b.onclick = () => openTicket(t.id).catch((err) => S().toast(err.message, "warn"));
    host.append(b);
  }
}

async function openTicket(id) {
  const t = await S().call("GET", `/api/invoice-requests/${id}`);
  show(t);
  S().showPane("desk");
}

function show(t) {
  tk.current = t;
  $t("ticket-empty").hidden = true;
  $t("ticket").hidden = false;
  $t("t-ref").textContent = [t.number || "Draft ticket", STATUS_SAID[t.status]].filter(Boolean).join(" · ");
  $t("t-client").textContent = t.clientName || "No client yet";
  $t("t-sub").textContent = `Raised by ${isMine(t) ? "you" : t.requestedBy} on ${dayOf(t.createdAt)}${t.neededBy ? ` · needed by ${dayOf(t.neededBy)}` : ""}`;
  paintPipeline(t);
  paintActions(t);
  // The latest note from finance, when it was sent back or declined.
  const last = (t.steps || []).slice().reverse().find((s) => s.note && (s.step === "returned" || s.step === "declined"));
  const note = $t("t-note");
  note.hidden = !(last && (t.status === "returned" || t.status === "declined"));
  if (!note.hidden) note.textContent = `${t.status === "returned" ? "Finance asks" : "Declined"}: ${last.note}`;
  $t("t-what").textContent = t.description || "Nothing written yet.";
  const facts = $t("t-facts");
  facts.replaceChildren();
  for (const [k, v] of [["Client email", t.clientEmail], ["Cost centre", t.costCentre], ["Needed by", dayOf(t.neededBy)], ["Notes", t.notes]]) {
    if (!v) continue;
    facts.append(node("dt", "", k), node("dd", "", v));
  }
  const lines = $t("t-lines");
  lines.replaceChildren();
  if ((t.lines || []).length) {
    const table = node("table", "cx-wiz-review-lines");
    const head = node("tr");
    for (const h of ["Line", "Qty", "Price (GHS)"]) head.append(node("th", "", h));
    table.append(head);
    for (const l of t.lines) {
      const tr = node("tr");
      tr.append(node("td", "", l.description), node("td", "num", l.quantity || "1"), node("td", "num", l.unitPrice ? gh(l.unitPrice) : "To be priced"));
      table.append(tr);
    }
    const foot = node("tr", "total");
    foot.append(node("td", "", "Estimate before tax"), node("td"), node("td", "num", gh(linesTotal(t.lines))));
    table.append(foot);
    lines.append(table);
  }
  paintInvoice(t);
  if (!tk.files) tk.files = S().filesPanel($t("t-files"));
  tk.files.show("request", t.id);
  if (!tk.comments) tk.comments = S().commentsPanel($t("t-comments"));
  tk.comments.show("request", t.id);
  const hist = $t("t-history");
  hist.replaceChildren(...(t.steps || []).map((s) => {
    const li = node("li");
    li.append(S().personAvatar(s.by), node("strong", "", STEP_SAID[s.step] || s.step), node("span", "muted small", ` ${dayOf(s.on)} · ${s.by}`));
    if (s.note) li.append(node("p", "small", s.note));
    return li;
  }));
  if (!(t.steps || []).length) hist.append(node("li", "muted small", t.legacy ? "Raised before tickets; its history was not kept." : "Nothing yet. Send it to finance when it is ready."));
  paintList();
}

/** The seven stages, with the one it is at highlighted. */
function paintPipeline(t) {
  const host = $t("t-pipeline");
  host.replaceChildren();
  const stages = t.stages || tk.stages;
  stages.forEach((name, i) => {
    const li = node("li", i < t.stage ? "done" : i === t.stage ? "now" : "");
    let label = name;
    if (i === 4) label = t.payment === "part" ? "Part paid" : "Paid";
    li.append(node("span", "pipeline-dot"), node("span", "pipeline-label", label));
    host.append(li);
  });
  host.classList.toggle("off", t.stage < 0);
}

function paintInvoice(t) {
  const host = $t("t-invoice");
  host.replaceChildren();
  if (!t.invoiceId && !t.invoiceNumber) {
    host.append(node("p", "muted", t.status === "waiting" || t.status === "accepted" ? "Not drafted yet. Finance drafts it from this ticket." : "No invoice yet."));
    return;
  }
  const facts = node("dl", "ticket-facts");
  const paySaid = t.payment === "paid" ? "Paid in full" : t.payment === "part" ? `Part paid: GHS ${gh(t.received)} of ${gh(t.invoiceGross)}` : t.invoiceStatus === "issued" ? "Not paid yet" : "";
  for (const [k, v] of [["Invoice", t.invoiceNumber || "Draft (no number until issued)"], ["State", t.invoiceStatus === "draft" ? "Draft, finance is checking it" : t.invoiceStatus === "void" ? "Void" : "Issued"], ["Amount", t.invoiceGross ? `GHS ${gh(t.invoiceGross)}` : ""], ["Sent to the client", t.invoiceStatus === "issued" ? (t.emailed ? "Yes, by email from Centra" : "Not from Centra yet") : ""], ["Payment", paySaid], ["Work delivered", t.deliveredOn ? dayOf(t.deliveredOn) : ""]]) {
    if (!v) continue;
    facts.append(node("dt", "", k), node("dd", "", v));
  }
  host.append(facts);
  if (t.invoiceId && S().canSee("invoices")) {
    const open = node("a", "cx-btn cx-btn-secondary cx-btn-sm", t.invoiceStatus === "draft" ? "Open the draft to check and issue" : "Open the invoice");
    open.href = `index.html?open=${encodeURIComponent(t.invoiceId)}`;
    host.append(open);
  }
}

function paintActions(t) {
  const host = $t("t-actions");
  host.replaceChildren();
  const finance = S().atLeast("finance");
  const mine = isMine(t);
  const act = (action, body = {}) => S().call("POST", `/api/invoice-requests/${t.id}/act`, { action, ...body }).then(async (saved) => {
    await loadList();
    show(saved);
    return saved;
  });
  const withNote = (title, lead, label, action, required = true) => async () => {
    const done = await S().formDialog(title, lead, [{ name: "decision", label: required ? "Reason" : "Note (optional)", multiline: true, attrs: { maxlength: "1000", ...(required ? { required: "" } : {}) }, focus: true }], label, (v) => act(action, v));
    if (done) S().toast(`${label}: done.`);
  };
  if ((t.status === "draft" || t.status === "returned") && (mine || finance)) {
    host.append(button("Edit", "quiet", () => guidedTicket(t)));
    host.append(button("Send to finance", "primary", async () => {
      const saved = await S().call("POST", `/api/invoice-requests/${t.id}/submit`, {});
      await loadList();
      show(saved);
      S().toast(`${saved.number} sent to finance.`);
    }));
  }
  if (finance && t.status === "waiting") host.append(button("Accept", "quiet", () => act("accept")));
  if (finance && (t.status === "waiting" || t.status === "accepted")) {
    host.append(button("Draft the invoice", "primary", async () => {
      const saved = await act("draftInvoice");
      S().toast("The draft invoice is ready. Check it and issue it on the Invoices page.");
      if (saved.invoiceId) location.href = `index.html?open=${encodeURIComponent(saved.invoiceId)}`;
    }));
    host.append(button("Send back", "quiet", withNote("Send the ticket back", "Say what the requester should add or correct. They are told by email.", "Send back", "return")));
    host.append(button("Decline", "danger", withNote("Decline this ticket", "Say why no invoice will be raised.", "Decline", "decline")));
  }
  if (t.status === "invoiced" && t.invoiceStatus === "issued" && (mine || finance)) {
    host.append(button("Mark the work delivered", "primary", async () => {
      const done = await S().formDialog("Mark the work delivered", "Finance closes the ticket once the invoice is paid.", [
        { name: "date", label: "Delivered on", type: "date", value: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }) },
        { name: "note", label: "Note (optional)", attrs: { maxlength: "500", placeholder: "e.g. Handed over to the client's marketing lead" } },
      ], "Mark delivered", (v) => act("delivered", v));
      if (done) S().toast("Marked delivered. Finance has been told.");
    }));
  }
  if (finance && (t.status === "delivered" || (t.status === "invoiced" && t.invoiceStatus === "issued"))) host.append(button("Close the ticket", t.status === "delivered" ? "primary" : "quiet", withNote("Close this ticket", t.payment === "paid" ? "The invoice is paid." : "The invoice is not fully paid yet; close only if nothing more is expected.", "Close", "close", false)));
  if (finance && (t.status === "closed" || t.status === "declined")) host.append(button("Reopen", "quiet", withNote("Reopen this ticket", "", "Reopen", "reopen", false)));
}

/** A new ticket, or changing one, one step at a time. The draft exists first, so files can be attached. */
async function guidedTicket(existing = null) {
  const shell = S();
  const record = existing || (await shell.call("POST", "/api/invoice-requests", {}));
  const data = {
    clientId: record.clientId || "",
    clientName: record.clientName || "",
    clientEmail: record.clientEmail || "",
    description: record.description || "",
    neededBy: record.neededBy || "",
    costCentre: record.costCentre || "",
    notes: record.notes || "",
    lines: (record.lines || []).map((l) => ({ description: l.description, qty: l.quantity || "1", unitPrice: l.unitPrice || "" })),
  };
  let files = null;
  const steps = [
    {
      label: "Client",
      title: "Who is the invoice for?",
      render(body) {
        const nameField = shell.wizField("Client name", data.clientName, { attrs: { maxlength: "160", list: "t-client-list", autocomplete: "off" }, onInput: (v) => {
          data.clientName = v;
          const c = tk.clients.find((x) => x.name.toLowerCase() === v.trim().toLowerCase());
          data.clientId = c ? c.id : "";
          if (c && c.email && !data.clientEmail) {
            data.clientEmail = c.email;
            emailField.querySelector("input").value = c.email;
          }
        } });
        const list = node("datalist");
        list.id = "t-client-list";
        list.append(...tk.clients.map((c) => new Option(c.name, c.name)));
        nameField.append(list);
        const emailField = shell.wizField("Client's email (for sending the invoice)", data.clientEmail, { kind: "email", onInput: (v) => { data.clientEmail = v; } });
        body.append(nameField, emailField);
      },
      check() {
        if (!data.clientName.trim()) throw new Error("Enter the client's name.");
      },
    },
    {
      label: "The work",
      title: "What should the invoice cover?",
      lead: "Describe what was agreed. Amounts help finance, but they can price it from the documents.",
      render(body) {
        body.append(shell.wizField("What was agreed or delivered", data.description, { kind: "textarea", attrs: { rows: 4, maxlength: "2000", placeholder: "e.g. Social media management for December, as in the signed proposal" }, onInput: (v) => { data.description = v; } }));
        const grid = node("div", "cx-wiz-grid");
        grid.append(
          shell.wizField("Needed by (optional)", data.neededBy, { kind: "date", onInput: (v) => { data.neededBy = v; } }),
          shell.wizField("Cost centre or project", data.costCentre, { attrs: { list: "t-centre-list", maxlength: "100", placeholder: "e.g. GIL-MKT" }, onInput: (v) => { data.costCentre = v; } }),
        );
        const centres = node("datalist");
        centres.id = "t-centre-list";
        centres.append(...tk.centres.map((c) => new Option(c.name, c.code)));
        grid.append(centres);
        body.append(grid, node("p", "cx-wiz-sub", "Amounts, if you know them"), shell.wizLines(data.lines, { max: 40, emptyNote: "No amounts yet: finance prices it from the documents." }));
      },
      check() {
        if (!data.description.trim()) throw new Error("Say what the invoice should cover.");
      },
    },
    {
      label: "Documents",
      title: "Attach the supporting documents",
      lead: "Terms of reference, the proposal, the contract, or a delivery note: whatever finance needs to raise the invoice.",
      render(body) {
        const host = node("section");
        body.append(host);
        files = shell.filesPanel(host);
        files.show("request", record.id);
      },
    },
    {
      label: "Review",
      title: "Check it over",
      lead: "Finance is told as soon as you send it. You can follow it here, and on the Tracker.",
      render(body) {
        body.append(shell.wizSummary([
          ["Client", data.clientName],
          ["Client email", data.clientEmail],
          ["The work", data.description],
          ["Needed by", dayOf(data.neededBy)],
          ["Cost centre", data.costCentre],
          ["Estimate", data.lines.length ? `GHS ${gh(linesTotal(data.lines.map((l) => ({ quantity: l.qty, unitPrice: l.unitPrice }))))} before tax` : "To be priced by finance"],
        ]));
      },
    },
  ];
  let sent = false;
  const saved = await shell.stepForm({
    title: existing ? `Change ${existing.number || "the ticket"}` : "New invoice ticket",
    steps,
    data,
    finishLabel: "Send to finance",
    skipLabel: "Save as a draft",
    skip: async () => {
      await save();
      await loadList();
      await openTicket(record.id);
    },
    finish: async () => {
      await save();
      sent = true;
      return shell.call("POST", `/api/invoice-requests/${record.id}/submit`, {});
    },
  });
  async function save() {
    const fresh = await shell.call("GET", `/api/invoice-requests/${record.id}`);
    return shell.call("PUT", `/api/invoice-requests/${record.id}`, {
      expectedUpdatedAt: fresh.updatedAt,
      clientId: data.clientId,
      clientName: data.clientName.trim(),
      clientEmail: data.clientEmail.trim(),
      description: data.description.trim(),
      neededBy: data.neededBy,
      costCentre: data.costCentre.trim(),
      notes: data.notes,
      lines: data.lines.filter((l) => l.description || l.unitPrice).map((l) => ({ description: l.description, quantity: String(l.qty || "1").replace(/,/g, ""), unitPrice: String(l.unitPrice || "").replace(/,/g, "") })),
    });
  }
  if (saved && sent) {
    await loadList();
    show(saved);
    shell.toast(`${saved.number} sent to finance.`);
    return;
  }
  if (!saved && !existing) {
    // Closed without saving: an untouched draft goes; one with files stays as a draft.
    const fresh = await shell.call("GET", `/api/invoice-requests/${record.id}`).catch(() => null);
    if (fresh && fresh.status === "draft" && !fresh.clientName) await loadList();
    else await loadList();
  }
}

window.startDesk = async () => {
  const unit = await S().load();
  if (!unit) return;
  const [clients, centres] = await Promise.all([
    S().call("GET", "/api/clients").catch(() => ({ clients: [] })),
    S().call("GET", "/api/projects").catch(() => ({ projects: [] })),
  ]);
  tk.clients = clients.clients || [];
  tk.centres = (centres.projects || []).filter((p) => p.active);
  const canRaise = S().atLeast("staff");
  for (const id of ["new-ticket", "empty-new"]) {
    $t(id).hidden = !canRaise;
    $t(id).onclick = () => guidedTicket().catch((err) => S().toast(err.message, "warn"));
  }
  const views = S().savedViews($t("ticket-views"), "tickets", () => ({ q: $t("ticket-search").value, stage: document.querySelector("#ticket-filters [data-f=stage]").value }), (v) => {
    $t("ticket-search").value = v.q || "";
    document.querySelector("#ticket-filters [data-f=stage]").value = v.stage || "";
    paintList();
  });
  for (const x of [$t("ticket-search"), document.querySelector("#ticket-filters [data-f=stage]")]) x.addEventListener("input", () => { paintList(); views.remember(); });
  await loadList();
  const wanted = new URLSearchParams(location.search).get("open");
  if (wanted) {
    history.replaceState(null, "", location.pathname);
    await openTicket(wanted).catch(() => undefined);
  }
  // Live: when someone moves a ticket, the list and the open ticket follow.
  addEventListener("centra:changed", async (event) => {
    if (!(event.detail || []).some((c) => c.kind === "request" || c.kind === "invoice")) return;
    await loadList().catch(() => undefined);
    if (tk.current && !document.querySelector("dialog[open]")) await openTicket(tk.current.id).catch(() => undefined);
  });
  S().addExport([{
    label: "Invoice tickets",
    run: async () => ({
      name: "Invoice-tickets",
      headers: ["Ticket", "Client", "Work", "Cost centre", "Raised by", "Raised on", "Where it is", "Invoice", "Invoice state", "Payment", "Delivered"],
      rows: tk.list.map((t) => [t.number || "Draft", t.clientName, t.description, t.costCentre, t.requestedBy, String(t.createdAt).slice(0, 10), t.stage >= 0 ? tk.stages[t.stage] : STATUS_SAID[t.status], t.invoiceNumber || "", t.invoiceStatus || "", t.payment, t.deliveredOn]),
    }),
  }]);
};
