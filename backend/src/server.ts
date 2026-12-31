import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import multer from "multer";

import { initDb, query, getDbMode } from "./db.js";
import { ensureCorporateTeams, seedIfEmpty } from "./seed.js";
import { authMiddleware, requireAdmin } from "./auth.js";
import {
  savePrivateFile,
  resolvePrivatePath,
  createSignedViewToken,
  verifySignedViewToken
} from "./storage.js";
import type { AuthenticatedUser, VerificationResult } from "./types.js";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..", "..");
const verifierScript = path.join(projectRoot, "verifier", "verify_evidence.py");

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }
});

const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "application/pdf"]);

function qs(val: unknown, fallback = ""): string {
  return typeof val === "string" ? val : fallback;
}

function pgErrorCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null && "code" in err ? String((err as { code?: unknown }).code) : undefined;
}

async function logAudit(
  actor: string,
  action: string,
  entityType: string,
  entityId: string | number,
  beforeData: unknown,
  afterData: unknown,
  summary: string
): Promise<void> {
  await query(
    `INSERT INTO audit_logs (actor, action, entity_type, entity_id, before_data, after_data, summary)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
    [
      actor,
      action,
      entityType,
      String(entityId),
      beforeData ? JSON.stringify(beforeData) : null,
      afterData ? JSON.stringify(afterData) : null,
      summary
    ]
  );
}

async function runPythonVerifier(
  fullPath: string,
  trainingName: string,
  expectedDate: string
): Promise<VerificationResult> {
  const verifierUrl = process.env.VERIFIER_URL;
  if (verifierUrl) {
    try {
      const resp = await fetch(verifierUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_path: fullPath, training_name: trainingName, expected_date: expectedDate })
      });
      if (resp.ok) return (await resp.json()) as VerificationResult;
    } catch {
      // Fallback to local Python CLI
    }
  }
  const pyBin = process.env.PYTHON_BIN || "python";
  const { stdout } = await execFileAsync(pyBin, [verifierScript, fullPath, trainingName, expectedDate], { timeout: 25000 });
  return JSON.parse(stdout.trim()) as VerificationResult;
}

function actorLabel(user: AuthenticatedUser): string {
  return `${user.name} (${user.role})`;
}

// Public health & signed 5-minute file viewer
app.get("/api/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", db: getDbMode(), timestamp: new Date().toISOString() });
});

app.get("/api/evidence/file/:token", (req: Request, res: Response) => {
  const check = verifySignedViewToken(String(req.params.token));
  if (!check.valid) {
    res.status(403).json({ error: check.error });
    return;
  }
  const filePath = resolvePrivatePath(check.data.key);
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: "Evidence file not found." });
    return;
  }
  res.setHeader("Content-Type", check.data.mime);
  res.setHeader("Content-Disposition", `inline; filename="${check.data.name.replace(/"/g, "")}"`);
  res.setHeader("Cache-Control", "private, no-store");
  fs.createReadStream(filePath).pipe(res);
});

// Authenticated routes (Microsoft SSO design + Dev Role Switcher)
app.use("/api", authMiddleware);

app.get("/api/me", (req: Request, res: Response) => {
  res.json({ user: req.user });
});

app.get("/api/dev-users", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const r = await query(
      `SELECT e.id, e.eid, e.name, e.email, e.job_title, e.role, e.team_id, t.name AS team_name
       FROM employees e JOIN teams t ON t.id = e.team_id
       WHERE e.active = TRUE AND e.role IN ('admin', 'employee')
       ORDER BY CASE e.role WHEN 'admin' THEN 1 ELSE 2 END, e.id ASC`
    );
    res.json({ users: r.rows });
  } catch (err) {
    next(err);
  }
});

// DASHBOARD (Admin only)
app.get("/api/dashboard", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const fy = qs(req.query.fy, "FY27");
    const fyParams: unknown[] = [];
    let fyWhere = "";
    if (fy && fy !== "all") {
      fyParams.push(fy);
      fyWhere = "WHERE tr.fiscal_year = $1";
    }

    const statusRes = await query<{ status: string; count: number }>(
      `SELECT a.status, COUNT(*)::int AS count
       FROM assignments a
       JOIN trainings tr ON tr.id = a.training_id
       ${fyWhere}
       GROUP BY a.status`,
      fyParams
    );

    const byStatus: Record<string, number> = {
      "Not Started": 0,
      "In Progress": 0,
      "Completed": 0,
      "Not Applicable": 0
    };
    let total = 0;
    for (const row of statusRes.rows) {
      byStatus[row.status] = row.count;
      total += row.count;
    }
    const applicable = total - byStatus["Not Applicable"];
    const completionPct = applicable > 0 ? Math.round((byStatus["Completed"] / applicable) * 100) : 0;

    const flaggedRes = await query<{ cnt: number }>(
      `SELECT COUNT(DISTINCT a.id)::int AS cnt
       FROM assignments a
       JOIN trainings tr ON tr.id = a.training_id
       JOIN evidence_files ev ON ev.assignment_id = a.id
       ${fyWhere ? `${fyWhere} AND` : "WHERE"} ev.verification_status = 'Needs Review'`,
      fyParams
    );

    const teamRes = await query<{
      id: number; name: string; manager_lead: string;
      total: number; completed: number; in_progress: number; not_started: number; not_applicable: number;
    }>(
      `SELECT t.id, t.name, t.manager_lead,
              COUNT(a.id)::int AS total,
              COUNT(a.id) FILTER (WHERE a.status = 'Completed')::int AS completed,
              COUNT(a.id) FILTER (WHERE a.status = 'In Progress')::int AS in_progress,
              COUNT(a.id) FILTER (WHERE a.status = 'Not Started')::int AS not_started,
              COUNT(a.id) FILTER (WHERE a.status = 'Not Applicable')::int AS not_applicable
       FROM teams t
       JOIN employees e ON e.team_id = t.id
       JOIN assignments a ON a.employee_id = e.id
       JOIN trainings tr ON tr.id = a.training_id
       ${fyWhere ? `${fyWhere} AND` : "WHERE"} t.archived = FALSE
       GROUP BY t.id, t.name, t.manager_lead
       ORDER BY t.name ASC`,
      fyParams
    );

    const fyBreakdownRes = await query<{ fiscal_year: string; total: number; completed: number; not_applicable: number }>(
      `SELECT tr.fiscal_year,
              COUNT(a.id)::int AS total,
              COUNT(a.id) FILTER (WHERE a.status = 'Completed')::int AS completed,
              COUNT(a.id) FILTER (WHERE a.status = 'Not Applicable')::int AS not_applicable
       FROM assignments a
       JOIN trainings tr ON tr.id = a.training_id
       GROUP BY tr.fiscal_year
       ORDER BY tr.fiscal_year DESC`
    );

    res.json({
      fiscalYear: fy,
      total,
      applicable,
      completionPct,
      byStatus,
      flaggedForReview: flaggedRes.rows[0]?.cnt || 0,
      byTeam: teamRes.rows.map((r) => {
        const appCnt = r.total - r.not_applicable;
        return { ...r, applicable: appCnt, completionPct: appCnt > 0 ? Math.round((r.completed / appCnt) * 100) : 0 };
      }),
      byFiscalYear: fyBreakdownRes.rows.map((r) => {
        const appCnt = r.total - r.not_applicable;
        return { ...r, applicable: appCnt, completionPct: appCnt > 0 ? Math.round((r.completed / appCnt) * 100) : 0 };
      })
    });
  } catch (err) {
    next(err);
  }
});

// ASSIGNMENTS / TRAINING TRACKER
app.get("/api/assignments", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const fy = qs(req.query.fy, "all");
    const teamId = qs(req.query.teamId, "all");
    const trainingId = qs(req.query.trainingId, "all");
    const status = qs(req.query.status, "all");
    const statuses = qs(req.query.statuses, "");
    const category = qs(req.query.category, "all");
    const q = qs(req.query.q, "");
    const mine = qs(req.query.mine, "false");
    const sort = qs(req.query.sort, "due_date");
    const dir = qs(req.query.dir, "asc");
    const page = qs(req.query.page, "1");
    const pageSize = qs(req.query.pageSize, "15");

    const where: string[] = [];
    const params: unknown[] = [];

    if (user.role !== "admin" || mine === "true") {
      params.push(user.id);
      where.push(`a.employee_id = $${params.length}`);
    } else if (teamId && teamId !== "all") {
      params.push(Number(teamId));
      where.push(`e.team_id = $${params.length}`);
    }

    if (fy && fy !== "all") {
      params.push(fy);
      where.push(`tr.fiscal_year = $${params.length}`);
    }
    if (trainingId && trainingId !== "all") {
      params.push(Number(trainingId));
      where.push(`a.training_id = $${params.length}`);
    }
    if (category && category !== "all") {
      params.push(category);
      where.push(`tr.category = $${params.length}`);
    }
    if (statuses) {
      const list = statuses.split(",").map((s) => s.trim()).filter(Boolean);
      if (list.length) {
        params.push(list);
        where.push(`a.status = ANY($${params.length}::text[])`);
      }
    } else if (status && status !== "all") {
      params.push(status);
      where.push(`a.status = $${params.length}`);
    }
    if (q.trim()) {
      params.push(`%${q.trim()}%`);
      const idx = params.length;
      where.push(`(e.name ILIKE $${idx} OR e.eid ILIKE $${idx} OR tr.name ILIKE $${idx} OR tr.code ILIKE $${idx} OR a.remarks ILIKE $${idx})`);
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const sortCols: Record<string, string> = {
      employee: "e.name",
      training: "tr.name",
      due_date: "tr.due_date",
      status: "a.status",
      completion_date: "a.completion_date",
      updated_at: "a.updated_at"
    };
    const orderBy = sortCols[sort] || "tr.due_date";
    const orderDir = dir === "desc" ? "DESC" : "ASC";
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeSize = Math.min(100, Math.max(1, parseInt(pageSize, 10) || 15));
    const offset = (safePage - 1) * safeSize;

    const countRes = await query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM assignments a
       JOIN employees e ON e.id = a.employee_id
       JOIN teams t ON t.id = e.team_id
       JOIN trainings tr ON tr.id = a.training_id
       ${whereSql}`,
      params
    );
    const total = countRes.rows[0].total;

    const dataRes = await query(
      `SELECT a.id, a.employee_id, a.training_id, a.status,
              TO_CHAR(a.completion_date, 'YYYY-MM-DD') AS completion_date,
              a.remarks, a.updated_at,
              e.eid, e.name AS employee_name, e.email AS employee_email, e.job_title,
              t.id AS team_id, t.name AS team_name,
              tr.fiscal_year, tr.name AS training_name, tr.code AS training_code,
              tr.category, tr.priority, tr.mandatory,
              TO_CHAR(tr.due_date, 'YYYY-MM-DD') AS due_date, tr.training_link,
              ev.id AS evidence_id, ev.storage_key, ev.original_name AS evidence_name,
              ev.mime_type AS evidence_mime, ev.verification_status, ev.verification_reason,
              ev.uploaded_at AS evidence_uploaded_at
       FROM assignments a
       JOIN employees e ON e.id = a.employee_id
       JOIN teams t ON t.id = e.team_id
       JOIN trainings tr ON tr.id = a.training_id
       LEFT JOIN LATERAL (
         SELECT * FROM evidence_files ef
         WHERE ef.assignment_id = a.id
         ORDER BY ef.uploaded_at DESC
         LIMIT 1
       ) ev ON TRUE
       ${whereSql}
       ORDER BY ${orderBy} ${orderDir} NULLS LAST, a.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, safeSize, offset]
    );

    const rows = dataRes.rows.map((r) => {
      let signedViewUrl: string | null = null;
      if (r.evidence_id && r.storage_key) {
        const signed = createSignedViewToken(Number(r.evidence_id), String(r.storage_key), String(r.evidence_mime), String(r.evidence_name));
        signedViewUrl = `/api/evidence/file/${signed.token}`;
      }
      return { ...r, signed_view_url: signedViewUrl };
    });

    res.json({ rows, total, page: safePage, pageSize: safeSize, totalPages: Math.max(1, Math.ceil(total / safeSize)) });
  } catch (err) {
    next(err);
  }
});

// Create assignment (Admin only)
app.post("/api/assignments", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const { employee_id, training_id, remarks = "" } = req.body as { employee_id?: number; training_id?: number; remarks?: string };
    if (!employee_id || !training_id) {
      res.status(400).json({ error: "employee_id and training_id are required." });
      return;
    }
    const r = await query(
      `INSERT INTO assignments (employee_id, training_id, status, remarks)
       VALUES ($1,$2,'Not Started',$3)
       RETURNING id, employee_id, training_id, status, remarks`,
      [employee_id, training_id, remarks]
    );
    await logAudit(actorLabel(user), "CREATE", "assignment", r.rows[0].id, null, r.rows[0], `Assigned training #${training_id} to employee #${employee_id}.`);
    res.status(201).json({ assignment: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      res.status(409).json({ error: "Duplicate blocked: this employee is already assigned that training." });
      return;
    }
    next(err);
  }
});

// Update assignment (Admin: any; Employee: own only)
app.patch("/api/assignments/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = Number(req.params.id);
    const cur = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    if (!cur.rows.length) {
      res.status(404).json({ error: "Assignment not found." });
      return;
    }
    const before = cur.rows[0];

    if (user.role !== "admin" && before.employee_id !== user.id) {
      res.status(403).json({ error: "Employees can only update their own assignments." });
      return;
    }

    const status = (req.body.status as string | undefined) ?? before.status;
    const completionDate = status === "Completed" ? (req.body.completion_date || null) : null;
    const remarks = req.body.remarks !== undefined ? String(req.body.remarks) : before.remarks;

    if (status === "Completed" && !completionDate) {
      res.status(400).json({ error: "Completion date is required when status is Completed." });
      return;
    }

    const updated = await query(
      `UPDATE assignments
       SET status = $1, completion_date = $2, remarks = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING id, status, TO_CHAR(completion_date, 'YYYY-MM-DD') AS completion_date, remarks`,
      [status, completionDate, remarks, id]
    );

    await logAudit(
      actorLabel(user),
      "UPDATE",
      "assignment",
      id,
      { status: before.status, completion_date: before.completion_date, remarks: before.remarks },
      updated.rows[0],
      `Updated assignment #${id}: ${before.status} -> ${status}`
    );
    res.json({ assignment: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Evidence upload + Python Verifier (Admin: any; Employee: own only)
app.post("/api/assignments/:id/evidence", upload.single("file"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = Number(req.params.id);
    const completionDate = qs(req.body.completion_date);
    if (!req.file) {
      res.status(400).json({ error: "Please attach a PNG, JPG, or PDF file (up to 5 MB)." });
      return;
    }
    if (!ALLOWED_MIME.has(req.file.mimetype)) {
      res.status(400).json({ error: "Unsupported file type. Only PNG, JPG, or PDF files are allowed." });
      return;
    }
    if (!completionDate) {
      res.status(400).json({ error: "Completion date is required for automated verification." });
      return;
    }

    const cur = await query(
      `SELECT a.*, tr.name AS training_name
       FROM assignments a
       JOIN trainings tr ON tr.id = a.training_id
       WHERE a.id = $1`,
      [id]
    );
    if (!cur.rows.length) {
      res.status(404).json({ error: "Assignment not found." });
      return;
    }
    const assignment = cur.rows[0];

    if (user.role !== "admin" && assignment.employee_id !== user.id) {
      res.status(403).json({ error: "Employees can only upload evidence for their own trainings." });
      return;
    }

    const saved = await savePrivateFile(req.file.buffer, req.file.originalname);

    let check: VerificationResult;
    try {
      check = await runPythonVerifier(saved.fullPath, String(assignment.training_name), completionDate);
    } catch (pyErr) {
      const msg = pyErr instanceof Error ? pyErr.message : String(pyErr);
      check = {
        passed: false,
        training_match: false,
        date_match: false,
        reason: `Python verifier execution error: ${msg}. Flagged for manual admin review.`,
        extracted_snippet: ""
      };
    }

    const vStatus = check.passed ? "Verified" : "Needs Review";
    const evRes = await query(
      `INSERT INTO evidence_files
        (assignment_id, storage_key, original_name, mime_type, size_bytes, submitted_completion_date,
         verification_status, verification_reason, training_match, date_match, extracted_snippet, uploaded_by, verified_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
       RETURNING id, original_name, verification_status, verification_reason, training_match, date_match, extracted_snippet`,
      [
        id,
        saved.storageKey,
        req.file.originalname,
        req.file.mimetype,
        req.file.size,
        completionDate,
        vStatus,
        check.reason || "",
        Boolean(check.training_match),
        Boolean(check.date_match),
        check.extracted_snippet || "",
        actorLabel(user)
      ]
    );

    if (check.passed) {
      await query(
        `UPDATE assignments SET status = 'Completed', completion_date = $1, updated_at = NOW() WHERE id = $2`,
        [completionDate, id]
      );
      await logAudit(
        "system:python-verifier",
        "AUTO_COMPLETED",
        "assignment",
        id,
        { status: assignment.status, completion_date: assignment.completion_date },
        { status: "Completed", completion_date: completionDate, evidence_id: evRes.rows[0].id },
        check.reason
      );
    } else {
      await logAudit(
        "system:python-verifier",
        "FLAGGED_REVIEW",
        "assignment",
        id,
        { status: assignment.status },
        { status: assignment.status, verification_status: "Needs Review", evidence_id: evRes.rows[0].id },
        check.reason
      );
    }

    const signed = createSignedViewToken(Number(evRes.rows[0].id), saved.storageKey, req.file.mimetype, req.file.originalname);
    res.status(201).json({
      evidence: { ...evRes.rows[0], signed_view_url: `/api/evidence/file/${signed.token}`, expires_at: signed.expiresAt },
      verification: check,
      autoCompleted: Boolean(check.passed)
    });
  } catch (err) {
    next(err);
  }
});

// ALL CERTIFICATIONS / EVIDENCE GALLERY (Admin only)
app.get("/api/evidence", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const trainingId = qs(req.query.trainingId, "all");
    const verificationStatus = qs(req.query.verificationStatus, "all");
    const where: string[] = [];
    const params: unknown[] = [];
    if (trainingId && trainingId !== "all") {
      params.push(Number(trainingId));
      where.push(`a.training_id = $${params.length}`);
    }
    if (verificationStatus && verificationStatus !== "all") {
      params.push(verificationStatus);
      where.push(`ev.verification_status = $${params.length}`);
    }

    const r = await query(
      `SELECT ev.id, ev.assignment_id, ev.storage_key, ev.original_name, ev.mime_type, ev.size_bytes,
              TO_CHAR(ev.submitted_completion_date, 'YYYY-MM-DD') AS submitted_completion_date,
              ev.verification_status, ev.verification_reason, ev.uploaded_by, ev.uploaded_at,
              e.name AS employee_name, e.eid, t.name AS team_name,
              tr.id AS training_id, tr.name AS training_name, tr.fiscal_year, tr.category
       FROM evidence_files ev
       JOIN assignments a ON a.id = ev.assignment_id
       JOIN employees e ON e.id = a.employee_id
       JOIN teams t ON t.id = e.team_id
       JOIN trainings tr ON tr.id = a.training_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY ev.uploaded_at DESC`,
      params
    );

    const items = r.rows.map((row) => {
      const signed = createSignedViewToken(Number(row.id), String(row.storage_key), String(row.mime_type), String(row.original_name));
      return { ...row, signed_view_url: `/api/evidence/file/${signed.token}`, expires_at: signed.expiresAt };
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

// TEAMS MANAGEMENT (Admin only)
app.get("/api/teams", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeArchived = req.query.includeArchived === "true";
    const r = await query(
      `SELECT t.id, t.name, t.manager_lead, t.description, t.archived,
              COUNT(e.id) FILTER (WHERE e.active = TRUE)::int AS active_count
       FROM teams t
       LEFT JOIN employees e ON e.team_id = t.id
       ${includeArchived ? "" : "WHERE t.archived = FALSE"}
       GROUP BY t.id
       ORDER BY t.archived ASC, t.name ASC`
    );
    res.json({ teams: r.rows });
  } catch (err) {
    next(err);
  }
});

app.post("/api/teams", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const { name, manager_lead = "", description = "" } = req.body as { name?: string; manager_lead?: string; description?: string };
    if (!name || !name.trim()) {
      res.status(400).json({ error: "Team name is required." });
      return;
    }
    const r = await query(
      "INSERT INTO teams (name, manager_lead, description) VALUES ($1,$2,$3) RETURNING *",
      [name.trim(), manager_lead.trim(), description.trim()]
    );
    await logAudit(actorLabel(user), "CREATE", "team", r.rows[0].id, null, r.rows[0], `Created team "${r.rows[0].name}".`);
    res.status(201).json({ team: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      res.status(409).json({ error: "A team with that name already exists." });
      return;
    }
    next(err);
  }
});

app.patch("/api/teams/:id", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = Number(req.params.id);
    const cur = await query("SELECT * FROM teams WHERE id = $1", [id]);
    if (!cur.rows.length) {
      res.status(404).json({ error: "Team not found." });
      return;
    }
    const b = cur.rows[0];
    const name = req.body.name !== undefined ? String(req.body.name).trim() : b.name;
    const manager_lead = req.body.manager_lead !== undefined ? String(req.body.manager_lead).trim() : b.manager_lead;
    const description = req.body.description !== undefined ? String(req.body.description).trim() : b.description;
    const archived = req.body.archived !== undefined ? Boolean(req.body.archived) : b.archived;

    const r = await query(
      `UPDATE teams SET name=$1, manager_lead=$2, description=$3, archived=$4, updated_at=NOW() WHERE id=$5 RETURNING *`,
      [name, manager_lead, description, archived, id]
    );
    await logAudit(actorLabel(user), archived && !b.archived ? "ARCHIVE" : "UPDATE", "team", id, b, r.rows[0], `Updated team "${name}".`);
    res.json({ team: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      res.status(409).json({ error: "A team with that name already exists." });
      return;
    }
    next(err);
  }
});

// EMPLOYEES (RESOURCES) MANAGEMENT (Admin only)
app.get("/api/employees", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = qs(req.query.q);
    const teamId = qs(req.query.teamId, "all");
    const where: string[] = [];
    const params: unknown[] = [];
    if (teamId && teamId !== "all") {
      params.push(Number(teamId));
      where.push(`e.team_id = $${params.length}`);
    }
    if (q.trim()) {
      params.push(`%${q.trim()}%`);
      where.push(`(e.name ILIKE $${params.length} OR e.eid ILIKE $${params.length} OR e.email ILIKE $${params.length})`);
    }
    const r = await query(
      `SELECT e.id, e.eid, e.name, e.email, e.job_title, e.role, e.team_id, e.active, t.name AS team_name
       FROM employees e JOIN teams t ON t.id = e.team_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY e.active DESC, e.name ASC`,
      params
    );
    res.json({ employees: r.rows });
  } catch (err) {
    next(err);
  }
});

app.post("/api/employees", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const body = req.body as Record<string, any>;
    const eid = String(body.eid ?? "").trim();
    const name = String(body.name ?? "").trim();
    const rawEmail = String(body.email ?? "").trim();
    const job_title = String(body.job_title ?? "Associate").trim() || "Associate";
    const role = String(body.role ?? "employee").trim() || "employee";
    const active = body.active !== undefined ? Boolean(body.active) : true;

    if (!eid || !name) {
      res.status(400).json({ error: "FullName and Resource EID are required." });
      return;
    }
    if (!["admin", "employee"].includes(role)) {
      res.status(400).json({ error: "Role must be 'admin' or 'employee'." });
      return;
    }

    let resolvedTeamId = body.team_id ? Number(body.team_id) : 0;
    if (!resolvedTeamId) {
      const fallbackTeam = await query<{ id: number }>(
        "SELECT id FROM teams WHERE archived = FALSE ORDER BY name ASC LIMIT 1"
      );
      if (!fallbackTeam.rows.length) {
        res.status(400).json({ error: "No active teams available. Create an active team first." });
        return;
      }
      resolvedTeamId = fallbackTeam.rows[0].id;
    } else {
      const checkTeam = await query<{ id: number; archived: boolean }>(
        "SELECT id, archived FROM teams WHERE id = $1",
        [resolvedTeamId]
      );
      if (!checkTeam.rows.length || checkTeam.rows[0].archived) {
        res.status(400).json({ error: "Selected team must be an active (non-archived) team." });
        return;
      }
    }

    const derivedEmail =
      rawEmail ||
      (name.includes("@")
        ? name
        : `${eid.toLowerCase().replace(/[^a-z0-9._-]+/g, ".")}@example.com`);

    const r = await query(
      `INSERT INTO employees (eid, name, email, job_title, role, team_id, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [eid, name, derivedEmail.toLowerCase(), job_title, role, resolvedTeamId, active]
    );
    await logAudit(actorLabel(user), "CREATE", "employee", r.rows[0].id, null, r.rows[0], `Added employee ${r.rows[0].name} (${r.rows[0].eid}).`);
    res.status(201).json({ employee: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      res.status(409).json({ error: "Resource EID and Email must be unique." });
      return;
    }
    next(err);
  }
});

app.patch("/api/employees/:id", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = Number(req.params.id);
    const cur = await query("SELECT * FROM employees WHERE id = $1", [id]);
    if (!cur.rows.length) {
      res.status(404).json({ error: "Employee not found." });
      return;
    }
    const b = cur.rows[0];

    const eid = req.body.eid !== undefined ? String(req.body.eid).trim() : b.eid;
    const name = req.body.name !== undefined ? String(req.body.name).trim() : b.name;
    const email = req.body.email !== undefined ? String(req.body.email).trim().toLowerCase() : b.email;
    const job_title = req.body.job_title !== undefined ? String(req.body.job_title).trim() : b.job_title;
    const role = req.body.role !== undefined ? String(req.body.role) : b.role;
    if (!["admin", "employee"].includes(role)) {
      res.status(400).json({ error: "Role must be 'admin' or 'employee'." });
      return;
    }
    const team_id = req.body.team_id !== undefined ? Number(req.body.team_id) : b.team_id;
    const active = req.body.active !== undefined ? Boolean(req.body.active) : b.active;

    const r = await query(
      `UPDATE employees SET eid=$1, name=$2, email=$3, job_title=$4, role=$5, team_id=$6, active=$7, updated_at=NOW()
       WHERE id=$8 RETURNING *`,
      [eid, name, email, job_title, role, team_id, active, id]
    );
    await logAudit(actorLabel(user), "UPDATE", "employee", id, b, r.rows[0], `Updated employee ${name} (${eid}).`);
    res.json({ employee: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      res.status(409).json({ error: "Employee ID (EID) and Email must be unique." });
      return;
    }
    next(err);
  }
});

// TRAINING CATALOG MANAGEMENT (Admin only)
app.get("/api/trainings", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeArchived = req.query.includeArchived === "true";
    const fy = qs(req.query.fy);
    const where: string[] = [];
    const params: unknown[] = [];
    if (!includeArchived) where.push("archived = FALSE");
    if (fy && fy !== "all") {
      params.push(fy);
      where.push(`fiscal_year = $${params.length}`);
    }
    const r = await query(
      `SELECT id, fiscal_year, name, code, category, priority, mandatory,
              TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date, training_link, description, archived
       FROM trainings
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY archived ASC, fiscal_year DESC, due_date ASC, name ASC`,
      params
    );
    res.json({ trainings: r.rows });
  } catch (err) {
    next(err);
  }
});

const TRAINING_CATEGORIES = [
  "Ethics and Compliance",
  "Gen AI Level1",
  "Gen AI Level2",
  "Gen AI",
  "Information Security",
  "Core Capability",
  "Workday",
  "BANKING Focused"
] as const;

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

app.post("/api/trainings", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const body = req.body as Record<string, any>;
    const name = String(body.name ?? "").trim();
    const category = String(body.category ?? "").trim();
    const due_date = String(body.due_date ?? "").trim();
    const training_link = String(body.training_link ?? "").trim();
    const fiscal_year = String(body.fiscal_year ?? "").trim() || "FY27";
    const rawPriority = String(body.priority ?? "").trim();
    const priority = rawPriority || "Medium";
    const code = String(body.code ?? "").trim();
    const mandatory = body.mandatory !== undefined ? Boolean(body.mandatory) : true;
    const description = String(body.description ?? "").trim();

    if (!name || !category || !due_date || !training_link) {
      res.status(400).json({ error: "TrainingName, Category, DueDate, and TrainingLink are required." });
      return;
    }
    if (!(TRAINING_CATEGORIES as readonly string[]).includes(category)) {
      res.status(400).json({ error: `Category must be one of: ${TRAINING_CATEGORIES.join(", ")}.` });
      return;
    }
    if (!isValidHttpUrl(training_link)) {
      res.status(400).json({ error: "TrainingLink must be a valid http(s) URL." });
      return;
    }
    if (!["Low", "Medium", "High"].includes(priority)) {
      res.status(400).json({ error: "Priority must be High, Medium, or Low." });
      return;
    }

    const r = await query(
      `INSERT INTO trainings (fiscal_year, name, code, category, priority, mandatory, due_date, training_link, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, fiscal_year, name, code, category, priority, mandatory, TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date, training_link, description, archived`,
      [fiscal_year, name, code, category, priority, mandatory, due_date, training_link, description]
    );
    await logAudit(actorLabel(user), "CREATE", "training", r.rows[0].id, null, r.rows[0], `Created training "${r.rows[0].name}" (${r.rows[0].fiscal_year}).`);
    res.status(201).json({ training: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      res.status(409).json({ error: "A training with that name already exists in this fiscal year." });
      return;
    }
    next(err);
  }
});

app.patch("/api/trainings/:id", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = Number(req.params.id);
    const cur = await query("SELECT * FROM trainings WHERE id = $1", [id]);
    if (!cur.rows.length) {
      res.status(404).json({ error: "Training not found." });
      return;
    }
    const b = cur.rows[0];

    const fiscal_year = req.body.fiscal_year !== undefined ? (String(req.body.fiscal_year).trim() || b.fiscal_year) : b.fiscal_year;
    const name = req.body.name !== undefined ? String(req.body.name).trim() : b.name;
    const code = req.body.code !== undefined ? String(req.body.code).trim() : b.code;
    const category = req.body.category !== undefined ? String(req.body.category).trim() : b.category;
    const priority = req.body.priority !== undefined ? (String(req.body.priority).trim() || "Medium") : b.priority;
    const mandatory = req.body.mandatory !== undefined ? Boolean(req.body.mandatory) : b.mandatory;
    const due_date = req.body.due_date !== undefined ? String(req.body.due_date).trim() : b.due_date;
    const training_link = req.body.training_link !== undefined ? String(req.body.training_link).trim() : b.training_link;
    const description = req.body.description !== undefined ? String(req.body.description).trim() : b.description;
    const archived = req.body.archived !== undefined ? Boolean(req.body.archived) : b.archived;

    if (!name || !category || !due_date || !training_link) {
      res.status(400).json({ error: "TrainingName, Category, DueDate, and TrainingLink are required." });
      return;
    }
    if (!(TRAINING_CATEGORIES as readonly string[]).includes(category)) {
      res.status(400).json({ error: `Category must be one of: ${TRAINING_CATEGORIES.join(", ")}.` });
      return;
    }
    if (!isValidHttpUrl(training_link)) {
      res.status(400).json({ error: "TrainingLink must be a valid http(s) URL." });
      return;
    }
    if (!["Low", "Medium", "High"].includes(priority)) {
      res.status(400).json({ error: "Priority must be High, Medium, or Low." });
      return;
    }

    const r = await query(
      `UPDATE trainings
       SET fiscal_year=$1, name=$2, code=$3, category=$4, priority=$5, mandatory=$6,
           due_date=$7, training_link=$8, description=$9, archived=$10, updated_at=NOW()
       WHERE id=$11
       RETURNING id, fiscal_year, name, code, category, priority, mandatory, TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date, training_link, description, archived`,
      [fiscal_year, name, code, category, priority, mandatory, due_date, training_link, description, archived, id]
    );
    await logAudit(actorLabel(user), archived && !b.archived ? "ARCHIVE" : "UPDATE", "training", id, b, r.rows[0], `Updated training "${name}" (${fiscal_year}).`);
    res.json({ training: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      res.status(409).json({ error: "A training with that name already exists in this fiscal year." });
      return;
    }
    next(err);
  }
});

// AUDIT LOG (Admin only)
app.get("/api/audit", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const limit = Math.min(200, Math.max(1, parseInt(qs(req.query.limit, "50"), 10) || 50));
    const r = await query(
      `SELECT id, actor, action, entity_type, entity_id, before_data, after_data, summary, created_at
       FROM audit_logs
       ORDER BY created_at DESC, id DESC
       LIMIT $1`,
      [limit]
    );
    res.json({ logs: r.rows });
  } catch (err) {
    next(err);
  }
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (pgErrorCode(err) === "LIMIT_FILE_SIZE") {
    res.status(400).json({ error: "File exceeds the 5 MB upload limit." });
    return;
  }
  console.error("[API ERROR]", err);
  const message = err instanceof Error ? err.message : "Internal server error";
  res.status(500).json({ error: message });
});

const PORT = Number(process.env.PORT || 4000);
await initDb();
await seedIfEmpty();
await ensureCorporateTeams();
// Normalize any legacy categories in persisted local DB to the 8 standardized categories
await query("UPDATE trainings SET category = 'Core Capability' WHERE category NOT IN ('Ethics and Compliance','Gen AI Level1','Gen AI Level2','Gen AI','Information Security','Core Capability','Workday','BANKING Focused')");
app.listen(PORT, "127.0.0.1", () => {
  console.log(`[API] Training Tracker API (TypeScript) listening on http://127.0.0.1:${PORT}`);
});
