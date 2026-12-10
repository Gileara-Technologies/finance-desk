-- Security & compliance hardening (v1.0 Security Audit):
-- Enforce database-layer immutability on audit and ledger tables via SQLite triggers.
-- Note: Each trigger body is kept on a single line so migration splitters matching /;\s*$/m
-- execute each CREATE TRIGGER as a single statement.

-- 1. inv_stock_movements: append-only stock ledger (no UPDATE, no DELETE)
CREATE TRIGGER trg_inv_stock_movements_no_update
BEFORE UPDATE ON inv_stock_movements
BEGIN SELECT RAISE(ABORT, 'inv_stock_movements is immutable and cannot be updated'); END;

CREATE TRIGGER trg_inv_stock_movements_no_delete
BEFORE DELETE ON inv_stock_movements
BEGIN SELECT RAISE(ABORT, 'inv_stock_movements is immutable and cannot be deleted'); END;

-- 2. activity: append-only central audit trail (no UPDATE, no DELETE)
CREATE TRIGGER trg_activity_no_update
BEFORE UPDATE ON activity
BEGIN SELECT RAISE(ABORT, 'activity audit log is immutable and cannot be updated'); END;

CREATE TRIGGER trg_activity_no_delete
BEFORE DELETE ON activity
BEGIN SELECT RAISE(ABORT, 'activity audit log is immutable and cannot be deleted'); END;

-- 3. restricted_reads: append-only sensitive read audit log (no UPDATE, no DELETE)
CREATE TRIGGER trg_restricted_reads_no_update
BEFORE UPDATE ON restricted_reads
BEGIN SELECT RAISE(ABORT, 'restricted_reads audit log is immutable and cannot be updated'); END;

CREATE TRIGGER trg_restricted_reads_no_delete
BEFORE DELETE ON restricted_reads
BEGIN SELECT RAISE(ABORT, 'restricted_reads audit log is immutable and cannot be deleted'); END;

-- 4. journals: immutable general ledger (no DELETE; UPDATE allowed only once to set reversed_by
--    from NULL to a non-NULL value while leaving every other column unchanged)
CREATE TRIGGER trg_journals_no_delete
BEFORE DELETE ON journals
BEGIN SELECT RAISE(ABORT, 'journals is immutable and cannot be deleted'); END;

CREATE TRIGGER trg_journals_no_update
BEFORE UPDATE ON journals
WHEN NOT (
  OLD.reversed_by IS NULL
  AND NEW.reversed_by IS NOT NULL
  AND NEW.id IS OLD.id
  AND NEW.entity_id IS OLD.entity_id
  AND NEW.number IS OLD.number
  AND NEW.on_date IS OLD.on_date
  AND NEW.memo IS OLD.memo
  AND NEW.lines IS OLD.lines
  AND NEW.reverses IS OLD.reverses
  AND NEW.created_by IS OLD.created_by
  AND NEW.created_at IS OLD.created_at
)
BEGIN SELECT RAISE(ABORT, 'journals is immutable except setting reversed_by once'); END;
