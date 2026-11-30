// Sign-in in front of the invoice desk: an approved email gets a 6-digit code by mail,
// and the code opens a 12-hour session kept in Windows Credential Manager.
(function () {
  const config = window.FINANCE_DESK_CONFIG;
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const $ = (id) => document.getElementById(id);
  let token = "";
  let pendingEmail = "";

  function status(text) {
    $("signin-status").textContent = text || "";
  }

  function emailStep(message) {
    $("signin-email-form").hidden = false;
    $("signin-code-form").hidden = true;
    $("signin-lead").textContent = "Enter your approved email. We will send you a 6-digit code.";
    status(message);
  }

  function codeStep(sentTo) {
    $("signin-email-form").hidden = true;
    $("signin-code-form").hidden = false;
    $("signin-lead").textContent = `We sent a code to ${sentTo}. It works once and expires in 10 minutes.`;
    $("signin-code").value = "";
    $("signin-code").focus();
    status("");
  }

  function showSignIn(message) {
    token = "";
    if (!$("signin")) {
      // Only the first page carries the sign-in form.
      location.href = "dashboard.html";
      return;
    }
    $("app").hidden = true;
    $("signin").hidden = false;
    window.DeskShell.hideBoot();
    emailStep(message);
  }

  async function showDesk() {
    if ($("signin")) $("signin").hidden = true;
    $("app").hidden = false;
    window.DeskShell.boot("Opening your desk");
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
  }

  async function post(path, body) {
    let res;
    try {
      res = await fetch(config.server + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("Can't reach the server. Check the internet connection and try again.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "Sign-in failed."), { status: res.status });
    return data;
  }

  async function accept(session) {
    token = session.token;
    await invoke("session_set", { token });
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
      const code = $("signin-code").value.replace(/\s+/g, "");
      const session = await post("/auth/verify", { email: pendingEmail, code, appVersion: config.version });
      await accept(session);
    } catch (error) {
      status(error.message);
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
      await fetch(config.server + "/auth/signout", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    } catch {
      /* offline: the local session is still removed */
    }
    await invoke("session_clear");
    showSignIn("Signed out.");
  }

  window.DeskAuth = {
    server: config.server,
    token: () => token,
    expired: () => {
      invoke("session_clear");
      showSignIn("Your session has ended. Sign in again.");
    },
    savePdf: (folder, name, bytes) => invoke("save_pdf", { folder, name, bytes: Array.from(bytes) }),
  };

  async function start() {
    window.DeskShell.boot("");
    // The update check runs alongside sign-in instead of holding up the window. An update is
    // offered in a dialog when the answer comes; a failed check is said, not hidden.
    window.DeskShell.checkForUpdate().then((update) => {
      if (update.available) window.DeskShell.offerUpdate(update);
      else if (update.error) window.DeskShell.toast(update.error, "warn");
    });
    if ($("signin")) {
      $("signin-email-form").addEventListener("submit", sendCode);
      $("signin-code-form").addEventListener("submit", verify);
      $("signin-back").addEventListener("click", () => emailStep(""));
      $("signin-dev").addEventListener("submit", devSignIn);
      $("signin-dev").hidden = !config.devAuth;
    }
    // Not every page has a Sign out button in its HTML (the shell adds one to the user menu),
    // so listen on the page rather than on a button that might not be there yet.
    document.addEventListener("click", (event) => {
      if (event.target.closest && event.target.closest("#sign-out")) signOut();
    });
    const saved = await invoke("session_get").catch(() => null);
    if (saved) {
      try {
        const res = await fetch(config.server + "/auth/me", { headers: { Authorization: `Bearer ${saved}` } });
        if (res.ok) {
          token = saved;
          await showDesk();
          return;
        }
        // Only a refused session is thrown away. A server hiccup keeps it for the next try.
        if (res.status === 401) await invoke("session_clear");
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
