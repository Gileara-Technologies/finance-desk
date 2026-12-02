-- 0.16: sign in with a passkey (the device's fingerprint, face or PIN) instead of an emailed code.
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX passkeys_person ON passkeys (email_norm);

-- One-time challenges for adding a passkey or signing in with one; five minutes each.
CREATE TABLE passkey_challenges (
  id TEXT PRIMARY KEY,
  email_norm TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
