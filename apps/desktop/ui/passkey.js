"use strict";

// Passkeys in the browser: turning the server's options into what navigator.credentials needs,
// and the device's answer back into JSON. Used by the sign-in page and by Profile. Passkeys belong
// to the website (centra.gileara.org), so they are offered in the web app only.
(function () {
  const toBytes = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
  const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  function supported() {
    const web = window.FINANCE_DESK_CONFIG && (window.FINANCE_DESK_CONFIG.platform === "web" || !window.__TAURI__);
    return Boolean(web && window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
  }

  /** Make a passkey on this device from the server's registration options. */
  async function create(options) {
    const publicKey = {
      ...options,
      challenge: toBytes(options.challenge),
      user: { ...options.user, id: toBytes(options.user.id) },
      excludeCredentials: (options.excludeCredentials || []).map((c) => ({ ...c, id: toBytes(c.id) })),
    };
    const cred = await navigator.credentials.create({ publicKey });
    if (!cred) throw new Error("No passkey was made.");
    const r = cred.response;
    return {
      id: cred.id,
      rawId: toB64(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      response: {
        clientDataJSON: toB64(r.clientDataJSON),
        attestationObject: toB64(r.attestationObject),
        transports: r.getTransports ? r.getTransports() : [],
      },
    };
  }

  /** Answer the server's sign-in challenge with a passkey on this device. */
  async function get(options) {
    const publicKey = {
      ...options,
      challenge: toBytes(options.challenge),
      allowCredentials: (options.allowCredentials || []).map((c) => ({ ...c, id: toBytes(c.id) })),
    };
    const cred = await navigator.credentials.get({ publicKey });
    if (!cred) throw new Error("No passkey was used.");
    const r = cred.response;
    return {
      id: cred.id,
      rawId: toB64(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      response: {
        clientDataJSON: toB64(r.clientDataJSON),
        authenticatorData: toB64(r.authenticatorData),
        signature: toB64(r.signature),
        userHandle: r.userHandle ? toB64(r.userHandle) : undefined,
      },
    };
  }

  /** "The device said no" in words people understand. */
  function explain(err) {
    if (err && err.name === "NotAllowedError") return "The passkey was cancelled or timed out. Try again, or use the emailed code.";
    if (err && err.name === "InvalidStateError") return "This device already has a passkey for you.";
    return err && err.message ? err.message : "The passkey did not work.";
  }

  window.DeskPasskey = { supported, create, get, explain };
})();
