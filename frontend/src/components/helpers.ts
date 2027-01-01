import type { AssignmentStatus, Role } from "../types.ts";

export const STATUSES: AssignmentStatus[] = ["Not Started", "In Progress", "Completed", "Not Applicable"];
export const CATEGORIES = [
  "Ethics and Compliance",
  "Gen AI Level1",
  "Gen AI Level2",
  "Gen AI",
  "Information Security",
  "Core Capability",
  "Workday",
  "BANKING Focused"
] as const;
export const ROLES: Role[] = ["admin", "employee"];
export const PRIORITIES = ["High", "Medium", "Low"] as const;
export const FISCAL_YEARS = ["FY27", "FY26", "FY28"] as const;
export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EVIDENCE_MIME = new Set(["image/png", "image/jpeg", "application/pdf"]);
const ALLOWED_EVIDENCE_EXT = new Set([".png", ".jpg", ".jpeg", ".pdf"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.hostname);
  } catch {
    return false;
  }
}

export function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  return EMAIL_RE.test(trimmed) && trimmed.length <= 254;
}

export function isValidIsoDate(value: string): boolean {
  const trimmed = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function validateEvidenceFileClient(file: File | null): string {
  if (!file) return "";
  if (file.size <= 0) return "Selected file is empty. Choose a valid PNG, JPG, or PDF.";
  if (file.size > MAX_EVIDENCE_BYTES) return "File exceeds the 5 MB upload limit.";
  const nameLower = file.name.toLowerCase();
  const dotIdx = nameLower.lastIndexOf(".");
  const ext = dotIdx >= 0 ? nameLower.slice(dotIdx) : "";
  const mime = (file.type || "").toLowerCase();
  if (!ALLOWED_EVIDENCE_EXT.has(ext) || (mime && !ALLOWED_EVIDENCE_MIME.has(mime))) {
    return "Unsupported file type. Only PNG, JPG, or PDF files are allowed.";
  }
  return "";
}

export function roleLabel(role: Role): string {
  return role === "admin" ? "Admin" : "Employee";
}

export function statusClass(status: string): string {
  if (status === "Completed") return "b-Completed";
  if (status === "In Progress") return "b-InProgress";
  if (status === "Not Applicable") return "b-NotApplicable";
  return "b-NotStarted";
}

export function verificationClass(status: string | null | undefined): string {
  if (status === "Verified") return "b-Completed";
  if (status === "Needs Review") return "b-Flagged";
  if (status === "Rejected") return "b-Rejected";
  return "b-NotStarted";
}

export function categoryClass(category: string): string {
  if (category === "Workday") return "cat-Workday";
  if (category === "Ethics and Compliance") return "cat-Ethics";
  if (category.startsWith("Gen AI")) return "cat-GenAI";
  if (category === "Information Security") return "cat-InfoSec";
  if (category === "BANKING Focused") return "cat-Banking";
  return "cat-Core";
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parts = String(iso).slice(0, 10).split("-");
  if (parts.length !== 3) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(parts[1]) - 1]} ${Number(parts[2])}, ${parts[0]}`;
}

export function isPastDue(dueDate: string | null | undefined, status: string): boolean {
  if (!dueDate || status === "Completed" || status === "Not Applicable") return false;
  return String(dueDate).slice(0, 10) < new Date().toISOString().slice(0, 10);
}
