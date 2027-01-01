export type Role = "admin" | "employee";

export type AssignmentStatus = "Not Started" | "In Progress" | "Completed" | "Not Applicable";

export type VerificationStatus = "Pending" | "Verified" | "Needs Review" | "Rejected";

export interface User {
  id: number;
  eid: string;
  name: string;
  email: string;
  job_title: string;
  role: Role;
  team_id: number;
  team_name: string;
  active?: boolean;
}

export interface Team {
  id: number;
  name: string;
  manager_lead: string;
  description: string;
  archived: boolean;
  active_count?: number;
}

export interface Employee {
  id: number;
  eid: string;
  name: string;
  email: string;
  job_title: string;
  role: Role;
  team_id: number;
  team_name: string;
  active: boolean;
}

export interface Training {
  id: number;
  fiscal_year: string;
  name: string;
  code: string;
  category: string;
  priority: "Low" | "Medium" | "High";
  mandatory: boolean;
  due_date: string;
  training_link: string;
  description: string;
  archived: boolean;
}

export interface AssignmentRow {
  id: number;
  employee_id: number;
  training_id: number;
  status: AssignmentStatus;
  completion_date: string | null;
  remarks: string;
  updated_at: string;
  eid: string;
  employee_name: string;
  employee_email: string;
  job_title: string;
  team_id: number;
  team_name: string;
  fiscal_year: string;
  training_name: string;
  training_code: string;
  category: string;
  priority: string;
  mandatory: boolean;
  due_date: string;
  training_link: string;
  evidence_id: number | null;
  evidence_name: string | null;
  verification_status: VerificationStatus | null;
  verification_reason: string | null;
  signed_view_url: string | null;
}

export interface DashboardData {
  fiscalYear: string;
  total: number;
  applicable: number;
  completionPct: number;
  byStatus: Record<AssignmentStatus, number>;
  flaggedForReview: number;
  byTeam: Array<{
    id: number;
    name: string;
    manager_lead: string;
    total: number;
    completed: number;
    applicable: number;
    completionPct: number;
  }>;
  byFiscalYear: Array<{
    fiscal_year: string;
    total: number;
    completed: number;
    applicable: number;
    completionPct: number;
  }>;
}

export interface EvidenceItem {
  id: number;
  assignment_id: number;
  original_name: string;
  submitted_completion_date: string;
  verification_status: VerificationStatus;
  verification_reason: string;
  uploaded_by: string;
  uploaded_at: string;
  employee_name: string;
  eid: string;
  team_name: string;
  training_id: number;
  training_name: string;
  fiscal_year: string;
  category: string;
  signed_view_url: string;
  expires_at: string;
}

export interface AuditLogEntry {
  id: number;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  summary: string;
  created_at: string;
}
