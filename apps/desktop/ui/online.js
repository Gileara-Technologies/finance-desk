"use strict";

// Online payments through Paystack: every payment with its fee and net, refunds, and payouts.
const op = { data: null };
const $o = (id) => document.getElementById(id);
const S = () => window.DeskShell;
const gh = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CHANNEL = { mobile_money: "Mobile money", card: "Card", bank_transfer: "Bank transfer", bank: "Bank", ussd: "USSD" };

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function stateOf(p) {
  if (p.refund === "processed") return ["Refunded", "chip"];
  if (p.refund) return ["Refund in progress", "chip warn"];
  if (p.status === "paid") return ["Paid", "chip ok"];
  if (p.status === "refused") return ["Refused: refund it", "chip bad"];
  return ["Failed", "chip"];
}

async function load() {
  op.data = await S().call("GET", "/api/online-payments");
  const d = op.data;
  $o("op-company").textContent = `Online payments · ${d.company}`;
  if (!d.enabled) $o("op-lead").textContent = "Paystack is not set up for this company yet. Once its secret key is added on the server, clients can pay invoices online and the payments show here.";
  const k = $o("op-kpis");
  k.replaceChildren();
  for (const [label, value, sub] of [["Collected", d.totals.gross, "Paid online, not refunded"], ["Paystack fees", d.totals.fees, "In the books as a cost"], ["Net to the bank", d.totals.net, "What Paystack pays out"], ["To refund", String(d.payments.filter((p) => p.status === "refused" && !p.refund).length), "Refused payments"]]) {
    const box = el("div", "dash-card");
    box.append(el("span", "dash-card-label", label), el("strong", "", label === "To refund" ? value : `GHS ${gh(value)}`), el("span", "muted", sub));
    k.append(box);
  }
  paint();
}

function paint() {
  const f = $o("op-filter").value;
  const rows = op.data.payments.filter((p) => !f || (f === "refund" ? Boolean(p.refund) : f === "failed" ? p.status === "failed" : p.status === f && !p.refund));
  const body = $o("op-table").querySelector("tbody");
  body.replaceChildren();
  for (const p of rows) {
    const tr = el("tr", p.status === "refused" && !p.refund ? "warn-row" : "");
    const inv = el("td", "wrap");
    if (p.invoiceId) {
      const a = el("a", "", p.invoiceNumber || "Invoice");
      a.href = `index.html?open=${encodeURIComponent(p.invoiceId)}`;
      inv.append(a, el("div", "muted small", p.client));
    } else inv.textContent = "-";
    const [said, cls] = stateOf(p);
    const state = el("td");
    state.append(el("span", cls, said));
    if (p.note && p.status !== "paid") state.append(el("div", "muted small", p.note));
    const act = el("td");
    if (p.canRefund) {
      const b = el("button", "quiet cx-btn-sm", "Refund");
      b.type = "button";
      b.onclick = () => refund(p).catch((err) => { $o("op-status").textContent = err.message; });
      act.append(b);
    }
    tr.append(el("td", "", String(p.at || "").slice(0, 16).replace("T", " ")), inv, el("td", "wrap", p.payer), el("td", "", CHANNEL[p.channel] || p.channel || "-"), el("td", "num", gh(p.amount)), el("td", "num", gh(p.fee)), el("td", "num", gh(p.net)), state, act);
    body.append(tr);
  }
  if (!rows.length) {
    const tr = el("tr");
    const td = el("td", "muted", op.data.payments.length ? "Nothing matches." : "No online payments yet.");
    td.colSpan = 9;
    tr.append(td);
    body.append(tr);
  }
  S().labelCells($o("op-table"));
}

async function refund(p) {
  const done = await S().formDialog(`Refund GHS ${gh(p.amount)} to ${p.payer}?`, `The full amount goes back through Paystack, usually within a few days.${p.status === "paid" ? ` The payment comes off ${p.invoiceNumber}, which then shows the amount as owed again.` : ""} This cannot be undone from Centra.`, [
    { name: "reason", label: "Why", attrs: { required: "", maxlength: "300", placeholder: "e.g. Paid twice; the bank transfer arrived first" }, focus: true },
  ], "Refund it", (v) => S().call("POST", `/api/online-payments/${encodeURIComponent(p.reference)}/refund`, v));
  if (!done) return;
  $o("op-status").textContent = "Refund started. Paystack confirms when it is done.";
  await load();
}

async function loadSettlements() {
  const d = await S().call("GET", "/api/online-payments/settlements").catch((err) => ({ settlements: [], error: err.message }));
  const body = $o("op-settlements").querySelector("tbody");
  body.replaceChildren();
  for (const s of d.settlements) {
    const tr = el("tr");
    for (const [t, c] of [[s.settledOn, ""], [s.status, ""], [gh(s.total), "num"], [gh(s.fees), "num"], [gh(s.net), "num"]]) tr.append(el("td", c, t));
    body.append(tr);
  }
  if (!d.settlements.length) {
    const tr = el("tr");
    const td = el("td", "muted", d.error || (d.enabled === false ? "Paystack is not set up for this company." : "No payouts yet."));
    td.colSpan = 5;
    tr.append(td);
    body.append(tr);
  }
}

window.startDesk = async () => {
  const unit = await S().load();
  if (!unit) return;
  $o("op-filter").onchange = paint;
  await load();
  await loadSettlements();
  addEventListener("centra:changed", (event) => {
    if ((event.detail || []).some((c) => c.kind === "invoice")) load().catch(() => undefined);
  });
  S().addExport([{
    label: "Online payments",
    run: async () => ({
      name: "Online-payments",
      headers: ["When", "Reference", "Invoice", "Client", "Paid by", "Channel", "Amount (GHS)", "Fee (GHS)", "Net (GHS)", "State", "Refund"],
      rows: op.data.payments.map((p) => [String(p.at).slice(0, 16), p.reference, p.invoiceNumber || "", p.client, p.payer, CHANNEL[p.channel] || p.channel, Number(p.amount), Number(p.fee), Number(p.net), p.status, p.refund]),
    }),
  }]);
};
