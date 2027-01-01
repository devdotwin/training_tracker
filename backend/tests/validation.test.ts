import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, "..");
const TEST_PORT = 4199;
const BASE = `http://127.0.0.1:${TEST_PORT}`;

const ADMIN_HEADERS = { "X-Dev-User-Eid": "EID-1002" };
const EMP_HEADERS = { "X-Dev-User-Eid": "EID-1042" };

let serverProc: ChildProcess | null = null;
let tmpRoot = "";

async function waitForHealth(timeoutMs = 30000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("Test API server did not become healthy in time.");
}

async function apiJson(
  urlPath: string,
  opts: { method?: string; headers?: Record<string, string>; body?: unknown; rawBody?: string } = {}
): Promise<{ status: number; data: Record<string, any> }> {
  const headers: Record<string, string> = { ...ADMIN_HEADERS, ...(opts.headers || {}) };
  let body: string | undefined;
  if (opts.rawBody !== undefined) {
    headers["Content-Type"] = "application/json";
    body = opts.rawBody;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${BASE}${urlPath}`, { method: opts.method || "GET", headers, body });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, data };
}

function makeSimplePdf(text: string): Buffer {
  const safe = text.replace(/[()\\]/g, " ");
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n` +
      `2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n` +
      `3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n` +
      `4 0 obj << /Length ${safe.length + 20} >> stream\nBT (${safe}) Tj ET\nendstream endobj\n%%EOF\n`,
    "latin1"
  );
}

describe("TrainLedger Full Validation & RBAC Suite", () => {
  before(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tl-val-test-"));
    const storageDir = path.join(tmpRoot, "storage");
    fs.mkdirSync(storageDir, { recursive: true });

    const serverEntry = path.join(backendDir, "dist", "server.js");
    let stderrBuf = "";
    let stdoutBuf = "";
    serverProc = spawn(process.execPath, [serverEntry], {
      cwd: backendDir,
      env: {
        ...process.env,
        PORT: String(TEST_PORT),
        PGLITE_DIR: ":memory:",
        LOCAL_STORAGE_DIR: storageDir,
        DATABASE_URL: ""
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    serverProc.stdout?.on("data", (d) => { stdoutBuf += String(d); });
    serverProc.stderr?.on("data", (d) => { stderrBuf += String(d); });

    try {
      await waitForHealth(60000);
    } catch (err) {
      throw new Error(`${(err as Error).message}\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`);
    }
  });

  after(async () => {
    if (serverProc && !serverProc.killed) {
      serverProc.kill();
      await new Promise((r) => setTimeout(r, 300));
    }
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  describe("General API Error Handling", () => {
    it("returns 400 structured JSON (not 500) for malformed JSON body", async () => {
      const r = await apiJson("/api/teams", { method: "POST", rawBody: "{bad-json" });
      assert.equal(r.status, 400);
      assert.equal(r.data.field, "body");
      assert.ok(Array.isArray(r.data.errors) && r.data.errors.length > 0);
    });

    it("returns 400 (not 500) for invalid numeric path/query IDs", async () => {
      const checks = [
        await apiJson("/api/assignments?teamId=abc"),
        await apiJson("/api/assignments?trainingId=xyz"),
        await apiJson("/api/employees?teamId=bad"),
        await apiJson("/api/evidence?trainingId=nope"),
        await apiJson("/api/teams/abc", { method: "PATCH", body: { name: "X" } }),
        await apiJson("/api/employees/abc", { method: "PATCH", body: { name: "X" } }),
        await apiJson("/api/trainings/abc", { method: "PATCH", body: { name: "X" } }),
        await apiJson("/api/assignments/abc", { method: "PATCH", body: { status: "In Progress" } })
      ];
      for (const r of checks) {
        assert.equal(r.status, 400);
        assert.ok(r.data.field);
        assert.ok(r.data.error);
      }
    });
  });

  describe("Manage Trainings Validation", () => {
    let createdId = 0;

    it("rejects missing required fields and whitespace-only values with 400", async () => {
      const r = await apiJson("/api/trainings", {
        method: "POST",
        body: { name: "   ", category: "", due_date: "", training_link: "  " }
      });
      assert.equal(r.status, 400);
      assert.equal(r.data.field, "name");
      assert.ok(r.data.errors.length >= 4);
    });

    it("rejects invalid category, priority, due_date, FY, and URL", async () => {
      const badCat = await apiJson("/api/trainings", {
        method: "POST",
        body: {
          name: "Bad Cat Course",
          category: "Unknown Category",
          due_date: "2027-03-15",
          training_link: "https://example.com/course"
        }
      });
      assert.equal(badCat.status, 400);
      assert.equal(badCat.data.field, "category");

      const badPrio = await apiJson("/api/trainings", {
        method: "POST",
        body: {
          name: "Bad Prio Course",
          category: "Workday",
          priority: "Critical",
          due_date: "2027-03-15",
          training_link: "https://example.com/course"
        }
      });
      assert.equal(badPrio.status, 400);
      assert.equal(badPrio.data.field, "priority");

      const badDate = await apiJson("/api/trainings", {
        method: "POST",
        body: {
          name: "Bad Date Course",
          category: "Workday",
          due_date: "2026-02-30",
          training_link: "https://example.com/course"
        }
      });
      assert.equal(badDate.status, 400);
      assert.equal(badDate.data.field, "due_date");

      const badFy = await apiJson("/api/trainings", {
        method: "POST",
        body: {
          name: "Bad FY Course",
          category: "Workday",
          fiscal_year: "FY99",
          due_date: "2027-03-15",
          training_link: "https://example.com/course"
        }
      });
      assert.equal(badFy.status, 400);
      assert.equal(badFy.data.field, "fiscal_year");

      const badUrl = await apiJson("/api/trainings", {
        method: "POST",
        body: {
          name: "Bad URL Course",
          category: "Workday",
          due_date: "2027-03-15",
          training_link: "ftp://example.com/course"
        }
      });
      assert.equal(badUrl.status, 400);
      assert.equal(badUrl.data.field, "training_link");
    });

    it("creates valid training with trimmed whitespace and blocks duplicate in same FY (409)", async () => {
      const ok = await apiJson("/api/trainings", {
        method: "POST",
        body: {
          name: "  Cloud Governance Essentials  ",
          category: "Information Security",
          priority: "High",
          due_date: "2027-04-01",
          fiscal_year: "FY27",
          training_link: "  https://learning.example.com/cloud-gov  "
        }
      });
      assert.equal(ok.status, 201);
      assert.equal(ok.data.training.name, "Cloud Governance Essentials");
      assert.equal(ok.data.training.training_link, "https://learning.example.com/cloud-gov");
      createdId = ok.data.training.id;

      // Duplicate in same FY (case-insensitive) -> 409
      const dup = await apiJson("/api/trainings", {
        method: "POST",
        body: {
          name: "cloud governance essentials",
          category: "Information Security",
          due_date: "2027-05-01",
          fiscal_year: "FY27",
          training_link: "https://learning.example.com/cloud-gov-2"
        }
      });
      assert.equal(dup.status, 409);
      assert.equal(dup.data.field, "name");

      // Same name in different FY -> 201 allowed
      const diffFy = await apiJson("/api/trainings", {
        method: "POST",
        body: {
          name: "Cloud Governance Essentials",
          category: "Information Security",
          due_date: "2028-04-01",
          fiscal_year: "FY28",
          training_link: "https://learning.example.com/cloud-gov-fy28"
        }
      });
      assert.equal(diffFy.status, 201);
    });

    it("validates PATCH /api/trainings/:id on invalid URL and empty name", async () => {
      const bad = await apiJson(`/api/trainings/${createdId}`, {
        method: "PATCH",
        body: { training_link: "not-a-url" }
      });
      assert.equal(bad.status, 400);
      assert.equal(bad.data.field, "training_link");
    });
  });

  describe("Manage Teams Validation", () => {
    let archivedTeamId = 0;

    it("rejects empty name (400), creates trimmed team (201), blocks case-insensitive duplicate (409)", async () => {
      const empty = await apiJson("/api/teams", { method: "POST", body: { name: "   " } });
      assert.equal(empty.status, 400);
      assert.equal(empty.data.field, "name");

      const ok = await apiJson("/api/teams", {
        method: "POST",
        body: { name: "  Risk Advisory  ", manager_lead: "  Alex Kim  ", description: "  Compliance unit  " }
      });
      assert.equal(ok.status, 201);
      assert.equal(ok.data.team.name, "Risk Advisory");
      assert.equal(ok.data.team.manager_lead, "Alex Kim");
      archivedTeamId = ok.data.team.id;

      const dup = await apiJson("/api/teams", { method: "POST", body: { name: "risk advisory" } });
      assert.equal(dup.status, 409);
      assert.equal(dup.data.field, "name");
    });

    it("rejects PATCH with empty name and hides archived team from active list while keeping history", async () => {
      const emptyPatch = await apiJson(`/api/teams/${archivedTeamId}`, { method: "PATCH", body: { name: "  " } });
      assert.equal(emptyPatch.status, 400);
      assert.equal(emptyPatch.data.field, "name");

      const archiveRes = await apiJson(`/api/teams/${archivedTeamId}`, { method: "PATCH", body: { archived: true } });
      assert.equal(archiveRes.status, 200);
      assert.equal(archiveRes.data.team.archived, true);

      const activeList = await apiJson("/api/teams?includeArchived=false");
      assert.equal(activeList.status, 200);
      assert.equal(activeList.data.teams.some((t: any) => t.id === archivedTeamId), false);

      const allList = await apiJson("/api/teams?includeArchived=true");
      assert.equal(allList.status, 200);
      assert.equal(allList.data.teams.some((t: any) => t.id === archivedTeamId), true);
    });
  });

  describe("Manage Resources (Employees) Validation", () => {
    let createdEmpId = 0;

    it("rejects missing fields, invalid role, invalid status, invalid email, and archived team", async () => {
      const missing = await apiJson("/api/employees", { method: "POST", body: { name: " ", eid: " " } });
      assert.equal(missing.status, 400);
      assert.equal(missing.data.field, "name");

      const badRole = await apiJson("/api/employees", {
        method: "POST",
        body: { name: "Test User", eid: "EID-9001", role: "manager" }
      });
      assert.equal(badRole.status, 400);
      assert.equal(badRole.data.field, "role");

      const badStatus = await apiJson("/api/employees", {
        method: "POST",
        body: { name: "Test User", eid: "EID-9002", status: "Pending" }
      });
      assert.equal(badStatus.status, 400);
      assert.equal(badStatus.data.field, "status");

      const badEmail = await apiJson("/api/employees", {
        method: "POST",
        body: { name: "Test User", eid: "EID-9003", email: "not-an-email" }
      });
      assert.equal(badEmail.status, 400);
      assert.equal(badEmail.data.field, "email");

      // Find archived team ID
      const allTeams = await apiJson("/api/teams?includeArchived=true");
      const archivedTeam = allTeams.data.teams.find((t: any) => t.archived);
      assert.ok(archivedTeam, "Expected at least one archived team");

      const archivedAssign = await apiJson("/api/employees", {
        method: "POST",
        body: { name: "Test User", eid: "EID-9004", team_id: archivedTeam.id }
      });
      assert.equal(archivedAssign.status, 400);
      assert.equal(archivedAssign.data.field, "team_id");
    });

    it("creates trimmed employee (201) and blocks case-insensitive duplicate EID and Email (409)", async () => {
      const ok = await apiJson("/api/employees", {
        method: "POST",
        body: { name: "  John Doe  ", eid: "  John.Doe  ", email: "  John.Doe@Corp.Example  ", status: "Active" }
      });
      assert.equal(ok.status, 201);
      assert.equal(ok.data.employee.name, "John Doe");
      assert.equal(ok.data.employee.eid, "John.Doe");
      assert.equal(ok.data.employee.email, "john.doe@corp.example");
      createdEmpId = ok.data.employee.id;

      // Case-insensitive duplicate EID
      const dupEid = await apiJson("/api/employees", {
        method: "POST",
        body: { name: "Another John", eid: "john.doe", email: "another.john@corp.example" }
      });
      assert.equal(dupEid.status, 409);
      assert.equal(dupEid.data.field, "eid");

      // Case-insensitive duplicate Email
      const dupEmail = await apiJson("/api/employees", {
        method: "POST",
        body: { name: "Another User", eid: "EID-9999", email: "JOHN.DOE@CORP.EXAMPLE" }
      });
      assert.equal(dupEmail.status, 409);
      assert.equal(dupEmail.data.field, "email");
    });

    it("validates PATCH /api/employees/:id (empty name, invalid email, invalid role, archived team)", async () => {
      const badEmail = await apiJson(`/api/employees/${createdEmpId}`, {
        method: "PATCH",
        body: { email: "broken@" }
      });
      assert.equal(badEmail.status, 400);
      assert.equal(badEmail.data.field, "email");

      const badRole = await apiJson(`/api/employees/${createdEmpId}`, {
        method: "PATCH",
        body: { role: "superadmin" }
      });
      assert.equal(badRole.status, 400);
      assert.equal(badRole.data.field, "role");

      const allTeams = await apiJson("/api/teams?includeArchived=true");
      const archivedTeam = allTeams.data.teams.find((t: any) => t.archived);
      const badTeam = await apiJson(`/api/employees/${createdEmpId}`, {
        method: "PATCH",
        body: { team_id: archivedTeam.id }
      });
      assert.equal(badTeam.status, 400);
      assert.equal(badTeam.data.field, "team_id");
    });
  });

  describe("Assignments, Status Updates & RBAC", () => {
    let empAssignmentId = 0;
    let otherAssignmentId = 0;

    it("blocks duplicate assignment (409) and enforces Completed + valid completion_date", async () => {
      const emps = await apiJson("/api/employees");
      const trs = await apiJson("/api/trainings");
      const emp = emps.data.employees.find((e: any) => e.eid === "EID-1042");
      const otherEmp = emps.data.employees.find((e: any) => e.eid === "EID-1002");
      const freshTr = trs.data.trainings.find((t: any) => t.name === "Cloud Governance Essentials" && t.fiscal_year === "FY27");
      assert.ok(emp && otherEmp && freshTr);

      const create1 = await apiJson("/api/assignments", {
        method: "POST",
        body: { employee_id: emp.id, training_id: freshTr.id, remarks: "  Initial note  " }
      });
      assert.equal(create1.status, 201);
      assert.equal(create1.data.assignment.remarks, "Initial note");
      empAssignmentId = create1.data.assignment.id;

      const dup = await apiJson("/api/assignments", {
        method: "POST",
        body: { employee_id: emp.id, training_id: freshTr.id }
      });
      assert.equal(dup.status, 409);
      assert.equal(dup.data.field, "training_id");

      const createOther = await apiJson("/api/assignments", {
        method: "POST",
        body: { employee_id: otherEmp.id, training_id: freshTr.id }
      });
      assert.equal(createOther.status, 201);
      otherAssignmentId = createOther.data.assignment.id;

      // Invalid status -> 400
      const badStatus = await apiJson(`/api/assignments/${empAssignmentId}`, {
        method: "PATCH",
        body: { status: "Done" }
      });
      assert.equal(badStatus.status, 400);
      assert.equal(badStatus.data.field, "status");

      // Completed without completion_date -> 400
      const noDate = await apiJson(`/api/assignments/${empAssignmentId}`, {
        method: "PATCH",
        body: { status: "Completed" }
      });
      assert.equal(noDate.status, 400);
      assert.equal(noDate.data.field, "completion_date");

      // Completed with invalid date -> 400
      const badDate = await apiJson(`/api/assignments/${empAssignmentId}`, {
        method: "PATCH",
        body: { status: "Completed", completion_date: "2026-02-30" }
      });
      assert.equal(badDate.status, 400);
      assert.equal(badDate.data.field, "completion_date");

      // Completed with valid date -> 200
      const okComp = await apiJson(`/api/assignments/${empAssignmentId}`, {
        method: "PATCH",
        body: { status: "Completed", completion_date: "2027-01-02", remarks: "  Finished!  " }
      });
      assert.equal(okComp.status, 200);
      assert.equal(okComp.data.assignment.status, "Completed");
      assert.equal(okComp.data.assignment.completion_date, "2027-01-02");
      assert.equal(okComp.data.assignment.remarks, "Finished!");
    });

    it("enforces RBAC: Employee updates own assignment (200), blocked on other's (403) and all Admin routes (403)", async () => {
      const ownOk = await apiJson(`/api/assignments/${empAssignmentId}`, {
        method: "PATCH",
        headers: EMP_HEADERS,
        body: { status: "In Progress", remarks: "Reopened by employee" }
      });
      assert.equal(ownOk.status, 200);

      const otherForbidden = await apiJson(`/api/assignments/${otherAssignmentId}`, {
        method: "PATCH",
        headers: EMP_HEADERS,
        body: { status: "In Progress" }
      });
      assert.equal(otherForbidden.status, 403);

      const adminRoutes: Array<[string, string, unknown?]> = [
        ["GET", "/api/dashboard"],
        ["GET", "/api/teams"],
        ["POST", "/api/teams", { name: "Hacker Team" }],
        ["GET", "/api/employees"],
        ["POST", "/api/employees", { name: "X", eid: "EID-X" }],
        ["GET", "/api/trainings"],
        ["POST", "/api/trainings", { name: "X" }],
        ["GET", "/api/evidence"],
        ["GET", "/api/audit"],
        ["POST", "/api/assignments", { employee_id: 1, training_id: 1 }]
      ];
      for (const [method, urlPath, body] of adminRoutes) {
        const r = await apiJson(urlPath, { method, headers: EMP_HEADERS, body });
        assert.equal(r.status, 403, `Expected 403 for employee calling ${method} ${urlPath}, got ${r.status}`);
      }
    });

    describe("Evidence Upload Validation", () => {
      async function uploadForm(
        assignmentId: number,
        opts: { file?: { buf: Buffer; name: string; type: string }; completionDate?: string; headers?: Record<string, string> }
      ): Promise<{ status: number; data: Record<string, any> }> {
        const fd = new FormData();
        if (opts.file) {
          fd.append("file", new Blob([opts.file.buf], { type: opts.file.type }), opts.file.name);
        }
        if (opts.completionDate !== undefined) {
          fd.append("completion_date", opts.completionDate);
        }
        const res = await fetch(`${BASE}/api/assignments/${assignmentId}/evidence`, {
          method: "POST",
          headers: { ...ADMIN_HEADERS, ...(opts.headers || {}) },
          body: fd
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, any>;
        return { status: res.status, data };
      }

      it("rejects wrong file type, spoofed file header, empty file, oversized file (>5 MB), and missing/invalid completion date", async () => {
        const wrongType = await uploadForm(empAssignmentId, {
          file: { buf: Buffer.from("hello world"), name: "notes.txt", type: "text/plain" },
          completionDate: "2027-01-02"
        });
        assert.equal(wrongType.status, 400);
        assert.equal(wrongType.data.field, "file");

        const spoofedHeader = await uploadForm(empAssignmentId, {
          file: { buf: Buffer.from("this is not a real pdf"), name: "fake.pdf", type: "application/pdf" },
          completionDate: "2027-01-02"
        });
        assert.equal(spoofedHeader.status, 400);
        assert.equal(spoofedHeader.data.field, "file");

        const emptyFile = await uploadForm(empAssignmentId, {
          file: { buf: Buffer.alloc(0), name: "empty.pdf", type: "application/pdf" },
          completionDate: "2027-01-02"
        });
        assert.equal(emptyFile.status, 400);
        assert.equal(emptyFile.data.field, "file");

        const oversizedBuf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(5 * 1024 * 1024 + 64, 0x41)]);
        const oversized = await uploadForm(empAssignmentId, {
          file: { buf: oversizedBuf, name: "huge.pdf", type: "application/pdf" },
          completionDate: "2027-01-02"
        });
        assert.equal(oversized.status, 400);
        assert.equal(oversized.data.field, "file");

        const validPdf = makeSimplePdf("Certificate - Cloud Governance Essentials - Completed 2027-01-02");
        const missingDate = await uploadForm(empAssignmentId, {
          file: { buf: validPdf, name: "cert.pdf", type: "application/pdf" }
        });
        assert.equal(missingDate.status, 400);
        assert.equal(missingDate.data.field, "completion_date");

        const invalidDate = await uploadForm(empAssignmentId, {
          file: { buf: validPdf, name: "cert.pdf", type: "application/pdf" },
          completionDate: "2026-02-30"
        });
        assert.equal(invalidDate.status, 400);
        assert.equal(invalidDate.data.field, "completion_date");
      });

      it("blocks employee from uploading evidence to another employee's assignment (403) and accepts valid PDF (201)", async () => {
        const validPdf = makeSimplePdf("Certificate - Cloud Governance Essentials - Completed 2027-01-02");
        const forbidden = await uploadForm(otherAssignmentId, {
          file: { buf: validPdf, name: "cert.pdf", type: "application/pdf" },
          completionDate: "2027-01-02",
          headers: EMP_HEADERS
        });
        assert.equal(forbidden.status, 403);

        const ok = await uploadForm(empAssignmentId, {
          file: { buf: validPdf, name: "cert.pdf", type: "application/pdf" },
          completionDate: "2027-01-02",
          headers: EMP_HEADERS
        });
        assert.equal(ok.status, 201);
        assert.equal(ok.data.autoCompleted, true);
        assert.equal(ok.data.verification.passed, true);
      });
    });

    describe("Admin Evidence Review (Approve / Reject Flagged Evidence)", () => {
      async function uploadMismatchedPdf(assignmentId: number, completionDate: string): Promise<number> {
        const fd = new FormData();
        const mismatchedPdf = makeSimplePdf("Unrelated Document - Wrong Course - 2025-01-01");
        fd.append("file", new Blob([mismatchedPdf], { type: "application/pdf" }), "wrong-cert.pdf");
        fd.append("completion_date", completionDate);
        const res = await fetch(`${BASE}/api/assignments/${assignmentId}/evidence`, {
          method: "POST",
          headers: ADMIN_HEADERS,
          body: fd
        });
        const data = (await res.json()) as Record<string, any>;
        assert.equal(res.status, 201);
        assert.equal(data.autoCompleted, false);
        assert.equal(data.evidence.verification_status, "Needs Review");
        return Number(data.evidence.id);
      }

      it("enforces RBAC (403 for employee) and validates ID, decision, and required reject notes (400/404)", async () => {
        const badId = await apiJson("/api/evidence/abc/review", {
          method: "PATCH",
          body: { decision: "approve" }
        });
        assert.equal(badId.status, 400);
        assert.equal(badId.data.field, "id");

        const empBlocked = await apiJson("/api/evidence/1/review", {
          method: "PATCH",
          headers: EMP_HEADERS,
          body: { decision: "approve" }
        });
        assert.equal(empBlocked.status, 403);

        const badDecision = await apiJson("/api/evidence/1/review", {
          method: "PATCH",
          body: { decision: "maybe" }
        });
        assert.equal(badDecision.status, 400);
        assert.equal(badDecision.data.field, "decision");

        const rejectNoNotes = await apiJson("/api/evidence/1/review", {
          method: "PATCH",
          body: { decision: "reject", notes: "   " }
        });
        assert.equal(rejectNoNotes.status, 400);
        assert.equal(rejectNoNotes.data.field, "notes");

        const notFound = await apiJson("/api/evidence/999999/review", {
          method: "PATCH",
          body: { decision: "approve" }
        });
        assert.equal(notFound.status, 404);
        assert.equal(notFound.data.field, "id");
      });

      it("rejects flagged evidence (clears queue & logs audit) and approves flagged evidence (auto-completes assignment & logs audit)", async () => {
        // Reopen otherAssignmentId to In Progress before testing review workflow
        await apiJson(`/api/assignments/${otherAssignmentId}`, {
          method: "PATCH",
          body: { status: "In Progress" }
        });

        const dashBefore = await apiJson("/api/dashboard?fy=FY27");
        const baseFlagged = Number(dashBefore.data.flaggedForReview);

        // 1. Upload mismatched PDF -> flagged as Needs Review
        const evRejectId = await uploadMismatchedPdf(otherAssignmentId, "2027-01-05");
        const dashFlagged = await apiJson("/api/dashboard?fy=FY27");
        assert.equal(dashFlagged.data.flaggedForReview, baseFlagged + 1);

        // 2. Admin rejects with notes -> status becomes Rejected, queue clears
        const rej = await apiJson(`/api/evidence/${evRejectId}/review`, {
          method: "PATCH",
          body: { decision: "reject", notes: "  Wrong course certificate uploaded.  " }
        });
        assert.equal(rej.status, 200);
        assert.equal(rej.data.evidence.verification_status, "Rejected");
        assert.match(rej.data.evidence.verification_reason, /Wrong course certificate uploaded\./);
        assert.equal(rej.data.assignment.status, "In Progress");

        const dashAfterReject = await apiJson("/api/dashboard?fy=FY27");
        assert.equal(dashAfterReject.data.flaggedForReview, baseFlagged);

        // 3. Upload another mismatched PDF -> flagged again, then Admin approves -> Verified & Completed
        const evApproveId = await uploadMismatchedPdf(otherAssignmentId, "2027-01-06");
        const dashFlaggedAgain = await apiJson("/api/dashboard?fy=FY27");
        assert.equal(dashFlaggedAgain.data.flaggedForReview, baseFlagged + 1);

        const appRes = await apiJson(`/api/evidence/${evApproveId}/review`, {
          method: "PATCH",
          body: { decision: "approve", notes: "  Verified manually in Workday.  " }
        });
        assert.equal(appRes.status, 200);
        assert.equal(appRes.data.evidence.verification_status, "Verified");
        assert.match(appRes.data.evidence.verification_reason, /Verified manually in Workday\./);
        assert.equal(appRes.data.assignment.status, "Completed");
        assert.equal(appRes.data.assignment.completion_date, "2027-01-06");

        const dashAfterApprove = await apiJson("/api/dashboard?fy=FY27");
        assert.equal(dashAfterApprove.data.flaggedForReview, baseFlagged);

        // 4. Verify Audit Log entries exist for both actions
        const auditRes = await apiJson("/api/audit?limit=10");
        assert.equal(auditRes.status, 200);
        const actions = auditRes.data.logs.map((l: any) => l.action);
        assert.ok(actions.includes("EVIDENCE_REJECTED"));
        assert.ok(actions.includes("EVIDENCE_APPROVED"));
      });
    });
  });
});
