"use strict";

const byId = (id) => document.getElementById(id);
const DRAFT_KEY = "financeDesk.requestDraft";
const FIELDS = ["req-client", "req-what", "req-by", "req-wanted", "req-line", "req-price"];

function say(text) {
  byId("req-status").textContent = text || "";
}

/** Run a click once at a time, and show the server's answer instead of failing silently. */
function guarded(button, work) {
  return async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await work();
    } catch (err) {
      say(err.message);
    } finally {
      button.disabled = false;
    }
  };
}

function actionButton(label, quiet, work) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = quiet ? "fd-btn quiet" : "fd-btn";
  button.textContent = label;
  button.onclick = guarded(button, work);
  return button;
}

/** A small in-page dialog. Resolves with the typed text (when asked for), true, or null if cancelled. */
function askDialog(title, lead, confirmLabel, wantText) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "part-dialog";
    const h = document.createElement("h2");
    h.textContent = title;
    const p = document.createElement("p");
    p.textContent = lead;
    dialog.append(h, p);
    let input = null;
    if (wantText) {
      input = document.createElement("textarea");
      input.rows = 3;
      input.maxLength = 500;
      input.style.width = "100%";
      dialog.append(input);
    }
    const actions = document.createElement("div");
    actions.className = "part-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "fd-btn quiet";
    cancel.textContent = "Cancel";
    const go = document.createElement("button");
    go.type = "button";
    go.className = "fd-btn";
    go.textContent = confirmLabel;
    let answer = null;
    cancel.onclick = () => dialog.close();
    go.onclick = () => {
      if (input && !input.value.trim()) return input.focus();
      answer = input ? input.value.trim() : true;
      dialog.close();
    };
    actions.append(cancel, go);
    dialog.append(actions);
    dialog.addEventListener("close", () => { dialog.remove(); resolve(answer); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    if (input) input.focus();
  });
}

async function act(row, action, extra = {}) {
  return window.DeskShell.call("POST", `/api/invoice-requests/${row.id}/act`, { action, ...extra });
}

async function loadList() {
  const data = await window.DeskShell.call("GET", "/api/invoice-requests");
  const list = byId("req-list");
  list.replaceChildren();
  for (const row of data.requests || []) {
    const li = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${row.number || "Draft"} · ${row.clientName || "No client"} · ${row.status}${row.documentNumber ? " · " + row.documentNumber : ""}`;
    li.append(text);
    if (window.DeskShell.atLeast("finance") && (row.status === "waiting" || row.status === "proforma")) {
      const issue = actionButton(row.status === "proforma" ? "Issue official" : "Issue", false, async () => {
        const saved = await act(row, "issue");
        say(`Issued ${saved.documentNumber}. It is not a GRA-certified invoice.`);
        await loadList();
      });
      const buttons = [issue];
      if (row.status === "waiting") {
        buttons.unshift(
          actionButton("Proforma", true, async () => {
            const saved = await act(row, "proforma");
            say(`Proforma ${saved.documentNumber} prepared.`);
            await loadList();
          }),
          actionButton("Send back", true, async () => {
            const reason = await askDialog(`Send ${row.number} back?`, "Say what finance needs before it can invoice this.", "Send back", true);
            if (!reason) return;
            await act(row, "return", { decision: reason });
            say(`${row.number} was sent back to the requester.`);
            await loadList();
          }),
        );
      }
      buttons.unshift(
        actionButton("Decline", true, async () => {
          if (!(await askDialog(`Decline ${row.number}?`, "The requester will see it as declined. It cannot be reopened.", "Decline", false))) return;
          await act(row, "decline");
          say(`${row.number} was declined.`);
          await loadList();
        }),
      );
      li.append(...buttons);
    }
    list.append(li);
  }
  if (!list.children.length) {
    const li = document.createElement("li");
    li.textContent = "No requests yet.";
    list.append(li);
  }
}

function keepDraft() {
  const values = Object.fromEntries(FIELDS.map((id) => [id, byId(id).value]));
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify(values));
}

/** After switching unit, put back what the person typed and carry on with the request. */
function restoreDraft() {
  const raw = sessionStorage.getItem(DRAFT_KEY);
  sessionStorage.removeItem(DRAFT_KEY);
  if (!raw) return false;
  try {
    const values = JSON.parse(raw);
    for (const id of FIELDS) if (typeof values[id] === "string") byId(id).value = values[id];
    return true;
  } catch {
    return false;
  }
}

async function send(button) {
  button.disabled = true;
  say("Sending to finance…");
  let created = null;
  try {
    created = await window.DeskShell.call("POST", "/api/invoice-requests");
    await window.DeskShell.call("PUT", `/api/invoice-requests/${created.id}`, {
      clientName: byId("req-client").value,
      description: byId("req-what").value,
      neededBy: byId("req-by").value,
      wanted: byId("req-wanted").value,
      lines: [{ description: byId("req-line").value, quantity: "1", unitPrice: byId("req-price").value }],
    });
    const sent = await window.DeskShell.call("POST", `/api/invoice-requests/${created.id}/submit`);
    say(`${sent.number} is with finance. It is not an invoice number.`);
    byId("request-form").reset();
  } catch (err) {
    say(created ? `${err.message} The request was kept as a draft.` : err.message);
  } finally {
    button.disabled = false;
    await loadList().catch(() => undefined);
  }
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const form = byId("request-form");
  const submit = form.querySelector('button[type="submit"], button:not([type])');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const part = await window.DeskShell.pickPart();
    if (!part) return;
    if (part !== window.DeskShell.unitId()) {
      keepDraft();
      localStorage.setItem("financeDesk.unit", part);
      sessionStorage.setItem("financeDesk.afterPick", "request");
      location.reload();
      return;
    }
    await send(submit || { disabled: false });
  };
  const resumed = sessionStorage.getItem("financeDesk.afterPick") === "request";
  sessionStorage.removeItem("financeDesk.afterPick");
  const restored = restoreDraft();
  await loadList();
  if (resumed && restored && form.checkValidity()) await send(submit || { disabled: false });
};
