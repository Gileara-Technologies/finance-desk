-- Virtual Staff ID Cards: one active or revoked card per employee, with an opaque
-- verification token for public QR verification (no expiry date; no private vault data).
CREATE TABLE IF NOT EXISTS employee_id_cards (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL UNIQUE,
  verify_token TEXT NOT NULL UNIQUE,
  blood_group TEXT CHECK (blood_group IS NULL OR blood_group IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  emergency_phone TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  issued_at TEXT NOT NULL,
  issued_by TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT,
  revoke_reason TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_employee_id_cards_verify_token ON employee_id_cards(verify_token);
CREATE INDEX IF NOT EXISTS idx_employee_id_cards_employee_id ON employee_id_cards(employee_id);
