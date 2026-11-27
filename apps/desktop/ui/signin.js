// Sign-in in front of the invoice desk. Google sign-in runs in the system browser
// (PKCE, loopback redirect handled by the Rust shell); the Worker exchanges the code
// and answers with a session if the account is on the approved list.
(function () {
  const config = window.FINANCE_DESK_CONFIG;
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const $ = (id) => document.getElementById(id);
  let token = "";
  let iconBytes = null;

  function status(text) {
    $("signin-status").textContent = text || "";
  }

  function showSignIn(message) {
    token = "";
    $("app").hidden = true;
    $("signin").hidden = false;
    status(message);
  }

  async function showDesk() {
    $("signin").hidden = true;
    $("app").hidden = false;
    window.startDesk();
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

  async function google() {
    const button = $("signin-google");
    button.disabled = true;
    status("Finish signing in in your browser…");
    try {
      if (!config.googleClientId) throw new Error("Google sign-in is not set up in this build yet.");
      const grant = await invoke("google_sign_in", { clientId: config.googleClientId });
      status("Checking your account…");
      const session = await post("/auth/google", { ...grant, appVersion: config.version });
      await accept(session);
    } catch (error) {
      status(error.message || String(error));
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
    icon: async () => {
      if (iconBytes) return iconBytes;
      try {
        const res = await fetch(config.server + "/api/icon", { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) iconBytes = new Uint8Array(await res.arrayBuffer());
      } catch {
        iconBytes = null;
      }
      if (!iconBytes) {
        const res = await fetch("icon.png");
        iconBytes = new Uint8Array(await res.arrayBuffer());
      }
      return iconBytes;
    },
    savePdf: (name, bytes) => invoke("save_pdf", { company: "Gileara", name, bytes: Array.from(bytes) }),
  };

  async function start() {
    $("signin-google").addEventListener("click", google);
    $("signin-dev").addEventListener("submit", devSignIn);
    $("sign-out").addEventListener("click", signOut);
    $("signin-dev").hidden = !config.devAuth;
    const saved = await invoke("session_get").catch(() => null);
    if (saved) {
      try {
        const res = await fetch(config.server + "/auth/me", { headers: { Authorization: `Bearer ${saved}` } });
        if (res.ok) {
          token = saved;
          await showDesk();
          return;
        }
        await invoke("session_clear");
      } catch {
        showSignIn("Can't reach the server. Check the internet connection, then sign in.");
        return;
      }
    }
    showSignIn("");
  }

  start();
})();
