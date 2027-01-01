import { query } from "./db.js";
import { savePrivateFile } from "./storage.js";

function buildSamplePdf(text: string): Buffer {
  const safe = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = Buffer.from(`BT /F1 12 Tf 40 720 Td (${safe}) Tj ET`, "latin1");
  const objs = [
    Buffer.from("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n", "latin1"),
    Buffer.from("2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n", "latin1"),
    Buffer.from("3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n", "latin1"),
    Buffer.concat([Buffer.from(`4 0 obj << /Length ${stream.length} >> stream\n`, "latin1"), stream, Buffer.from("\nendstream endobj\n", "latin1")]),
    Buffer.from("5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n", "latin1")
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  let offset = parts[0].length;
  const offsets: number[] = [];
  for (const o of objs) {
    offsets.push(offset);
    parts.push(o);
    offset += o.length;
  }
  const xrefPos = offset;
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  xref += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  parts.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(parts);
}

const CORPORATE_TEAMS = [
  "AS&D",
  "Baker",
  "FinCrime",
  "Gen AI",
  "JoinBiz",
  "NAB - CFM",
  "NAB - CM",
  "NAB - CPMO",
  "NAB - Hex",
  "NAB - IO",
  "NAB - SAS",
  "NAB - Trade",
  "P&C",
  "Run",
  "Scrum",
  "Splunk",
  "Testing"
] as const;

export async function ensureCorporateTeams(): Promise<void> {
  for (const name of CORPORATE_TEAMS) {
    await query(
      `INSERT INTO teams (name, manager_lead, description, archived)
       VALUES ($1, '', '', FALSE)
       ON CONFLICT (name) DO NOTHING`,
      [name]
    );
  }
}

/**
 * Seeds a small synthetic demo dataset on an empty database.
 * Uses only the 17 standard corporate teams. Dev switcher accounts:
 *   EID-1002 Carlos Vega (admin), EID-1042 Jordan Brooks (employee).
 */
export async function seedIfEmpty(): Promise<void> {
  const existing = await query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM employees");
  if (existing.rows[0].cnt > 0) return;

  console.log("[SEED] Populating synthetic corporate training dataset...");

  await ensureCorporateTeams();
  const teamRows = await query<{ id: number; name: string }>("SELECT id, name FROM teams");
  const teamIds: Record<string, number> = {};
  for (const t of teamRows.rows) teamIds[t.name] = t.id;

  const teamLeads: Array<[string, string, string]> = [
    ["FinCrime", "Maya Lin", "Financial crime controls and AML operations"],
    ["Gen AI", "Devon Kim", "Generative AI enablement and governance"],
    ["NAB - SAS", "Carlos Vega", "Training compliance administration"],
    ["Testing", "Sofia Alvarez", "Quality engineering and test automation"]
  ];
  for (const [name, lead, desc] of teamLeads) {
    await query("UPDATE teams SET manager_lead = $1, description = $2 WHERE id = $3", [lead, desc, teamIds[name]]);
  }

  const empData: Array<[string, string, string, string, "admin" | "employee", string]> = [
    ["EID-1000", "Elena Park", "elena.park@example.com", "Training Program Admin", "admin", "NAB - SAS"],
    ["EID-1002", "Carlos Vega", "carlos.vega@example.com", "Compliance Program Admin", "admin", "NAB - SAS"],
    ["EID-1001", "Maya Lin", "maya.lin@example.com", "FinCrime Team Lead", "employee", "FinCrime"],
    ["EID-1042", "Jordan Brooks", "jordan.brooks@example.com", "Business Analyst", "employee", "FinCrime"],
    ["EID-1018", "Priya Nair", "priya.nair@example.com", "Senior Developer", "employee", "NAB - Hex"],
    ["EID-1055", "Hannah Okafor", "hannah.okafor@example.com", "Data Engineer", "employee", "Gen AI"],
    ["EID-1061", "Devon Kim", "devon.kim@example.com", "Gen AI Lead", "employee", "Gen AI"],
    ["EID-1073", "Sofia Alvarez", "sofia.alvarez@example.com", "QA Lead", "employee", "Testing"],
    ["EID-1084", "Marcus Reed", "marcus.reed@example.com", "Splunk Engineer", "employee", "Splunk"]
  ];
  const empIds: Record<string, number> = {};
  for (const [eid, name, email, title, role, teamName] of empData) {
    const r = await query<{ id: number }>(
      `INSERT INTO employees (eid, name, email, job_title, role, team_id, active)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE) RETURNING id`,
      [eid, name, email, title, role, teamIds[teamName]]
    );
    empIds[eid] = r.rows[0].id;
  }

  const trData: Array<[string, string, string, string, string, boolean, string, string, string]> = [
    ["FY27", "Code of Business Conduct & Ethics", "EC-101", "Ethics and Compliance", "High", true, "2027-01-31", "https://learning.example.com/courses/ec-101", "Annual ethics standards, conflicts of interest, and speak-up reporting."],
    ["FY27", "Data Privacy & Information Security Awareness", "IS-104", "Information Security", "High", true, "2027-02-15", "https://learning.example.com/courses/is-104", "Protecting customer data, access hygiene, and phishing defense."],
    ["FY27", "Workday Timesheets & Leave Management", "WD-201", "Workday", "Medium", true, "2027-02-28", "https://workday.example.com/learning/wd-201", "Accurate time entry, leave requests, and approval workflows."],
    ["FY27", "Generative AI Foundations", "GA-301", "Gen AI Level1", "High", true, "2027-03-15", "https://learning.example.com/courses/genai-l1", "Responsible AI usage, prompt hygiene, and enterprise policy."],
    ["FY27", "Applied Generative AI for Engineers", "GA-302", "Gen AI Level2", "Medium", false, "2027-04-30", "https://learning.example.com/courses/genai-l2", "Building with LLM APIs, evaluation, and guardrails."],
    ["FY27", "Banking Controls & Regulatory Operations", "BK-401", "BANKING Focused", "Medium", false, "2027-03-31", "https://learning.example.com/courses/banking-ops", "Reconciliation controls, escalation paths, and dual-control checks."],
    ["FY27", "Agile Delivery Core Capability", "CC-501", "Core Capability", "Low", false, "2027-05-31", "https://learning.example.com/courses/agile-core", "Scrum roles, ceremonies, and delivery metrics."],
    ["FY26", "Code of Business Conduct & Ethics", "EC-101", "Ethics and Compliance", "High", true, "2026-06-30", "https://learning.example.com/courses/fy26-ec-101", "FY26 annual ethics compliance."]
  ];
  const trIds: Record<string, number> = {};
  for (const [fy, name, code, cat, prio, mand, due, link, desc] of trData) {
    const r = await query<{ id: number }>(
      `INSERT INTO trainings (fiscal_year, name, code, category, priority, mandatory, due_date, training_link, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [fy, name, code, cat, prio, mand, due, link, desc]
    );
    trIds[`${fy}:${code}`] = r.rows[0].id;
  }

  const assignmentsData: Array<[string, string, string, string | null, string]> = [
    ["EID-1042", "FY27:EC-101", "Completed", "2026-12-22", "Completed ahead of due date."],
    ["EID-1042", "FY27:IS-104", "In Progress", null, "Module 3 of 4 complete."],
    ["EID-1042", "FY27:WD-201", "Not Started", null, ""],
    ["EID-1042", "FY27:GA-301", "Not Started", null, ""],
    ["EID-1042", "FY27:BK-401", "Not Applicable", null, "Role does not handle banking operations."],
    ["EID-1001", "FY27:EC-101", "Completed", "2026-12-18", ""],
    ["EID-1001", "FY27:BK-401", "In Progress", null, "Completing dual-control checklist."],
    ["EID-1018", "FY27:EC-101", "Completed", "2026-12-19", ""],
    ["EID-1018", "FY27:IS-104", "In Progress", null, "Evidence flagged for date mismatch."],
    ["EID-1055", "FY27:GA-301", "Completed", "2026-12-21", ""],
    ["EID-1055", "FY27:GA-302", "In Progress", null, ""],
    ["EID-1061", "FY27:GA-301", "Completed", "2026-12-16", ""],
    ["EID-1061", "FY27:EC-101", "Not Started", null, "Reminder sent."],
    ["EID-1073", "FY27:CC-501", "In Progress", null, ""],
    ["EID-1073", "FY27:EC-101", "Completed", "2026-12-17", ""],
    ["EID-1084", "FY27:IS-104", "Not Started", null, ""],
    ["EID-1002", "FY27:EC-101", "Completed", "2026-12-14", ""],
    ["EID-1042", "FY26:EC-101", "Completed", "2026-06-14", "FY26 annual cycle."],
    ["EID-1001", "FY26:EC-101", "Completed", "2026-06-11", "FY26 annual cycle."]
  ];

  const asgIds: Record<string, number> = {};
  for (const [eid, trKey, status, compDate, remarks] of assignmentsData) {
    const r = await query<{ id: number }>(
      `INSERT INTO assignments (employee_id, training_id, status, completion_date, remarks)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [empIds[eid], trIds[trKey], status, compDate, remarks]
    );
    asgIds[`${eid}:${trKey}`] = r.rows[0].id;
  }

  const sampleCerts: Array<[string, string, string, string, boolean, boolean, string, string, string]> = [
    ["EID-1042:FY27:EC-101", "jordan-ethics-fy27.pdf", "2026-12-22", "Verified", true, true, "Verified by Python checker: matched Code of Business Conduct & Ethics and date (2026-12-22).", "Jordan Brooks", "Certificate of Completion - Code of Business Conduct & Ethics - Completed 2026-12-22"],
    ["EID-1018:FY27:IS-104", "priya-privacy-mismatch.pdf", "2026-12-29", "Needs Review", true, false, "Date mismatch: document contains 2026-12-17, but user picked 2026-12-29.", "Priya Nair", "Certificate - Data Privacy & Information Security Awareness - Issued 2026-12-17"]
  ];

  for (const [key, fileName, subDate, vStatus, tMatch, dMatch, reason, uploader, pdfText] of sampleCerts) {
    const buf = buildSamplePdf(pdfText);
    const saved = await savePrivateFile(buf, fileName);
    await query(
      `INSERT INTO evidence_files
        (assignment_id, storage_key, original_name, mime_type, size_bytes, submitted_completion_date,
         verification_status, verification_reason, training_match, date_match, extracted_snippet, uploaded_by, verified_at)
       VALUES ($1,$2,$3,'application/pdf',$4,$5,$6,$7,$8,$9,$10,$11,NOW())`,
      [asgIds[key], saved.storageKey, fileName, buf.length, subDate, vStatus, reason, tMatch, dMatch, pdfText, uploader]
    );
  }

  await query(
    `INSERT INTO audit_logs (actor, action, entity_type, entity_id, before_data, after_data, summary) VALUES
     ('system:python-verifier', 'AUTO_COMPLETED', 'assignment', $1, '{"status":"In Progress"}'::jsonb, '{"status":"Completed","completion_date":"2026-12-22"}'::jsonb, 'Verified jordan-ethics-fy27.pdf: matched training name and completion date (2026-12-22).'),
     ('system:python-verifier', 'FLAGGED_REVIEW', 'assignment', $2, '{"status":"In Progress"}'::jsonb, '{"status":"In Progress","verification_status":"Needs Review"}'::jsonb, 'Date mismatch on priya-privacy-mismatch.pdf (2026-12-17 vs 2026-12-29); flagged for manual Admin review.')`,
    [String(asgIds["EID-1042:FY27:EC-101"]), String(asgIds["EID-1018:FY27:IS-104"])]
  );

  console.log("[SEED] Synthetic dataset ready.");
}
