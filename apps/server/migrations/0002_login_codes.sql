-- One-time sign-in codes sent by email. Only a salted hash of each code is kept.
CREATE TABLE login_codes (
  id TEXT PRIMARY KEY,
  email_norm TEXT NOT NULL,
  salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT
);
CREATE INDEX login_codes_email ON login_codes (email_norm, created_at);
