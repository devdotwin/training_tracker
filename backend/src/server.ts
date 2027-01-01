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
import {
  ASSIGNMENT_STATUSES,
  FISCAL_YEARS,
  MAX_EVIDENCE_BYTES,
  PRIORITIES,
  ROLES,
  TRAINING_CATEGORIES,
  isValidEmail,
  isValidHttpUrl,
  isValidIsoDate,
  parsePositiveInt,
  parseResourceActive,
  sendValidationError,
  trimStr,
  validateEvidenceFile,
  type FieldError
} from "./validation.js";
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
  limits: { fileSize: MAX_EVIDENCE_BYTES }
});

function qs(val: unknown, fallback = ""): string {
  return typeof val === "string" ? val.trim() : fallback;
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
      `SELECT COUNT(*)::int AS cnt
       FROM assignments a
       JOIN trainings tr ON tr.id = a.training_id
       JOIN LATERAL (
         SELECT ef.verification_status
         FROM evidence_files ef
         WHERE ef.assignment_id = a.id
         ORDER BY ef.uploaded_at DESC, ef.id DESC
         LIMIT 1
       ) ev ON TRUE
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
      const parsedTeamId = parsePositiveInt(teamId);
      if (!parsedTeamId) {
        sendValidationError(res, 400, { field: "teamId", message: "teamId must be a valid positive integer." });
        return;
      }
      params.push(parsedTeamId);
      where.push(`e.team_id = $${params.length}`);
    }

    if (fy && fy !== "all") {
      params.push(fy);
      where.push(`tr.fiscal_year = $${params.length}`);
    }
    if (trainingId && trainingId !== "all") {
      const parsedTrainingId = parsePositiveInt(trainingId);
      if (!parsedTrainingId) {
        sendValidationError(res, 400, { field: "trainingId", message: "trainingId must be a valid positive integer." });
        return;
      }
      params.push(parsedTrainingId);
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
         ORDER BY ef.uploaded_at DESC, ef.id DESC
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
    const body = (req.body || {}) as Record<string, unknown>;
    const employeeId = parsePositiveInt(body.employee_id);
    const trainingId = parsePositiveInt(body.training_id);
    const remarks = trimStr(body.remarks);

    const errors: FieldError[] = [];
    if (!employeeId) errors.push({ field: "employee_id", message: "Please select a valid employee." });
    if (!trainingId) errors.push({ field: "training_id", message: "Please select a valid training." });
    if (errors.length) {
      sendValidationError(res, 400, errors);
      return;
    }

    const [empCheck, trCheck] = await Promise.all([
      query<{ id: number }>("SELECT id FROM employees WHERE id = $1", [employeeId]),
      query<{ id: number }>("SELECT id FROM trainings WHERE id = $1", [trainingId])
    ]);
    if (!empCheck.rows.length) {
      sendValidationError(res, 400, { field: "employee_id", message: "Selected employee does not exist." });
      return;
    }
    if (!trCheck.rows.length) {
      sendValidationError(res, 400, { field: "training_id", message: "Selected training does not exist." });
      return;
    }

    const r = await query(
      `INSERT INTO assignments (employee_id, training_id, status, remarks)
       VALUES ($1,$2,'Not Started',$3)
       RETURNING id, employee_id, training_id, status, remarks`,
      [employeeId, trainingId, remarks]
    );
    await logAudit(actorLabel(user), "CREATE", "assignment", r.rows[0].id, null, r.rows[0], `Assigned training #${trainingId} to employee #${employeeId}.`);
    res.status(201).json({ assignment: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      sendValidationError(res, 409, {
        field: "training_id",
        message: "Duplicate blocked: this employee is already assigned that training."
      });
      return;
    }
    next(err);
  }
});

// Update assignment (Admin: any; Employee: own only)
app.patch("/api/assignments/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      sendValidationError(res, 400, { field: "id", message: "Invalid assignment ID." });
      return;
    }
    const cur = await query(
      `SELECT id, employee_id, training_id, status,
              TO_CHAR(completion_date, 'YYYY-MM-DD') AS completion_date, remarks
       FROM assignments WHERE id = $1`,
      [id]
    );
    if (!cur.rows.length) {
      sendValidationError(res, 404, { field: "id", message: "Assignment not found." });
      return;
    }
    const before = cur.rows[0];

    if (user.role !== "admin" && before.employee_id !== user.id) {
      res.status(403).json({ error: "Employees can only update their own assignments." });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const status = body.status !== undefined ? trimStr(body.status) : String(before.status);
    const rawCompDate =
      body.completion_date !== undefined
        ? trimStr(body.completion_date)
        : (before.completion_date ? String(before.completion_date) : "");
    const remarks = body.remarks !== undefined ? trimStr(body.remarks) : String(before.remarks ?? "");

    const errors: FieldError[] = [];
    if (!(ASSIGNMENT_STATUSES as readonly string[]).includes(status)) {
      errors.push({
        field: "status",
        message: `Status must be one of: ${ASSIGNMENT_STATUSES.join(", ")}.`
      });
    }

    let completionDate: string | null = null;
    if (status === "Completed") {
      if (!rawCompDate) {
        errors.push({
          field: "completion_date",
          message: "Completion date is required when status is Completed."
        });
      } else if (!isValidIsoDate(rawCompDate)) {
        errors.push({
          field: "completion_date",
          message: "Completion date must be a valid YYYY-MM-DD date."
        });
      } else {
        completionDate = rawCompDate;
      }
    }

    if (errors.length) {
      sendValidationError(res, 400, errors);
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
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      sendValidationError(res, 400, { field: "id", message: "Invalid assignment ID." });
      return;
    }
    const completionDate = qs(req.body?.completion_date);
    const errors: FieldError[] = [];
    const fileErr = validateEvidenceFile(req.file);
    if (fileErr) errors.push(fileErr);
    if (!completionDate) {
      errors.push({ field: "completion_date", message: "Completion date is required for automated verification." });
    } else if (!isValidIsoDate(completionDate)) {
      errors.push({ field: "completion_date", message: "Completion date must be a valid YYYY-MM-DD date." });
    }
    if (errors.length) {
      sendValidationError(res, 400, errors);
      return;
    }
    const file = req.file!;

    const cur = await query(
      `SELECT a.*, tr.name AS training_name
       FROM assignments a
       JOIN trainings tr ON tr.id = a.training_id
       WHERE a.id = $1`,
      [id]
    );
    if (!cur.rows.length) {
      sendValidationError(res, 404, { field: "id", message: "Assignment not found." });
      return;
    }
    const assignment = cur.rows[0];

    if (user.role !== "admin" && assignment.employee_id !== user.id) {
      res.status(403).json({ error: "Employees can only upload evidence for their own trainings." });
      return;
    }

    const saved = await savePrivateFile(file.buffer, file.originalname);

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
        file.originalname,
        file.mimetype,
        file.size,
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

    const signed = createSignedViewToken(Number(evRes.rows[0].id), saved.storageKey, file.mimetype, file.originalname);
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
      const parsedTrainingId = parsePositiveInt(trainingId);
      if (!parsedTrainingId) {
        sendValidationError(res, 400, { field: "trainingId", message: "trainingId must be a valid positive integer." });
        return;
      }
      params.push(parsedTrainingId);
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

// ADMIN MANUAL REVIEW OF FLAGGED EVIDENCE (Admin only)
app.patch("/api/evidence/:id/review", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      sendValidationError(res, 400, { field: "id", message: "Invalid evidence ID." });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const decision = trimStr(body.decision).toLowerCase();
    const notes = trimStr(body.notes);

    const errors: FieldError[] = [];
    if (decision !== "approve" && decision !== "reject") {
      errors.push({ field: "decision", message: "Decision must be 'approve' or 'reject'." });
    }
    if (decision === "reject" && !notes) {
      errors.push({ field: "notes", message: "Review notes are required when rejecting evidence." });
    }
    if (errors.length) {
      sendValidationError(res, 400, errors);
      return;
    }

    const cur = await query(
      `SELECT ev.id, ev.assignment_id, ev.storage_key, ev.original_name, ev.mime_type, ev.size_bytes,
              TO_CHAR(ev.submitted_completion_date, 'YYYY-MM-DD') AS submitted_completion_date,
              ev.verification_status, ev.verification_reason, ev.uploaded_by, ev.uploaded_at,
              a.status AS assignment_status,
              TO_CHAR(a.completion_date, 'YYYY-MM-DD') AS assignment_completion_date,
              a.remarks AS assignment_remarks,
              tr.name AS training_name
       FROM evidence_files ev
       JOIN assignments a ON a.id = ev.assignment_id
       JOIN trainings tr ON tr.id = a.training_id
       WHERE ev.id = $1`,
      [id]
    );
    if (!cur.rows.length) {
      sendValidationError(res, 404, { field: "id", message: "Evidence record not found." });
      return;
    }
    const before = cur.rows[0];
    const reviewer = actorLabel(user);

    const nextVerificationStatus = decision === "approve" ? "Verified" : "Rejected";
    const nextReason =
      decision === "approve"
        ? (notes ? `Approved by ${reviewer}: ${notes}` : `Approved by ${reviewer} via manual review.`)
        : `Rejected by ${reviewer}: ${notes}`;

    const evUpdated = await query(
      `UPDATE evidence_files
       SET verification_status = $1, verification_reason = $2, verified_at = NOW()
       WHERE id = $3
       RETURNING id, assignment_id, storage_key, original_name, mime_type, size_bytes,
                 TO_CHAR(submitted_completion_date, 'YYYY-MM-DD') AS submitted_completion_date,
                 verification_status, verification_reason, uploaded_by, uploaded_at, verified_at`,
      [nextVerificationStatus, nextReason, id]
    );

    let updatedAssignment: Record<string, any>;
    if (decision === "approve") {
      const asgRes = await query(
        `UPDATE assignments
         SET status = 'Completed', completion_date = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING id, status, TO_CHAR(completion_date, 'YYYY-MM-DD') AS completion_date, remarks`,
        [before.submitted_completion_date, before.assignment_id]
      );
      updatedAssignment = asgRes.rows[0];
    } else if (before.assignment_status === "Completed") {
      const asgRes = await query(
        `UPDATE assignments
         SET status = 'In Progress', completion_date = NULL, updated_at = NOW()
         WHERE id = $1
         RETURNING id, status, TO_CHAR(completion_date, 'YYYY-MM-DD') AS completion_date, remarks`,
        [before.assignment_id]
      );
      updatedAssignment = asgRes.rows[0];
    } else {
      updatedAssignment = {
        id: Number(before.assignment_id),
        status: before.assignment_status,
        completion_date: before.assignment_completion_date,
        remarks: before.assignment_remarks
      };
    }

    await logAudit(
      reviewer,
      decision === "approve" ? "EVIDENCE_APPROVED" : "EVIDENCE_REJECTED",
      "evidence",
      id,
      {
        verification_status: before.verification_status,
        verification_reason: before.verification_reason,
        assignment_status: before.assignment_status,
        completion_date: before.assignment_completion_date
      },
      {
        verification_status: nextVerificationStatus,
        verification_reason: nextReason,
        assignment_status: updatedAssignment.status,
        completion_date: updatedAssignment.completion_date,
        assignment_id: before.assignment_id
      },
      decision === "approve"
        ? `Approved evidence #${id} for "${before.training_name}"${notes ? `: ${notes}` : " via manual review."}`
        : `Rejected evidence #${id} for "${before.training_name}": ${notes}`
    );

    const row = evUpdated.rows[0];
    const signed = createSignedViewToken(Number(row.id), String(row.storage_key), String(row.mime_type), String(row.original_name));
    res.json({
      evidence: { ...row, signed_view_url: `/api/evidence/file/${signed.token}`, expires_at: signed.expiresAt },
      assignment: updatedAssignment
    });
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
    const body = (req.body || {}) as Record<string, unknown>;
    const name = trimStr(body.name);
    const manager_lead = trimStr(body.manager_lead);
    const description = trimStr(body.description);
    if (!name) {
      sendValidationError(res, 400, { field: "name", message: "Team name is required." });
      return;
    }
    const dup = await query<{ id: number }>("SELECT id FROM teams WHERE LOWER(name) = LOWER($1) LIMIT 1", [name]);
    if (dup.rows.length) {
      sendValidationError(res, 409, { field: "name", message: "A team with that name already exists." });
      return;
    }
    const r = await query(
      "INSERT INTO teams (name, manager_lead, description) VALUES ($1,$2,$3) RETURNING *",
      [name, manager_lead, description]
    );
    await logAudit(actorLabel(user), "CREATE", "team", r.rows[0].id, null, r.rows[0], `Created team "${r.rows[0].name}".`);
    res.status(201).json({ team: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      sendValidationError(res, 409, { field: "name", message: "A team with that name already exists." });
      return;
    }
    next(err);
  }
});

app.patch("/api/teams/:id", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      sendValidationError(res, 400, { field: "id", message: "Invalid team ID." });
      return;
    }
    const cur = await query("SELECT * FROM teams WHERE id = $1", [id]);
    if (!cur.rows.length) {
      sendValidationError(res, 404, { field: "id", message: "Team not found." });
      return;
    }
    const b = cur.rows[0];
    const body = (req.body || {}) as Record<string, unknown>;
    const name = body.name !== undefined ? trimStr(body.name) : String(b.name);
    const manager_lead = body.manager_lead !== undefined ? trimStr(body.manager_lead) : String(b.manager_lead ?? "");
    const description = body.description !== undefined ? trimStr(body.description) : String(b.description ?? "");
    const archived = body.archived !== undefined ? Boolean(body.archived) : Boolean(b.archived);

    if (!name) {
      sendValidationError(res, 400, { field: "name", message: "Team name is required." });
      return;
    }
    const dup = await query<{ id: number }>(
      "SELECT id FROM teams WHERE LOWER(name) = LOWER($1) AND id <> $2 LIMIT 1",
      [name, id]
    );
    if (dup.rows.length) {
      sendValidationError(res, 409, { field: "name", message: "A team with that name already exists." });
      return;
    }

    const r = await query(
      `UPDATE teams SET name=$1, manager_lead=$2, description=$3, archived=$4, updated_at=NOW() WHERE id=$5 RETURNING *`,
      [name, manager_lead, description, archived, id]
    );
    await logAudit(actorLabel(user), archived && !b.archived ? "ARCHIVE" : "UPDATE", "team", id, b, r.rows[0], `Updated team "${name}".`);
    res.json({ team: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      sendValidationError(res, 409, { field: "name", message: "A team with that name already exists." });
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
      const parsedTeamId = parsePositiveInt(teamId);
      if (!parsedTeamId) {
        sendValidationError(res, 400, { field: "teamId", message: "teamId must be a valid positive integer." });
        return;
      }
      params.push(parsedTeamId);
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
    const body = (req.body || {}) as Record<string, unknown>;
    const eid = trimStr(body.eid);
    const name = trimStr(body.name);
    const rawEmail = trimStr(body.email);
    const job_title = trimStr(body.job_title) || "Associate";
    const role = body.role !== undefined && trimStr(body.role) !== "" ? trimStr(body.role).toLowerCase() : "employee";

    const errors: FieldError[] = [];
    if (!name) errors.push({ field: "name", message: "FullName is required." });
    if (!eid) errors.push({ field: "eid", message: "Resource EID is required." });
    if (!(ROLES as readonly string[]).includes(role)) {
      errors.push({ field: "role", message: "Role must be 'admin' or 'employee'." });
    }

    const activeParsed = parseResourceActive(body, true);
    if (activeParsed.error) errors.push(activeParsed.error);

    if (rawEmail && !isValidEmail(rawEmail)) {
      errors.push({ field: "email", message: "Email must be a valid email address." });
    }

    const hasExplicitTeam =
      body.team_id !== undefined && body.team_id !== null && String(body.team_id).trim() !== "";
    let resolvedTeamId: number | null = null;
    if (hasExplicitTeam) {
      resolvedTeamId = parsePositiveInt(body.team_id);
      if (!resolvedTeamId) {
        errors.push({ field: "team_id", message: "Selected team must be an active (non-archived) team." });
      }
    }

    if (errors.length) {
      sendValidationError(res, 400, errors);
      return;
    }

    if (!resolvedTeamId) {
      const fallbackTeam = await query<{ id: number }>(
        "SELECT id FROM teams WHERE archived = FALSE ORDER BY name ASC LIMIT 1"
      );
      if (!fallbackTeam.rows.length) {
        sendValidationError(res, 400, { field: "team_id", message: "No active teams available. Create an active team first." });
        return;
      }
      resolvedTeamId = fallbackTeam.rows[0].id;
    } else {
      const checkTeam = await query<{ id: number; archived: boolean }>(
        "SELECT id, archived FROM teams WHERE id = $1",
        [resolvedTeamId]
      );
      if (!checkTeam.rows.length || checkTeam.rows[0].archived) {
        sendValidationError(res, 400, { field: "team_id", message: "Selected team must be an active (non-archived) team." });
        return;
      }
    }

    const sanitizedEid = eid.toLowerCase().replace(/[^a-z0-9._-]+/g, ".").replace(/^\.+|\.+$/g, "") || "resource";
    const derivedEmail = (
      rawEmail ||
      (isValidEmail(name) ? name : `${sanitizedEid}@example.com`)
    ).toLowerCase();

    if (!isValidEmail(derivedEmail)) {
      sendValidationError(res, 400, { field: "email", message: "Email must be a valid email address." });
      return;
    }

    const dupEid = await query<{ id: number }>(
      "SELECT id FROM employees WHERE LOWER(eid) = LOWER($1) LIMIT 1",
      [eid]
    );
    if (dupEid.rows.length) {
      sendValidationError(res, 409, { field: "eid", message: "A resource with that Resource EID already exists." });
      return;
    }
    const dupEmail = await query<{ id: number }>(
      "SELECT id FROM employees WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [derivedEmail]
    );
    if (dupEmail.rows.length) {
      sendValidationError(res, 409, { field: "email", message: "A resource with that email address already exists." });
      return;
    }

    const r = await query(
      `INSERT INTO employees (eid, name, email, job_title, role, team_id, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [eid, name, derivedEmail, job_title, role, resolvedTeamId, Boolean(activeParsed.value)]
    );
    await logAudit(actorLabel(user), "CREATE", "employee", r.rows[0].id, null, r.rows[0], `Added employee ${r.rows[0].name} (${r.rows[0].eid}).`);
    res.status(201).json({ employee: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      sendValidationError(res, 409, { field: "eid", message: "Resource EID and Email must be unique." });
      return;
    }
    next(err);
  }
});

app.patch("/api/employees/:id", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      sendValidationError(res, 400, { field: "id", message: "Invalid employee ID." });
      return;
    }
    const cur = await query("SELECT * FROM employees WHERE id = $1", [id]);
    if (!cur.rows.length) {
      sendValidationError(res, 404, { field: "id", message: "Employee not found." });
      return;
    }
    const b = cur.rows[0];
    const body = (req.body || {}) as Record<string, unknown>;

    const eid = body.eid !== undefined ? trimStr(body.eid) : String(b.eid);
    const name = body.name !== undefined ? trimStr(body.name) : String(b.name);
    const email = body.email !== undefined ? trimStr(body.email).toLowerCase() : String(b.email).toLowerCase();
    const job_title = body.job_title !== undefined ? trimStr(body.job_title) : String(b.job_title ?? "Associate");
    const role = body.role !== undefined ? trimStr(body.role).toLowerCase() : String(b.role);

    const errors: FieldError[] = [];
    if (!name) errors.push({ field: "name", message: "FullName is required." });
    if (!eid) errors.push({ field: "eid", message: "Resource EID is required." });
    if (!email || !isValidEmail(email)) {
      errors.push({ field: "email", message: "Email must be a valid email address." });
    }
    if (!(ROLES as readonly string[]).includes(role)) {
      errors.push({ field: "role", message: "Role must be 'admin' or 'employee'." });
    }

    const activeParsed = parseResourceActive(body, Boolean(b.active));
    if (activeParsed.error) errors.push(activeParsed.error);

    let team_id = Number(b.team_id);
    if (body.team_id !== undefined) {
      const parsedTeam = parsePositiveInt(body.team_id);
      if (!parsedTeam) {
        errors.push({ field: "team_id", message: "Selected team must be an active (non-archived) team." });
      } else {
        team_id = parsedTeam;
      }
    }

    if (errors.length) {
      sendValidationError(res, 400, errors);
      return;
    }

    if (team_id !== Number(b.team_id)) {
      const checkTeam = await query<{ id: number; archived: boolean }>(
        "SELECT id, archived FROM teams WHERE id = $1",
        [team_id]
      );
      if (!checkTeam.rows.length || checkTeam.rows[0].archived) {
        sendValidationError(res, 400, { field: "team_id", message: "Selected team must be an active (non-archived) team." });
        return;
      }
    }

    const dupEid = await query<{ id: number }>(
      "SELECT id FROM employees WHERE LOWER(eid) = LOWER($1) AND id <> $2 LIMIT 1",
      [eid, id]
    );
    if (dupEid.rows.length) {
      sendValidationError(res, 409, { field: "eid", message: "A resource with that Resource EID already exists." });
      return;
    }
    const dupEmail = await query<{ id: number }>(
      "SELECT id FROM employees WHERE LOWER(email) = LOWER($1) AND id <> $2 LIMIT 1",
      [email, id]
    );
    if (dupEmail.rows.length) {
      sendValidationError(res, 409, { field: "email", message: "A resource with that email address already exists." });
      return;
    }

    const r = await query(
      `UPDATE employees SET eid=$1, name=$2, email=$3, job_title=$4, role=$5, team_id=$6, active=$7, updated_at=NOW()
       WHERE id=$8 RETURNING *`,
      [eid, name, email, job_title, role, team_id, Boolean(activeParsed.value), id]
    );
    await logAudit(actorLabel(user), "UPDATE", "employee", id, b, r.rows[0], `Updated employee ${name} (${eid}).`);
    res.json({ employee: r.rows[0] });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      sendValidationError(res, 409, { field: "eid", message: "Employee ID (EID) and Email must be unique." });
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

app.post("/api/trainings", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const body = (req.body || {}) as Record<string, unknown>;
    const name = trimStr(body.name);
    const category = trimStr(body.category);
    const due_date = trimStr(body.due_date);
    const training_link = trimStr(body.training_link);
    const rawFy = trimStr(body.fiscal_year);
    const fiscal_year = rawFy || "FY27";
    const rawPriority = trimStr(body.priority);
    const priority = rawPriority || "Medium";
    const code = trimStr(body.code);
    const mandatory = body.mandatory !== undefined ? Boolean(body.mandatory) : true;
    const description = trimStr(body.description);

    const errors: FieldError[] = [];
    if (!name) errors.push({ field: "name", message: "TrainingName is required." });
    if (!category) {
      errors.push({ field: "category", message: "Category is required." });
    } else if (!(TRAINING_CATEGORIES as readonly string[]).includes(category)) {
      errors.push({ field: "category", message: `Category must be one of: ${TRAINING_CATEGORIES.join(", ")}.` });
    }
    if (rawPriority && !(PRIORITIES as readonly string[]).includes(rawPriority)) {
      errors.push({ field: "priority", message: "Priority must be High, Medium, or Low." });
    }
    if (!due_date) {
      errors.push({ field: "due_date", message: "DueDate is required." });
    } else if (!isValidIsoDate(due_date)) {
      errors.push({ field: "due_date", message: "DueDate must be a valid YYYY-MM-DD date." });
    }
    if (rawFy && !(FISCAL_YEARS as readonly string[]).includes(rawFy)) {
      errors.push({ field: "fiscal_year", message: `FY must be one of: ${FISCAL_YEARS.join(", ")}.` });
    }
    if (!training_link) {
      errors.push({ field: "training_link", message: "TrainingLink is required." });
    } else if (!isValidHttpUrl(training_link)) {
      errors.push({ field: "training_link", message: "TrainingLink must be a valid http:// or https:// URL." });
    }

    if (errors.length) {
      sendValidationError(res, 400, errors);
      return;
    }

    const dup = await query<{ id: number }>(
      "SELECT id FROM trainings WHERE fiscal_year = $1 AND LOWER(name) = LOWER($2) LIMIT 1",
      [fiscal_year, name]
    );
    if (dup.rows.length) {
      sendValidationError(res, 409, {
        field: "name",
        message: `A training named "${name}" already exists in ${fiscal_year}.`
      });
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
      sendValidationError(res, 409, {
        field: "name",
        message: "A training with that name already exists in this fiscal year."
      });
      return;
    }
    next(err);
  }
});

app.patch("/api/trainings/:id", requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      sendValidationError(res, 400, { field: "id", message: "Invalid training ID." });
      return;
    }
    const cur = await query(
      `SELECT id, fiscal_year, name, code, category, priority, mandatory,
              TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date, training_link, description, archived
       FROM trainings WHERE id = $1`,
      [id]
    );
    if (!cur.rows.length) {
      sendValidationError(res, 404, { field: "id", message: "Training not found." });
      return;
    }
    const b = cur.rows[0];
    const body = (req.body || {}) as Record<string, unknown>;

    const rawFy = body.fiscal_year !== undefined ? trimStr(body.fiscal_year) : String(b.fiscal_year);
    const fiscal_year = rawFy || String(b.fiscal_year);
    const name = body.name !== undefined ? trimStr(body.name) : String(b.name);
    const code = body.code !== undefined ? trimStr(body.code) : String(b.code ?? "");
    const category = body.category !== undefined ? trimStr(body.category) : String(b.category);
    const rawPriority = body.priority !== undefined ? trimStr(body.priority) : String(b.priority);
    const priority = rawPriority || "Medium";
    const mandatory = body.mandatory !== undefined ? Boolean(body.mandatory) : Boolean(b.mandatory);
    const due_date = body.due_date !== undefined ? trimStr(body.due_date) : String(b.due_date);
    const training_link = body.training_link !== undefined ? trimStr(body.training_link) : String(b.training_link);
    const description = body.description !== undefined ? trimStr(body.description) : String(b.description ?? "");
    const archived = body.archived !== undefined ? Boolean(body.archived) : Boolean(b.archived);

    const errors: FieldError[] = [];
    if (!name) errors.push({ field: "name", message: "TrainingName is required." });
    if (!category) {
      errors.push({ field: "category", message: "Category is required." });
    } else if (!(TRAINING_CATEGORIES as readonly string[]).includes(category)) {
      errors.push({ field: "category", message: `Category must be one of: ${TRAINING_CATEGORIES.join(", ")}.` });
    }
    if (rawPriority && !(PRIORITIES as readonly string[]).includes(rawPriority)) {
      errors.push({ field: "priority", message: "Priority must be High, Medium, or Low." });
    }
    if (!due_date) {
      errors.push({ field: "due_date", message: "DueDate is required." });
    } else if (!isValidIsoDate(due_date)) {
      errors.push({ field: "due_date", message: "DueDate must be a valid YYYY-MM-DD date." });
    }
    if (rawFy && !(FISCAL_YEARS as readonly string[]).includes(rawFy)) {
      errors.push({ field: "fiscal_year", message: `FY must be one of: ${FISCAL_YEARS.join(", ")}.` });
    }
    if (!training_link) {
      errors.push({ field: "training_link", message: "TrainingLink is required." });
    } else if (!isValidHttpUrl(training_link)) {
      errors.push({ field: "training_link", message: "TrainingLink must be a valid http:// or https:// URL." });
    }

    if (errors.length) {
      sendValidationError(res, 400, errors);
      return;
    }

    const dup = await query<{ id: number }>(
      "SELECT id FROM trainings WHERE fiscal_year = $1 AND LOWER(name) = LOWER($2) AND id <> $3 LIMIT 1",
      [fiscal_year, name, id]
    );
    if (dup.rows.length) {
      sendValidationError(res, 409, {
        field: "name",
        message: `A training named "${name}" already exists in ${fiscal_year}.`
      });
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
      sendValidationError(res, 409, {
        field: "name",
        message: "A training with that name already exists in this fiscal year."
      });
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
  const code = pgErrorCode(err);
  if (err instanceof SyntaxError && "status" in err && (err as { status?: number }).status === 400) {
    sendValidationError(res, 400, { field: "body", message: "Invalid JSON request body." });
    return;
  }
  if (code === "LIMIT_FILE_SIZE") {
    sendValidationError(res, 400, { field: "file", message: "File exceeds the 5 MB upload limit." });
    return;
  }
  if (code === "LIMIT_UNEXPECTED_FILE" || code === "LIMIT_PART_COUNT" || code === "LIMIT_FIELD_COUNT") {
    sendValidationError(res, 400, { field: "file", message: "Invalid multipart file upload request." });
    return;
  }
  if (code === "23505") {
    sendValidationError(res, 409, { field: "general", message: "Duplicate record violates a uniqueness constraint." });
    return;
  }
  if (code === "22P02" || code === "22007" || code === "22008" || code === "23503" || code === "23514") {
    sendValidationError(res, 400, { field: "general", message: "Invalid input format or constraint violation." });
    return;
  }
  console.error("[API ERROR]", err);
  res.status(500).json({ error: "Internal server error." });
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
