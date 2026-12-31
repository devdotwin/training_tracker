# TrainLedger — Workday & Compliance Team Training Tracker

Scalable full-stack replacement for a Power Apps + SharePoint Training Tracker built in the **Swiss Ledger** design system.

## Architecture
- **Frontend (`frontend/`):** React + Vite (Swiss Ledger UI: Outfit + Work Sans, accessible light compliance workspace).
- **Backend API (`backend/`):** Node.js + Express REST API with two-role RBAC (`admin` and `employee`), server-side sorting/paging, URL-synced filters, and full Audit Log.
- **Database (`db/schema.sql` & `db/migrations/`):** PostgreSQL schema with foreign keys, unique constraints (`UNIQUE(fiscal_year, LOWER(name))`, `UNIQUE(employee_id, training_id)`, unique `eid` & `email`), role constraint `CHECK (role IN ('admin', 'employee'))`, and indexes for 10,000+ rows.
  - Uses `pg.Pool` when `DATABASE_URL` is set (Docker Compose / cloud Postgres).
  - Automatically falls back to embedded PostgreSQL (`@electric-sql/pglite`) persisted to `data/pgdata/` for zero-Docker local dev.
- **Automated Evidence Verifier (`verifier/verify_evidence.py`):** Python FastAPI service + CLI that extracts text from PDFs and PNG/JPG images, fuzzy-matches the assigned training name, verifies any detected date against the user-picked completion date, and either auto-completes the assignment or flags it for manual Admin review.
- **Private Storage (`backend/src/storage.js`):** Local private storage adapter (`storage/`) with HMAC-SHA256 5-minute expiring signed view links, ready to swap to private S3.

## Quick Start (Local Dev — No Docker Required)
1. Start the Python Verifier (optional — the Node API also falls back to calling `verify_evidence.py` directly):
   ```bash
   python verifier/verify_evidence.py
   ```
2. Start the Node.js API (port `4000`):
   ```bash
   npm --prefix backend start
   ```
3. Start the React Frontend (port `5173`):
   ```bash
   npm --prefix frontend run dev
   ```
4. Open `http://localhost:5173`.

## Docker Compose (Full 4-Container Stack)
```bash
docker compose up --build
```
- Web: `http://localhost:5173`
- API: `http://localhost:4000/api/health`
- Python Verifier: `http://localhost:8001/health`
- PostgreSQL: `localhost:5432`
