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
export const FISCAL_YEARS = ["FY27", "FY26"];

export function roleLabel(role: Role): string {
  return role === "admin" ? "Admin" : "Employee";
}

export function statusClass(status: string): string {
  if (status === "Completed") return "b-Completed";
  if (status === "In Progress") return "b-InProgress";
  if (status === "Not Applicable") return "b-NotApplicable";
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
