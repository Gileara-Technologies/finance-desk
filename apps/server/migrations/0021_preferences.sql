-- Which notices each person also wants by email, by kind: {"mentions": "app", ...}. Every notice
-- still lands in the in-app list; "app" only stops the email copy.
ALTER TABLE users ADD COLUMN notice_prefs TEXT NOT NULL DEFAULT '{}';

-- Expenditure request templates: a person's repeat requests (rent, internet, fuel), per unit.
CREATE TABLE expense_templates (
  id TEXT PRIMARY KEY,
  email_norm TEXT NOT NULL REFERENCES users (email_norm),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX expense_templates_by_person ON expense_templates (email_norm, entity_id);
