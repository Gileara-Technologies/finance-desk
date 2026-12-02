// Makes the key pair that signs Centra's lock-screen notices (Web Push, VAPID).
// Run once:  node scripts/vapid-keys.mjs
// Then follow the two lines it prints. The private key goes straight into Cloudflare as a secret;
// do not paste it anywhere else, and do not commit it.
const { subtle } = globalThis.crypto;
const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await subtle.exportKey("jwk", pair.privateKey);
const raw = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
const b64url = (b) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
console.log("1. Put this public key in apps/server/wrangler.toml under [vars] (it is not secret):");
console.log(`   VAPID_PUBLIC_KEY = "${b64url(raw)}"`);
console.log("");
console.log("2. Save the private key as a secret. Run this in apps/server and paste the key when asked:");
console.log("   npx wrangler secret put VAPID_PRIVATE_KEY");
console.log(`   Private key: ${jwk.d}`);
