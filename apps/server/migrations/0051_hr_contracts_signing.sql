-- Centra HR: Role-based contract templates, standalone signable documents (NDAs, policies,
-- agreements), fillable fields for signers, document attachments, and explicit date of signing.

PRAGMA foreign_keys = OFF;

-- 1. Rebuild contract_templates with expanded kinds, role_type, and fillable_fields.
CREATE TABLE contract_templates_v2 (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities (id),
  kind TEXT NOT NULL CHECK (kind IN ('new', 'renewal', 'amendment', 'termination', 'nda', 'policy', 'agreement')),
  contract_type TEXT CHECK (contract_type IS NULL OR contract_type IN ('permanent', 'fixed_term', 'internship', 'national_service', 'consultancy', 'casual')),
  role_type TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  fillable_fields TEXT NOT NULL DEFAULT '[]',
  signatory_office TEXT NOT NULL DEFAULT 'company_md',
  active INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO contract_templates_v2 (
  id, entity_id, kind, contract_type, role_type, title, body, fillable_fields, signatory_office, active, updated_by, updated_at
)
SELECT
  id, entity_id, kind, contract_type, '', title, body, '[]', signatory_office, active, updated_by, updated_at
FROM contract_templates;

DROP TABLE contract_templates;
ALTER TABLE contract_templates_v2 RENAME TO contract_templates;
CREATE INDEX contract_templates_kind ON contract_templates (kind, active);

-- 2. Rebuild contract_documents with expanded kinds, role_type, fillable_fields, filled_values,
--    document attachment metadata (stored in R2), and signed_on date.
CREATE TABLE contract_documents_v2 (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  entity_id TEXT NOT NULL REFERENCES entities (id),
  kind TEXT NOT NULL CHECK (kind IN ('new', 'renewal', 'amendment', 'termination', 'nda', 'policy', 'agreement')),
  template_id TEXT REFERENCES contract_templates (id),
  role_type TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  terms TEXT NOT NULL DEFAULT '{}',
  fillable_fields TEXT NOT NULL DEFAULT '[]',
  filled_values TEXT NOT NULL DEFAULT '{}',
  attachment_key TEXT,
  attachment_name TEXT NOT NULL DEFAULT '',
  attachment_type TEXT NOT NULL DEFAULT '',
  attachment_size INTEGER NOT NULL DEFAULT 0,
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
  signed_on TEXT,
  document_id TEXT REFERENCES employee_documents (id),
  paper_reason TEXT NOT NULL DEFAULT '',
  cancel_reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  offer_id TEXT REFERENCES offers (id)
);

INSERT INTO contract_documents_v2 (
  id, reference, employee_id, entity_id, kind, template_id, role_type, title, body, terms,
  fillable_fields, filled_values, attachment_key, attachment_name, attachment_type, attachment_size,
  previous_contract_id, contract_id, status, flow_id, last_decision, signatory_office, signatory_email,
  signatory_name, employee_signed_at, employee_signed_name, employee_signature, employee_signed_by_link,
  company_signed_at, company_signed_by, company_signature, signed_on, document_id, paper_reason,
  cancel_reason, created_by, created_at, updated_at, offer_id
)
SELECT
  id, reference, employee_id, entity_id, kind, template_id, '', title, body, terms,
  '[]', '{}', NULL, '', '', 0,
  previous_contract_id, contract_id, status, flow_id, last_decision, signatory_office, signatory_email,
  signatory_name, employee_signed_at, employee_signed_name, employee_signature, employee_signed_by_link,
  company_signed_at, company_signed_by, company_signature,
  CASE WHEN employee_signed_at IS NOT NULL THEN substr(employee_signed_at, 1, 10) ELSE NULL END,
  document_id, paper_reason, cancel_reason, created_by, created_at, updated_at, offer_id
FROM contract_documents;

DROP TABLE contract_documents;
ALTER TABLE contract_documents_v2 RENAME TO contract_documents;
CREATE INDEX contract_documents_employee ON contract_documents (employee_id, created_at);
CREATE INDEX contract_documents_status ON contract_documents (status, updated_at);

PRAGMA foreign_keys = ON;
