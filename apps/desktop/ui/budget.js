"use strict";

let lines = [];
let year = null;

function status(text) {
  document.getElementById("budget-status").textContent = text || "";
}

function paint(data) {
  year = data.year;
  document.getElementById("budget-note").textContent = data.assumption;
  const host = document.getElementById("budget-figures");
  const overIncome = Number(data.variance.income) < 0;
  const overSpend = Number(data.variance.spend) < 0;
  const show = (value) => window.DeskShell.money(value);
  const summary = document.createElement("p");
  summary.textContent = `${data.unitName}, ${data.year}. Income budget ${show(data.budget.income)}, actual ${show(data.actual.income)}${overIncome ? " — over the income budget" : ""}. Spend budget ${show(data.budget.spend)}, actual ${show(data.actual.spend)}${overSpend ? " — over the spend budget" : ""}.`;
  lines = data.lines || [];
  const list = document.createElement("ul");
  list.className = "dash-list";
  const canEdit = window.DeskShell.atLeast("finance");
  lines.forEach((line, index) => {
    const li = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${line.name} · ${line.kind === "income" ? "Income" : "Spend"} · ${show(line.amount)}`;
    li.append(text);
    if (canEdit) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "fd-btn quiet";
      remove.textContent = "Remove";
      remove.onclick = () => save(lines.filter((_, i) => i !== index), remove, `${line.name} removed.`);
      li.append(remove);
    }
    list.append(li);
  });
  host.replaceChildren(summary, list);
}

/** Save the whole list. The screen only changes once the server has accepted it. */
async function save(next, button, done) {
  if (!next.length) {
    status("A budget needs at least one line. Add the new line first, then remove this one.");
    return false;
  }
  button.disabled = true;
  try {
    await window.DeskShell.call("PUT", "/api/budget", { year, lines: next });
    paint(await window.DeskShell.call("GET", "/api/budget"));
    status(`${done} This does not block an invoice or a payment.`);
    return true;
  } catch (err) {
    status(err.message);
    return false;
  } finally {
    button.disabled = false;
  }
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  paint(await window.DeskShell.call("GET", "/api/budget"));
  const form = document.getElementById("budget-form");
  form.hidden = !window.DeskShell.atLeast("finance");
  form.onsubmit = async (event) => {
    event.preventDefault();
    const line = {
      name: document.getElementById("line-name").value.trim(),
      kind: document.getElementById("line-kind").value,
      amount: document.getElementById("line-amount").value.replaceAll(",", "").trim(),
    };
    if (!/^\d+(\.\d{1,2})?$/.test(line.amount)) {
      status("Enter the amount as a number, e.g. 12500 or 12500.50.");
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    if (await save([...lines, line], button, "Saved.")) form.reset();
  };
};
