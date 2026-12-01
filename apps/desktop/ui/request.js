"use strict";

const byId = (id) => document.getElementById(id);
const DRAFT_KEY = "financeDesk.requestDraft";
const FIELDS = { client: "req-client", what: "req-what", by: "req-by", wanted: "req-wanted", line: "req-line", price: "req-price" };

/** The saved clients of this unit, and the request being changed (null when raising a new one). */
let clients = [];
let editing = null;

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

function readForm() {
  return Object.fromEntries(Object.entries(FIELDS).map(([key, id]) => [key, byId(id).value]));
}

function fillForm(values) {
  for (const [key, id] of Object.entries(FIELDS)) if (typeof values[key] === "string") byId(id).value = values[key];
  showClientHint();
}

/** Say whether the typed name is a saved client, so the invoice will carry their TIN and address. */
function showClientHint() {
  const saved = window.DeskLogic.matchClient(clients, byId("req-client").value);
  byId("req-client-hint").textContent = saved
    ? `Saved client${saved.tin ? `, TIN ${saved.tin}` : ""}${saved.withholdingAgent ? ", withholding agent" : ""}. The invoice uses their saved details.`
    : byId("req-client").value.trim()
      ? "Not a saved client. Finance will add their TIN and address."
      : "";
}

async function loadClients() {
  const data = await window.DeskShell.call("GET", "/api/clients").catch(() => ({ clients: [] }));
  clients = data.clients || [];
  const list = byId("req-clients");
  list.replaceChildren(...clients.map((c) => {
    const option = document.createElement("option");
    option.value = c.name;
    return option;
  }));
}

function startEditing(row) {
  editing = row;
  fillForm(window.DeskLogic.formFromRequest(row));
  const banner = byId("req-editing");
  banner.hidden = false;
  banner.textContent = row.status === "returned"
    ? `Changing ${row.number}. Finance sent it back${row.notes ? `: ${row.notes}` : "."} Send it again when it is right. The reference stays the same.`
    : `Changing ${row.number || "a draft that was not sent"}.`;
  byId("req-send").textContent = row.status === "returned" ? "Send again" : "Send to finance";
  byId("req-cancel").hidden = false;
  byId("request-form").scrollIntoView({ behavior: "smooth", block: "start" });
}

function stopEditing() {
  editing = null;
  byId("request-form").reset();
  byId("req-editing").hidden = true;
  byId("req-send").textContent = "Send to finance";
  byId("req-cancel").hidden = true;
  showClientHint();
}

async function loadList() {
  const data = await window.DeskShell.call("GET", "/api/invoice-requests");
  const list = byId("req-list");
  list.replaceChildren();
  const isFinance = window.DeskShell.atLeast("finance");
  const canWrite = window.DeskShell.atLeast("staff");
  for (const row of data.requests || []) {
    const li = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${row.number || "Draft"} · ${row.clientName || "No client"} · ${row.status}${row.documentNumber ? " · " + row.documentNumber : ""}`;
    li.append(text);
    if (row.id) li.append(actionButton("Files", true, async () => window.DeskShell.filesDialog("request", row.id, `Files on ${row.number || "this draft"}`)));
    if (row.id) li.append(actionButton("Comments", true, async () => window.DeskShell.commentsDialog("request", row.id, `Comments on ${row.number || "this draft"}`)));
    if (canWrite && window.DeskLogic.canEditRequest(row, window.DeskShell.email, isFinance)) {
      li.append(actionButton(row.status === "returned" ? "Correct" : "Change", true, async () => startEditing(row)));
    }
    if (isFinance && (row.status === "waiting" || row.status === "proforma")) {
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
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify(readForm()));
}

/** After switching unit, put back what the person typed and carry on with the request. */
function restoreDraft() {
  const raw = sessionStorage.getItem(DRAFT_KEY);
  sessionStorage.removeItem(DRAFT_KEY);
  if (!raw) return false;
  try {
    fillForm(JSON.parse(raw));
    return true;
  } catch {
    return false;
  }
}

/** Save the form to a new request (or the one being changed), then send it to finance. */
async function send(button) {
  button.disabled = true;
  say("Sending to finance…");
  let id = editing ? editing.id : null;
  try {
    const payload = window.DeskLogic.requestFromForm(readForm(), clients, editing ? editing.lines : []);
    if (editing && editing.updatedAt) payload.expectedUpdatedAt = editing.updatedAt;
    if (!id) id = (await window.DeskShell.call("POST", "/api/invoice-requests")).id;
    await window.DeskShell.call("PUT", `/api/invoice-requests/${id}`, payload);
    const sent = await window.DeskShell.call("POST", `/api/invoice-requests/${id}/submit`);
    say(`${sent.number} is with finance. It is not an invoice number.`);
    stopEditing();
  } catch (err) {
    say(id && !editing ? `${err.message} The request was kept as a draft. Use Change to finish it.` : err.message);
  } finally {
    button.disabled = false;
    await loadList().catch(() => undefined);
  }
}

window.startDesk = async () => {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const form = byId("request-form");
  const submit = byId("req-send");
  byId("req-client").addEventListener("input", showClientHint);
  byId("req-cancel").onclick = () => {
    stopEditing();
    say("");
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    // A request being changed already belongs to this unit.
    if (!editing) {
      const part = await window.DeskShell.pickPart();
      if (!part) return;
      if (part !== window.DeskShell.unitId()) {
        keepDraft();
        localStorage.setItem("financeDesk.unit", part);
        sessionStorage.setItem("financeDesk.afterPick", "request");
        location.reload();
        return;
      }
    }
    await send(submit);
  };
  const resumed = sessionStorage.getItem("financeDesk.afterPick") === "request";
  sessionStorage.removeItem("financeDesk.afterPick");
  await loadClients();
  const restored = restoreDraft();
  await loadList();
  if (resumed && restored && form.checkValidity()) await send(submit);
};
