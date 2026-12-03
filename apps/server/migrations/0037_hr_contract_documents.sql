-- Centra HR 0.17, area 6 (docs/HR-0.17-PLAN.md, section B): contract documents drafted from
-- templates, approved, signed in Centra and filed.
--
-- One path for every contract document: draft (from a template, the text editable) -> approval
-- (its chain; some terminations and every new contract have one) -> signing (the employee first,
-- then the company's signatory) -> signed (the PDF is filed in the personnel file and the change
-- takes effect). A copy signed on paper can be uploaded instead of signing in Centra.

-- Templates: text with {{fields}} filled from the record and the document's terms. A template with
-- no company is the group's; a company's own template is used before the group's.
CREATE TABLE contract_templates (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities (id),
  kind TEXT NOT NULL CHECK (kind IN ('new', 'renewal', 'amendment', 'termination')),
  contract_type TEXT CHECK (contract_type IS NULL OR contract_type IN ('permanent', 'fixed_term', 'internship', 'national_service', 'consultancy', 'casual')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  signatory_office TEXT NOT NULL DEFAULT 'company_md',
  active INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX contract_templates_kind ON contract_templates (kind, active);

-- A contract document and where it is on its path. `terms` holds the structured part (dates,
-- position, pay, termination reason) as JSON; `body` the wording as it will be signed.
CREATE TABLE contract_documents (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  kind TEXT NOT NULL CHECK (kind IN ('new', 'renewal', 'amendment', 'termination')),
  template_id TEXT REFERENCES contract_templates (id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  terms TEXT NOT NULL DEFAULT '{}',
  previous_contract_id TEXT REFERENCES employee_contracts (id),
  contract_id TEXT REFERENCES employee_contracts (id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approval', 'signing', 'signed', 'cancelled')),
  flow_id TEXT,
  last_decision TEXT NOT NULL DEFAULT '',
  signatory_office TEXT NOT NULL DEFAULT 'company_md',
  signatory_email TEXT,
  signatory_name TEXT NOT NULL DEFAULT '',
  employee_signed_at TEXT,
  employee_signed_name TEXT NOT NULL DEFAULT '',
  employee_signature TEXT NOT NULL DEFAULT '',
  employee_signed_by_link INTEGER NOT NULL DEFAULT 0,
  company_signed_at TEXT,
  company_signed_by TEXT,
  company_signature TEXT NOT NULL DEFAULT '',
  document_id TEXT REFERENCES employee_documents (id),
  paper_reason TEXT NOT NULL DEFAULT '',
  cancel_reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX contract_documents_employee ON contract_documents (employee_id, created_at);
CREATE INDEX contract_documents_status ON contract_documents (status, updated_at);

-- One-time signing links for people without a Centra sign-in. Only a hash of the token is kept.
CREATE TABLE signing_links (
  token_hash TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES contract_documents (id),
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX signing_links_document ON signing_links (document_id);

-- Running numbers, e.g. contract document references per year.
CREATE TABLE hr_counters (
  key TEXT PRIMARY KEY,
  last INTEGER NOT NULL
);

-- The line manager's recommendation on a fixed-term contract coming to an end.
ALTER TABLE employee_contracts ADD COLUMN recommendation TEXT CHECK (recommendation IS NULL OR recommendation IN ('renew', 'end'));
ALTER TABLE employee_contracts ADD COLUMN recommendation_note TEXT NOT NULL DEFAULT '';
ALTER TABLE employee_contracts ADD COLUMN recommended_by TEXT;
ALTER TABLE employee_contracts ADD COLUMN recommended_at TEXT;

-- Contract documents run through the HR approvals engine: hr_flows takes a new kind.
CREATE TABLE hr_flows_v2 (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('pay_change', 'vacancy', 'offer', 'probation', 'disciplinary', 'contract')),
  record_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  employee_id TEXT,
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '[]',
  chain_title TEXT NOT NULL,
  steps TEXT NOT NULL,
  step INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT ''
);
INSERT INTO hr_flows_v2 SELECT id, kind, record_id, entity_id, employee_id, title, details, chain_title, steps, step, status, requested_by, created_at, decided_at, decision_note FROM hr_flows;
DROP TABLE hr_flows;
ALTER TABLE hr_flows_v2 RENAME TO hr_flows;
CREATE INDEX hr_flows_status ON hr_flows (status, created_at);
CREATE INDEX hr_flows_record ON hr_flows (kind, record_id);
