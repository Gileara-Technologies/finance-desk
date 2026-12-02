const $ = (id) => document.getElementById(id);

const state = {
  settings: null,
  catalogue: [],
  catalogueSource: "",
  clients: [],
  invoices: [],
  nextNumber: "",
  current: null,
  dirty: false,
  quoteTimer: 0,
};

const sheet = $("sheet");
const toast = $("toast");

// The currency of the invoice on screen; amounts show in it.
let shownCurrency = "GHS";

function ghs(value, code = shownCurrency) {
  const [whole, frac] = Number(value).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${code} ${grouped}.${frac}`;
}

/** Cedis for 1 unit of a currency from the Bank of Ghana rates the shell loaded ("" if unknown). */
function bogRate(code) {
  const per = window.DeskShell.rates && window.DeskShell.rates.rates ? window.DeskShell.rates.rates[code] : 0;
  return per ? (1 / per).toFixed(4) : "";
}

/** Show or hide the rate box for the chosen currency. */
function showCurrency() {
  const code = $("currency").value || "GHS";
  shownCurrency = code;
  $("fx-field").hidden = code === "GHS";
  $("fx-code").textContent = code;
  const today = bogRate(code);
  $("fx-rate").placeholder = today ? `Today: ${today}` : "Bank of Ghana rate when issued";
}

function longDate(iso) {
  if (!iso) return "";
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

function uid() {
  return crypto.randomUUID();
}

function blankLine() {
  return { id: uid(), catalogueId: null, description: "", quantity: "1", unitPrice: "", unit: "each" };
}

// Finance Desk: every call goes to the shared register with the signed-in session.
async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(window.DeskAuth.server + path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...window.DeskAuth.headers(),
        "X-Unit": window.DeskShell.unitId(),
        ...(options.headers || {}),
      },
    });
  } catch {
    throw new Error("Can't reach the server. Check the internet connection and try again.");
  }
  if (response.status === 401) {
    window.DeskAuth.expired();
    throw new Error("Your session has ended. Sign in again.");
  }
  if (response.status === 204) return null;
  const type = response.headers.get("Content-Type") || "";
  const body = type.includes("json") ? await response.json() : await response.text();
  if (!response.ok) {
    const message = body && body.error ? body.error : "The invoice desk could not do that.";
    throw new Error(message);
  }
  return body;
}

function say(message) {
  toast.hidden = false;
  toast.textContent = message;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => { toast.hidden = true; }, 3200);
}

function setDirty(dirty) {
  state.dirty = dirty;
  if (dirty) state.edits = (state.edits || 0) + 1;
  $("save-state").textContent = dirty ? "Unsaved changes" : (state.current ? "Saved" : "");
  clearTimeout(state.autosaveTimer);
  if (dirty) state.autosaveTimer = setTimeout(autosave, 2500);
}

/** Drafts save themselves a few seconds after the last change. Issued invoices never change here. */
async function autosave() {
  if (!state.dirty || state.saving || !state.current || state.current.status !== "draft") return;
  if (document.querySelector("dialog[open]")) {
    state.autosaveTimer = setTimeout(autosave, 2500);
    return;
  }
  const edits = state.edits;
  state.saving = true;
  $("save-state").textContent = "Saving…";
  try {
    const invoice = await api(`/api/invoices/${state.current.id}`, { method: "PUT", body: JSON.stringify(readPayload()) });
    state.current = invoice;
    // A change made while saving keeps the page marked unsaved, and saves next.
    if (state.edits === edits) setDirty(false);
    else setDirty(true);
    if (invoice.totals) renderTotals(invoice.totals, invoice.pending);
    refreshList().catch(() => undefined);
  } catch (error) {
    $("save-state").textContent = "Not saved";
    say(error.message);
  } finally {
    state.saving = false;
  }
}

// Leaving with unsaved changes asks first.
addEventListener("beforeunload", (event) => {
  if (state.dirty && state.current && state.current.status === "draft") {
    event.preventDefault();
    event.returnValue = "";
  }
});

async function boot() {
  const unit = await window.DeskShell.load();
  if (!unit) return;
  const canWrite = window.DeskShell.atLeast("staff");
  for (const id of ["new-invoice", "empty-new"]) $(id).disabled = !canWrite;
  const data = await api("/api/bootstrap");
  state.settings = data.settings;
  state.catalogue = data.catalogue;
  state.catalogueSource = data.catalogueSource || "";
  state.clients = data.clients || [];
  state.invoices = data.invoices;
  state.invoicesMore = Boolean(data.invoicesMore);
  state.invoicesNext = data.invoicesNext || null;
  state.invoicesTotal = data.invoicesTotal ?? data.invoices.length;
  state.nextNumber = data.nextNumber;
  $("brand-legal").textContent = data.settings.serviceOf ? `${data.settings.brandName}, a service of ${data.settings.serviceOf}` : data.settings.legalName || unit.name;
  renderClientPick("");
  const invViews = window.DeskShell.savedViews($("inv-views"), "invoices", () => ({ q: $("invoice-search").value, ...Object.fromEntries([...document.querySelectorAll("#inv-filters [data-f]")].map((x) => [x.dataset.f, x.value])) }), (v) => {
    $("invoice-search").value = v.q || "";
    for (const x of document.querySelectorAll("#inv-filters [data-f]")) x.value = v[x.dataset.f] || "";
    refreshList().catch((error) => say(error.message));
  });
  let searchTimer = 0;
  for (const x of [$("invoice-search"), ...document.querySelectorAll("#inv-filters [data-f]")]) {
    x.addEventListener("input", () => {
      renderList();
      invViews.remember();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => refreshList().catch((error) => say(error.message)), 300);
    });
  }
  addEventListener("centra:online", () => { if (state.dirty) autosave(); });
  addEventListener("centra:changed", async (event) => {
    const changes = (event.detail || []).filter((c) => c.kind === "invoice");
    if (!changes.length) return;
    await refreshList().catch(() => undefined);
    if (state.current && changes.some((c) => c.recordId === state.current.id) && !state.dirty && !document.querySelector("dialog[open]")) await selectInvoice(state.current.id).catch(() => undefined);
  });
  renderList();
  addInvoiceExports();
  $("catalogue-as-of").textContent = state.catalogueSource
    || "Premium work and quotes are a custom line.";
  if (sessionStorage.getItem("financeDesk.afterPick") === "invoice") {
    sessionStorage.removeItem("financeDesk.afterPick");
    guidedInvoice().catch((error) => say(error.message));
  }
  // A link straight to one invoice (from search or a notice): index.html?open=<id>.
  const wanted = new URLSearchParams(location.search).get("open");
  if (wanted) {
    history.replaceState(null, "", location.pathname);
    selectInvoice(wanted).then(() => window.DeskShell.showPane("desk")).catch((error) => say(error.message));
  }
}

function renderList() {
  const list = $("invoice-list");
  list.replaceChildren();
  if (!state.invoices.length) {
    const empty = document.createElement("p");
    empty.className = "invoice-meta";
    empty.textContent = "No invoices yet.";
    list.append(empty);
    return;
  }
  const q = ($("invoice-search") ? $("invoice-search").value : "").trim().toLowerCase();
  const f = (k) => { const x = document.querySelector(`#inv-filters [data-f=${k}]`); return x ? x.value : ""; };
  const [status, from, to] = [f("status"), f("from"), f("to")];
  const shown = state.invoices.filter((item) => (!q || `${item.number || ""} ${item.clientName || ""}`.toLowerCase().includes(q))
    && (!status || item.status === status)
    && (!from || String(item.issuedOn || item.supplyDate || "") >= from)
    && (!to || String(item.issuedOn || item.supplyDate || "") <= to));
  if (!shown.length) {
    const none = document.createElement("p");
    none.className = "invoice-meta";
    none.textContent = "No invoice matches.";
    list.append(none);
  }
  for (const item of shown) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `invoice-item${item.status === "void" ? " void" : ""}${state.current && state.current.id === item.id ? " selected" : ""}`;
    const name = document.createElement("strong");
    name.textContent = item.clientName || "No client yet";
    const amount = document.createElement("span");
    amount.textContent = ghs(item.gross, item.currency || "GHS");
    const meta = document.createElement("span");
    meta.className = "invoice-meta";
    meta.textContent = item.number ? `${item.number}, ${item.status}` : "Draft";
    button.append(name, amount, meta);
    button.addEventListener("click", () => selectInvoice(item.id));
    list.append(button);
  }
  if (state.invoicesMore) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "quiet cx-btn-sm invoice-more";
    more.textContent = `Show more (${state.invoices.length} of ${state.invoicesTotal})`;
    more.addEventListener("click", () => {
      more.disabled = true;
      loadMoreInvoices().catch((error) => say(error.message));
    });
    list.append(more);
  }
}

async function guardDirty() {
  if (!state.dirty) return true;
  return confirm("This draft has unsaved changes. Leave it without saving?");
}

async function selectInvoice(id) {
  if (state.current && state.current.id === id) return;
  if (!(await guardDirty())) return;
  const invoice = await api(`/api/invoices/${id}`);
  showInvoice(invoice);
}

function showEmpty() {
  state.current = null;
  if (filesOnInvoice) filesOnInvoice.hide();
  if (commentsOnInvoice) commentsOnInvoice.hide();
  setDirty(false);
  sheet.hidden = true;
  $("empty").hidden = false;
  renderList();
}

function showInvoice(invoice) {
  state.current = invoice;
  $("empty").hidden = true;
  sheet.hidden = false;
  fillForm(invoice);
  setDirty(false);
  renderList();
  scheduleQuote();
}

function fillForm(invoice) {
  const locked = invoice.status !== "draft";
  $("client-name").value = invoice.client.name || "";
  $("client-address").value = invoice.client.address || "";
  $("client-tin").value = invoice.client.tin || "";
  $("client-phone").value = invoice.client.phone || "";
  $("client-email").value = invoice.client.email || "";
  $("supply-date").value = invoice.supplyDate;
  $("supply-time").value = invoice.supplyTime || "09:00";
  $("due-date").value = invoice.dueDate;
  $("terms").value = invoice.paymentTermsDays;
  $("discount").value = String(invoice.discountRate).replace(/\.00$/, "");
  $("received").value = String(invoice.amountReceived || "0").replace(/\.00$/, "");
  $("withholding").checked = Boolean(invoice.withholdingAgent);
  $("currency").value = invoice.currency || "GHS";
  $("fx-rate").value = invoice.currency && invoice.currency !== "GHS" ? (invoice.fx && invoice.fx.rate) || invoice.fxRate || "" : "";
  showCurrency();
  if (invoice.fx && invoice.fx.rate) $("fx-hint").textContent = `Fixed when issued: Bank of Ghana rate${invoice.fx.rateDate ? ` of ${invoice.fx.rateDate}` : ""}.`;
  else $("fx-hint").textContent = "Leave blank to use the Bank of Ghana rate on the day it is issued. VAT and the books stay in cedis.";
  $("notes").value = invoice.notes || "";
  renderClientPick(matchingClientId(invoice.client));
  $("doc-number").textContent = invoice.number || "Draft";
  const status = $("doc-status");
  status.hidden = !invoice.number;
  status.textContent = invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1);
  status.className = `status ${invoice.status}`;
  const banner = $("status-banner");
  banner.hidden = true;
  banner.className = "status-banner";
  if (invoice.status === "paid") {
    banner.hidden = false;
    banner.classList.add("paid");
    banner.textContent = `Paid on ${longDate(invoice.paidOn)}.`;
  } else if (invoice.status === "void") {
    banner.hidden = false;
    banner.classList.add("void");
    banner.textContent = "Void. This number is retired and must not be sent.";
  }
  const fromTicket = $("ticket-link");
  if (fromTicket) {
    fromTicket.hidden = !invoice.requestId;
    if (invoice.requestId) {
      fromTicket.replaceChildren(document.createTextNode(`Drafted from invoice ticket ${invoice.requestNumber || ""}. `));
      const a = document.createElement("a");
      a.href = `request.html?open=${encodeURIComponent(invoice.requestId)}`;
      a.textContent = "Open the ticket and its documents";
      fromTicket.append(a);
    }
  }
  const lines = invoice.lines.length ? invoice.lines : [blankLine()];
  renderLines(lines);
  renderParties();
  setLocked(locked);
  if (invoice.totals) renderTotals(invoice.totals, invoice.pending);
  renderReceipts(invoice);
  paintCredits(invoice).catch(() => undefined);
  window.DeskShell.presence("invoice", invoice.id, $("invoice-presence"), invoice.status === "draft");
  invoiceFiles().show("invoice", invoice.id);
  invoiceComments().show("invoice", invoice.id);
  paintInvoiceProject(invoice.id).catch(() => undefined);
}

let filesOnInvoice = null;
/** The Files panel under the invoice: signed delivery notes, purchase orders, contracts. */
let commentsOnInvoice = null;
function invoiceComments() {
  if (!commentsOnInvoice) commentsOnInvoice = window.DeskShell.commentsPanel(document.getElementById("invoice-comments"));
  return commentsOnInvoice;
}

function invoiceFiles() {
  if (!filesOnInvoice) filesOnInvoice = window.DeskShell.filesPanel($("invoice-files"));
  return filesOnInvoice;
}

function setLocked(locked) {
  sheet.querySelectorAll("input, textarea").forEach((field) => {
    if (field.id === "confirm-date" || field.closest("dialog")) return;
    field.disabled = locked;
  });
  $("add-catalogue").disabled = locked;
  $("add-line").disabled = locked;
  $("save-button").hidden = locked;
  $("issue-button").hidden = locked || !window.DeskShell.atLeast("finance");
  $("delete-button").hidden = locked;
  $("paid-button").hidden = state.current.status !== "issued";
  $("email-button").hidden = !((state.current.status === "issued" || state.current.status === "paid") && window.DeskShell.atLeast("finance"));
  $("void-button").hidden = !["issued", "paid"].includes(state.current.status);
  $("credit-button").hidden = !(["issued", "paid"].includes(state.current.status) && window.DeskShell.atLeast("finance"));
  $("repeat-button").hidden = !(["issued", "paid"].includes(state.current.status) && window.DeskShell.atLeast("finance"));
  sheet.querySelectorAll(".remove, .prepaid, .line-group, .include-add, .include-remove").forEach((control) => {
    control.disabled = locked;
  });
  $("received").disabled = state.current.status === "void";
  $("currency").disabled = locked;
  $("client-pick").disabled = locked;
  $("save-client").disabled = false;
  $("remove-client").disabled = false;
}

function formatPhone(value) {
  const compact = String(value || "").replace(/[^\d+]/g, "");
  const match = compact.match(/^\+233(\d{9})$/);
  if (!match) return String(value || "").trim();
  const rest = match[1];
  return `+233 ${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`;
}

function formatWallet(value) {
  const compact = String(value || "").replace(/\D/g, "");
  if (compact.length === 10 && compact.startsWith("0")) {
    return `${compact.slice(0, 3)} ${compact.slice(3, 6)} ${compact.slice(6)}`;
  }
  return formatPhone(value);
}

function phoneLines(value) {
  return String(value || "").split(/\n+/).map((line) => line.trim()).filter(Boolean).map(formatPhone);
}

function addressLines(value) {
  return String(value || "").split(/\n+/).flatMap((line) => {
    const parts = line.split(",").map((part) => part.trim()).filter(Boolean);
    if (parts.length < 2) return line.trim() ? [line.trim()] : [];
    return [parts[0], parts.slice(1).join(", ")];
  });
}

function line(className, text) {
  const row = document.createElement("p");
  row.className = className;
  row.textContent = text;
  return row;
}

function renderParties() {
  const settings = (state.current && state.current.issuer) || state.settings || {};
  const registered = Boolean(settings.vatRegistered);
  $("paper-heading").textContent = registered ? "Tax invoice" : "Invoice";
  $("legal-note").textContent = registered
    ? "VAT, NHIL and the GETFund levy are each charged on the taxable value. This is Gileara’s own tax invoice. It is not a GRA certified E-VAT invoice, and it has no QR code or fiscal signature."
    : "GILEARA TECHNOLOGIES LTD is not registered for VAT. NHIL, the GETFund levy, and VAT are not charged. This is Gileara’s own invoice. It is not a GRA certified E-VAT invoice, and it has no QR code or fiscal signature.";

  const from = $("from-block");
  from.replaceChildren();
  from.append(line("identity-name", settings.legalName || "Company name not set"));
  const place = addressLines(settings.address);
  if (place.length) {
    const address = document.createElement("p");
    address.className = "identity-address";
    place.forEach((part, index) => {
      if (index) address.append(document.createElement("br"));
      address.append(document.createTextNode(part));
    });
    from.append(address);
  }
  const facts = document.createElement("div");
  facts.className = "identity-facts";
  if (settings.tin) {
    const tin = document.createElement("p");
    tin.className = "identity-tin";
    const label = document.createElement("span");
    label.textContent = "TIN";
    const value = document.createElement("span");
    value.className = "num";
    value.textContent = settings.tin;
    tin.append(label, document.createTextNode(" "), value);
    facts.append(tin);
  }
  if (facts.childElementCount) from.append(facts);

  renderPay(settings);
  const warnings = [];
  if (!registered) warnings.push("NHIL, the GETFund levy, and VAT are not added. Turn on VAT registration in Company details after the GRA registration is done.");
  if (!settings.tin) warnings.push("Supplier TIN is blank. Fill in Company details before you send this.");
  if (!$("client-tin").value.trim() && $("client-name").value.trim()) {
    warnings.push("Buyer TIN is blank. A sale to another business needs their TIN on the invoice.");
  }
  if (!settings.bankAccountNumber && !settings.momoNumber) {
    warnings.push("There is no bank account or mobile-money number on this invoice yet.");
  }
  const box = $("warnings");
  box.replaceChildren();
  warnings.forEach((text) => {
    const p = document.createElement("p");
    p.className = "warning";
    p.textContent = text;
    box.append(p);
  });
}

function contactBlock(settings) {
  const phones = phoneLines(settings.phone);
  if (!settings.email && !phones.length) return null;
  const contact = document.createElement("div");
  contact.className = "contact-block";
  const heading = document.createElement("h3");
  heading.className = "contact-label";
  heading.textContent = "Contact us";
  contact.append(heading);
  if (settings.email) contact.append(line("identity-contact", settings.email));
  phones.forEach((phone) => contact.append(line("identity-contact num", phone)));
  return contact;
}

function renderPay(settings) {
  const pay = $("pay-block");
  pay.replaceChildren();
  const hasBank = Boolean(settings.bankName || settings.bankAccountName || settings.bankAccountNumber || settings.bankBranch);
  const hasWallet = Boolean(settings.momoNumber);
  const contact = contactBlock(settings);
  if (!hasBank && !hasWallet && !contact) {
    pay.className = "";
    const empty = document.createElement("p");
    empty.className = "pay-empty";
    empty.textContent = "Add a bank account in Company details.";
    pay.append(empty);
    return;
  }
  pay.className = "pay-slip";
  const pair = document.createElement("div");
  pair.className = "pay-pair";
  const left = document.createElement("div");
  left.className = "pay-side";
  if (contact) left.append(contact);
  const right = document.createElement("div");
  right.className = "pay-side";
  if (hasBank) {
    right.append(line("pay-label", "Bank"), line("pay-bank", settings.bankName || "Bank account"));
    if (settings.bankBranch) right.append(line("pay-branch", settings.bankBranch));
    if (settings.bankAccountName) {
      right.append(line("pay-label spaced", "Account name"), line("pay-holder", settings.bankAccountName));
    }
    if (settings.bankAccountNumber) {
      right.append(line("pay-label", "Account number"), line("pay-number", settings.bankAccountNumber));
    }
  }
  if (!hasBank && !hasWallet) right.append(line("pay-empty", "Add a bank account in Company details."));
  pair.append(left, right);
  pay.append(pair);
  const wallet = walletBand(settings);
  if (wallet) pay.append(wallet);
}

function walletBand(settings) {
  if (!settings.momoNumber) return null;
  const band = document.createElement("div");
  band.className = "pay-wallet";
  const heading = document.createElement("h3");
  heading.className = "contact-label";
  heading.textContent = "Mobile money";
  const facts = document.createElement("div");
  facts.className = "pay-wallet-facts";
  [
    ["Network", settings.momoNetwork || "Mobile money", "pay-bank"],
    ["Account name", settings.momoName, "pay-wallet-name"],
    ["Wallet number", formatWallet(settings.momoNumber), "pay-number"],
  ].forEach(([label, value, className]) => {
    if (!value) return;
    const fact = document.createElement("div");
    fact.append(line("pay-label", label), line(className, value));
    facts.append(fact);
  });
  band.append(heading, facts);
  return band;
}

const PAYING_GROUPS = [
  ["core", "Core"],
  ["addon", "Add-ons"],
  ["retainer", "Monthly retainer"],
];

function lineGroup(entry) {
  if (entry.group === "core" || entry.group === "addon" || entry.group === "retainer") return entry.group;
  const item = state.catalogue.find((row) => row.id === entry.catalogueId);
  if (item && (item.group === "core" || item.group === "addon" || item.group === "retainer")) return item.group;
  return "";
}

function renderPaying(lines) {
  const section = $("paying");
  const body = $("paying-body");
  if (!section || !body) return;
  if (document.activeElement && section.contains(document.activeElement)) {
    paintPayingPrices(lines);
    return;
  }
  body.replaceChildren();
  const buckets = { core: [], addon: [], retainer: [] };
  lines.forEach((entry) => {
    const group = lineGroup(entry);
    if (buckets[group] && (entry.description || entry.unitPrice)) buckets[group].push(entry);
  });
  const used = PAYING_GROUPS.filter(([key]) => buckets[key].length);
  section.hidden = used.length === 0;
  used.forEach(([key, title]) => {
    const group = document.createElement("section");
    group.className = "pay-group";
    const heading = document.createElement("h3");
    heading.textContent = title;
    group.append(heading);
    buckets[key].forEach((entry) => group.append(payingItem(entry)));
    if (buckets[key].length > 1) {
      const cents = buckets[key].reduce((sum, entry) => {
        const amount = lineMoney(entry);
        return sum + (amount ? Math.round(Number(amount) * 100) : 0);
      }, 0);
      const note = document.createElement("p");
      note.className = "pay-together";
      note.textContent = `Together ${ghs((cents / 100).toFixed(2))}`;
      group.append(note);
    }
    body.append(group);
  });
}

function paintPayingPrices(lines) {
  lines.forEach((entry) => {
    const price = document.querySelector(`#paying [data-line-id="${CSS.escape(entry.id)}"] .pay-item-price`);
    if (!price) return;
    const amount = lineMoney(entry);
    price.textContent = amount ? ghs(amount) : "—";
  });
}

function payingItem(entry) {
  const item = document.createElement("article");
  item.className = "pay-item";
  item.dataset.lineId = entry.id;
  const head = document.createElement("div");
  head.className = "pay-item-head";
  const name = document.createElement("p");
  name.className = "pay-item-name";
  name.textContent = entry.description || "Untitled";
  const price = document.createElement("p");
  price.className = "pay-item-price";
  const amount = lineMoney(entry);
  price.textContent = amount ? ghs(amount) : "—";
  head.append(name, price);
  item.append(head);
  const editable = !state.current || state.current.status === "draft";
  const covered = Array.isArray(entry.includes) ? entry.includes.filter(Boolean) : [];
  if (!editable) {
    if (covered.length) {
      const list = document.createElement("ul");
      list.className = "includes";
      covered.forEach((sentence) => {
        const row = document.createElement("li");
        row.textContent = sentence;
        list.append(row);
      });
      item.append(list);
    }
    return item;
  }
  const editor = document.createElement("div");
  editor.className = "include-editor";
  (covered.length ? covered : [""]).forEach((sentence) => editor.append(includeRow(entry.id, sentence)));
  const add = document.createElement("button");
  add.type = "button";
  add.className = "quiet include-add";
  add.textContent = "Add a line";
  add.addEventListener("click", () => {
    const row = includeRow(entry.id, "");
    editor.append(row);
    row.querySelector("textarea").focus();
  });
  item.append(editor, add);
  return item;
}

function includeRow(lineId, sentence) {
  const row = document.createElement("div");
  row.className = "include-row";
  const area = document.createElement("textarea");
  area.className = "include-line";
  area.rows = 2;
  area.value = sentence;
  area.setAttribute("aria-label", "What this price covers");
  area.addEventListener("input", () => syncIncludes(lineId));
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "quiet include-remove";
  remove.textContent = "Remove";
  remove.addEventListener("click", () => {
    row.remove();
    syncIncludes(lineId);
    markEdited();
  });
  row.append(area, remove);
  return row;
}

function syncIncludes(lineId) {
  const source = document.querySelector(`#line-table tr[data-id="${CSS.escape(lineId)}"]`);
  const item = document.querySelector(`#paying [data-line-id="${CSS.escape(lineId)}"]`);
  if (!source || !item) return;
  const texts = [...item.querySelectorAll("textarea.include-line")].map((field) => field.value.trim()).filter(Boolean);
  source.dataset.includes = JSON.stringify(texts);
}

function plainNumber(value) {
  return String(value ?? "")
    .trim()
    .replace(/GH₵|GHS|₵/gi, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "")
    .replace(/%$/, "");
}

function usableNumber(value, decimals) {
  const text = plainNumber(value);
  if (text === "" || text === ".") return "";
  const pattern = decimals === 2 ? /^\d+(\.\d{0,2})?$/ : /^\d+(\.\d{0,4})?$/;
  if (!pattern.test(text)) return null;
  return text.endsWith(".") ? text.slice(0, -1) : text;
}

function lineExtension(quantity, unitPrice) {
  const qty = usableNumber(quantity, 4);
  const price = usableNumber(unitPrice, 2);
  if (!qty || !price) return "";
  return (Math.round(Number(qty) * Number(price) * 100) / 100).toFixed(2);
}

function lineMoney(entry) {
  if (entry.amount) return entry.amount;
  return lineExtension(entry.quantity, entry.unitPrice);
}

function paintLineAmounts() {
  document.querySelectorAll("#line-table tbody tr[data-id]").forEach((row) => {
    const amount = lineExtension(row.querySelector(".line-qty").value, row.querySelector(".line-price").value);
    const cell = row.querySelector(".line-amount");
    if (cell) cell.textContent = amount ? ghs(amount) : "—";
  });
}

function percentText(rate) {
  const number = Number(rate);
  if (!Number.isFinite(number)) return "0%";
  return `${Number(number.toFixed(2))}%`;
}

function renderLines(lines) {
  const host = $("line-table");
  host.replaceChildren();
  const table = document.createElement("table");
  table.className = "charge";
  const colgroup = document.createElement("colgroup");
  ["col-desc", "col-qty", "col-unit", "col-price", "col-amount", "col-remove"].forEach((name) => {
    const col = document.createElement("col");
    col.className = name;
    colgroup.append(col);
  });
  const head = document.createElement("tr");
  [["Description", ""], ["Qty", "num"], ["Unit", ""], ["Unit price", "num"], ["Amount", "num"], ["", ""]].forEach(([label, cls]) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    if (cls) cell.className = cls;
    head.append(cell);
  });
  const thead = document.createElement("thead");
  thead.append(head);
  const tbody = document.createElement("tbody");
  lines.forEach((line) => tbody.append(lineRow(line)));
  table.append(colgroup, thead, tbody);
  host.append(table);
  renderPaying(lines);
}

function lineRow(line) {
  const row = document.createElement("tr");
  row.dataset.id = line.id;
  if (line.catalogueId) row.dataset.catalogueId = line.catalogueId;
  const group = lineGroup(line);
  if (group) row.dataset.group = group;
  const covered = Array.isArray(line.includes) ? line.includes.filter(Boolean) : [];
  if (covered.length) row.dataset.includes = JSON.stringify(covered);

  const description = document.createElement("textarea");
  description.className = "line-desc";
  description.value = line.description || "";
  description.rows = 2;
  description.setAttribute("aria-label", "Description");
  const descCell = document.createElement("td");
  descCell.append(description);
  if (!line.catalogueId) {
    const picker = document.createElement("select");
    picker.className = "line-group";
    picker.setAttribute("aria-label", "Section");
    [["", "Don't list it below"], ["core", "Core"], ["addon", "Add-on"], ["retainer", "Monthly retainer"]].forEach(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      picker.append(option);
    });
    picker.value = group || "";
    descCell.append(picker);
  }
  const item = state.catalogue.find((entry) => entry.id === line.catalogueId);
  const quantity = field("text", "line-qty", line.quantity, "Quantity");
  quantity.inputMode = "decimal";
  const unit = field("text", "line-unit", line.unit || "each", "Unit");
  const price = field("text", "line-price", line.unitPrice, "Unit price");
  price.inputMode = "decimal";
  if (item && item.annualDiscount && line.unitPrice === item.unitPrice && !String(line.description).includes("12 months prepaid")) {
    const prepaid = document.createElement("button");
    prepaid.type = "button";
    prepaid.className = "prepaid";
    prepaid.textContent = `Apply 12-month prepay (${item.annualDiscount}% off the monthly rate)`;
    prepaid.addEventListener("click", () => {
      const kept = 100 - Number(item.annualDiscount);
      const pesewas = Math.round(Number(item.unitPrice) * 100);
      const next = (Math.round(pesewas * kept / 100) / 100).toFixed(2);
      description.value = `${item.description}, 12 months prepaid (${item.annualDiscount}% off the monthly rate)`;
      quantity.value = "12";
      price.value = next;
      prepaid.remove();
      markEdited();
    });
    descCell.append(prepaid);
  }
  const amount = document.createElement("span");
  amount.className = "line-amount";
  amount.textContent = line.amount ? ghs(line.amount) : "—";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "remove";
  remove.textContent = "Remove";
  remove.addEventListener("click", () => {
    const remaining = readLines().filter((item) => item.id !== line.id);
    renderLines(remaining.length ? remaining : [blankLine()]);
    markEdited();
  });
  const qtyCell = document.createElement("td");
  qtyCell.className = "num";
  qtyCell.append(quantity);
  const unitCell = document.createElement("td");
  unitCell.append(unit);
  const priceCell = document.createElement("td");
  priceCell.className = "num";
  priceCell.append(price);
  const amountCell = document.createElement("td");
  amountCell.className = "num";
  amountCell.append(amount);
  const removeCell = document.createElement("td");
  removeCell.append(remove);
  row.append(descCell, qtyCell, unitCell, priceCell, amountCell, removeCell);
  return row;
}

function field(type, className, value, label) {
  const input = document.createElement("input");
  input.type = type;
  input.className = className;
  input.value = value ?? "";
  input.setAttribute("aria-label", label);
  return input;
}

function includesFromSheet(lineId) {
  const item = document.querySelector(`#paying [data-line-id="${CSS.escape(lineId)}"]`);
  if (!item) return null;
  return [...item.querySelectorAll("textarea.include-line")].map((field) => field.value.trim()).filter(Boolean);
}

function storedIncludes(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string" && item.trim()) : [];
  } catch {
    return [];
  }
}

function readLines() {
  return [...document.querySelectorAll("#line-table tbody tr[data-id]")].map((row) => {
    const picker = row.querySelector(".line-group");
    return {
      id: row.dataset.id,
      catalogueId: row.dataset.catalogueId || null,
      description: row.querySelector(".line-desc").value.trim(),
      quantity: (() => {
        const qty = usableNumber(row.querySelector(".line-qty").value, 4);
        return qty && Number(qty) > 0 ? qty : "";
      })(),
      unit: row.querySelector(".line-unit").value.trim() || "each",
      unitPrice: usableNumber(row.querySelector(".line-price").value, 2) || "",
      includes: includesFromSheet(row.dataset.id) ?? storedIncludes(row.dataset.includes),
      group: picker ? picker.value : (row.dataset.group || ""),
    };
  });
}

function readPayload() {
  return {
    // Lets the server refuse this save if someone else saved the draft after it was opened.
    expectedUpdatedAt: state.current ? state.current.updatedAt : undefined,
    client: {
      name: $("client-name").value.trim(),
      address: $("client-address").value.trim(),
      tin: $("client-tin").value.trim(),
      email: $("client-email").value.trim(),
      phone: $("client-phone").value.trim(),
    },
    id: state.current ? state.current.id : "",
    lines: readLines(),
    discountRate: $("discount").value.trim() || "0",
    amountReceived: $("received").value.trim() || "0",
    withholdingAgent: $("withholding").checked,
    currency: $("currency").value || "GHS",
    fxRate: $("currency").value === "GHS" ? "" : $("fx-rate").value.trim().replace(/,/g, ""),
    supplyDate: $("supply-date").value,
    supplyTime: $("supply-time").value || "09:00",
    dueDate: $("due-date").value,
    paymentTermsDays: Number($("terms").value || 0),
    notes: $("notes").value.trim(),
  };
}

function markEdited() {
  if (!state.current || state.current.status !== "draft") return;
  setDirty(true);
  renderParties();
  scheduleQuote();
}

function scheduleQuote() {
  clearTimeout(state.quoteTimer);
  state.quoteTimer = setTimeout(runQuote, 220);
}

async function runQuote() {
  if (!state.current) return;
  const payload = readPayload();
  const discount = usableNumber($("discount").value, 2);
  const received = usableNumber($("received").value, 2);
  if (!payload.supplyDate || !payload.dueDate || discount === null || received === null) {
    $("pending-note").hidden = false;
    $("pending-note").textContent = "Use a number for the discount and the amount received.";
    return;
  }
  payload.discountRate = discount || "0";
  payload.amountReceived = received || "0";
  try {
    const quoted = await api("/api/quote", { method: "POST", body: JSON.stringify(payload) });
    applyQuote(quoted);
  } catch (error) {
    $("pending-note").hidden = false;
    $("pending-note").textContent = error.message;
  }
}

function applyQuote(quoted) {
  const byId = new Map(quoted.lines.map((line) => [line.id, line]));
  document.querySelectorAll("#line-table tbody tr[data-id]").forEach((row) => {
    const found = byId.get(row.dataset.id);
    row.querySelector(".line-amount").textContent = found ? ghs(found.amount) : "—";
  });
  renderPaying(readLines().map((line) => {
    const found = byId.get(line.id);
    return found ? { ...line, amount: found.amount } : line;
  }));
  renderTotals(quoted.totals, quoted.pending);
  renderYearNote(quoted.yearToDate);
}

function renderTotals(totals, pending) {
  const box = $("totals");
  box.replaceChildren();
  const rate = Number(totals.discountRate);
  const rows = [
    ["Subtotal", ghs(totals.subtotal), false, false],
    ["Discount", percentText(totals.discountRate), false, true],
  ];
  if (rate > 0) {
    rows.push(["Price after discount", ghs(totals.taxable), !totals.vatRegistered, false]);
  }
  if (totals.vatRegistered) {
    if (!(rate > 0)) rows.push(["Taxable value", ghs(totals.taxable), false, false]);
    rows.push(
      ["NHIL 2.5%", ghs(totals.nhil), false, false],
      ["GETFund levy 2.5%", ghs(totals.getfund), false, false],
      ["VAT 15%", ghs(totals.vat), false, false],
      ["Total NHIL, GETFund levy and VAT", ghs(totals.totalTax), false, false],
    );
  }
  if (!(rate > 0) || totals.vatRegistered) rows.push(["Amount payable", ghs(totals.gross), true, false]);
  if (totals.withholding) {
    rows.push(["Remit to the GRA", ghs(totals.remitToGra), false, false]);
    rows.push(["Pay Gileara", ghs(totals.payToGileara), false, false]);
  }
  if (Number(totals.amountReceived) > 0) {
    rows.push(["Received", ghs(totals.amountReceived), false, false]);
    rows.push(["Balance due", ghs(totals.balanceDue), false, false]);
  }
  if (shownCurrency !== "GHS") {
    const inv = state.current || {};
    const rate = Number((inv.fx && inv.fx.rate) || $("fx-rate").value.replace(/,/g, "") || bogRate(shownCurrency) || 0);
    if (rate > 0) {
      const g = inv.totalsGhs;
      rows.push([`In cedis at ${rate} (${inv.fx ? "fixed" : "for now"})`, ghs(g ? g.gross : Number(totals.gross) * rate, "GHS"), false, false]);
      if (totals.vatRegistered) rows.push(["Of which tax in cedis", ghs(g ? g.totalTax : Number(totals.totalTax) * rate, "GHS"), false, false]);
    }
  }
  rows.forEach(([label, amount, grand, percent]) => {
    const name = document.createElement("div");
    name.className = grand ? "label grand" : "label";
    name.textContent = label;
    const value = document.createElement("div");
    value.className = grand ? "amount grand" : percent ? "amount percent" : "amount";
    value.textContent = amount;
    box.append(name, value);
  });
  const note = $("pending-note");
  note.hidden = !pending;
  note.textContent = "A line is still incomplete, so it is not in the total.";
}

/** The search and filters, as the server takes them. */
function listQuery(extra = {}) {
  const f = (k) => { const x = document.querySelector(`#inv-filters [data-f=${k}]`); return x ? x.value : ""; };
  const params = new URLSearchParams({ q: $("invoice-search") ? $("invoice-search").value.trim() : "", status: f("status"), from: f("from"), to: f("to"), ...extra });
  for (const [k, v] of [...params]) if (!v) params.delete(k);
  return params.toString();
}

/** The first page of invoices for the search and filters (100 at a time, newest change first). */
async function refreshList() {
  const listing = await api(`/api/invoices?${listQuery()}`);
  state.invoices = listing.invoices;
  state.invoicesMore = Boolean(listing.more);
  state.invoicesNext = listing.next || null;
  state.invoicesTotal = listing.total ?? listing.invoices.length;
  state.nextNumber = listing.nextNumber;
  renderList();
}

/** The next page, added under the ones already shown. */
async function loadMoreInvoices() {
  if (!state.invoicesNext) return;
  const listing = await api(`/api/invoices?${listQuery({ before: state.invoicesNext })}`);
  const have = new Set(state.invoices.map((i) => i.id));
  state.invoices.push(...listing.invoices.filter((i) => !have.has(i.id)));
  state.invoicesMore = Boolean(listing.more);
  state.invoicesNext = listing.next || null;
  renderList();
}

async function createInvoice() {
  if (!(await guardDirty())) return;
  const invoice = await api("/api/invoices", { method: "POST" });
  await refreshList();
  showInvoice(invoice);
  $("client-name").focus();
}

async function saveDraft() {
  if (!state.current || state.current.status !== "draft") return state.current;
  clearTimeout(state.autosaveTimer);
  const invoice = await api(`/api/invoices/${state.current.id}`, {
    method: "PUT",
    body: JSON.stringify(readPayload()),
  });
  state.current = invoice;
  setDirty(false);
  await refreshList();
  if (invoice.totals) renderTotals(invoice.totals, invoice.pending);
  return invoice;
}

function ask(title, body, acceptLabel, withDate = false) {
  $("confirm-title").textContent = title;
  $("confirm-body").textContent = body;
  $("confirm-accept").textContent = acceptLabel;
  $("confirm-date-field").hidden = !withDate;
  $("confirm-date").required = withDate;
  if (withDate) {
    const now = new Date();
    $("confirm-date").value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
  const dialog = $("confirm-dialog");
  dialog.showModal();
  return new Promise((resolve) => {
    const finish = () => {
      dialog.removeEventListener("close", finish);
      resolve(dialog.returnValue === "ok" ? (withDate ? $("confirm-date").value : true) : null);
    };
    dialog.addEventListener("close", finish);
  });
}

async function issueInvoice() {
  try {
    await saveDraft();
  } catch (error) {
    say(error.message);
    return;
  }
  const invoice = state.current;
  const missing = [];
  if (!state.settings.tin && !(invoice.issuer && invoice.issuer.tin)) missing.push("Your TIN is blank");
  if (!invoice.client.tin) missing.push("the buyer TIN is blank");
  const warning = missing.length === 0 ? ""
    : missing.length === 1 ? missing[0]
    : `${missing.slice(0, -1).join(", ")}, and ${missing.at(-1)}`;
  const extra = warning ? `\n\n${warning}. You can still issue it, but do not send it like this.` : "";
  const accepted = await ask(
    "Issue this invoice?",
    `${invoice.client.name}\nAmount payable ${ghs(invoice.totals.gross)}\n\nThe server assigns the next number now (likely ${state.nextNumber}; someone else may issue first). It cannot be reused, even if you void the invoice.${extra}`,
    "Issue invoice",
  );
  if (!accepted) return;
  try {
    const issued = await api(`/api/invoices/${invoice.id}/issue`, { method: "POST" });
    await refreshList();
    showInvoice(issued);
    say(`Issued ${issued.number}.`);
  } catch (error) {
    say(error.message.startsWith("Can't reach the server") ? "Can't reach the server. The invoice was not issued." : error.message);
  }
}

// The PDF is drawn here from the register's record (frozen once issued) and saved to
// Documents\FinanceDesk\<Company>\ by the desktop shell.
async function downloadFile() {
  const button = $("pdf-button");
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Generating PDF";
  try {
    if (state.current.status === "draft") await saveDraft();
    const invoice = await api(`/api/invoices/${state.current.id}`);
    const prepared = invoice.issuer ? invoice : { ...invoice, issuer: state.settings };
    const brand = window.DeskShell.brandOf();
    const bytes = await window.FinanceCore.renderInvoicePdf(prepared, {
      icon: (await window.DeskShell.image("logo")) || (await window.DeskShell.image("icon")),
      shortName: window.DeskShell.current.name,
      primary: brand.ink,
      accent: brand.accent,
    });
    const name = `${invoice.number || `draft-${invoice.id.slice(0, 8)}`}.pdf`;
    const saved = await window.DeskAuth.savePdf(window.DeskShell.folder("Invoices"), name, bytes);
    say(`Saved ${saved}`);
  } catch (error) {
    say(`The PDF was not saved: ${error.message || error}`);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

function addCustomLine() {
  const lines = readLines();
  lines.push(blankLine());
  renderLines(lines);
  const inputs = document.querySelectorAll(".line-desc");
  inputs[inputs.length - 1].focus();
  markEdited();
}

function catalogueLine(item) {
  return {
    id: uid(),
    catalogueId: item.id,
    description: item.description,
    quantity: "1",
    unitPrice: item.unitPrice,
    unit: item.unit,
    includes: Array.isArray(item.includes) ? item.includes.slice() : [],
    group: item.group || "",
  };
}

function pairedRetainer(item) {
  if (!item || item.group !== "core") return null;
  const head = item.description.split(" — ")[0];
  if (!head) return null;
  return state.catalogue.find((other) => (
    other.group === "retainer"
    && other.package === item.package
    && other.description.startsWith(`${head} —`)
  )) || null;
}

function addCatalogueLines(items) {
  const lines = readLines();
  const incoming = items.map(catalogueLine);
  const onlyEmpty = lines.length === 1 && !lines[0].description && !lines[0].unitPrice;
  if (onlyEmpty) lines.splice(0, 1, ...incoming);
  else lines.push(...incoming);
  renderLines(lines);
  $("catalogue-dialog").close();
  markEdited();
}

function openCatalogue() {
  $("catalogue-search").value = "";
  renderCatalogue("");
  $("catalogue-dialog").showModal();
  $("catalogue-search").focus();
}

function renderCatalogue(query) {
  const list = $("catalogue-list");
  list.replaceChildren();
  const needle = query.trim().toLowerCase();
  let packageName = "";
  state.catalogue.forEach((item) => {
    const haystack = `${item.package} ${item.name} ${item.description} ${(item.includes || []).join(" ")}`.toLowerCase();
    if (needle && !haystack.includes(needle)) return;
    if (item.package !== packageName) {
      packageName = item.package;
      const heading = document.createElement("div");
      heading.className = "catalogue-group";
      heading.textContent = packageName;
      list.append(heading);
    }
    const row = document.createElement("div");
    row.className = "catalogue-item";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "catalogue-add";
    const text = document.createElement("span");
    text.textContent = item.name;
    if (item.annualDiscount) {
      const note = document.createElement("small");
      note.textContent = `${item.annualDiscount}% off if prepaid for 12 months`;
      text.append(note);
    }
    if (item.includes && item.includes.length) {
      const note = document.createElement("small");
      note.textContent = "Shows what this price covers";
      text.append(note);
    }
    const price = document.createElement("span");
    price.textContent = `${ghs(item.unitPrice)} / ${item.unit}`;
    button.append(text, price);
    button.addEventListener("click", () => addCatalogueLines([item]));
    row.append(button);
    const partner = pairedRetainer(item);
    if (partner) {
      const both = document.createElement("button");
      both.type = "button";
      both.className = "quiet catalogue-pair";
      both.textContent = "Add with monthly retainer";
      both.addEventListener("click", () => addCatalogueLines([item, partner]));
      row.append(both);
    }
    list.append(row);
  });
  if (!list.childElementCount) {
    const none = document.createElement("p");
    none.textContent = "Nothing in the catalogue matches that.";
    list.append(none);
  }
}

function openSettings() {
  const form = $("settings-form");
  Object.entries({
    legalName: "set-legal",
    address: "set-address",
    tin: "set-tin",
    phone: "set-phone",
    email: "set-email",
    bankName: "set-bank",
    bankAccountName: "set-account-name",
    bankAccountNumber: "set-account",
    bankBranch: "set-branch",
    momoNetwork: "set-momo-network",
    momoNumber: "set-momo-number",
    momoName: "set-momo-name",
    paymentTermsDays: "set-terms",
  }).forEach(([key, id]) => {
    $(id).value = state.settings[key] ?? "";
  });
  $("set-vat").checked = Boolean(state.settings.vatRegistered);
  $("set-vat-online").checked = Boolean(state.settings.onlineVatPayments);
  $("set-tagline").value = state.settings.tagline || "";
  const legal = Boolean(state.settings.isLegal);
  for (const id of ["set-legal", "set-tin", "set-bank", "set-account-name", "set-account", "set-branch", "set-momo-network", "set-momo-number", "set-momo-name", "set-vat", "set-vat-online"]) $(id).disabled = !legal;
  const note = $("settings-legal-note");
  note.hidden = legal;
  note.textContent = legal ? "" : `${state.settings.brandName} is a service of ${state.settings.serviceOf}. Its legal name, TIN, VAT, bank and mobile money come from that company: switch to it to change them.`;
  $("settings-title").textContent = `Details for ${state.settings.brandName || state.settings.legalName}`;
  const canEdit = window.DeskShell.atLeast("finance");
  $("settings-form").querySelectorAll("input, textarea").forEach((el) => { if (!canEdit) el.disabled = true; });
  $("settings-form").querySelector("button[type=submit], .primary").hidden = !canEdit;
  $("settings-dialog").showModal();
}

function readSettings() {
  return {
    legalName: $("set-legal").value.trim(),
    address: $("set-address").value.trim(),
    tin: $("set-tin").value.trim(),
    phone: $("set-phone").value.trim(),
    email: $("set-email").value.trim(),
    bankName: $("set-bank").value.trim(),
    bankAccountName: $("set-account-name").value.trim(),
    bankAccountNumber: $("set-account").value.trim(),
    bankBranch: $("set-branch").value.trim(),
    momoNetwork: $("set-momo-network").value.trim(),
    momoNumber: $("set-momo-number").value.trim(),
    momoName: $("set-momo-name").value.trim(),
    paymentTermsDays: Number($("set-terms").value || 14),
    vatRegistered: $("set-vat").checked,
    onlineVatPayments: $("set-vat-online").checked,
    tagline: $("set-tagline").value.trim(),
  };
}

sheet.addEventListener("change", (event) => {
  if (event.target.id === "client-pick") {
    applySavedClient(event.target.value);
    return;
  }
  if (event.target.classList.contains("line-group")) {
    renderPaying(readLines());
    markEdited();
    return;
  }
  const moneyField = event.target.classList.contains("line-price") || event.target.id === "discount" || event.target.id === "received";
  const qtyField = event.target.classList.contains("line-qty");
  if (moneyField || qtyField) {
    const cleaned = usableNumber(event.target.value, qtyField ? 4 : 2);
    if (cleaned) event.target.value = qtyField ? String(Number(cleaned)) : Number(cleaned).toFixed(2);
    if (event.target.closest("#line-table")) paintLineAmounts();
  }
});

function renderYearNote(info) {
  const note = $("year-note");
  if (!note) return;
  if (!info || !info.over) {
    note.hidden = true;
    return;
  }
  note.hidden = false;
  note.textContent = `Issued invoices for this client this year, including this one, come to ${ghs(info.withThis)}. Withholding at 7.5% can apply once that passes GHS 2,000. Confirm it with an accountant before you tick the box.`;
}

function matchingClientId(client) {
  if (!client) return "";
  const tin = (client.tin || "").trim().toUpperCase();
  const name = (client.name || "").trim().toLowerCase();
  const found = state.clients.find((item) => {
    const itemTin = (item.tin || "").trim().toUpperCase();
    if (tin && itemTin) return itemTin === tin;
    return name && (item.name || "").trim().toLowerCase() === name;
  });
  return found ? found.id : "";
}

function renderClientPick(selected) {
  const picker = $("client-pick");
  if (!picker) return;
  picker.replaceChildren();
  const blank = document.createElement("option");
  blank.value = "";
  blank.textContent = "Type a new client";
  picker.append(blank);
  state.clients.forEach((client) => {
    const option = document.createElement("option");
    option.value = client.id;
    option.textContent = client.name;
    picker.append(option);
  });
  picker.value = selected || "";
  $("remove-client").hidden = !picker.value;
}

function applySavedClient(id) {
  if (!state.current || state.current.status !== "draft") return;
  const client = state.clients.find((item) => item.id === id);
  $("remove-client").hidden = !client;
  if (!client) return;
  $("client-name").value = client.name || "";
  $("client-address").value = client.address || "";
  $("client-tin").value = client.tin || "";
  $("client-phone").value = client.phone || "";
  $("client-email").value = client.email || "";
  $("withholding").checked = Boolean(client.withholdingAgent);
  markEdited();
}

async function saveClient() {
  const picked = $("client-pick").value;
  const saved = await api("/api/clients", {
    method: "PUT",
    body: JSON.stringify({
      id: picked,
      name: $("client-name").value.trim(),
      address: $("client-address").value.trim(),
      tin: $("client-tin").value.trim(),
      email: $("client-email").value.trim(),
      phone: $("client-phone").value.trim(),
      withholdingAgent: $("withholding").checked,
    }),
  });
  state.clients = saved.clients;
  renderClientPick(saved.saved);
  say("Client saved.");
}

async function removeClient() {
  const picked = $("client-pick").value;
  if (!picked) return;
  const saved = await api(`/api/clients/${picked}`, { method: "DELETE" });
  state.clients = saved.clients;
  renderClientPick("");
  say("Saved client removed.");
}

sheet.addEventListener("input", (event) => {
  if (event.target.closest("dialog, .comments-panel, .files-panel")) return;
  if (event.target.closest("#line-table")) {
    paintLineAmounts();
    renderPaying(readLines());
  }
  if (event.target.id === "currency") showCurrency();
  if (event.target.id === "supply-date" || event.target.id === "terms") {
    const supply = $("supply-date").value;
    const days = Number($("terms").value || 0);
    if (supply && Number.isInteger(days)) {
      const [year, month, day] = supply.split("-").map(Number);
      const due = new Date(year, month - 1, day);
      due.setDate(due.getDate() + days);
      const iso = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
      $("due-date").value = iso;
    }
  }
  markEdited();
});

sheet.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await saveDraft();
    say("Draft saved.");
  } catch (error) {
    say(error.message);
  }
});

async function startInvoice() {
  const part = await window.DeskShell.pickPart();
  if (!part) return;
  if (part !== window.DeskShell.unitId()) {
    localStorage.setItem("financeDesk.unit", part);
    sessionStorage.setItem("financeDesk.afterPick", "invoice");
    location.reload();
    return;
  }
  await guidedInvoice();
}

function isoPlusDays(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  const due = new Date(y, m - 1, d);
  due.setDate(due.getDate() + Number(days || 0));
  return `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
}

/**
 * A new invoice, one step at a time: who it is for, the work, the dates, then a review. Finishing
 * makes the draft and opens it on the page, where anything can still be changed before it is issued.
 */
async function guidedInvoice() {
  if (!(await guardDirty())) return;
  const S = window.DeskShell;
  const today = todayLocal();
  const data = {
    clientId: "",
    client: { name: "", address: "", tin: "", phone: "", email: "" },
    saveClient: false,
    withholding: false,
    lines: [],
    supplyDate: today,
    terms: String(state.settings.paymentTermsDays ?? 14),
    discount: "0",
    notes: "",
  };
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const subtotal = () => data.lines.reduce((t, l) => {
    const q = Number(String(l.qty || "").replace(/,/g, ""));
    const u = Number(String(l.unitPrice || "").replace(/,/g, ""));
    return t + (Number.isFinite(q) && Number.isFinite(u) ? Math.round(q * u * 100) / 100 : 0);
  }, 0);

  const steps = [
    {
      label: "Client",
      title: "Who is this invoice for?",
      lead: "Pick a saved client, or type a new one.",
      render(body) {
        const fields = {};
        const set = (k) => (v) => { data.client[k] = v; };
        if (state.clients.length) {
          body.append(S.wizField("Saved client", data.clientId, {
            kind: "select",
            options: [["", "A new client"], ...state.clients.map((c) => [c.id, c.name])],
            onInput: (id) => {
              data.clientId = id;
              const c = state.clients.find((x) => x.id === id);
              if (c) {
                data.client = { name: c.name || "", address: c.address || "", tin: c.tin || "", phone: c.phone || "", email: c.email || "" };
                data.withholding = Boolean(c.withholdingAgent);
              } else data.client = { name: "", address: "", tin: "", phone: "", email: "" };
              for (const [k, f] of Object.entries(fields)) f.querySelector("input, textarea").value = data.client[k];
              wht.querySelector("input").checked = data.withholding;
              keep.hidden = Boolean(id);
            },
          }));
        }
        fields.name = S.wizField("Client name", data.client.name, { attrs: { maxlength: "160", autocomplete: "organization", required: "" }, onInput: set("name") });
        fields.address = S.wizField("Address", data.client.address, { kind: "textarea", attrs: { rows: 2 }, onInput: set("address") });
        fields.tin = S.wizField("TIN", data.client.tin, { hint: "Needed for a client that claims VAT or withholds tax.", onInput: set("tin") });
        fields.phone = S.wizField("Phone", data.client.phone, { kind: "tel", onInput: set("phone") });
        fields.email = S.wizField("Email", data.client.email, { kind: "email", onInput: set("email") });
        const grid = node("div", "cx-wiz-grid");
        grid.append(fields.name, fields.tin, fields.phone, fields.email);
        fields.address.classList.add("wide");
        grid.append(fields.address);
        body.append(grid);
        const wht = node("label", "withhold");
        const whtBox = Object.assign(node("input"), { type: "checkbox", checked: data.withholding });
        whtBox.onchange = () => { data.withholding = whtBox.checked; };
        wht.append(whtBox, node("span", "", "This client is a withholding agent (shows the 7.5% settlement split)."));
        const keep = node("label", "withhold");
        const keepBox = Object.assign(node("input"), { type: "checkbox", checked: data.saveClient });
        keepBox.onchange = () => { data.saveClient = keepBox.checked; };
        keep.append(keepBox, node("span", "", "Save this client for next time."));
        keep.hidden = Boolean(data.clientId);
        body.append(wht, keep);
      },
      check() {
        if (!data.client.name.trim()) throw new Error("Enter the client's name.");
      },
    },
    {
      label: "Work",
      title: "What are you billing for?",
      lead: "Add work from the catalogue, or a line of your own.",
      render(body) {
        const lines = S.wizLines(data.lines, { emptyNote: "Nothing yet. Pick from the catalogue below, or add a line." });
        body.append(lines);
        if (state.invoices.length) {
          const copy = node("button", "cx-btn cx-btn-secondary cx-btn-sm", "Copy lines from an earlier invoice");
          copy.type = "button";
          copy.onclick = async () => {
            try {
              const got = await pickEarlierInvoiceLines();
              if (!got) return;
              data.lines.push(...got.map((l) => ({ ...l, qty: l.quantity, unitPrice: l.unitPrice })));
              lines.repaint();
            } catch (err) {
              window.DeskShell.toast(err.message, "warn");
            }
          };
          body.append(copy);
        }
        if (state.catalogue.length) {
          const pick = node("div", "cx-wiz-catalogue");
          const search = Object.assign(node("input"), { type: "search", placeholder: "Search the catalogue" });
          search.setAttribute("aria-label", "Search the catalogue");
          search.dataset.noEnter = "";
          const list = node("div", "cx-wiz-catalogue-list");
          const paint = () => {
            const q = search.value.trim().toLowerCase();
            list.replaceChildren();
            for (const item of state.catalogue) {
              const hay = `${item.package} ${item.name} ${item.description}`.toLowerCase();
              if (q && !hay.includes(q)) continue;
              const b = node("button", "cx-wiz-cat-item");
              b.type = "button";
              b.append(node("span", "", item.name), node("span", "cx-muted", `${ghs(item.unitPrice)} / ${item.unit}`));
              b.onclick = () => {
                const l = catalogueLine(item);
                data.lines.push({ ...l, qty: l.quantity, unitPrice: l.unitPrice });
                lines.repaint();
              };
              list.append(b);
            }
            if (!list.children.length) list.append(node("p", "cx-muted", "Nothing matches. Add it as a line of your own."));
          };
          search.oninput = paint;
          paint();
          pick.append(node("p", "cx-wiz-sub", "From the catalogue"), search, list);
          body.append(pick);
        }
      },
      check() {
        const good = data.lines.filter((l) => l.description.trim() && Number(String(l.unitPrice).replace(/,/g, "")) > 0 && Number(String(l.qty).replace(/,/g, "")) > 0);
        if (!good.length) throw new Error("Add at least one line with a description, quantity and price.");
        data.lines = data.lines.filter((l) => l.description.trim() || l.unitPrice);
      },
    },
    {
      label: "Dates",
      title: "When, and on what terms?",
      render(body) {
        const due = node("p", "cx-hint");
        const paintDue = () => { due.textContent = data.supplyDate ? `Due on ${longDate(isoPlusDays(data.supplyDate, data.terms))}.` : ""; };
        const grid = node("div", "cx-wiz-grid");
        grid.append(
          S.wizField("Date of supply", data.supplyDate, { kind: "date", onInput: (v) => { data.supplyDate = v; paintDue(); } }),
          S.wizField("Payment terms (days)", data.terms, { kind: "number", onInput: (v) => { data.terms = v; paintDue(); } }),
          S.wizField("Discount %", data.discount, { kind: "number", hint: "Leave 0 for none.", onInput: (v) => { data.discount = v; } }),
        );
        body.append(grid, due);
        body.append(S.wizField("Notes for the client (optional)", data.notes, { kind: "textarea", attrs: { rows: 3, maxlength: "2000" }, onInput: (v) => { data.notes = v; } }));
        paintDue();
      },
      check() {
        if (!data.supplyDate) throw new Error("Enter the date of supply.");
        if (!/^\d{1,3}$/.test(String(data.terms).trim())) throw new Error("Payment terms are a number of days, e.g. 14.");
        const d = Number(data.discount || 0);
        if (!Number.isFinite(d) || d < 0 || d >= 100) throw new Error("The discount is a percentage between 0 and 100.");
      },
    },
    {
      label: "Review",
      title: "Check it over",
      lead: "Taxes and the final total are worked out on the next screen, where you can still change anything before you issue it.",
      render(body) {
        body.append(S.wizSummary([
          ["Client", data.client.name],
          ["TIN", data.client.tin],
          ["Email", data.client.email],
          ["Date of supply", longDate(data.supplyDate)],
          ["Due", longDate(isoPlusDays(data.supplyDate, data.terms))],
          ["Discount", Number(data.discount) ? `${data.discount}%` : ""],
          ["Withholding agent", data.withholding ? "Yes" : ""],
        ]));
        const table = node("table", "cx-wiz-review-lines");
        const head = node("tr");
        for (const h of ["Work", "Qty", "Unit", "Amount"]) head.append(node("th", "", h));
        table.append(head);
        for (const l of data.lines) {
          const tr = node("tr");
          const q = Number(String(l.qty).replace(/,/g, ""));
          const u = Number(String(l.unitPrice).replace(/,/g, ""));
          tr.append(node("td", "", l.description), node("td", "num", String(l.qty)), node("td", "num", ghs(u || 0)), node("td", "num", ghs(Math.round(q * u * 100) / 100 || 0)));
          table.append(tr);
        }
        const foot = node("tr", "total");
        foot.append(node("td", "", "Before tax and discount"), node("td"), node("td"), node("td", "num", ghs(subtotal())));
        table.append(foot);
        body.append(table);
      },
    },
  ];

  const made = await S.stepForm({
    title: "New invoice",
    steps,
    data,
    skip: () => createInvoice(),
    skipLabel: "Use the full form instead",
    finish: async () => {
      const blank = await api("/api/invoices", { method: "POST" });
      const payload = {
        expectedUpdatedAt: blank.updatedAt,
        id: blank.id,
        client: { ...data.client, name: data.client.name.trim() },
        lines: data.lines.map((l) => ({
          id: l.id || uid(),
          catalogueId: l.catalogueId || null,
          description: l.description.trim(),
          quantity: String(l.qty).replace(/,/g, "") || "1",
          unit: l.unit || "each",
          unitPrice: String(l.unitPrice).replace(/,/g, ""),
          includes: l.includes || [],
          group: l.group || "",
        })),
        discountRate: String(data.discount || "0"),
        amountReceived: "0",
        withholdingAgent: data.withholding,
        supplyDate: data.supplyDate,
        supplyTime: "09:00",
        dueDate: isoPlusDays(data.supplyDate, data.terms),
        paymentTermsDays: Number(data.terms),
        notes: data.notes.trim(),
      };
      const saved = await api(`/api/invoices/${blank.id}`, { method: "PUT", body: JSON.stringify(payload) });
      if (data.saveClient && !data.clientId) {
        const kept = await api("/api/clients", { method: "PUT", body: JSON.stringify({ ...payload.client, withholdingAgent: data.withholding }) }).catch(() => null);
        if (kept) state.clients = kept.clients;
      }
      return saved;
    },
  });
  if (!made) return;
  await refreshList();
  showInvoice(made);
  window.DeskShell.showPane("desk");
  say("Here is your invoice. Change anything on the page, then save it or issue it.");
}
$("new-invoice").addEventListener("click", () => startInvoice().catch((error) => say(error.message)));
$("empty-new").addEventListener("click", () => startInvoice().catch((error) => say(error.message)));
$("issue-button").addEventListener("click", () => issueInvoice());
$("pdf-button").addEventListener("click", () => downloadFile());
$("email-button").addEventListener("click", () => {
  const invoice = state.current;
  window.DeskShell.emailInvoiceDialog(invoice.id, "invoice", {
    pdf: () => invoicePdfBytes(invoice.id),
    fileName: `${invoice.number}.pdf`,
    onSent: (sent) => say(`Emailed ${sent.number} to ${sent.to}${sent.payLink ? " with a payment link" : ""}.`),
  }).catch((err) => say(err.message));
});

let projectList = null;
/** The project or cost centre this invoice counts towards. */
async function paintInvoiceProject(id) {
  if (!projectList) projectList = (await window.DeskShell.call("GET", "/api/projects")).projects;
  const pick = $("invoice-project");
  const wrap = $("project-wrap");
  wrap.hidden = !projectList.length;
  if (!projectList.length) return;
  pick.replaceChildren(new Option("None", ""), ...projectList.filter((p) => p.active).map((p) => new Option(`${p.code} · ${p.name}`, p.id)));
  pick.value = (await window.DeskShell.call("GET", `/api/invoices/${id}/project`)).projectId || "";
  pick.disabled = !window.DeskShell.atLeast("staff");
  pick.onchange = async () => {
    try {
      await window.DeskShell.call("PUT", `/api/invoices/${id}/project`, { projectId: pick.value });
      say(pick.value ? "Project saved." : "Project cleared.");
    } catch (err) {
      say(err.message);
    }
  };
}

/** The invoice's PDF, drawn the same way as Save PDF. */
async function invoicePdfBytes(id) {
  const invoice = await api(`/api/invoices/${id}`);
  const prepared = invoice.issuer ? invoice : { ...invoice, issuer: state.settings };
  const brand = window.DeskShell.brandOf();
  return window.FinanceCore.renderInvoicePdf(prepared, {
    icon: (await window.DeskShell.image("logo")) || (await window.DeskShell.image("icon")),
    shortName: window.DeskShell.current.name,
    primary: brand.ink,
    accent: brand.accent,
  });
}
$("save-client").addEventListener("click", () => saveClient().catch((error) => say(error.message)));
$("remove-client").addEventListener("click", () => removeClient().catch((error) => say(error.message)));
$("add-line").addEventListener("click", addCustomLine);
$("copy-lines").addEventListener("click", () => copyLinesIntoSheet().catch((error) => say(error.message)));
$("add-catalogue").addEventListener("click", openCatalogue);
$("catalogue-search").addEventListener("input", (event) => renderCatalogue(event.target.value));
$("catalogue-search").addEventListener("keydown", (event) => {
  if (event.key === "Enter") event.preventDefault();
});
$("open-settings").addEventListener("click", openSettings);
$("settings-cancel").addEventListener("click", () => $("settings-dialog").close());

$("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    state.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify(readSettings()) });
    $("settings-dialog").close();
    if (state.current && !state.current.issuer) {
      renderParties();
      scheduleQuote();
    } else if (state.current) {
      renderParties();
    }
    say("Unit details saved.");
  } catch (error) {
    say(error.message);
  }
});

$("copy-button").addEventListener("click", async () => {
  if (!(await guardDirty())) return;
  try {
    const copy = await api(`/api/invoices/${state.current.id}/copy`, { method: "POST" });
    await refreshList();
    showInvoice(copy);
    say("Copied into a new draft.");
  } catch (error) {
    say(error.message);
  }
});

$("delete-button").addEventListener("click", async () => {
  // Deleted at once on screen, for real after a few seconds unless Undo is pressed.
  const gone = state.current;
  if (!gone) return;
  clearTimeout(state.autosaveTimer);
  setDirty(false);
  state.invoices = state.invoices.filter((x) => x.id !== gone.id);
  renderList();
  showEmpty();
  window.DeskShell.withUndo(`Deleted the draft for ${gone.client.name || "no client yet"}.`, {
    commit: async () => {
      await api(`/api/invoices/${gone.id}`, { method: "DELETE" });
      await refreshList();
    },
    undo: async () => {
      await refreshList();
      await selectInvoice(gone.id);
    },
  });
});

$("paid-button").addEventListener("click", () => paymentDialog({ settle: true }));

$("void-button").addEventListener("click", async () => {
  const accepted = await ask(
    `Void ${state.current.number}?`,
    "The number stays in the series and cannot be used again. Issue a new invoice if the charge is still due.",
    "Void invoice",
  );
  if (!accepted) return;
  try {
    const invoice = await api(`/api/invoices/${state.current.id}/void`, { method: "POST" });
    await refreshList();
    showInvoice(invoice);
    say(`${invoice.number} is void.`);
  } catch (error) {
    say(error.message);
  }
});

$("withholding").addEventListener("change", markEdited);

window.startDesk = () => boot().catch((error) => say(error.message));

// ---- Payments received (the receipts ledger) ----
// Each payment is its own line with a date, method and reference. Finance records them on an
// issued invoice; a mistake is reversed with a reason, never deleted.
const PAY_METHODS = [["bank", "Bank transfer"], ["momo", "Mobile money"], ["cash", "Cash"], ["cheque", "Cheque"], ["card", "Card"], ["other", "Other"]];

function todayLocal() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function renderReceipts(invoice) {
  const panel = $("receipts-panel");
  $("received-field").hidden = invoice.status !== "draft";
  panel.hidden = invoice.status === "draft";
  if (invoice.status === "draft") return;
  const totals = invoice.totals || {};
  const gross = Number(totals.gross || 0);
  const got = Number(totals.amountReceived || 0);
  const balance = Number(totals.balanceDue ?? gross - got);
  const receipts = invoice.receipts || [];
  const live = receipts.filter((r) => !r.reversed);
  $("receipts-summary").textContent = invoice.status === "void"
    ? `Void. ${live.length ? `${ghs(got)} was received before it was voided.` : "Nothing was received."}`
    : balance <= 0
      ? `Paid in full: ${ghs(got)} in ${live.length === 1 ? "one payment" : `${live.length} payments`}.`
      : `${ghs(got)} received of ${ghs(gross)}. Balance due ${ghs(balance)}.`;
  if (Number(invoice.amountCredited || 0) > 0 && invoice.status !== "void") $("receipts-summary").textContent += ` Credit notes took off ${ghs(invoice.amountCredited)}.`;
  $("receipts-meter-fill").style.width = `${gross > 0 ? Math.min(100, (got / gross) * 100) : 0}%`;
  $("record-payment").hidden = !(invoice.status === "issued" && window.DeskShell.atLeast("finance"));
  $("pay-link").hidden = $("record-payment").hidden;
  const body = $("receipts-table").querySelector("tbody");
  body.replaceChildren();
  const canReverse = invoice.status !== "void" && window.DeskShell.atLeast("finance");
  for (const r of receipts) {
    const tr = node("tr", r.reversed ? "reversed" : "");
    const when = node("td");
    const [y, m, d] = r.receivedOn.split("-").map(Number);
    when.append(node("span", "nowrap", new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })));
    if (r.note) when.append(node("span", "muted small block", r.note));
    const method = node("td", "", r.methodLabel);
    const ref = node("td", "wrap", r.reference || "—");
    const who = node("td", "", r.recordedByName || r.recordedBy);
    const amount = node("td", "num", ghs(r.amount));
    const act = node("td", "num");
    if (r.reversed) {
      act.append(node("span", "cx-pill cx-pill-warn", "Reversed"));
      act.title = `${r.reversalReason} (${r.reversedByName || r.reversedBy})`;
      ref.append(node("span", "muted small block", `Reversed: ${r.reversalReason}`));
    } else if (canReverse) {
      const undo = node("button", "quiet cx-btn-sm", "Reverse");
      undo.type = "button";
      undo.onclick = () => reversePayment(r).catch((error) => say(error.message));
      act.append(undo);
    }
    tr.append(when, method, ref, who, amount, act);
    body.append(tr);
  }
  window.DeskShell.labelCells($("receipts-table"));
  $("receipts-table").hidden = receipts.length === 0;
  $("receipts-empty").hidden = receipts.length > 0;
}

/** A small dialog built on the fly. Resolves with the form values, or null if cancelled. */
function formDialog(title, lead, fields, acceptLabel, onSubmit) {
  const dialog = node("dialog", "cx-dialog pay-dialog");
  const form = node("form", "dialog-form");
  dialog.append(node("h2", "", title));
  if (lead) dialog.append(node("p", "cx-muted", lead));
  const inputs = {};
  for (const f of fields) {
    const wrap = node("label", "field");
    wrap.append(document.createTextNode(f.label));
    let input;
    if (f.options) {
      input = node("select");
      for (const [v, label] of f.options) {
        const o = node("option", "", label);
        o.value = v;
        input.append(o);
      }
    } else {
      input = node(f.multiline ? "textarea" : "input");
      if (!f.multiline) input.type = f.type || "text";
      if (f.multiline) input.rows = 3;
    }
    for (const [k, v] of Object.entries(f.attrs || {})) input.setAttribute(k, v);
    input.value = f.value ?? (f.options ? f.options[0][0] : "");
    inputs[f.name] = input;
    wrap.append(input);
    if (f.hint) wrap.append(node("span", "muted small block", f.hint));
    form.append(wrap);
  }
  const note = node("p", "status-line");
  const actions = node("div", "cx-dialog-actions");
  const cancel = node("button", "cx-btn cx-btn-secondary", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => dialog.close();
  const ok = node("button", "cx-btn cx-btn-primary", acceptLabel);
  ok.type = "submit";
  actions.append(cancel, ok);
  form.append(note, actions);
  dialog.append(form);
  form.onsubmit = async (event) => {
    event.preventDefault();
    ok.disabled = true;
    note.textContent = "";
    try {
      const values = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.inputMode === "decimal" ? el.value.trim().replace(/,/g, "") : el.value.trim()]));
      await onSubmit(values);
      dialog.close();
    } catch (error) {
      note.textContent = error.message;
      ok.disabled = false;
    }
  };
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  (fields.find((f) => f.focus) ? inputs[fields.find((f) => f.focus).name] : Object.values(inputs)[0]).focus();
}

function paymentDialog({ settle = false } = {}) {
  const invoice = state.current;
  const balance = Number(invoice.totals.balanceDue ?? invoice.totals.gross);
  formDialog(
    settle ? `Mark ${invoice.number} paid` : `Record a payment on ${invoice.number}`,
    settle
      ? `Records the balance of ${ghs(balance)} as the last payment. The invoice becomes paid on that date.`
      : `${invoice.client.name || "The client"} still owes ${ghs(balance)}. This records money you have received; it does not collect it.`,
    [
      { name: "receivedOn", label: "Date received", type: "date", value: todayLocal(), attrs: { required: "", max: todayLocal() } },
      { name: "amount", label: `Amount (${invoice.currency || "GHS"})`, value: balance.toFixed(2), attrs: { inputmode: "decimal", required: "", ...(settle ? { readonly: "" } : {}) }, focus: !settle },
      ...(invoice.currency && invoice.currency !== "GHS"
        ? [{ name: "rate", label: `Cedis for 1 ${invoice.currency} on the day it arrived`, value: bogRate(invoice.currency), attrs: { inputmode: "decimal", required: "" }, hint: `The invoice was issued at ${invoice.fx ? invoice.fx.rate : "its rate"}. The difference is an exchange gain or loss in the books.` }]
        : []),
      { name: "method", label: "How it was paid", options: PAY_METHODS },
      { name: "reference", label: "Reference", attrs: { maxlength: "80", placeholder: "Bank or MoMo transaction ID, cheque number" }, hint: "So the payment can be found on the statement later." },
      { name: "note", label: "Note (optional)", attrs: { maxlength: "200" } },
    ],
    settle ? "Mark paid" : "Record payment",
    async (values) => {
      const saved = await api(`/api/invoices/${invoice.id}/payments`, { method: "POST", body: JSON.stringify(values) });
      await refreshList();
      showInvoice(saved);
      say(saved.status === "paid" ? `${saved.number} is paid in full.` : `Payment recorded. Balance due ${ghs(saved.totals.balanceDue)}.`);
    },
  );
}

async function reversePayment(receipt) {
  const invoice = state.current;
  formDialog(
    `Reverse this payment?`,
    `${ghs(receipt.amount)} on ${longDate(receipt.receivedOn)} by ${receipt.methodLabel.toLowerCase()}. It stays in the list, marked reversed, and the balance goes back up.`,
    [{ name: "reason", label: "Why", multiline: true, attrs: { required: "", maxlength: "200", placeholder: "Cheque bounced, recorded on the wrong invoice…" } }],
    "Reverse payment",
    async (values) => {
      const saved = await api(`/api/invoices/${invoice.id}/payments/${receipt.id}/reverse`, { method: "POST", body: JSON.stringify(values) });
      await refreshList();
      showInvoice(saved);
      say("Payment reversed.");
    },
  );
}

$("record-payment").addEventListener("click", () => paymentDialog());
$("pay-link").addEventListener("click", () => payLinkDialog().catch((err) => say(err.message)));

/**
 * A link the client opens to pay this invoice online (mobile money or card, through Paystack).
 * Finance sends it however they like; the payment is recorded on the invoice by itself.
 */
async function payLinkDialog() {
  const invoice = state.current;
  const status = await window.DeskShell.call("GET", `/api/invoices/${invoice.id}/pay-link`);
  const dialog = node("dialog", "cx-dialog pay-dialog");
  dialog.append(node("h2", "", `Pay ${invoice.number} online`));
  dialog.append(node("p", "cx-muted", "Send this link to the client by email or WhatsApp. They pay the balance due with mobile money or a card, and the payment is recorded here by itself. Making a new link stops the old one working."));
  const box = node("div", "link-box");
  const field = node("input");
  field.readOnly = true;
  field.value = status.active ? "A link was made earlier. Make a new one to copy it again." : "No link yet.";
  box.append(field);
  const note = node("p", "status-line");
  const attempts = node("ul", "attempts");
  for (const a of status.attempts) {
    const li = node("li", "muted small", `${String(a.at).slice(0, 16).replace("T", " ")} · GHS ${Number(a.amount).toFixed(2)} · ${a.status}${a.channel ? ` (${a.channel.replace("_", " ")})` : ""}${a.note ? ` · ${a.note}` : ""}`);
    attempts.append(li);
  }
  const actions = node("div", "cx-dialog-actions");
  const close = node("button", "cx-btn cx-btn-secondary", "Close");
  const revoke = node("button", "cx-btn cx-btn-secondary", "Withdraw link");
  const make = node("button", "cx-btn cx-btn-primary", status.active ? "Make a new link" : "Make link");
  const copy = node("button", "cx-btn cx-btn-primary", "Copy link");
  for (const b of [close, revoke, make, copy]) b.type = "button";
  revoke.hidden = !status.active;
  copy.hidden = true;
  close.onclick = () => dialog.close();
  make.onclick = async () => {
    make.disabled = true;
    try {
      const made = await window.DeskShell.call("POST", `/api/invoices/${invoice.id}/pay-link`, {});
      field.value = made.url;
      field.select();
      copy.hidden = false;
      make.hidden = true;
      revoke.hidden = false;
      note.textContent = "Link ready. Copy it and send it to the client.";
    } catch (err) {
      note.textContent = err.message;
    } finally {
      make.disabled = false;
    }
  };
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(field.value);
      note.textContent = "Copied.";
    } catch {
      field.select();
      note.textContent = "Select the link and copy it.";
    }
  };
  revoke.onclick = async () => {
    await window.DeskShell.call("POST", `/api/invoices/${invoice.id}/pay-link/revoke`, {});
    field.value = "Withdrawn. The link no longer works.";
    copy.hidden = true;
    revoke.hidden = true;
    make.hidden = false;
    make.textContent = "Make a new link";
    note.textContent = "";
  };
  actions.append(close, revoke, make, copy);
  dialog.append(box, note);
  if (status.attempts.length) dialog.append(node("h3", "small", "Online payments started"), attempts);
  dialog.append(actions);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

// ---- Export to Excel (CSV): the invoice register, and the payments received this year ----
function addInvoiceExports() {
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const year = new Date().getFullYear();
  window.DeskShell.addExport([
    {
      label: "All invoices",
      run: async () => {
        const listing = await api("/api/invoices?all=1");
        return {
          name: "Invoices",
          headers: ["Number", "Status", "Client", "Client TIN", "Supply date", "Issued", "Due", "Paid", "Currency", "Before tax", "Tax", "Amount payable", "Received", "Balance due", "Amount payable (GHS)"],
          rows: listing.invoices.map((i) => [
            i.number || "Draft", cap(i.status), i.clientName, i.clientTin, i.supplyDate, i.issuedOn || "", i.dueDate || "", i.paidOn || "", i.currency || "GHS",
            i.taxable, i.tax, i.gross, i.status === "draft" ? "" : i.received, i.status === "draft" || i.status === "void" ? "" : i.balance, i.grossGhs || i.gross,
          ]),
        };
      },
    },
    {
      label: `Payments received in ${year}`,
      run: async () => {
        const list = await api(`/api/receipts?from=${year}-01-01&to=${year}-12-31`);
        return {
          name: `Payments-for-${year}`,
          headers: ["Date received", "Invoice", "Client", "Method", "Reference", "Amount (GHS)", "Recorded by", "Reversed", "Reason reversed", "Note"],
          rows: list.receipts.map((r) => [
            r.receivedOn, r.invoiceNumber || "", r.client, r.methodLabel, r.reference, r.amount, r.recordedByName || r.recordedBy, r.reversed, r.reversalReason, r.note,
          ]),
        };
      },
    },
  ]);
}

// ---- Credit notes and repeating invoices ----
// A credit note takes back all or part of an issued invoice (instead of voiding it). What was
// already paid is refunded, and finance says how. Repeat makes the invoice a recurring one.

async function paintCredits(invoice) {
  const panel = $("credits-panel");
  if (!["issued", "paid", "void"].includes(invoice.status)) {
    panel.hidden = true;
    return;
  }
  const data = await api(`/api/invoices/${invoice.id}/credit-notes`);
  if (state.current?.id !== invoice.id) return;
  panel.hidden = !data.creditNotes.length;
  const body = $("credits-table").querySelector("tbody");
  body.replaceChildren();
  for (const c of data.creditNotes) {
    const pdf = node("button", "quiet cx-btn-sm", "PDF");
    pdf.type = "button";
    pdf.onclick = () => creditPdf(c).catch((error) => say(error.message));
    const refund = Number(c.refund) > 0 ? `${ghs(c.refund)} (${(PAY_METHODS.find(([k]) => k === c.refundMethod) || [, c.refundMethod])[1]}${c.refundReference ? `, ${c.refundReference}` : ""})` : "-";
    const tr = node("tr");
    const d = node("td", "nowrap", longDate(c.issuedOn));
    tr.append(node("td", "", c.number), d, node("td", "wrap", c.reason), node("td", "num", ghs(c.amount)), node("td", "num wrap", refund));
    const act = node("td", "num");
    act.append(pdf);
    tr.append(act);
    body.append(tr);
  }
  $("credits-summary").textContent = data.creditNotes.length
    ? `${data.creditNotes.length === 1 ? "One credit note" : `${data.creditNotes.length} credit notes`}. ${Number(data.creditable) > 0 ? `Up to ${ghs(data.creditable)} can still be credited.` : "Credited in full."}`
    : "";
  window.DeskShell.labelCells($("credits-table"));
}

async function creditNote() {
  const data = await api(`/api/invoices/${state.current.id}/credit-notes`);
  const lead = `Takes back all or part of ${state.current.number} with its own number, instead of voiding it. Up to ${ghs(data.creditable)} can be credited; the client still owes ${ghs(data.outstanding)}. Anything credited above what they owe is refunded to them.`;
  const made = await window.DeskShell.formDialog("Raise a credit note", lead, [
    { name: "full", label: `Credit everything that is left (${ghs(data.creditable)})`, type: "checkbox" },
    { name: "amount", label: "Or the amount to credit, tax included (GHS)", attrs: { inputmode: "decimal" }, focus: true },
    { name: "reason", label: "Why", attrs: { required: "", maxlength: "300", placeholder: "e.g. two days of work not delivered" } },
    { name: "date", label: "Date", type: "date", value: todayLocal() },
    { heading: "If part of it was already paid" },
    { name: "refundMethod", label: "How the refund was paid back", options: [["", "Not refunded yet / nothing to refund"], ...PAY_METHODS] },
    { name: "refundReference", label: "Refund reference", attrs: { maxlength: "80" } },
  ], "Raise credit note", (v) => api(`/api/invoices/${state.current.id}/credit-notes`, { method: "POST", body: JSON.stringify(v) }));
  if (!made) return;
  const fresh = await api(`/api/invoices/${state.current.id}`);
  await refreshList();
  showInvoice(fresh);
  say(`${made.number} raised for ${ghs(made.amount)}${Number(made.refund) > 0 ? `, with ${ghs(made.refund)} refunded` : ""}.`);
}

async function creditPdf(c) {
  const inv = state.current;
  const rows = [["Value before tax", Number(c.taxable).toFixed(2)]];
  if (Number(c.tax) > 0) rows.push(["NHIL", c.nhil], ["GETFund levy", c.getfund], ["VAT", c.vat]);
  const where = await window.DeskShell.saveDocPdf("Invoices", `${c.number}.pdf`, {
    title: "Credit note",
    subtitle: `${c.number} · on invoice ${inv.number}`,
    facts: [["Credit note", c.number], ["Date", longDate(c.issuedOn)], ["Invoice", `${inv.number} of ${longDate(inv.issuedOn)}`], ["Client", inv.client.name], ["Client TIN", inv.client.tin || "-"], ["Reason", c.reason]],
    tables: [{ headers: ["", "GHS"], align: ["l", "r"], widths: [4, 1.4], rows, footer: [["Total credited", c.amount]] }],
    notes: [Number(c.refund) > 0 ? `GHS ${c.refund} of this was refunded to the client${c.refundReference ? ` (${c.refundReference})` : ""}. The rest reduces what is owed on ${inv.number}.` : `This reduces what is owed on ${inv.number}.`],
    signatures: ["Authorised by"],
  });
  say(window.DeskAuth.isWeb() ? `Downloaded ${c.number}.pdf.` : `Saved and opened ${where}.`);
}

async function repeatInvoice() {
  const existing = (await api("/api/recurring")).schedules.find((s) => s.sourceInvoiceId === state.current.id && s.active);
  if (existing) {
    say(`${state.current.number} already repeats ${existing.everyLabel.toLowerCase()}; the next is on ${longDate(existing.nextOn)}. Change it under Client statements.`);
    return;
  }
  const d = new Date(`${todayLocal()}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  const made = await window.DeskShell.formDialog(`Repeat ${state.current.number}`, "A new invoice with the same client, lines and terms is made on each date, dated that day. Finance is told each time.", [
    { name: "every", label: "How often", options: [["month", "Every month"], ["quarter", "Every quarter"], ["year", "Every year"]] },
    { name: "startOn", label: "First new invoice on", type: "date", value: d.toISOString().slice(0, 10) },
    { name: "endsOn", label: "Last date (optional)", type: "date" },
    { name: "autoIssue", label: "Issue it straight away (otherwise it waits as a draft for you to check)", type: "checkbox" },
  ], "Repeat it", (v) => api("/api/recurring", { method: "POST", body: JSON.stringify({ ...v, sourceInvoiceId: state.current.id }) }));
  if (made) say(`${state.current.number} will repeat ${made.everyLabel.toLowerCase()} from ${longDate(made.startsOn)}${made.autoIssue ? ", issued automatically" : ", as drafts"}.`);
}

$("credit-button").addEventListener("click", () => creditNote().catch((error) => say(error.message)));
$("repeat-button").addEventListener("click", () => repeatInvoice().catch((error) => say(error.message)));


// ---- Copy lines from an earlier invoice ---------------------------------------------------
/** Choose an earlier invoice and get its lines (with fresh ids). Resolves with lines or null. */
async function pickEarlierInvoiceLines() {
  const earlier = state.invoices.filter((x) => !state.current || x.id !== state.current.id).slice(0, 50);
  if (!earlier.length) throw new Error("There is no earlier invoice to copy from yet.");
  const done = await window.DeskShell.formDialog("Copy lines from an earlier invoice", "Its lines are added after the ones you have. Prices come across as they were; change them if they moved.", [
    { name: "id", label: "Invoice", options: earlier.map((x) => [x.id, `${x.number || "Draft"} · ${x.clientName || "no client"} · ${ghs(x.gross)}`]) },
  ], "Copy lines", async (v) => {
    const inv = await api(`/api/invoices/${v.id}`);
    const lines = (inv.lines || []).filter((l) => l.description).map((l) => ({ ...l, id: uid() }));
    if (!lines.length) throw new Error("That invoice has no lines to copy.");
    return { lines };
  });
  return done ? done.lines : null;
}

async function copyLinesIntoSheet() {
  if (!state.current || state.current.status !== "draft") return;
  const lines = await pickEarlierInvoiceLines();
  if (!lines) return;
  const now = readLines().filter((l) => l.description || l.unitPrice);
  renderLines([...now, ...lines]);
  markEdited();
  say(`Copied ${lines.length} line${lines.length === 1 ? "" : "s"}. Check the prices.`);
}
