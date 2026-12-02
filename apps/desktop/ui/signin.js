// Sign-in in front of the desk: an approved email gets a 6-digit code by mail, and the code
// opens a 12-hour session.
//
// Two platforms, one set of pages:
//   desktop  the token is kept in the system's credential store through Tauri and sent as a
//            Bearer header; PDFs are saved under Documents/FinanceDesk and opened.
//   web      (centra.gileara.org) the server keeps the session in an HttpOnly cookie that page
//            scripts never see; PDFs are downloaded by the browser.
(function () {
  const config = window.FINANCE_DESK_CONFIG;
  const $ = (id) => document.getElementById(id);
  let token = "";
  let pendingEmail = "";
  // Signing in again after a session ran out mid-work returns to the same page; any other
  // sign-in opens Centra, the hub.
  let resuming = false;
  const onHub = () => document.body.dataset.page === "hub";
  // A link to a particular record (?open=…, #offices) is followed after signing in.
  const deepLink = () => Boolean(location.search || location.hash);

  const isWeb = config.platform === "web" || !window.__TAURI__;
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);

  const platform = isWeb
    ? {
        web: true,
        savedSession: async () => "cookie",
        keep: async () => undefined,
        forget: async () => undefined,
        headers: () => ({}),
        /** The browser saves it to Downloads. */
        savePdf: async (_folder, name, bytes) => {
          const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = name;
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
          return `Downloads/${name}`;
        },
        saveFile: async (_folder, name, bytes, type) => {
          const url = URL.createObjectURL(new Blob([bytes], { type: type || "application/octet-stream" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = name;
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
          return `Downloads/${name}`;
        },
        saveExport: async (_folder, name, text) => {
          const url = URL.createObjectURL(new Blob(["\ufeff", text], { type: "text/csv;charset=utf-8" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = name;
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
          return `Downloads/${name}`;
        },
      }
    : {
        web: false,
        savedSession: () => invoke("session_get").catch(() => null),
        keep: (value) => invoke("session_set", { token: value }),
        forget: () => invoke("session_clear").catch(() => undefined),
        headers: () => (token ? { Authorization: `Bearer ${token}` } : {}),
        savePdf: (folder, name, bytes) => invoke("save_pdf", { folder, name, bytes: Array.from(bytes) }),
        // The desktop shell only writes plain names: letters, digits, dot, dash and underscore.
        saveFile: (folder, name, bytes) => invoke("save_attachment", { folder, name: window.DeskLogic.diskName(name), bytes: Array.from(bytes) }),
        // A byte-order mark first, so Excel reads the file as UTF-8 (cedi signs, accents).
        saveExport: (folder, name, text) => invoke("save_export", { folder, name, text: `\ufeff${text}` }),
      };

  function status(text) {
    $("signin-status").textContent = text || "";
  }

  function emailStep(message) {
    $("signin-email-form").hidden = false;
    $("signin-code-form").hidden = true;
    $("signin-lead").textContent = "Enter your approved email. We will send you a 6-digit code.";
    $("signin-step-1")?.classList.add("on");
    $("signin-step-1")?.classList.remove("done");
    $("signin-step-2")?.classList.remove("on");
    status(message);
  }

  let appStep = false;
  let emailCode = "";

  function codeStep(sentTo) {
    appStep = false;
    $("signin-email-form").hidden = true;
    $("signin-code-form").hidden = false;
    $("signin-step-1")?.classList.remove("on");
    $("signin-step-1")?.classList.add("done");
    $("signin-step-2")?.classList.add("on");
    $("signin-lead").textContent = `We sent a code to ${sentTo}. It works once and expires in 10 minutes.`;
    $("signin-code").value = "";
    $("signin-code").focus();
    status("");
  }

  function showSignIn(message) {
    token = "";
    if (!$("signin")) {
      // The hub and the Finance home carry the sign-in form; signing in lands on the hub.
      location.href = "hub.html";
      return;
    }
    $("app").hidden = true;
    // Nothing from the signed-out session stays on top of the sign-in screen.
    document.querySelectorAll(".cx-tour, .cx-tip-pop, #cx-busy").forEach((n) => n.remove());
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    $("signin").hidden = false;
    window.DeskShell.hideBoot();
    emailStep(message);
  }

  async function showDesk() {
    if ($("signin")) $("signin").hidden = true;
    $("app").hidden = false;
    window.DeskShell.boot("Opening your desk…");
    try {
      await window.startDesk();
    } catch (err) {
      // Leave a message instead of a blank window.
      window.DeskShell.boot(err && err.message ? err.message : "Centra could not open this page.");
      const actions = document.getElementById("fd-boot-actions");
      if (actions) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "cx-btn cx-btn-primary";
        retry.textContent = "Try again";
        retry.onclick = () => location.reload();
        actions.replaceChildren(retry);
      }
      return;
    }
    window.DeskShell.hideBoot();
    // What's new comes after the desk is on screen, for the person who just signed in.
    if (window.DeskNews) window.DeskShell.queueModal(() => window.DeskNews.showIfNew(window.DeskShell.email));
    // Then, once, a short tour of the parts this person uses.
    window.DeskShell.queueModal(() => window.DeskShell.tour(false));
  }

  async function post(path, body) {
    let res;
    try {
      res = await fetch(config.server + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, web: platform.web }),
      });
    } catch {
      throw new Error("Can't reach the server. Check the internet connection and try again.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "Sign-in failed."), { status: res.status, needTotp: Boolean(data.needTotp) });
    return data;
  }

  async function accept(session) {
    token = session.token || "";
    if (token) await platform.keep(token);
    if (!onHub() && !resuming && !deepLink()) {
      location.replace("hub.html");
      return;
    }
    resuming = false;
    await showDesk();
  }

  async function sendCode(event) {
    event.preventDefault();
    const button = $("signin-send");
    button.disabled = true;
    status("Sending…");
    try {
      const email = $("signin-email").value.trim();
      const sent = await post("/auth/code", { email, appVersion: config.version });
      pendingEmail = email;
      codeStep(sent.to || email);
    } catch (error) {
      status(error.message);
    } finally {
      button.disabled = false;
    }
  }

  async function verify(event) {
    event.preventDefault();
    const button = $("signin-verify");
    button.disabled = true;
    status("Checking…");
    try {
      const typed = $("signin-code").value.replace(/\s+/g, "");
      // With an authenticator app: the emailed code first, then the app's code.
      const body = appStep ? { email: pendingEmail, code: emailCode, totp: typed } : { email: pendingEmail, code: typed };
      const session = await post("/auth/verify", { ...body, appVersion: config.version });
      appStep = false;
      await accept(session);
    } catch (error) {
      if (error.needTotp && !appStep) {
        appStep = true;
        emailCode = $("signin-code").value.replace(/\s+/g, "");
        $("signin-lead").textContent = "Now type the 6-digit code from your authenticator app for Centra.";
        $("signin-code").value = "";
        $("signin-code").focus();
        status("");
      } else if (appStep && !error.needTotp) {
        appStep = false;
        emailStep(error.message);
      } else {
        status(error.message);
      }
    } finally {
      button.disabled = false;
    }
  }

  /** Sign in with a passkey on this device: no email, no code. */
  async function passkeySignIn() {
    const button = $("signin-passkey");
    button.disabled = true;
    status("Waiting for your passkey…");
    try {
      const { options, challengeId } = await post("/auth/passkey/options", {});
      const response = await window.DeskPasskey.get(options);
      const session = await post("/auth/passkey/verify", { challengeId, response, appVersion: config.version });
      status("");
      await accept(session);
    } catch (error) {
      status(error.status ? error.message : window.DeskPasskey.explain(error));
    } finally {
      button.disabled = false;
    }
  }

  async function devSignIn(event) {
    event.preventDefault();
    try {
      const session = await post("/auth/dev", { email: $("signin-dev-email").value, appVersion: config.version });
      await accept(session);
    } catch (error) {
      status(error.message);
    }
  }

  async function signOut() {
    try {
      await fetch(config.server + "/auth/signout", { method: "POST", headers: platform.headers() });
    } catch {
      /* offline: the local session is still removed */
    }
    await platform.forget();
    // Back to the front door: the hub's sign-in.
    if (!onHub()) {
      location.href = "hub.html";
      return;
    }
    showSignIn("Signed out.");
  }

  window.DeskAuth = {
    server: config.server,
    web: platform.web,
    token: () => token,
    /** Headers that prove who is asking: a Bearer token on desktop, nothing on the web (the cookie does it). */
    headers: () => platform.headers(),
    expired: () => {
      platform.forget();
      resuming = true;
      showSignIn("Your session has ended. Sign in again.");
    },
    savePdf: (folder, name, bytes) => platform.savePdf(folder, name, bytes),
    saveExport: (folder, name, text) => platform.saveExport(folder, name, text),
    saveFile: (folder, name, bytes, type) => platform.saveFile(folder, name, bytes, type),
    isWeb: () => platform.web,
  };

  async function start() {
    window.DeskShell.boot("Checking your sign-in…");
    // The update check runs alongside sign-in instead of holding up the window. An update is
    // offered in a dialog when the answer comes; a failed check is said, not hidden. The web
    // app is always the latest version, so it skips this.
    if (!platform.web) {
      window.DeskShell.checkForUpdate().then((update) => {
        if (update.available) window.DeskShell.offerUpdate(update);
        else if (update.error) window.DeskShell.toast(update.error, "warn");
      });
    }
    if ($("signin")) {
      $("signin-email-form").addEventListener("submit", sendCode);
      $("signin-code-form").addEventListener("submit", verify);
      $("signin-back").addEventListener("click", () => emailStep(""));
      if ($("signin-passkey") && window.DeskPasskey && window.DeskPasskey.supported()) {
        $("signin-passkey").hidden = false;
        $("signin-passkey").addEventListener("click", passkeySignIn);
      }
      $("signin-dev").addEventListener("submit", devSignIn);
      $("signin-dev").hidden = !config.devAuth;
    }
    // Not every page has a Sign out button in its HTML (the shell adds one to the user menu),
    // so listen on the page rather than on a button that might not be there yet.
    document.addEventListener("click", (event) => {
      if (event.target.closest && event.target.closest("#sign-out")) signOut();
    });
    const saved = await platform.savedSession();
    if (saved) {
      try {
        const headers = platform.web ? {} : { Authorization: `Bearer ${saved}` };
        const res = await fetch(config.server + "/auth/me", { headers });
        if (res.ok) {
          token = platform.web ? "" : saved;
          await showDesk();
          return;
        }
        // Only a refused session is thrown away. A server hiccup keeps it for the next try.
        if (res.status === 401) await platform.forget();
        else {
          showSignIn("The server is not answering properly right now. Try again in a minute, or sign in.");
          return;
        }
      } catch {
        showSignIn("Can't reach the server. Check the internet connection, then sign in.");
        return;
      }
    }
    showSignIn("");
  }

  // Wait until every script on the page has run, so the page's startDesk exists before the
  // session check (which can be quick) tries to call it.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
