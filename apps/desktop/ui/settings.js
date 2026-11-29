"use strict";

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const settings = await window.DeskShell.call("GET", "/api/settings");
  const legal = !settings.serviceOf;
  document.getElementById("settings-lead").textContent = legal
    ? `${unit.name} keeps its own legal details.`
    : `${unit.name} uses the legal details of ${settings.serviceOf}. VAT switches are saved on that company.`;
  const vat = document.getElementById("set-vat");
  const online = document.getElementById("set-vat-online");
  vat.checked = Boolean(settings.vatRegistered);
  online.checked = Boolean(settings.onlineVatPayments);
  const canSave = window.DeskShell.atLeast("finance") && legal;
  vat.disabled = !canSave;
  online.disabled = !canSave;
  document.querySelector("#settings-form button").hidden = !canSave;
  document.getElementById("settings-form").onsubmit = async (event) => {
    event.preventDefault();
    await window.DeskShell.call("PUT", "/api/settings", { ...settings, vatRegistered: vat.checked, onlineVatPayments: online.checked });
    document.getElementById("settings-status").textContent = "Saved.";
  };
};
