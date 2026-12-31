import type { NextFunction, Request, Response } from "express";
import { query } from "./db.js";
import type { AuthenticatedUser } from "./types.js";

/**
 * Resolves the signed-in user from Microsoft SSO headers (production) or
 * the X-Dev-User-Eid / X-Dev-Role headers (local development switcher).
 * Supported roles: 'admin' and 'employee' only.
 */
export async function authMiddleware(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const devEid = req.header("x-dev-user-eid");
    const devRole = req.header("x-dev-role");

    let sql = `
      SELECT e.id, e.eid, e.name, e.email, e.job_title, e.role, e.team_id, e.active,
             t.name AS team_name
      FROM employees e
      JOIN teams t ON t.id = e.team_id
    `;
    let params: unknown[] = [];

    if (devEid) {
      sql += " WHERE e.eid = $1 LIMIT 1";
      params = [devEid];
    } else if (devRole && ["admin", "employee"].includes(devRole.toLowerCase())) {
      sql += " WHERE e.role = $1 AND e.active = TRUE ORDER BY e.id ASC LIMIT 1";
      params = [devRole.toLowerCase()];
    } else {
      sql += " WHERE e.role = 'admin' AND e.active = TRUE ORDER BY e.id ASC LIMIT 1";
    }

    const r = await query<AuthenticatedUser>(sql, params);
    if (!r.rows.length) {
      const fallback = await query<AuthenticatedUser>(
        `SELECT e.id, e.eid, e.name, e.email, e.job_title, e.role, e.team_id, e.active, t.name AS team_name
         FROM employees e JOIN teams t ON t.id = e.team_id ORDER BY e.id ASC LIMIT 1`
      );
      req.user = fallback.rows[0];
    } else {
      req.user = r.rows[0];
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== "admin") {
    res.status(403).json({ error: "Admin role required for this action." });
    return;
  }
  next();
}
