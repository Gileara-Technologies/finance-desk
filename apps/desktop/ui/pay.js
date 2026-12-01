"use strict";
(function () {
  const params = new URLSearchParams(location.search);
  const token = params.get("t") || "";
  const ref = params.get("ref") || "";
  const $ = (id) => document.getElementById(id);
  const ghs = (v) => "GHS " + Number(v || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = (iso) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "-");
  function status(text, tone) {
    const el = $("status");
    el.hidden = !text;
    el.textContent = text || "";
    el.className = "status " + (tone || "");
  }
  async function api(path, init) {
    const res = await fetch("/pay/api/" + encodeURIComponent(token) + path, init);
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
    return data;
  }
  function show(v) {
    document.title = "Pay " + (v.number || "an invoice") + " · " + v.company;
    $("title").textContent = v.status === "paid" ? "Paid. Thank you." : v.status === "void" ? "This invoice was cancelled" : "Pay invoice " + v.number;
    $("company").textContent = v.brand && v.brand !== v.company ? v.brand + ", " + v.company : v.company;
    $("number").textContent = v.number;
    $("client").textContent = v.client;
    $("issued").textContent = day(v.issuedOn);
    $("dueDate").textContent = day(v.dueDate);
    $("total").textContent = ghs(v.total);
    $("balance").textContent = ghs(v.balance);
    $("dueLabel").textContent = v.status === "paid" ? "Still to pay" : "Amount due";
    $("details").hidden = false;
    $("payForm").hidden = !(v.status === "due" && v.online);
    if (v.status === "due" && !v.online) status("Online payment is not available for this invoice. Pay by bank transfer or mobile money as shown on the invoice.", "warn");
  }
  async function start() {
    if (!token) {
      $("title").textContent = "This link is incomplete";
      status("Open the full link you were sent.", "warn");
      return;
    }
    try {
      if (ref) {
        $("title").textContent = "Checking your payment…";
        const done = await api("/verify?ref=" + encodeURIComponent(ref));
        show(done.view);
        if (done.status === "paid") status("Your payment was received and recorded. A receipt is on its way from Paystack.", "ok");
        else if (done.status === "pending") status("Your payment is still being confirmed. This page will show it once it arrives; you can close it.", "warn");
        else if (done.status === "failed") status("The payment did not go through. You can try again.", "warn");
        else if (done.status === "refused") status("This payment could not be applied to the invoice, so it will be refunded. The company has been told.", "warn");
        history.replaceState(null, "", location.pathname + "?t=" + encodeURIComponent(token));
      } else show(await api(""));
    } catch (err) {
      $("title").textContent = "This payment link cannot be used";
      status(err.message, "warn");
    }
  }
  $("payForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    $("payButton").disabled = true;
    status("");
    try {
      const go = await api("/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: $("email").value.trim() }) });
      if (!/^https:\/\//.test(go.url)) throw new Error("The payment page could not be opened.");
      location.href = go.url;
    } catch (err) {
      status(err.message, "warn");
      $("payButton").disabled = false;
    }
  });
  start();
})();
