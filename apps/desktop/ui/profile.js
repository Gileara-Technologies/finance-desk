"use strict";

window.startDesk = async () => {
  await window.DeskShell.load();
  const me = await window.DeskShell.call("GET", "/api/me", undefined, "");
  document.getElementById("profile-email").textContent = me.email;
  const list = document.getElementById("profile-units");
  list.replaceChildren();
  for (const unit of me.units || []) {
    const li = document.createElement("li");
    li.textContent = `${unit.name} · ${unit.kind} · ${unit.role}`;
    list.append(li);
  }
};
