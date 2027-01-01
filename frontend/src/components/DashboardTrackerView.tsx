import React, { useEffect, useState } from "react";
import { api, extractFieldErrors } from "../api.ts";
import type { AssignmentRow, DashboardData, Employee, Team, Training, User } from "../types.ts";
import { FISCAL_YEARS, STATUSES, categoryClass, formatDate, isPastDue, statusClass } from "./helpers.ts";
import AssignmentModal from "./AssignmentModal.tsx";

interface TrackerFilters {
  fy: string;
  teamId: string;
  trainingId: string;
  status: string;
  q: string;
  sort: string;
  dir: "asc" | "desc";
  page: number;
}

function readInitialFilters(): TrackerFilters {
  const p = new URLSearchParams(window.location.search);
  return {
    fy: p.get("fy") || "FY27",
    teamId: p.get("teamId") || "all",
    trainingId: p.get("trainingId") || "all",
    status: p.get("status") || "all",
    q: p.get("q") || "",
    sort: p.get("sort") || "due_date",
    dir: p.get("dir") === "desc" ? "desc" : "asc",
    page: Math.max(1, parseInt(p.get("page") || "1", 10) || 1)
  };
}

export default function DashboardTrackerView({ user }: { user: User }): React.ReactElement {
  const [filters, setFilters] = useState<TrackerFilters>(readInitialFilters);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [tracker, setTracker] = useState<{ rows: AssignmentRow[]; total: number; page: number; totalPages: number }>({
    rows: [], total: 0, page: 1, totalPages: 1
  });
  const [teams, setTeams] = useState<Team[]>([]);
  const [trainings, setTrainings] = useState<Training[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [editing, setEditing] = useState<AssignmentRow | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignForm, setAssignForm] = useState({ employee_id: "", training_id: "", remarks: "" });
  const [assignErr, setAssignErr] = useState("");
  const [assignTouched, setAssignTouched] = useState<Record<string, boolean>>({});
  const [assignServerErrs, setAssignServerErrs] = useState<Record<string, string>>({});
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignMsg, setAssignMsg] = useState("");
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");

  const canAssign = user.role === "admin";

  useEffect(() => {
    if (!assignOpen) return;
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === "Escape") setAssignOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [assignOpen]);

  function updateFilters(patch: Partial<TrackerFilters>): void {
    setFilters((prev) => {
      const next = { ...prev, ...patch };
      const p = new URLSearchParams(window.location.search);
      (["fy", "teamId", "trainingId", "status", "q", "sort", "dir", "page"] as const).forEach((k) => {
        const val = next[k];
        if (val && val !== "all" && !(k === "page" && val === 1)) p.set(k, String(val));
        else p.delete(k);
      });
      const qs = p.toString();
      window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
      return next;
    });
  }

  async function loadAll(): Promise<void> {
    setLoading(true);
    setLoadErr("");
    try {
      const [dashRes, asgRes, teamsRes, trRes, empRes] = await Promise.all([
        api.getDashboard(filters.fy),
        api.getAssignments({ ...filters, pageSize: 10 }),
        api.getTeams(false),
        api.getTrainings({ fy: filters.fy, includeArchived: "false" }),
        api.getEmployees({})
      ]);
      setDashboard(dashRes);
      setTracker(asgRes);
      setTeams(teamsRes.teams || []);
      setTrainings(trRes.trainings || []);
      setEmployees((empRes.employees || []).filter((e) => e.active));
    } catch (err) {
      setLoadErr(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [user.eid, filters.fy, filters.teamId, filters.trainingId, filters.status, filters.q, filters.sort, filters.dir, filters.page]);

  function toggleSort(col: string): void {
    if (filters.sort === col) updateFilters({ dir: filters.dir === "asc" ? "desc" : "asc" });
    else updateFilters({ sort: col, dir: "asc" });
  }

  const assignClientErrs: Record<string, string> = {};
  if (!assignForm.employee_id) assignClientErrs.employee_id = "Please select an employee.";
  if (!assignForm.training_id) assignClientErrs.training_id = "Please select a training module.";
  const assignFieldErr = (key: string): string =>
    assignServerErrs[key] || (assignTouched[key] ? assignClientErrs[key] || "" : "");

  const isAssignValid = Object.keys(assignClientErrs).length === 0;

  async function handleAssignSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setAssignTouched({ employee_id: true, training_id: true });
    if (!isAssignValid || assignSaving) return;
    setAssignErr("");
    setAssignServerErrs({});
    setAssignMsg("");
    setAssignSaving(true);
    try {
      await api.createAssignment({
        employee_id: Number(assignForm.employee_id),
        training_id: Number(assignForm.training_id),
        remarks: assignForm.remarks.trim()
      });
      setAssignOpen(false);
      setAssignTouched({});
      setAssignForm({ employee_id: "", training_id: "", remarks: "" });
      setAssignMsg("Training assignment created and logged.");
      await loadAll();
    } catch (err) {
      setAssignServerErrs(extractFieldErrors(err));
      setAssignErr(err instanceof Error ? err.message : String(err));
    } finally {
      setAssignSaving(false);
    }
  }

  function renderSortIcon(col: string): React.ReactElement | null {
    if (filters.sort !== col) return null;
    return (
      <svg
        className={`sort-icon ${filters.dir === "desc" ? "desc" : ""}`}
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        aria-hidden="true"
      >
        <path d="M18 15l-6-6-6 6" />
      </svg>
    );
  }

  const ariaSort = (col: string): "ascending" | "descending" | "none" =>
    filters.sort === col ? (filters.dir === "asc" ? "ascending" : "descending") : "none";

  const hasActiveFilters = filters.teamId !== "all" || filters.trainingId !== "all" || filters.status !== "all" || filters.q !== "";

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Dashboard &amp; Training Tracker</h1>
          <div className="panel-sub">Track completion across teams and fiscal years · Shareable URL filters</div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" disabled={!canAssign} onClick={() => { setAssignErr(""); setAssignTouched({}); setAssignServerErrs({}); setAssignOpen(true); }}>
            + Assign Training
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => { void navigator.clipboard?.writeText(window.location.href).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
            {copied ? "Filter Link Copied" : "Copy Filter Link"}
          </button>
        </div>
      </div>

      {loadErr && <div className="alert alert-err" role="alert">Could not load tracker data: {loadErr}</div>}
      {assignMsg && <div className="alert alert-ok" role="status">{assignMsg}</div>}

      {dashboard ? (
        <section className="kpi-ledger" aria-label="Dashboard status summary">
          <div className="kpi-cell">
            <span className="kpi-label">Completion ({filters.fy === "all" ? "All FY" : filters.fy})</span>
            <span className={`kpi-val ${dashboard.completionPct >= 75 ? "ok" : "primary"}`}>{dashboard.completionPct}%</span>
            <div className="bar kpi-bar" aria-hidden="true"><span style={{ width: `${dashboard.completionPct}%` }} /></div>
            <span className="panel-sub">{dashboard.byStatus["Completed"]} of {dashboard.applicable} applicable</span>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">In Progress</span>
            <span className="kpi-val warn">{dashboard.byStatus["In Progress"]}</span>
            <span className="panel-sub">Active learners</span>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">Not Started</span>
            <span className="kpi-val">{dashboard.byStatus["Not Started"]}</span>
            <span className="panel-sub">Awaiting kickoff</span>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">Not Applicable</span>
            <span className="kpi-val">{dashboard.byStatus["Not Applicable"]}</span>
            <span className="panel-sub">Excluded from %</span>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">Verification Queue</span>
            <span className={`kpi-val ${dashboard.flaggedForReview > 0 ? "danger" : "ok"}`}>{dashboard.flaggedForReview}</span>
            <span className="panel-sub">Manual admin review</span>
          </div>
        </section>
      ) : (
        <section className="kpi-ledger" aria-busy="true" aria-label="Loading summary">
          {[1, 2, 3, 4, 5].map((n) => (
            <div className="kpi-cell" key={n} aria-hidden="true">
              <div className="skeleton-line short" />
              <div className="skeleton-line num" />
              <div className="skeleton-line med" />
            </div>
          ))}
        </section>
      )}

      <div className="grid-main">
        <div className="stack">
          <section className="panel">
            <div className="panel-head"><h2 className="panel-title">Fiscal Year Breakdown</h2></div>
            {!dashboard ? (
              <div className="panel-skeleton" aria-hidden="true">
                <div className="skeleton-line wide" />
                <div className="skeleton-line med" />
              </div>
            ) : (dashboard.byFiscalYear || []).length === 0 ? (
              <div className="empty-state compact">No fiscal year records yet.</div>
            ) : (dashboard.byFiscalYear || []).map((f) => (
              <button type="button" key={f.fiscal_year} className={`list-btn ${filters.fy === f.fiscal_year ? "active" : ""}`} onClick={() => updateFilters({ fy: f.fiscal_year, trainingId: "all", page: 1 })}>
                <div className="row-top"><span>{f.fiscal_year}</span><span className="num-val">{f.completionPct}%</span></div>
                <div className="row-sub"><span>{f.completed}/{f.applicable} completed</span><span>{f.total} records</span></div>
                <div className="bar"><span style={{ width: `${f.completionPct}%` }} /></div>
              </button>
            ))}
          </section>

          <section className="panel">
            <div className="panel-head"><h2 className="panel-title">Team Breakdown</h2><span className="panel-sub">Active teams</span></div>
            {!dashboard ? (
              <div className="panel-skeleton" aria-hidden="true">
                <div className="skeleton-line wide" />
                <div className="skeleton-line med" />
              </div>
            ) : (
              <>
                <button type="button" className={`list-btn ${filters.teamId === "all" ? "active" : ""}`} onClick={() => updateFilters({ teamId: "all", page: 1 })}>
                  <div className="row-top"><span>All Visible Teams</span><span className="num-val">{dashboard.completionPct}%</span></div>
                  <div className="row-sub"><span>{dashboard.byStatus["Completed"]}/{dashboard.applicable} completed</span><span>{dashboard.total} total</span></div>
                  <div className="bar"><span style={{ width: `${dashboard.completionPct}%` }} /></div>
                </button>
                {(dashboard.byTeam || []).map((t) => (
                  <button type="button" key={t.id} className={`list-btn ${String(filters.teamId) === String(t.id) ? "active" : ""}`} onClick={() => updateFilters({ teamId: String(t.id), page: 1 })}>
                    <div className="row-top"><span>{t.name}</span><span className="num-val">{t.completionPct}%</span></div>
                    <div className="row-sub"><span>{t.completed}/{t.applicable} completed</span><span>{t.total} total</span></div>
                    <div className="bar"><span style={{ width: `${t.completionPct}%` }} /></div>
                  </button>
                ))}
              </>
            )}
          </section>
        </div>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Training Tracker</h2>
            <span className="panel-sub">{loading && tracker.total === 0 ? "Loading..." : `${tracker.total} matching records`}</span>
          </div>

          <div className="filters">
            <input type="search" className="input filter-search" placeholder="Search employee, EID, training, remarks..." value={filters.q} onChange={(e) => updateFilters({ q: e.target.value, page: 1 })} aria-label="Search tracker" />
            <select className="select" value={filters.fy} onChange={(e) => updateFilters({ fy: e.target.value, trainingId: "all", page: 1 })} aria-label="Filter fiscal year">
              <option value="all">All FY</option>
              {FISCAL_YEARS.map((fy) => <option key={fy} value={fy}>{fy}</option>)}
            </select>
            <select className="select" value={filters.teamId} onChange={(e) => updateFilters({ teamId: e.target.value, page: 1 })} aria-label="Filter team">
              <option value="all">All Active Teams</option>
              {teams.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
            </select>
            <select className="select filter-training" value={filters.trainingId} onChange={(e) => updateFilters({ trainingId: e.target.value, page: 1 })} aria-label="Filter training">
              <option value="all">All Trainings</option>
              {trainings.map((t) => <option key={t.id} value={String(t.id)}>{t.code ? `${t.code}: ` : ""}{t.name}</option>)}
            </select>
            <select className="select" value={filters.status} onChange={(e) => updateFilters({ status: e.target.value, page: 1 })} aria-label="Filter status">
              <option value="all">All Statuses</option>
              {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>

          {loading && tracker.rows.length === 0 ? (
            <div className="panel-skeleton" aria-busy="true" aria-label="Loading records">
              {[1, 2, 3, 4].map((n) => <div className="skeleton-line wide" key={n} aria-hidden="true" />)}
            </div>
          ) : tracker.rows.length === 0 ? (
            <div className="empty-state">
              <div className="empty-title">No records match the active filters</div>
              <div className="panel-sub">Try adjusting the search query, fiscal year, team, or status filter.</div>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => updateFilters({ teamId: "all", trainingId: "all", status: "all", q: "", page: 1 })}
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th className="col-employee" aria-sort={ariaSort("employee")}><button type="button" className="sort-btn" onClick={() => toggleSort("employee")}>Employee{renderSortIcon("employee")}</button></th>
                    <th aria-sort={ariaSort("training")}><button type="button" className="sort-btn" onClick={() => toggleSort("training")}>Training{renderSortIcon("training")}</button></th>
                    <th aria-sort={ariaSort("due_date")}><button type="button" className="sort-btn" onClick={() => toggleSort("due_date")}>Due Date{renderSortIcon("due_date")}</button></th>
                    <th aria-sort={ariaSort("status")}><button type="button" className="sort-btn" onClick={() => toggleSort("status")}>Status{renderSortIcon("status")}</button></th>
                    <th aria-sort={ariaSort("completion_date")}><button type="button" className="sort-btn" onClick={() => toggleSort("completion_date")}>Completed{renderSortIcon("completion_date")}</button></th>
                    <th>Auto-Check</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {tracker.rows.map((a) => (
                    <tr key={a.id}>
                      <td className="col-employee">
                        <strong>{a.employee_name}</strong>
                        <span className="meta-line">{a.eid} · {a.team_name}</span>
                      </td>
                      <td>
                        <span className={`cat-tag ${categoryClass(a.category)}`}>{a.category}</span>
                        <div style={{ fontWeight: 600, marginTop: 3 }}>{a.training_name}</div>
                        {a.remarks && <span className="meta-line">{a.remarks}</span>}
                      </td>
                      <td className={isPastDue(a.due_date, a.status) ? "due-late" : ""} style={{ whiteSpace: "nowrap" }}>
                        {formatDate(a.due_date)}
                      </td>
                      <td><span className={`badge ${statusClass(a.status)}`}>{a.status}</span></td>
                      <td style={{ whiteSpace: "nowrap" }}>{formatDate(a.completion_date)}</td>
                      <td>
                        {a.evidence_id ? (
                          <div className="verify-cell">
                            <span className={`badge ${a.verification_status === "Verified" ? "b-Completed" : "b-Flagged"}`} title={a.verification_reason || ""}>
                              {a.verification_status}
                            </span>
                            {a.signed_view_url && (
                              <a className="ext-link ext-link-sm" href={a.signed_view_url} target="_blank" rel="noopener noreferrer">View proof</a>
                            )}
                          </div>
                        ) : <span className="meta-line">None</span>}
                      </td>
                      <td>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(a)}>
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="pager">
            <span>Page {tracker.page} of {tracker.totalPages} ({tracker.total} records)</span>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="btn btn-secondary btn-sm" disabled={tracker.page <= 1} onClick={() => updateFilters({ page: tracker.page - 1 })}>Previous</button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={tracker.page >= tracker.totalPages} onClick={() => updateFilters({ page: tracker.page + 1 })}>Next</button>
            </div>
          </div>
        </section>
      </div>

      {editing && (
        <AssignmentModal assignment={editing} user={user} onClose={() => setEditing(null)} onSaved={() => void loadAll()} />
      )}

      {assignOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="assignModalTitle" onClick={(e) => e.target === e.currentTarget && setAssignOpen(false)}>
          <div className="modal">
            <div className="modal-head">
              <h2 id="assignModalTitle">Assign Training</h2>
              <button type="button" className="icon-btn" onClick={() => setAssignOpen(false)} aria-label="Close modal">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            {assignErr && <div className="alert alert-err" role="alert">{assignErr}</div>}
            <form noValidate onSubmit={(e) => void handleAssignSubmit(e)}>
              <div className="field">
                <label className="lbl" htmlFor="asgEmp">Employee *</label>
                <select
                  id="asgEmp"
                  className={`select input-full ${assignFieldErr("employee_id") ? "is-invalid" : ""}`}
                  value={assignForm.employee_id}
                  onChange={(e) => {
                    setAssignForm((f) => ({ ...f, employee_id: e.target.value }));
                    if (assignServerErrs.employee_id) setAssignServerErrs((p) => ({ ...p, employee_id: "" }));
                  }}
                  onBlur={() => setAssignTouched((p) => ({ ...p, employee_id: true }))}
                  aria-invalid={Boolean(assignFieldErr("employee_id"))}
                  required
                >
                  <option value="">Select employee...</option>
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.eid} · {e.team_name})</option>)}
                </select>
                {assignFieldErr("employee_id") && <div className="field-err" role="alert">{assignFieldErr("employee_id")}</div>}
              </div>
              <div className="field">
                <label className="lbl" htmlFor="asgTr">Training Module *</label>
                <select
                  id="asgTr"
                  className={`select input-full ${assignFieldErr("training_id") ? "is-invalid" : ""}`}
                  value={assignForm.training_id}
                  onChange={(e) => {
                    setAssignForm((f) => ({ ...f, training_id: e.target.value }));
                    if (assignServerErrs.training_id) setAssignServerErrs((p) => ({ ...p, training_id: "" }));
                  }}
                  onBlur={() => setAssignTouched((p) => ({ ...p, training_id: true }))}
                  aria-invalid={Boolean(assignFieldErr("training_id"))}
                  required
                >
                  <option value="">Select training...</option>
                  {trainings.map((t) => <option key={t.id} value={t.id}>[{t.fiscal_year} · {t.category}] {t.name}</option>)}
                </select>
                {assignFieldErr("training_id") && <div className="field-err" role="alert">{assignFieldErr("training_id")}</div>}
              </div>
              <div className="field">
                <label className="lbl" htmlFor="asgRem">Remarks</label>
                <input id="asgRem" className="input input-full" value={assignForm.remarks} onChange={(e) => setAssignForm((f) => ({ ...f, remarks: e.target.value }))} placeholder="Optional note..." />
              </div>
              <div className="modal-foot">
                <button type="button" className="btn btn-secondary" onClick={() => setAssignOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={assignSaving || !isAssignValid}>
                  {assignSaving ? "Assigning..." : "Assign"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
