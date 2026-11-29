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
  if (!units.length) {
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
