import path from "node:path";
import type { Response } from "express";

export const TRAINING_CATEGORIES = [
  "Ethics and Compliance",
  "Gen AI Level1",
  "Gen AI Level2",
  "Gen AI",
  "Information Security",
  "Core Capability",
  "Workday",
  "BANKING Focused"
] as const;

export const PRIORITIES = ["Low", "Medium", "High"] as const;
export const FISCAL_YEARS = ["FY26", "FY27", "FY28"] as const;
export const ROLES = ["admin", "employee"] as const;
export const ASSIGNMENT_STATUSES = [
  "Not Started",
  "In Progress",
  "Completed",
  "Not Applicable"
] as const;

export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_EVIDENCE_MIME = new Set(["image/png", "image/jpeg", "application/pdf"]);
export const ALLOWED_EVIDENCE_EXT = new Set([".png", ".jpg", ".jpeg", ".pdf"]);

export interface FieldError {
  field: string;
  message: string;
}

export function sendValidationError(
  res: Response,
  status: 400 | 404 | 409,
  errors: FieldError[] | FieldError
): void {
  const list = Array.isArray(errors) ? errors : [errors];
  const primary = list[0] ?? { field: "general", message: "Validation failed." };
  res.status(status).json({
    error: primary.message,
    field: primary.field,
    errors: list
  });
}

export function trimStr(val: unknown): string {
  return typeof val === "string" ? val.trim() : val === undefined || val === null ? "" : String(val).trim();
}

export function parsePositiveInt(val: unknown): number | null {
  if (typeof val === "number") {
    return Number.isInteger(val) && val > 0 ? val : null;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return null;
}

export function isValidIsoDate(val: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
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

export function isValidHttpUrl(val: string): boolean {
  try {
    const u = new URL(val);
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.hostname);
  } catch {
    return false;
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(val: string): boolean {
  return EMAIL_RE.test(val) && val.length <= 254;
}

export function detectFileSignature(buf: Buffer): "png" | "jpeg" | "pdf" | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpeg";
  }
  if (
    buf.length >= 5 &&
    buf[0] === 0x25 &&
    buf[1] === 0x50 &&
    buf[2] === 0x44 &&
    buf[3] === 0x46 &&
    buf[4] === 0x2d
  ) {
    return "pdf";
  }
  return null;
}

export function validateEvidenceFile(file: Express.Multer.File | undefined): FieldError | null {
  if (!file) {
    return { field: "file", message: "Please attach a PNG, JPG, or PDF file (up to 5 MB)." };
  }
  if (file.size <= 0) {
    return { field: "file", message: "Uploaded file is empty. Attach a valid PNG, JPG, or PDF file." };
  }
  if (file.size > MAX_EVIDENCE_BYTES) {
    return { field: "file", message: "File exceeds the 5 MB upload limit." };
  }

  const ext = path.extname(file.originalname || "").toLowerCase();
  const mime = (file.mimetype || "").toLowerCase();
  if (!ALLOWED_EVIDENCE_EXT.has(ext) || !ALLOWED_EVIDENCE_MIME.has(mime)) {
    return { field: "file", message: "Unsupported file type. Only PNG, JPG, or PDF files are allowed." };
  }

  const sig = detectFileSignature(file.buffer);
  if (!sig) {
    return {
      field: "file",
      message: "File content does not match a valid PNG, JPG, or PDF header."
    };
  }

  const expectedByExt: Record<string, "png" | "jpeg" | "pdf"> = {
    ".png": "png",
    ".jpg": "jpeg",
    ".jpeg": "jpeg",
    ".pdf": "pdf"
  };
  const expectedByMime: Record<string, "png" | "jpeg" | "pdf"> = {
    "image/png": "png",
    "image/jpeg": "jpeg",
    "application/pdf": "pdf"
  };

  if (expectedByExt[ext] !== sig || expectedByMime[mime] !== sig) {
    return {
      field: "file",
      message: "File header does not match its extension or MIME type. Upload a genuine PNG, JPG, or PDF."
    };
  }

  return null;
}

export function parseResourceActive(
  body: Record<string, unknown>,
  fallback?: boolean
): { value?: boolean; error?: FieldError } {
  const hasStatus = body.status !== undefined && body.status !== null;
  const hasActive = body.active !== undefined && body.active !== null;

  if (hasStatus) {
    const s = trimStr(body.status);
    if (s === "Active") return { value: true };
    if (s === "Inactive") return { value: false };
    return {
      error: { field: "status", message: "ResourceStatus must be 'Active' or 'Inactive'." }
    };
  }

  if (hasActive) {
    if (typeof body.active === "boolean") return { value: body.active };
    return {
      error: { field: "status", message: "ResourceStatus must be 'Active' or 'Inactive'." }
    };
  }

  if (fallback !== undefined) return { value: fallback };
  return {
    error: { field: "status", message: "ResourceStatus is required ('Active' or 'Inactive')." }
  };
}
