export type Role = "admin" | "employee";

export interface AuthenticatedUser {
  id: number;
  eid: string;
  name: string;
  email: string;
  job_title: string;
  role: Role;
  team_id: number;
  active: boolean;
  team_name: string;
}

export interface VerificationResult {
  passed: boolean;
  training_match: boolean;
  training_score?: number;
  dates_found?: string[];
  date_match: boolean;
  reason: string;
  extracted_snippet: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}
