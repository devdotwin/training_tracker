# TrainLedger — Session Handoff

## What's Done
- **Corporate UI Redesign & Polish (Operate Mode / Swiss Ledger):**
  - Deep institutional navy header (`#0F2544`) with high-contrast white/slate typography, white secondary tab bar, cool neutral canvas (`#F3F5F8`), subtle card elevation, and 0 findings on `impeccable measure align` and `impeccable detect`.
  - Polished **Dashboard & Training Tracker**, **My Trainings**, **All Certifications**, **Audit Log**, and **Assignment/Evidence Modal** (loading skeletons, error banners, WCAG focus handling, Escape-to-close modals, responsive mobile 2x2 filter grids).
  - Redesigned **Manage Trainings** and **Manage Teams** as corporate master-detail workspaces with 4-column summary strips, live search/filters, Active/Archived/All segmented controls, sticky right inspectors, and auto-selection of the first active item so `+ New` clearly enters Draft/Create mode.
  - Redesigned **Manage Resources (Employees)** into a modern frameless inline-editable corporate directory table with initials avatars, monospace EIDs, status-dot pills, and ascending/descending column sorting across all 6 columns.
- **Standardized Forms, Categories, Teams & Save Discipline:**
  - **Manage Trainings** form & backend validation updated to the exact 6 fields in order (`TrainingName *`, `Category *`, `Priority`, `DueDate *`, `FY`, `TrainingLink *`) with unique `(FY, TrainingName)` enforcement.
  - **Training Categories** standardized to 8 categories across frontend, backend validation, seed data, DB normalization, and `SPEC.md`: `Ethics and Compliance`, `Gen AI Level1`, `Gen AI Level2`, `Gen AI`, `Information Security`, `Core Capability`, `Workday`, `BANKING Focused`.
  - **Manage Resources "Add New Resource"** modal & backend updated to 4 fields (`FullName *`, `Resource EID *`, searchable active `Team`, `ResourceStatus *`) with automatic email derivation when omitted.
  - Seeded all 17 active corporate teams idempotently on startup (`AS&D`, `Baker`, `FinCrime`, `Gen AI`, `JoinBiz`, `NAB - CFM`, `NAB - CM`, `NAB - CPMO`, `NAB - Hex`, `NAB - IO`, `NAB - SAS`, `NAB - Trade`, `P&C`, `Run`, `Scrum`, `Splunk`, `Testing`).
  - Fixed **My Trainings** `Clear Filter` so it unchecks all status boxes (showing all trainings) instead of checking all 4 boxes.
  - Fixed **Save / Submit** across all forms (Manage Trainings, Manage Teams, Manage Resources, Assign Training, Assignment Status/Remarks & Evidence Upload) with in-flight disabling and dirty-state tracking so Save disables immediately after saving until a field changes.

## How to Start Locally Next Time
Run from the project root (`C:\AntiGravity_projects\guides_joshuadablo\first_project`):

1. Start the Backend API (port `4000`, uses embedded PGlite persisted in `data/pgdata/`):
   ```bash
   npm --prefix backend start
   ```
2. Start the Frontend dev server (port `5173`):
   ```bash
   npm --prefix frontend run dev
   ```
3. (Optional) Start the Python evidence verifier service (port `8001`; Node API also invokes `verifier/verify_evidence.py` directly as fallback):
   ```bash
   python verifier/verify_evidence.py
   ```
4. Open `http://localhost:5173`. Use the top-right Microsoft SSO dev switcher to switch between `Admin` and `Employee` accounts.

## Suggested Next Small Task
- Fix the minor config/code cleanups noticed earlier:
  1. Fix `docker-compose.yml` `DATABASE_URL` password (`tracker_dev_password` instead of placeholder `***`) and update `README.md` to reference `backend/src/storage.ts`.
  2. Close the file handle cleanly in `verifier/verify_evidence.py:116` to eliminate the `ResourceWarning` in `python verifier/test_verifier.py`.
  3. Add a lightweight automated API smoke test script covering RBAC (Admin vs Employee 403), training/team/resource CRUD, duplicate checks, and evidence upload.
