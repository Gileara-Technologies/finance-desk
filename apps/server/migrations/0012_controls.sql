-- Approval rules by amount: per unit, inherited by the units beneath it (the nearest unit with
-- rules wins). data is a JSON list of tiers: [{ over: "10000.00", label, approvers: [email] }].
CREATE TABLE approval_rules (
  entity_id TEXT PRIMARY KEY REFERENCES entities (id),
  data TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Stand-ins: while someone is away, another person receives their notices and may act with
-- their roles (never admin). Dates are inclusive. A cancelled stand-in is kept.
CREATE TABLE stand_ins (
  id TEXT PRIMARY KEY,
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  stand_in_norm TEXT NOT NULL REFERENCES users (email_norm),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  cancelled_at TEXT,
  cancelled_by TEXT,
  CHECK (email_norm <> stand_in_norm),
  CHECK (starts_on <= ends_on)
);
CREATE INDEX stand_ins_by_stand_in ON stand_ins (stand_in_norm, ends_on);
CREATE INDEX stand_ins_by_person ON stand_ins (email_norm, ends_on);

-- Email preference: one email per notice, or one digest a day.
ALTER TABLE users ADD COLUMN digest TEXT NOT NULL DEFAULT 'instant' CHECK (digest IN ('instant', 'daily'));
ALTER TABLE users ADD COLUMN digest_sent_at TEXT;
