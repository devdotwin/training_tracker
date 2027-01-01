-- Migration 003: Allow 'Rejected' verification_status on evidence_files for Admin manual review.

DO $$
DECLARE
  con RECORD;
BEGIN
  FOR con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'evidence_files'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%verification_status%'
  LOOP
    EXECUTE format('ALTER TABLE evidence_files DROP CONSTRAINT %I', con.conname);
  END LOOP;
END $$;

ALTER TABLE evidence_files
  ADD CONSTRAINT evidence_files_verification_status_check CHECK (
    verification_status IN ('Pending', 'Verified', 'Needs Review', 'Rejected')
  );
