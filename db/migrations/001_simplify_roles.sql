-- Migration 001: Simplify roles to 'admin' and 'employee' only.
-- Maps any existing admin-class users to 'admin' and all other users to 'employee'.

DO $$
DECLARE
  con RECORD;
BEGIN
  FOR con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'employees'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE employees DROP CONSTRAINT %I', con.conname);
  END LOOP;
END $$;

UPDATE employees
SET role = CASE
  WHEN LOWER(role) LIKE '%admin%' THEN 'admin'
  ELSE 'employee'
END
WHERE role NOT IN ('admin', 'employee');

ALTER TABLE employees
  ALTER COLUMN role SET DEFAULT 'employee';

ALTER TABLE employees
  ADD CONSTRAINT employees_role_check CHECK (role IN ('admin', 'employee'));
