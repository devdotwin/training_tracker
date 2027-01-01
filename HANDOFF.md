# TrainLedger — Session Handoff

## 1. Project Folder Structure

Root: `c:\Users\beant\Documents\Projects\training_tracker`

```text
training_tracker/
├── SPEC.md                              # Authoritative V1 product, RBAC, UI, and validation specification
├── HANDOFF.md                           # Session handoff & runbook for the next agent
├── README.md                            # Project overview & quickstart
├── docker-compose.yml                   # 4-service stack (postgres, verifier, api, web)
├── .gitignore                           # Ignores node_modules, dist, data/pgdata, storage, .env, .impeccable
├── db/
│   ├── schema.sql                       # PostgreSQL schema (tables, FKs, CHECKs, case-insensitive unique indexes)
│   └── migrations/
│       ├── 001_simplify_roles.sql       # Enforces two-role CHECK ('admin', 'employee')
│       ├── 002_validation_constraints.sql # Case-insensitive unique indexes (teams/eid/email) + 8-category CHECK
│       └── 003_evidence_rejected_status.sql # Adds 'Rejected' verification_status for Admin manual review
├── backend/                             # Node.js + Express + TypeScript REST API (port 4000)
│   ├── Dockerfile
│   ├── package.json                     # Scripts: start, dev, build, typecheck, test
│   ├── tsconfig.json
│   ├── src/
│   │   ├── server.ts                    # All REST routes, RBAC enforcement, audit logging, global error handler
│   │   ├── validation.ts                # Shared backend validators, magic-byte file header check, structured 400/409 errors
│   │   ├── db.ts                        # pg.Pool (DATABASE_URL) or embedded PGlite (data/pgdata or :memory:)
│   │   ├── auth.ts                      # Dev SSO header resolver (X-Dev-User-Eid / X-Dev-Role) + requireAdmin
│   │   ├── seed.ts                      # Idempotent 17 corporate teams + clean corporate demo dataset on empty DB
│   │   ├── storage.ts                   # Private local storage adapter + 5-minute HMAC-SHA256 signed view tokens
│   │   └── types.ts                     # Shared backend TypeScript interfaces
│   └── tests/
│       └── validation.test.ts           # 15-test automated full-stack validation & RBAC suite (node:test + in-memory PGlite)
├── frontend/                            # React 18 + TypeScript + Vite SPA (port 5173, proxies /api -> 127.0.0.1:4000)
│   ├── Dockerfile
│   ├── index.html
│   ├── package.json                     # Scripts: dev, build, typecheck, preview
│   ├── tsconfig.json
│   ├── vite.config.ts
│   └── src/
│       ├── main.tsx                     # React entry point
│       ├── App.tsx                      # Institutional navy header, dev account switcher, role-gated tab navigation
│       ├── api.ts                       # Typed fetch client, ApiError (status/field/errors), extractFieldErrors()
│       ├── types.ts                     # Frontend TypeScript domain models
│       ├── styles.css                   # Swiss Ledger / corporate design system + .field-err / .is-invalid styles
│       └── components/
│           ├── helpers.ts               # Standardized constants (8 categories, statuses, roles, FYs) + client validators
│           ├── DashboardTrackerView.tsx # Admin KPI dashboard, URL-synced tracker table, "+ Assign Training" modal
│           ├── MyTrainingsView.tsx      # Employee card grid + collapsible filter bar (search, category, status, Clear Filter)
│           ├── AssignmentModal.tsx      # Status/Completion Date/Remarks form + Evidence Upload & Python verifier trigger
│           ├── ManageTrainingsView.tsx  # Master-detail catalog + exact 6-field form (TrainingName*, Category*, Priority, DueDate*, FY, TrainingLink*)
│           ├── ManageResourcesView.tsx  # Inline-editable sorted directory table + exact 4-field "Add New Resource" modal
│           ├── ManageTeamsView.tsx      # Master-detail team manager (17 corporate teams, Active/Archived filter)
│           ├── EvidenceGalleryView.tsx  # Admin certificate gallery with 5-minute signed preview links
│           └── AuditLogView.tsx         # Admin before/after JSON audit trail
├── verifier/                            # Python OCR / PDF evidence verification service & CLI fallback (port 8001)
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── verify_evidence.py               # FastAPI service + CLI: fuzzy training-name match & completion-date match
│   └── test_verifier.py                 # Python unit tests (4 tests)
├── data/pgdata/                         # Gitignored local embedded PostgreSQL (PGlite) data directory
└── storage/                             # Gitignored local private uploaded/seeded certificate files
```

---

## 2. What Is Built & Verified

- **Two-Role RBAC (`admin` and `employee`):**
  - Enforced across database (`CHECK (role IN ('admin', 'employee'))`), backend middleware (`requireAdmin` + ownership checks on `PATCH /api/assignments/:id` and `POST /api/assignments/:id/evidence`), and frontend navigation.
  - Dev switcher accounts seeded cleanly: `EID-1002` Carlos Vega (`admin`), `EID-1000` Elena Park (`admin`), `EID-1042` Jordan Brooks (`employee`), plus 6 additional corporate employees.
- **Corporate UI Redesign & Standardized Forms:**
  - Deep institutional navy header (`#0F2544`), white secondary tab bar, cool neutral canvas (`#F3F5F8`), loading skeletons, WCAG focus handling, Escape-to-close modals, and responsive grids.
  - **8 Standardized Categories** enforced across UI, API, seed data, and DB `CHECK` constraint: `Ethics and Compliance`, `Gen AI Level1`, `Gen AI Level2`, `Gen AI`, `Information Security`, `Core Capability`, `Workday`, `BANKING Focused`.
  - **17 Corporate Teams Only:** Wiped legacy retail/test records and rewrote `backend/src/seed.ts` so fresh DB initialization seeds only the 17 standard corporate teams (`AS&D`, `Baker`, `FinCrime`, `Gen AI`, `JoinBiz`, `NAB - CFM`, `NAB - CM`, `NAB - CPMO`, `NAB - Hex`, `NAB - IO`, `NAB - SAS`, `NAB - Trade`, `P&C`, `Run`, `Scrum`, `Splunk`, `Testing`) with corporate sample employees, 8 trainings, 19 assignments, and 2 sample PDFs. (Pre-reset backup saved outside repo at `C:\Users\beant\trainledger-backups\trainledger-backup-20270102-005342`.)
  - **Manage Trainings:** 6-field ordered form (`TrainingName *`, `Category *`, `Priority`, `DueDate *`, `FY`, `TrainingLink *`).
  - **Manage Resources:** 4-field "Add New Resource" modal (`FullName *`, `Resource EID *`, searchable active `Team`, `ResourceStatus *`) + 6-column sortable inline-editable table.
  - **My Trainings:** `Clear Filter` resets search/category and unchecks all status checkboxes to display all trainings.
- **End-to-End Validation (UI + Node API + PostgreSQL):**
  - Trims whitespace on all text fields before validating and saving.
  - Structured HTTP `400` / `404` / `409` JSON responses (`{ error, field, errors }`) across every route; malformed JSON, invalid numeric IDs, Multer limits, and Postgres constraint errors never leak raw `500` stack traces.
  - Case-insensitive uniqueness enforced in API and DB indexes for `(fiscal_year, LOWER(name))` on trainings, `LOWER(name)` on teams, and `LOWER(eid)` / `LOWER(email)` on employees (`409`).
  - Calendar-accurate `YYYY-MM-DD` validation (rejects impossible dates like `2026-02-30`), required completion date whenever status is `Completed`, active-team checks preventing assigning resources to archived teams, and evidence upload checks enforcing `5 MB` max size + `.png/.jpg/.jpeg/.pdf` extension + MIME + magic-byte file signature headers.
  - Inline field-level error messages + server-to-field error mapping + dirty-state Save button disabling across all 5 frontend forms.
  - Verified with `npm --prefix backend test` (17/17 passing with `PYTHON_BIN` pointing to Python 3.14), `npm --prefix backend run build` (exit 0), `npm --prefix frontend run build` (exit 0), and `python -W default -m py_compile verifier/verify_evidence.py` (exit 0).
- **Admin Manual Review for Flagged Evidence (`Needs Review`):**
  - Added migration `003_evidence_rejected_status.sql` and updated `db/schema.sql` to allow `verification_status = 'Rejected'`.
  - Added `PATCH /api/evidence/:id/review` (`admin` only): **Approve** transitions evidence to `Verified`, auto-completes the assignment with `submitted_completion_date`, and logs `EVIDENCE_APPROVED`; **Reject** requires review notes, sets evidence to `Rejected` (reverting a `Completed` assignment to `In Progress` if needed), clears the Verification Queue, and logs `EVIDENCE_REJECTED`.
  - Updated `GET /api/dashboard` `flaggedForReview` query to evaluate each assignment's latest evidence row (`LATERAL`).
  - Added inline Admin **Approve & Complete** / **Reject** controls in `EvidenceGalleryView.tsx` and `AssignmentModal.tsx`, `Rejected` filter/badges across views, and wrapped `.subnav-inner` tabs to avoid narrow-viewport clipping.

---

## 3. Known Issues / Remaining Minor Cleanups

No broken features or partial work in progress. All dev servers were stopped cleanly before handoff.
1. On this machine, `python` is not on `PATH` (only WindowsApps alias); Python 3.14 is located at `C:\Users\beant\AppData\Roaming\uv\python\cpython-3.14-windows-x86_64-none\python.exe` without `Pillow` installed yet, so `verifier/test_verifier.py` needs Pillow (or a venv with `verifier/requirements.txt`) to run its PNG metadata test locally.

---

## 4. Exact Commands to Run & Test Locally

Run all commands from `c:\Users\beant\Documents\Projects\training_tracker`:

1. **Database:**
   - **Zero-Docker local mode (default):** No separate DB process needed. Starting the backend automatically initializes embedded PostgreSQL (PGlite) in `data/pgdata/`, applies `db/schema.sql` + `db/migrations/*.sql`, and seeds corporate demo data if empty.
   - **External PostgreSQL (optional):** Set `DATABASE_URL=postgres://user:pass@localhost:5432/training_tracker` before starting the backend (or run `docker compose up --build`).

2. **Start Backend API (`http://127.0.0.1:4000`):**
   ```bash
   npm --prefix backend start
   ```
   Health check: `curl http://127.0.0.1:4000/api/health`

3. **Start Frontend Dev Server (`http://127.0.0.1:5173`):**
   ```bash
   npm --prefix frontend run dev
   ```

4. **(Optional) Start Python Verifier HTTP Service (`http://127.0.0.1:8001`):**
   *(Optional because the Node API automatically falls back to invoking `python verifier/verify_evidence.py` via CLI if port `8001` is not running.)*
   ```bash
   python verifier/verify_evidence.py
   ```

5. **Run Automated Tests & Typechecks:**
   ```bash
   npm --prefix backend test
   npm --prefix backend run build
   npm --prefix frontend run build
   python verifier/test_verifier.py
   ```
   *(Note: On Windows, stopping `npm` background jobs may leave child `node.exe` listeners alive; check `netstat -ano | findstr ":4000 :5173"` if a port reports `EADDRINUSE`.)*

---

## 5. Next 1–2 Concrete Tasks

1. **Phase 2 — Bulk Assign Trainings (Admin):**
   - Add a bulk assignment endpoint (`POST /api/assignments/bulk`) and UI option in `DashboardTrackerView.tsx` to assign a training to an entire active team or all active employees in one click, skipping existing duplicates cleanly and logging a summary audit entry.
2. **Phase 2 — Scale & Audit Log Usability (10,000+ Records):**
   - Add a synthetic 10k-row seed/benchmark script to validate paging, filtering, sorting, and dashboard latency, plus search/actor/entity filters and pagination in `AuditLogView.tsx`.
