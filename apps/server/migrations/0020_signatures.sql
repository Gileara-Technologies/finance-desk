-- Each person's saved signature: drawn once in the app (a small PNG), then used to sign approvals
-- and printed in the approval blocks of the expenditure form.
CREATE TABLE user_signatures (
  email_norm TEXT PRIMARY KEY REFERENCES users (email_norm),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
