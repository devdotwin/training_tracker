import type {
  AssignmentRow,
  AssignmentStatus,
  AuditLogEntry,
  DashboardData,
  Employee,
  EvidenceItem,
  Team,
  Training,
  User,
  VerificationStatus
} from "./types.ts";

let currentDevEid = localStorage.getItem("tl_dev_eid") || "EID-1002";

export function getDevEid(): string {
  return currentDevEid;
}

export function setDevEid(eid: string): void {
  currentDevEid = eid;
  localStorage.setItem("tl_dev_eid", eid);
}

export interface FieldError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  status: number;
  field?: string;
  errors: FieldError[];

  constructor(message: string, status: number, field?: string, errors: FieldError[] = []) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.field = field;
    this.errors = errors;
  }
}

export function extractFieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError)) return {};
  const map: Record<string, string> = {};
  if (err.errors && err.errors.length) {
    for (const item of err.errors) {
      if (item.field && item.field !== "general" && !map[item.field]) {
        map[item.field] = item.message;
      }
    }
  } else if (err.field && err.field !== "general") {
    map[err.field] = err.message;
  }
  return map;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...((options.headers as Record<string, string>) || {}),
    "X-Dev-User-Eid": currentDevEid
  };
  if (!(options.body instanceof FormData) && options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(path, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    field?: string;
    errors?: FieldError[];
  };
  if (!res.ok) {
    throw new ApiError(
      data.error || `Request failed (${res.status})`,
      res.status,
      data.field,
      Array.isArray(data.errors) ? data.errors : []
    );
  }
  return data;
}

export const api = {
  getMe: () => request<{ user: User }>("/api/me"),
  getDevUsers: () => request<{ users: User[] }>("/api/dev-users"),
  getDashboard: (fy = "FY27") => request<DashboardData>(`/api/dashboard?fy=${encodeURIComponent(fy)}`),
  getAssignments: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    }
    return request<{ rows: AssignmentRow[]; total: number; page: number; pageSize: number; totalPages: number }>(
      `/api/assignments?${qs.toString()}`
    );
  },
  createAssignment: (body: { employee_id: number; training_id: number; remarks?: string }) =>
    request<{ assignment: unknown }>("/api/assignments", { method: "POST", body: JSON.stringify(body) }),
  updateAssignment: (id: number, body: { status?: string; completion_date?: string | null; remarks?: string }) =>
    request<{ assignment: unknown }>(`/api/assignments/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  uploadEvidence: (id: number, file: File, completionDate: string) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("completion_date", completionDate);
    return request<{
      evidence: {
        id: number;
        original_name: string;
        verification_status: VerificationStatus;
        verification_reason: string;
        signed_view_url: string;
      };
      verification: { passed: boolean; reason: string };
      autoCompleted: boolean;
    }>(`/api/assignments/${id}/evidence`, { method: "POST", body: fd });
  },
  getEvidence: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params);
    return request<{ items: EvidenceItem[] }>(`/api/evidence?${qs.toString()}`);
  },
  reviewEvidence: (id: number, body: { decision: "approve" | "reject"; notes?: string }) =>
    request<{
      evidence: EvidenceItem;
      assignment: { id: number; status: AssignmentStatus; completion_date: string | null; remarks: string };
    }>(`/api/evidence/${id}/review`, { method: "PATCH", body: JSON.stringify(body) }),
  getTeams: (includeArchived = false) => request<{ teams: Team[] }>(`/api/teams?includeArchived=${includeArchived}`),
  createTeam: (body: Partial<Team>) => request<{ team: Team }>("/api/teams", { method: "POST", body: JSON.stringify(body) }),
  updateTeam: (id: number, body: Partial<Team>) =>
    request<{ team: Team }>(`/api/teams/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  getEmployees: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params);
    return request<{ employees: Employee[] }>(`/api/employees?${qs.toString()}`);
  },
  createEmployee: (body: Partial<Employee>) =>
    request<{ employee: Employee }>("/api/employees", { method: "POST", body: JSON.stringify(body) }),
  updateEmployee: (id: number, body: Partial<Employee>) =>
    request<{ employee: Employee }>(`/api/employees/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  getTrainings: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params);
    return request<{ trainings: Training[] }>(`/api/trainings?${qs.toString()}`);
  },
  createTraining: (body: Partial<Training>) =>
    request<{ training: Training }>("/api/trainings", { method: "POST", body: JSON.stringify(body) }),
  updateTraining: (id: number, body: Partial<Training>) =>
    request<{ training: Training }>(`/api/trainings/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  getAudit: (limit = 80) => request<{ logs: AuditLogEntry[] }>(`/api/audit?limit=${limit}`)
};
