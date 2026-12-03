-- 0.17 Centra HR, step 2: employment contracts with expiry alerts, and the personnel file of
-- documents, each with an access tier (docs/HR-FRAMEWORK.md, sections 3 and 4).

-- Contracts. Whether one is upcoming, in force or ended follows from its dates; a permanent
-- contract has no end date until it ends.
CREATE TABLE employee_contracts (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  type TEXT NOT NULL CHECK (type IN ('permanent', 'fixed_term', 'internship', 'national_service', 'consultancy', 'casual')),
  reference TEXT NOT NULL DEFAULT '',
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  probation_months INTEGER NOT NULL DEFAULT 0 CHECK (probation_months BETWEEN 0 AND 12),
  probation_confirmed_on TEXT,
  probation_confirmed_by TEXT,
  renewal TEXT NOT NULL DEFAULT 'undecided' CHECK (renewal IN ('undecided', 'renew', 'end')),
  renewal_note TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX employee_contracts_employee ON employee_contracts (employee_id, starts_on);
CREATE INDEX employee_contracts_ends ON employee_contracts (ends_on);

-- The personnel file. The file itself is in R2 (FILES); a removed document is hidden, not destroyed.
-- tier: standard (anyone who can open the record), manager_hr (their managers and HR),
-- hr_admin (HR officers and admins), restricted (the vault's named people only; every opening logged).
CREATE TABLE employee_documents (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  contract_id TEXT REFERENCES employee_contracts (id),
  category TEXT NOT NULL CHECK (category IN ('contract', 'offer_letter', 'identification', 'certificate', 'cv', 'reference', 'medical', 'policy', 'other')),
  title TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('standard', 'manager_hr', 'hr_admin', 'restricted')),
  expires_on TEXT,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  object_key TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  verified_by TEXT,
  verified_at TEXT,
  removed_by TEXT,
  removed_at TEXT
);
CREATE INDEX employee_documents_employee ON employee_documents (employee_id, removed_at);
CREATE INDEX employee_documents_expires ON employee_documents (expires_on);

-- Expiry alerts already sent, so each stage (60, 30, 7 days…) goes out once.
CREATE TABLE hr_alerts_sent (
  key TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL
);
