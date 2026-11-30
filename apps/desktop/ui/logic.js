// Page logic with no DOM in it, shared by the pages and tested in Node (apps/desktop/test).
// In the app it is window.DeskLogic; in tests it is require("../ui/logic.js").
(function (root) {
  "use strict";

  const MOVING = ["endorsement", "ops", "submitted", "verification", "authorisation", "payment"];
  const APPROVER_STEPS = ["endorsement", "ops", "submitted"];
  const lower = (value) => String(value || "").trim().toLowerCase();

  /**
   * Expenditure counts for Home. Your own drafts and returns are always yours to finish.
   * Approvers never endorse their own request. Finance and admin see every step in flight.
   */
  function dashboardQueues(requests, role, email) {
    const me = lower(email);
    const mine = (r) => lower(r.requestedBy) === me;
    const moving = requests.filter((r) => MOVING.includes(r.status));
    const own = requests.filter((r) => mine(r) && (r.status === "returned" || r.status === "draft"));
    const queue = requests.filter((r) => {
      if (role === "finance" || role === "admin") return MOVING.includes(r.status);
      if (role === "approver") return !mine(r) && APPROVER_STEPS.includes(r.status);
      return false;
    });
    return { moving, own, queue, waiting: [...own, ...queue] };
  }

  /** "12,500.5" -> "12500.5"; anything that is not a plain amount -> null. */
  function budgetAmount(text) {
    const clean = String(text ?? "").replaceAll(",", "").trim();
    return /^\d+(\.\d{1,2})?$/.test(clean) ? clean : null;
  }

  /** A budget line from the form, or an error message. */
  function budgetLine(name, kind, amount) {
    const cleanName = String(name || "").trim();
    if (!cleanName) return { error: "Give the line a name." };
    if (cleanName.length > 80) return { error: "Keep the line name to 80 characters." };
    if (kind !== "income" && kind !== "spend") return { error: "Choose income or spend." };
    const value = budgetAmount(amount);
    if (value === null) return { error: "Enter the amount as a number, e.g. 12500 or 12500.50." };
    return { line: { name: cleanName, kind, amount: value } };
  }

  /** The list with one line put in place (index -1 adds it at the end). Never changes the input. */
  function putLine(lines, index, line) {
    if (index < 0 || index >= lines.length) return [...lines, line];
    return lines.map((existing, i) => (i === index ? line : existing));
  }

  function removeLine(lines, index) {
    return lines.filter((_, i) => i !== index);
  }

  /** Documents\FinanceDesk\<Subsidiary>\<Unit>\<kind>: the chain below the holding company. */
  function folderPath(path, kind) {
    const names = path && path.length ? path : ["Unassigned"];
    const below = names.length > 1 ? names.slice(1) : names;
    // The desktop shell refuses folder names over 60 characters or with other symbols.
    const clean = below.map((n) => String(n).replace(/[^\p{L}\p{N} &\-_,'()]/gu, "").slice(0, 60).trim() || "Unit");
    return [...clean.slice(-3), kind];
  }

  /** The saved client whose name matches what was typed, ignoring case and spaces at the ends. */
  function matchClient(clients, name) {
    const wanted = lower(name);
    if (!wanted) return null;
    return (clients || []).find((c) => lower(c.name) === wanted) || null;
  }

  /** What the request form shows for a saved request. The form edits the first line only. */
  function formFromRequest(request) {
    const first = (request.lines && request.lines[0]) || {};
    return {
      client: request.clientName || "",
      what: request.description || "",
      by: request.neededBy || "",
      wanted: request.wanted === "proforma" ? "proforma" : "official",
      line: first.description || "",
      price: first.unitPrice || "",
    };
  }

  /** The body to save from the form. Later lines on an existing request are kept as they were. */
  function requestFromForm(values, clients, existingLines) {
    const saved = matchClient(clients, values.client);
    const rest = (existingLines || []).slice(1);
    return {
      clientName: String(values.client || "").trim(),
      clientId: saved ? saved.id : "",
      description: values.what,
      neededBy: values.by,
      wanted: values.wanted,
      lines: [{ description: values.line, quantity: "1", unitPrice: String(values.price || "").replaceAll(",", "").trim() }, ...rest],
    };
  }

  /** Drafts and sent-back requests can be changed by the person who raised them, or by finance. */
  function canEditRequest(request, email, isFinance) {
    if (request.status !== "draft" && request.status !== "returned") return false;
    return Boolean(isFinance) || lower(request.requestedBy) === lower(email);
  }

  const api = { dashboardQueues, budgetAmount, budgetLine, putLine, removeLine, folderPath, matchClient, formFromRequest, requestFromForm, canEditRequest };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DeskLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
