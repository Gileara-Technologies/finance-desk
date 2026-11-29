"use strict";

function money(value) {
  return Number(value || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

let lines = [];

function paint(data) {
  document.getElementById("budget-note").textContent = data.assumption;
  const host = document.getElementById("budget-figures");
  const overIncome = Number(data.variance.income) < 0;
  const overSpend = Number(data.variance.spend) < 0;
  const show = (value) => window.DeskShell.money(value);
  host.textContent = `${data.unitName}, ${data.year}. Income budget ${show(data.budget.income)}, actual ${show(data.actual.income)}${overIncome ? " — over the income budget" : ""}. Spend budget ${show(data.budget.spend)}, actual ${show(data.actual.spend)}${overSpend ? " — over the spend budget" : ""}.`;
  lines = data.lines || [];
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const data = await window.DeskShell.call("GET", "/api/budget");
  paint(data);
  const form = document.getElementById("budget-form");
  form.hidden = !window.DeskShell.atLeast("finance");
  form.onsubmit = async (event) => {
    event.preventDefault();
    lines.push({
      name: document.getElementById("line-name").value,
      kind: document.getElementById("line-kind").value,
      amount: document.getElementById("line-amount").value,
    });
    await window.DeskShell.call("PUT", "/api/budget", { year: data.year, lines });
    paint(await window.DeskShell.call("GET", "/api/budget"));
    document.getElementById("budget-status").textContent = "Saved. This does not block an invoice or a payment.";
    form.reset();
  };
};
