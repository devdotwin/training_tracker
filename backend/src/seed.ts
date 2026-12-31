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

export async function seedIfEmpty(): Promise<void> {
  const existing = await query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM teams");
  if (existing.rows[0].cnt > 0) return;

  console.log("[SEED] Populating synthetic Workday & Compliance dataset...");

  const teamsData: Array<[string, string, string, boolean]> = [
    ["Retail Ops — North", "Maya Lin", "Frontline store and checkout operations", false],
    ["Customer Experience", "Devon Kim", "Service desk and omnichannel support", false],
    ["Supply & Fulfillment", "Rachel Cho", "Inventory control and curbside pickup", false],
    ["Learning & Compliance", "Elena Park", "Program administrators and compliance governance", false],
    ["Seasonal Pop-Up (FY25)", "Archived", "Historical seasonal unit kept for audit records", true]
  ];
  const teamIds: Record<string, number> = {};
  for (const [name, lead, desc, archived] of teamsData) {
    const r = await query<{ id: number }>(
      "INSERT INTO teams (name, manager_lead, description, archived) VALUES ($1,$2,$3,$4) RETURNING id",
      [name, lead, desc, archived]
    );
    teamIds[name] = r.rows[0].id;
  }

  const empData: Array<[string, string, string, string, "admin" | "employee", string, boolean]> = [
    ["EID-1000", "Elena Park", "elena.park@example.com", "Operations Systems Admin", "admin", "Learning & Compliance", true],
    ["EID-1002", "Carlos Vega", "carlos.vega@example.com", "Compliance Program Admin", "admin", "Learning & Compliance", true],
    ["EID-1001", "Maya Lin", "maya.lin@example.com", "Operations Manager", "employee", "Retail Ops — North", true],
    ["EID-1042", "Jordan Brooks", "jordan.brooks@example.com", "Operations Associate", "employee", "Retail Ops — North", true],
    ["EID-1099", "Samir Patel", "samir.patel@example.com", "Internal Auditor", "employee", "Learning & Compliance", true],
    ["EID-1018", "Priya Nair", "priya.nair@example.com", "Senior Cashier", "employee", "Retail Ops — North", true],
    ["EID-1055", "Hannah Okafor", "hannah.okafor@example.com", "Customer Specialist", "employee", "Customer Experience", true],
    ["EID-1061", "Devon Kim", "devon.kim@example.com", "CX Operations Lead", "employee", "Customer Experience", true],
    ["EID-1073", "Sofia Alvarez", "sofia.alvarez@example.com", "Fulfillment Coordinator", "employee", "Supply & Fulfillment", true],
    ["EID-1084", "Marcus Reed", "marcus.reed@example.com", "Inventory Associate", "employee", "Supply & Fulfillment", true]
  ];
  const empIds: Record<string, number> = {};
  for (const [eid, name, email, title, role, teamName, active] of empData) {
    const r = await query<{ id: number }>(
      `INSERT INTO employees (eid, name, email, job_title, role, team_id, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [eid, name, email, title, role, teamIds[teamName], active]
    );
    empIds[eid] = r.rows[0].id;
  }

  const trData: Array<[string, string, string, string, string, boolean, string, string, string]> = [
    ["FY27", "Code of Business Conduct & Ethics", "EC-101", "Ethics and Compliance", "High", true, "2026-12-28", "https://learning.example.com/courses/ec-101", "Annual ethics standards, conflict of interest, and speak-up reporting."],
    ["FY27", "Data Privacy & Information Security Awareness", "EC-104", "Information Security", "High", true, "2027-01-10", "https://learning.example.com/courses/ec-104", "Protecting customer PII, payment data, and phishing defense."],
    ["FY27", "Workday Timekeeping, Leave & Meal Break Policy", "WD-201", "Workday", "Medium", true, "2027-01-05", "https://workday.example.com/learning/wd-201", "Accurate shift logging, overtime approvals, and PTO requests."],
    ["FY27", "Workplace Safety & Incident Reporting", "WD-205", "Workday", "High", true, "2026-12-29", "https://workday.example.com/learning/wd-205", "Emergency exits, hazard reporting, and store safety drills."],
    ["FY27", "Generative AI Foundations (Level 1)", "POS-301", "Gen AI Level1", "High", true, "2027-01-08", "https://learning.example.com/courses/genai-l1", "Responsible AI usage, prompt hygiene, and enterprise policy."],
    ["FY27", "Banking Controls & Regulatory Operations", "POS-304", "BANKING Focused", "Medium", false, "2027-01-18", "https://learning.example.com/courses/banking-ops", "Reconciliation controls, escalation paths, and dual-control checks."],
    ["FY26", "Code of Business Conduct & Ethics", "EC-101", "Ethics and Compliance", "High", true, "2026-06-30", "https://learning.example.com/courses/fy26-ec-101", "FY26 annual ethics compliance."],
    ["FY26", "Workplace Safety & Incident Reporting", "WD-205", "Core Capability", "High", true, "2026-07-15", "https://workday.example.com/learning/fy26-wd-205", "FY26 annual core capability compliance."]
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
    ["EID-1042", "FY27:EC-101", "In Progress", null, "Module 3 of 4 complete; upload certificate once finished."],
    ["EID-1042", "FY27:EC-104", "Not Started", null, "Scheduled for next morning shift."],
    ["EID-1042", "FY27:WD-201", "In Progress", null, "Reviewing meal break attestation."],
    ["EID-1042", "FY27:WD-205", "Completed", "2026-12-22", "Passed safety quiz 100%."],
    ["EID-1042", "FY27:POS-301", "Not Started", null, "Hands-on register session booked."],
    ["EID-1042", "FY27:POS-304", "Not Applicable", null, "Associates do not perform safe drops."],
    ["EID-1001", "FY27:EC-101", "Completed", "2026-12-18", "Completed ahead of holiday rush."],
    ["EID-1001", "FY27:WD-205", "Completed", "2026-12-20", ""],
    ["EID-1001", "FY27:POS-304", "In Progress", null, "Completing dual-control checklist."],
    ["EID-1018", "FY27:EC-101", "Completed", "2026-12-19", ""],
    ["EID-1018", "FY27:EC-104", "In Progress", null, "Evidence flagged for date mismatch."],
    ["EID-1018", "FY27:POS-301", "Completed", "2026-12-24", ""],
    ["EID-1055", "FY27:EC-101", "Completed", "2026-12-21", ""],
    ["EID-1055", "FY27:WD-201", "In Progress", null, ""],
    ["EID-1061", "FY27:WD-205", "Not Started", null, "Past due — reminder sent."],
    ["EID-1061", "FY27:EC-104", "Completed", "2026-12-26", ""],
    ["EID-1073", "FY27:EC-101", "Completed", "2026-12-17", ""],
    ["EID-1073", "FY27:POS-301", "Not Applicable", null, "Backroom fulfillment role."],
    ["EID-1084", "FY27:WD-205", "In Progress", null, "Low-resolution screenshot flagged by Python verifier."],
    ["EID-1084", "FY27:WD-201", "Not Started", null, ""],
    ["EID-1002", "FY27:EC-101", "Completed", "2026-12-14", ""],
    ["EID-1002", "FY27:EC-104", "Completed", "2026-12-15", ""],
    ["EID-1042", "FY26:EC-101", "Completed", "2026-06-14", "FY26 annual cycle."],
    ["EID-1001", "FY26:EC-101", "Completed", "2026-06-11", "FY26 annual cycle."],
    ["EID-1055", "FY26:WD-205", "Completed", "2026-07-02", "FY26 annual cycle."],
    ["EID-1073", "FY26:WD-205", "Completed", "2026-07-09", "FY26 annual cycle."]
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
    ["EID-1042:FY27:WD-205", "jordan-safety-fy27.pdf", "2026-12-22", "Verified", true, true, "Verified by Python checker: matched Workplace Safety & Incident Reporting and date (2026-12-22).", "Jordan Brooks", "Certificate of Completion - Workplace Safety & Incident Reporting - Completed 2026-12-22"],
    ["EID-1001:FY27:EC-101", "maya-ethics-fy27.pdf", "2026-12-18", "Verified", true, true, "Verified by Python checker: matched Code of Business Conduct & Ethics and date (2026-12-18).", "Maya Lin", "Certificate of Completion - Code of Business Conduct & Ethics - Completed 2026-12-18"],
    ["EID-1018:FY27:EC-104", "priya-privacy-mismatch.pdf", "2026-12-29", "Needs Review", true, false, "Date mismatch: document contains 2026-12-17, but user picked 2026-12-29.", "Priya Nair", "Certificate - Data Privacy & Information Security Awareness - Issued 2026-12-17"]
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
     ('system:python-verifier', 'AUTO_COMPLETED', 'assignment', $1, '{"status":"In Progress"}'::jsonb, '{"status":"Completed","completion_date":"2026-12-22"}'::jsonb, 'Verified jordan-safety-fy27.pdf: matched training name and completion date (2026-12-22).'),
     ('system:python-verifier', 'FLAGGED_REVIEW', 'assignment', $2, '{"status":"In Progress"}'::jsonb, '{"status":"In Progress","verification_status":"Needs Review"}'::jsonb, 'Date mismatch on priya-privacy-mismatch.pdf (2026-12-17 vs 2026-12-29); flagged for manual Admin review.')`,
    [String(asgIds["EID-1042:FY27:WD-205"]), String(asgIds["EID-1018:FY27:EC-104"])]
  );

  console.log("[SEED] Synthetic dataset ready.");
}
