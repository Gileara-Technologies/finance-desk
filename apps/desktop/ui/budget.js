"use strict";

let lines = [];
let year = null;
/** The budget on screen, for Export. */
let lastBudget = null;
/** The line being changed in the form, or -1 when adding a new one. */
let editing = -1;

const byId = (id) => document.getElementById(id);

function status(text) {
  byId("budget-status").textContent = text || "";
}

function startEditing(index) {
  const line = lines[index];
  editing = index;
  byId("line-name").value = line.name;
  byId("line-kind").value = line.kind;
  byId("line-amount").value = line.amount;
  byId("line-save").textContent = "Save line";
  byId("line-cancel").hidden = false;
  status(`Changing ${line.name}.`);
  byId("line-name").focus();
}

function stopEditing() {
  editing = -1;
  byId("budget-form").reset();
  byId("line-save").textContent = "Add line and save";
  byId("line-cancel").hidden = true;
}

function smallButton(label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "fd-btn quiet";
  button.textContent = label;
  button.onclick = () => onClick(button);
  return button;
}

function paint(data) {
  year = data.year;
  lastBudget = data;
  byId("budget-note").textContent = data.assumption;
  const host = byId("budget-figures");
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
      li.append(
        smallButton("Edit", () => startEditing(index)),
        smallButton("Remove", (button) => save(window.DeskLogic.removeLine(lines, index), button, `${line.name} removed.`)),
      );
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
    stopEditing();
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
  window.DeskShell.addExport([{
    label: "Budget",
    run: () => {
      const b = lastBudget;
      return {
        name: `Budget-for-${b.year}`,
        headers: ["Line", "Kind", "Budget (GHS)"],
        rows: [
          ...b.lines.map((l) => [l.name, l.kind === "income" ? "Income" : "Spend", l.amount]),
          [],
          ["Income: budget", "", b.budget.income],
          ["Income: actual", "", b.actual.income],
          ["Spend: budget", "", b.budget.spend],
          ["Spend: actual", "", b.actual.spend],
        ],
      };
    },
  }]);
  const form = byId("budget-form");
  form.hidden = !window.DeskShell.atLeast("finance");
  byId("line-cancel").onclick = () => {
    stopEditing();
    status("");
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const checked = window.DeskLogic.budgetLine(byId("line-name").value, byId("line-kind").value, byId("line-amount").value);
    if (checked.error) {
      status(checked.error);
      return;
    }
    const done = editing >= 0 ? `${checked.line.name} changed.` : "Saved.";
    await save(window.DeskLogic.putLine(lines, editing, checked.line), byId("line-save"), done);
  };
};
