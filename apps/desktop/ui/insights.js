"use strict";

function money(value) {
  return Number(value || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function bar(label, value, max, tone) {
  const row = document.createElement("div");
  row.className = "insight-row";
  const name = document.createElement("span");
  name.textContent = label;
  const track = document.createElement("span");
  track.className = "insight-track";
  const fill = document.createElement("span");
  fill.className = `insight-fill ${tone}`;
  fill.style.width = max > 0 ? `${Math.max(2, (value / max) * 100)}%` : "0";
  track.append(fill);
  const figure = document.createElement("strong");
  figure.textContent = `GHS ${money(value)}`;
  row.append(name, track, figure);
  return row;
}

window.startDesk = async () => {
  await window.DeskShell.load();
  const group = await window.DeskShell.call("GET", "/api/group", undefined, "");
  const units = (group.units || []).filter((u) => Number(u.own.invoices) || Number(u.own.requests) || Number(u.own.invoiced) || Number(u.own.expenditurePaid));
  const host = document.getElementById("chart");
  host.replaceChildren();
  const extra = await window.DeskShell.call("GET", "/api/insights", undefined, "").catch(() => null);
  if (extra) {
    const age = document.createElement("section");
    const title = document.createElement("h2");
    title.textContent = "Invoices not yet received";
    age.append(title);
    const labels = [
      ["Not yet due", extra.ageing.current],
      ["1–30 days late", extra.ageing.d30],
      ["31–60 days late", extra.ageing.d60],
      ["61–90 days late", extra.ageing.d90],
      ["More than 90 days late", extra.ageing.older],
    ];
    for (const [label, value] of labels) {
      const p = document.createElement("p");
      p.textContent = `${label}: GHS ${money(value)}`;
      age.append(p);
    }
    const pipe = document.createElement("p");
    const steps = Object.entries(extra.pipeline || {}).map(([status, count]) => `${status} ${count}`).join(", ");
    pipe.textContent = steps ? `Expenditure this year: ${steps}.` : "No expenditure requests this year.";
    const tax = document.createElement("p");
    tax.textContent = `NHIL, GETFund and VAT on issued invoices this year: GHS ${money(extra.taxToRemit)}. This is not a GRA filing.`;
    age.append(pipe, tax);
    host.append(age);
  }
  if (!units.length && !extra) {
    host.textContent = "Nothing has been issued or requested this year in the units you can see.";
    return;
  }
  const max = Math.max(...units.flatMap((u) => [Number(u.own.invoiced), Number(u.own.received), Number(u.own.expenditurePaid), Number(u.own.expenditurePending)]), 1);
  for (const unit of units) {
    const block = document.createElement("section");
    const title = document.createElement("h2");
    title.textContent = unit.name;
    block.append(title);
    block.append(
      bar("Invoiced", Number(unit.own.invoiced), max, "in"),
      bar("Received", Number(unit.own.received), max, "got"),
      bar("Expenditure pending", Number(unit.own.expenditurePending), max, "wait"),
      bar("Expenditure paid", Number(unit.own.expenditurePaid), max, "paid"),
    );
    host.append(block);
  }
};
