-- Workday & Compliance Team Training Tracker — PostgreSQL Schema (V1)
-- Designed for 10,000+ training assignment rows with real FKs, unique constraints & indexes.

CREATE TABLE IF NOT EXISTS teams (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  manager_lead TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teams_name_lower
  ON teams (LOWER(name));

CREATE TABLE IF NOT EXISTS employees (
  id SERIAL PRIMARY KEY,
  eid TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  job_title TEXT NOT NULL DEFAULT 'Associate',
  role TEXT NOT NULL DEFAULT 'employee'
    CHECK (role IN ('admin', 'employee')),
  team_id INTEGER NOT NULL REFERENCES teams(id),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_employees_eid_lower
  ON employees (LOWER(eid));

CREATE UNIQUE INDEX IF NOT EXISTS uq_employees_email_lower
  ON employees (LOWER(email));

CREATE TABLE IF NOT EXISTS trainings (
  id SERIAL PRIMARY KEY,
  fiscal_year TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL
    CHECK (category IN (
      'Ethics and Compliance',
      'Gen AI Level1',
      'Gen AI Level2',
      'Gen AI',
      'Information Security',
      'Core Capability',
      'Workday',
      'BANKING Focused'
    )),
  priority TEXT NOT NULL DEFAULT 'Medium'
    CHECK (priority IN ('Low', 'Medium', 'High')),
  mandatory BOOLEAN NOT NULL DEFAULT TRUE,
  due_date DATE NOT NULL,
  training_link TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enforce unique training name per fiscal year (case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS uq_trainings_fy_name
  ON trainings (fiscal_year, LOWER(name));

CREATE TABLE IF NOT EXISTS assignments (
  id SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  training_id INTEGER NOT NULL REFERENCES trainings(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'Not Started'
    CHECK (status IN ('Not Started', 'In Progress', 'Completed', 'Not Applicable')),
  completion_date DATE,
  remarks TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (employee_id, training_id),
  CHECK (status <> 'Completed' OR completion_date IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS evidence_files (
  id SERIAL PRIMARY KEY,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  submitted_completion_date DATE NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (verification_status IN ('Pending', 'Verified', 'Needs Review', 'Rejected')),
  verification_reason TEXT NOT NULL DEFAULT '',
  training_match BOOLEAN,
  date_match BOOLEAN,
  extracted_snippet TEXT NOT NULL DEFAULT '',
  uploaded_by TEXT NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_data JSONB,
  after_data JSONB,
  summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Performance indexes for 10,000+ records (filtering, sorting, paging)
CREATE INDEX IF NOT EXISTS idx_employees_team ON employees (team_id);
CREATE INDEX IF NOT EXISTS idx_trainings_fy_cat ON trainings (fiscal_year, category, archived);
CREATE INDEX IF NOT EXISTS idx_assignments_status ON assignments (status);
CREATE INDEX IF NOT EXISTS idx_assignments_training ON assignments (training_id);
CREATE INDEX IF NOT EXISTS idx_assignments_employee ON assignments (employee_id);
CREATE INDEX IF NOT EXISTS idx_evidence_assignment ON evidence_files (assignment_id, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at DESC);
