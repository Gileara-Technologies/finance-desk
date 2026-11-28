"use strict";
// Group view (figures rolled up the unit tree) and, for admins, units and people.

const byId = (id) => document.getElementById(id);
const shell = () => window.DeskShell;
const ghs = (v) => Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function status(id, text, kind = "") {
  const el = byId(id);
  el.textContent = text || "";
  el.className = `status-line ${kind}`;
}

function cell(text, cls) {
  const td = document.createElement("td");
  td.textContent = text;
  if (cls) td.className = cls;
  return td;
}

async function renderGroup() {
  const data = await shell().call("GET", "/api/group", undefined, "");
  byId("group-year").textContent = String(data.year);
  const body = byId("group-table").querySelector("tbody");
  body.replaceChildren();
  if (!data.units.length) {
    status("group-status", "Nothing to show yet.");
    return;
  }
  const byUnit = new Map(data.units.map((u) => [u.id, u]));
  const ordered = shell().ordered().filter((u) => byUnit.has(u.id)).map((u) => byUnit.get(u.id));
  const minDepth = Math.min(...ordered.map((u) => shell().depth(u)));
  for (const u of ordered) {
    const hasChildren = ordered.some((c) => c.parentId === u.id);
    const f = hasChildren ? u.total : u.own;
    const tr = document.createElement("tr");
    tr.className = `lvl-${Math.min(3, shell().depth(u) - minDepth)}`;
    const name = cell(`${u.name} (${u.prefix})`);
    if (hasChildren) {
      const own = document.createElement("div");
      own.className = "muted";
      own.textContent = `Total with units below. Own: ${u.own.invoices} invoices, GHS ${ghs(u.own.invoiced)}`;
      name.append(own);
    }
    tr.append(
      name,
      cell(String(f.invoices)),
      cell(ghs(f.invoiced)),
      cell(ghs(f.received)),
      cell(ghs(f.outstanding)),
      cell(String(f.requests)),
      cell(ghs(f.expenditurePending)),
      cell(ghs(f.expenditureApproved)),
      cell(ghs(f.expenditurePaid)),
    );
    body.append(tr);
  }
  status("group-status", "");
}

function fillUnitSelect(select, units, filter = () => true) {
  select.replaceChildren();
  const minDepth = Math.min(...shell().units.map((u) => shell().depth(u)));
  for (const u of units.filter(filter)) {
    const o = document.createElement("option");
    o.value = u.id;
    o.textContent = `${"\u2003".repeat(Math.max(0, shell().depth(u) - minDepth))}${u.name} (${u.prefix})`;
    select.append(o);
  }
}

async function renderPeople() {
  const list = byId("people-list");
  list.replaceChildren();
  const { people } = await shell().call("GET", "/api/people", undefined, "");
  const names = new Map(shell().units.map((u) => [u.id, u.name]));
  if (!people.length) {
    const li = document.createElement("li");
    li.textContent = "No one yet.";
    list.append(li);
  }
  for (const p of people) {
    for (const r of p.roles) {
      const li = document.createElement("li");
      const who = document.createElement("span");
      who.textContent = `${p.name ? `${p.name} · ` : ""}${p.email} — ${r.role} on ${names.get(r.unitId) || r.unitId}`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "fd-btn danger";
      remove.textContent = "Remove";
      remove.addEventListener("click", async () => {
        if (!confirm(`Remove ${p.email}'s ${r.role} role on ${names.get(r.unitId) || r.unitId}?`)) return;
        try {
          const res = await shell().call("POST", "/api/people/revoke", { email: p.email, unitId: r.unitId }, "");
          status("person-status", res.remainingRoles ? "Role removed." : "Role removed. They have no roles left, so their sessions ended.", "ok");
          await renderPeople();
        } catch (err) {
          status("person-status", err.message, "error");
        }
      });
      li.append(who, remove);
      list.append(li);
    }
  }
}

/** Shrink an image so it fits D1's per-statement limit: PNG up to 600 px, then JPEG if still large. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That image could not be read. Use a PNG or JPEG."));
      i.src = url;
    });
    for (const max of [600, 480, 360, 240]) {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL("image/png");
      if (png.length - 22 < 88_000) return { contentType: "image/png", data: png.split(",")[1] };
    }
    throw new Error("The image is still too large after shrinking. Use a simpler PNG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function wireAdmin() {
  const adminUnits = shell().ordered().filter((u) => u.role === "admin");
  fillUnitSelect(byId("unit-parent"), adminUnits);
  fillUnitSelect(byId("asset-unit"), adminUnits);
  fillUnitSelect(byId("person-unit"), adminUnits);
  const legalToggle = () => {
    const parent = shell().units.find((u) => u.id === byId("unit-parent").value);
    byId("unit-legal-label").hidden = !(parent && parent.kind === "holding");
  };
  byId("unit-parent").addEventListener("change", legalToggle);
  legalToggle();

  byId("unit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const unit = await shell().call("POST", "/api/units", {
        parentId: byId("unit-parent").value,
        name: byId("unit-name").value,
        prefix: byId("unit-prefix").value.toUpperCase(),
        legalName: byId("unit-legal").value,
      }, "");
      status("unit-status", `${unit.name} added with prefix ${unit.prefix}. It is in the unit switcher now.`, "ok");
      e.target.reset();
      await shell().load();
      wireLists();
      await renderGroup();
    } catch (err) {
      status("unit-status", err.message, "error");
    }
  });

  byId("asset-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = byId("asset-file").files[0];
    if (!file) return;
    try {
      status("asset-status", "Shrinking and uploading…");
      const image = await shrink(file);
      await shell().call("PUT", `/api/units/${encodeURIComponent(byId("asset-unit").value)}/assets/${byId("asset-name").value}`, image, "");
      status("asset-status", "Saved. New documents for that unit (and units below it without their own) use it.", "ok");
      e.target.reset();
    } catch (err) {
      status("asset-status", err.message, "error");
    }
  });

  byId("person-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await shell().call("PUT", "/api/people", {
        email: byId("person-email").value,
        name: byId("person-name").value,
        unitId: byId("person-unit").value,
        role: byId("person-role").value,
      }, "");
      status("person-status", "Saved. They can sign in with an emailed code now.", "ok");
      e.target.reset();
      byId("person-role").value = "staff";
      await renderPeople();
    } catch (err) {
      status("person-status", err.message, "error");
    }
  });
}

function wireLists() {
  const adminUnits = shell().ordered().filter((u) => u.role === "admin");
  for (const id of ["unit-parent", "asset-unit", "person-unit"]) fillUnitSelect(byId(id), adminUnits);
}

window.startDesk = async () => {
  try {
    const unit = await shell().load();
    if (!unit) return;
    byId("brand-legal").textContent = unit.name;
    await renderGroup();
    if (shell().isAdminAnywhere()) {
      byId("admin").hidden = false;
      wireAdmin();
      await renderPeople();
    }
  } catch (err) {
    status("group-status", err.message, "error");
  }
};
