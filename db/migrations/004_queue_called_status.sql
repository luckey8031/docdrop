-- 004_queue_called_status.sql
-- Adds 'called' status to encounters.status CHECK constraint while preserving all existing status names.
ALTER TABLE encounters DROP CONSTRAINT IF EXISTS encounters_status_check;
ALTER TABLE encounters
  ADD CONSTRAINT encounters_status_check
  CHECK (status IN ('queued', 'intake_confirmed', 'called', 'vitals_done', 'in_consult', 'completed'));
