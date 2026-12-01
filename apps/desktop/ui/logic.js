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

  /**
   * Rows to CSV text that Excel opens as-is: commas, quotes and line breaks are quoted, lines
   * end in CRLF, and a text cell that starts like a formula (=, +, -, @) gets a leading
   * apostrophe so a spreadsheet shows it instead of running it. Numbers are left as numbers.
   */
  function toCsv(headers, rows) {
    const cell = (value) => {
      if (value === null || value === undefined) return "";
      if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
      if (typeof value === "boolean") return value ? "Yes" : "No";
      let text = String(value);
      const numeric = /^-?\d+(\.\d+)?$/.test(text);
      if (!numeric && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    return [headers, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
  }

  /**
   * A downloaded file's name as the desktop shell will write it: letters, digits, dot, dash and
   * underscore only, at most 80 characters, keeping the extension. "Print Shop quote (2).pdf"
   * becomes "Print-Shop-quote-2.pdf".
   */
  function diskName(name) {
    const text = String(name || "");
    const dot = text.lastIndexOf(".");
    const ext = dot > 0 ? text.slice(dot).toLowerCase().replace(/[^.a-z0-9]/g, "") : "";
    const stem = (dot > 0 ? text.slice(0, dot) : text).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "") || "file";
    return `${stem.slice(0, 80 - ext.length)}${ext}`;
  }

  /** A file name for an export: Invoices-GMK-2026-11-30.csv. Only letters, digits and dashes. */
  function exportName(what, prefix, date) {
    const clean = (t) => String(t || "").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    return `${[clean(what) || "Export", clean(prefix), clean(date)].filter(Boolean).join("-").slice(0, 76)}.csv`;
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

  // ---- What's new ----------------------------------------------------------------

  const KINDS = ["added", "changed", "fixed"];
  const KIND_LABEL = { added: "New", changed: "Improved", fixed: "Fixed" };

  /** -1, 0 or 1, comparing "0.10.2" and "0.9.9" as numbers, part by part. Anything unreadable sorts first. */
  function compareVersions(a, b) {
    const parse = (v) => (/^\d+(\.\d+)*$/.test(String(v || "")) ? String(v).split(".").map(Number) : null);
    const x = parse(a);
    const y = parse(b);
    if (!x || !y) return x ? 1 : y ? -1 : 0;
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d < 0 ? -1 : 1;
    }
    return 0;
  }

  /**
   * The releases a person has not seen yet: newer than the last one they saw, and no newer
   * than the version they are running. Someone who has never seen any gets only the
   * current release, not the whole history. Newest first.
   */
  function unseenReleases(notes, lastSeen, current) {
    const shipped = (notes || []).filter((r) => compareVersions(r.version, current) <= 0).sort((a, b) => compareVersions(b.version, a.version));
    if (!shipped.length) return [];
    if (!lastSeen) return shipped.slice(0, 1);
    return shipped.filter((r) => compareVersions(r.version, lastSeen) > 0);
  }

  /** A release's items as [{ kind, label, items }] in the order New, Improved, Fixed; empty groups left out. */
  function groupItems(release) {
    return KINDS.map((kind) => ({ kind, label: KIND_LABEL[kind], items: (release.items || []).filter((i) => i.kind === kind) })).filter((g) => g.items.length);
  }

  /** Problems with changelog.json, as sentences. Empty when it is fit to ship with `version`. */
  function changelogProblems(notes, version) {
    const problems = [];
    if (!Array.isArray(notes) || !notes.length) return ["The changelog is empty."];
    if (notes[0].version !== version) problems.push(`The newest entry is ${notes[0].version}, but the app is ${version}. Add ${version} at the top.`);
    const seen = new Set();
    notes.forEach((r, i) => {
      const where = `Entry ${i + 1} (${r.version || "no version"})`;
      if (!/^\d+\.\d+\.\d+$/.test(String(r.version || ""))) problems.push(`${where}: the version must look like 1.2.3.`);
      if (seen.has(r.version)) problems.push(`${where}: this version is listed twice.`);
      seen.add(r.version);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ""))) problems.push(`${where}: the date must look like 2026-11-30.`);
      if (r.title !== undefined && (typeof r.title !== "string" || !r.title.trim() || r.title.length > 90)) problems.push(`${where}: the title must be a short sentence (up to 90 characters).`);
      if (!Array.isArray(r.items) || !r.items.length) problems.push(`${where}: it needs at least one item.`);
      for (const item of r.items || []) {
        if (!KINDS.includes(item.kind)) problems.push(`${where}: "${item.kind}" is not added, changed or fixed.`);
        if (typeof item.text !== "string" || !item.text.trim() || item.text.length > 300) problems.push(`${where}: each item needs a sentence of up to 300 characters.`);
      }
      const next = notes[i + 1];
      if (next && compareVersions(r.version, next.version) <= 0) problems.push(`${where}: versions must go newest first.`);
      if (next && String(r.date) < String(next.date)) problems.push(`${where}: dates must go newest first.`);
    });
    return problems;
  }

  const api = {
    dashboardQueues, budgetAmount, budgetLine, putLine, removeLine, folderPath, matchClient, formFromRequest, requestFromForm, canEditRequest,
    compareVersions, unseenReleases, groupItems, changelogProblems, KIND_LABEL, toCsv, exportName, diskName,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DeskLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
