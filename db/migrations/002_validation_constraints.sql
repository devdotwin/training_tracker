-- Migration 002: Case-insensitive uniqueness indexes and standardized training category constraint.

CREATE UNIQUE INDEX IF NOT EXISTS uq_teams_name_lower
  ON teams (LOWER(name));

CREATE UNIQUE INDEX IF NOT EXISTS uq_employees_eid_lower
  ON employees (LOWER(eid));

CREATE UNIQUE INDEX IF NOT EXISTS uq_employees_email_lower
  ON employees (LOWER(email));

UPDATE trainings
SET category = 'Core Capability'
WHERE category NOT IN (
  'Ethics and Compliance',
  'Gen AI Level1',
  'Gen AI Level2',
  'Gen AI',
  'Information Security',
  'Core Capability',
  'Workday',
  'BANKING Focused'
);

DO $$
DECLARE
  con RECORD;
BEGIN
  FOR con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'trainings'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%category%'
  LOOP
    EXECUTE format('ALTER TABLE trainings DROP CONSTRAINT %I', con.conname);
  END LOOP;
END $$;

ALTER TABLE trainings
  ADD CONSTRAINT trainings_category_check CHECK (
    category IN (
      'Ethics and Compliance',
      'Gen AI Level1',
      'Gen AI Level2',
      'Gen AI',
      'Information Security',
      'Core Capability',
      'Workday',
      'BANKING Focused'
    )
  );
