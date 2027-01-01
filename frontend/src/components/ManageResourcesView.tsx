import React, { useEffect, useMemo, useState } from "react";
import { api, extractFieldErrors } from "../api.ts";
import type { Employee, Role, Team, User } from "../types.ts";
import { ROLES, isValidEmail, roleLabel } from "./helpers.ts";

type SortCol = "name" | "eid" | "email" | "team" | "role" | "active";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function ManageResourcesView({ user }: { user: User }): React.ReactElement {
  const [rows, setRows] = useState<Employee[]>([]);
  const [originalRows, setOriginalRows] = useState<Employee[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [q, setQ] = useState("");
  const [teamId, setTeamId] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [sortCol, setSortCol] = useState<SortCol>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [dirtyIds, setDirtyIds] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [newErr, setNewErr] = useState("");
  const [newTouched, setNewTouched] = useState<Record<string, boolean>>({});
  const [newServerErrors, setNewServerErrors] = useState<Record<string, string>>({});
  const [teamQuery, setTeamQuery] = useState("");
  const [teamMenuOpen, setTeamMenuOpen] = useState(false);
  const [newForm, setNewForm] = useState<{ name: string; eid: string; team_id: string; status: "" | "Active" | "Inactive" }>({
    name: "", eid: "", team_id: "", status: "Active"
  });

  const canEdit = user.role === "admin";

  useEffect(() => {
    if (!newOpen) return;
    // Refresh active teams list whenever modal opens so newly created teams appear and archived stay hidden
    void api.getTeams(false).then((res) => setTeams(res.teams || [])).catch(() => {});
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === "Escape") {
        setTeamMenuOpen(false);
        setNewOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [newOpen]);

  async function load(): Promise<void> {
    setLoading(true);
    setLoadErr("");
    try {
      const [eRes, tRes] = await Promise.all([api.getEmployees({ q, teamId }), api.getTeams(false)]);
      setRows(eRes.employees || []);
      setOriginalRows(eRes.employees || []);
      setTeams(tRes.teams || []);
      setDirtyIds(new Set());
    } catch (err) {
      setLoadErr(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [user.eid, q, teamId]);

  function editRow(id: number, patch: Partial<Employee>): void {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setDirtyIds((prev) => new Set(prev).add(id));
  }

  function toggleSort(col: SortCol): void {
    if (sortCol === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortCol(col);
      setSortDir("asc");
    }
  }

  function renderSortIcon(col: SortCol): React.ReactElement {
    if (sortCol !== col) {
      return (
        <svg className="sort-icon idle" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M8 9l4-4 4 4M16 15l-4 4-4-4" />
        </svg>
      );
    }
    return (
      <svg
        className={`sort-icon ${sortDir === "desc" ? "desc" : ""}`}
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

  const ariaSort = (col: SortCol): "ascending" | "descending" | "none" =>
    sortCol === col ? (sortDir === "asc" ? "ascending" : "descending") : "none";

  const teamNameById = useMemo(() => {
    const m = new Map<number, string>();
    teams.forEach((t) => m.set(t.id, t.name));
    return m;
  }, [teams]);

  const visibleRows = useMemo(() => {
    const filtered = rows.filter((r) => {
      if (statusFilter === "active" && !r.active) return false;
      if (statusFilter === "inactive" && r.active) return false;
      return true;
    });
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortCol === "active") return (Number(b.active) - Number(a.active)) * dir;
      const valA = sortCol === "team" ? (teamNameById.get(a.team_id) || a.team_name || "") : String(a[sortCol] || "");
      const valB = sortCol === "team" ? (teamNameById.get(b.team_id) || b.team_name || "") : String(b[sortCol] || "");
      return valA.localeCompare(valB, undefined, { numeric: true, sensitivity: "base" }) * dir;
    });
  }, [rows, statusFilter, sortCol, sortDir, teamNameById]);

  const activeCount = rows.filter((r) => r.active).length;
  const inactiveCount = rows.length - activeCount;
  const adminCount = rows.filter((r) => r.role === "admin").length;
  const hasFilters = q.trim() !== "" || teamId !== "all" || statusFilter !== "all";

  const newClientErrors: Record<string, string> = {};
  const trimmedNewName = newForm.name.trim();
  const trimmedNewEid = newForm.eid.trim();
  const trimmedTeamQuery = teamQuery.trim();
  if (!trimmedNewName) {
    newClientErrors.name = "FullName is required.";
  }
  if (!trimmedNewEid) {
    newClientErrors.eid = "Resource EID is required.";
  } else if (rows.some((r) => r.eid.trim().toLowerCase() === trimmedNewEid.toLowerCase())) {
    newClientErrors.eid = "A resource with that Resource EID already exists.";
  }
  if (trimmedTeamQuery && !newForm.team_id) {
    newClientErrors.team_id = "Select an active team from the list or leave Team blank.";
  }
  if (newForm.status !== "Active" && newForm.status !== "Inactive") {
    newClientErrors.status = "ResourceStatus must be Active or Inactive.";
  }

  const newFieldErr = (key: string): string =>
    newServerErrors[key] || (newTouched[key] ? newClientErrors[key] || "" : "");

  const isNewValid = Object.keys(newClientErrors).length === 0;

  const filteredModalTeams = useMemo(() => {
    const qLower = teamQuery.trim().toLowerCase();
    if (!qLower) return teams;
    return teams.filter((t) => t.name.toLowerCase().includes(qLower));
  }, [teams, teamQuery]);

  function openNewModal(): void {
    setNewErr("");
    setNewTouched({});
    setNewServerErrors({});
    setTeamQuery("");
    setTeamMenuOpen(false);
    setNewForm({ name: "", eid: "", team_id: "", status: "Active" });
    setNewOpen(true);
  }

  function closeNewModal(): void {
    setTeamMenuOpen(false);
    setNewOpen(false);
  }

  const rowErrorsById = useMemo(() => {
    const map = new Map<number, Record<string, string>>();
    for (const r of rows) {
      if (!dirtyIds.has(r.id)) continue;
      const errs: Record<string, string> = {};
      const nameTrim = r.name.trim();
      const eidTrim = r.eid.trim();
      const emailTrim = r.email.trim().toLowerCase();
      if (!nameTrim) errs.name = "FullName is required.";
      if (!eidTrim) {
        errs.eid = "Resource EID is required.";
      } else if (rows.some((o) => o.id !== r.id && o.eid.trim().toLowerCase() === eidTrim.toLowerCase())) {
        errs.eid = "Duplicate Resource EID (case-insensitive).";
      }
      if (!emailTrim || !isValidEmail(emailTrim)) {
        errs.email = "Enter a valid email address.";
      } else if (rows.some((o) => o.id !== r.id && o.email.trim().toLowerCase() === emailTrim)) {
        errs.email = "Duplicate email address.";
      }
      if (!ROLES.includes(r.role)) {
        errs.role = "Role must be Admin or Employee.";
      }
      if (Object.keys(errs).length > 0) map.set(r.id, errs);
    }
    return map;
  }, [rows, dirtyIds]);

  const dirtyRowsValid = rowErrorsById.size === 0;

  async function handleSaveChanges(): Promise<void> {
    if (saving || !dirtyRowsValid) return;
    setMsg(null);
    const toSave = rows.filter((r) => dirtyIds.has(r.id));
    if (!toSave.length) {
      setMsg({ type: "ok", text: "No pending edits to save." });
      return;
    }
    setSaving(true);
    try {
      for (const r of toSave) {
        await api.updateEmployee(r.id, {
          role: r.role,
          name: r.name.trim(),
          eid: r.eid.trim(),
          email: r.email.trim().toLowerCase(),
          team_id: r.team_id,
          active: r.active
        });
      }
      setMsg({ type: "ok", text: `Saved ${toSave.length} employee record(s).` });
      await load();
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  function handleReset(): void {
    setRows(originalRows);
    setDirtyIds(new Set());
    setMsg(null);
  }

  async function handleCreate(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setNewTouched({ name: true, eid: true, team_id: true, status: true });
    if (!isNewValid || saving) return;
    setNewErr("");
    setNewServerErrors({});
    setMsg(null);
    setSaving(true);
    try {
      await api.createEmployee({
        name: newForm.name.trim(),
        eid: newForm.eid.trim(),
        team_id: newForm.team_id ? Number(newForm.team_id) : undefined,
        active: newForm.status === "Active"
      });
      setNewOpen(false);
      setTeamMenuOpen(false);
      setTeamQuery("");
      setNewForm({ name: "", eid: "", team_id: "", status: "Active" });
      setMsg({ type: "ok", text: "Resource added and logged." });
      await load();
    } catch (err) {
      setNewServerErrors(extractFieldErrors(err));
      setNewErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Manage Resources (Employees)</h1>
          <div className="panel-sub">Click any cell to edit inline · Unique Resource EID and corporate email enforced</div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" disabled={!canEdit} onClick={openNewModal}>+ New</button>
          <button type="button" className="btn btn-primary" disabled={!canEdit || saving || dirtyIds.size === 0 || !dirtyRowsValid} onClick={() => void handleSaveChanges()}>
            {saving ? "Saving..." : `Save Changes${dirtyIds.size > 0 ? ` (${dirtyIds.size})` : ""}`}
          </button>
          <button type="button" className="btn btn-secondary" disabled={dirtyIds.size === 0} onClick={handleReset}>Reset</button>
        </div>
      </div>

      {loadErr && <div className="alert alert-err" role="alert">Could not load resources: {loadErr}</div>}
      {msg && (
        <div className={`alert ${msg.type === "ok" ? "alert-ok" : "alert-err"}`} role={msg.type === "err" ? "alert" : "status"}>
          {msg.text}
        </div>
      )}

      <section className="kpi-ledger kpi-4" aria-label="Employee directory summary">
        <div className="kpi-cell">
          <span className="kpi-label">Total Resources</span>
          <span className="kpi-val primary">{rows.length}</span>
          <span className="panel-sub">In current directory view</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Active</span>
          <span className="kpi-val ok">{activeCount}</span>
          <span className="panel-sub">Eligible for assignments</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Administrators</span>
          <span className="kpi-val">{adminCount}</span>
          <span className="panel-sub">Full compliance access</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Inactive</span>
          <span className="kpi-val">{inactiveCount}</span>
          <span className="panel-sub">Retained for audit records</span>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h2 className="panel-title">Employee Directory</h2>
            {dirtyIds.size > 0 && (
              <span className="unsaved-pill">{dirtyIds.size} unsaved {dirtyIds.size === 1 ? "row" : "rows"}</span>
            )}
          </div>
          <span className="panel-sub">Showing {visibleRows.length} of {rows.length}</span>
        </div>

        <div className="filters">
          <input type="search" className="input filter-search" placeholder="Search by Resource Name, EID, or Email..." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search resources" />
          <select className="select" value={teamId} onChange={(e) => setTeamId(e.target.value)} aria-label="Filter by team">
            <option value="all">All Active Teams</option>
            {teams.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
          </select>
          <div className="seg-control" role="group" aria-label="Filter employment status">
            <button type="button" className={statusFilter === "all" ? "active" : ""} onClick={() => setStatusFilter("all")}>All</button>
            <button type="button" className={statusFilter === "active" ? "active" : ""} onClick={() => setStatusFilter("active")}>Active</button>
            <button type="button" className={statusFilter === "inactive" ? "active" : ""} onClick={() => setStatusFilter("inactive")}>Inactive</button>
          </div>
        </div>

        {loading && rows.length === 0 ? (
          <div className="panel-skeleton" aria-busy="true" aria-label="Loading resources">
            {[1, 2, 3, 4].map((n) => <div className="skeleton-line wide" key={n} aria-hidden="true" />)}
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">No employees match your filters</div>
            <div className="panel-sub">Try clearing the search query, team selector, or status filter.</div>
            {hasFilters && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => { setQ(""); setTeamId("all"); setStatusFilter("all"); }}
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
                  <th aria-sort={ariaSort("name")}>
                    <button type="button" className="sort-btn" onClick={() => toggleSort("name")}>Resource Name{renderSortIcon("name")}</button>
                  </th>
                  <th aria-sort={ariaSort("eid")}>
                    <button type="button" className="sort-btn" onClick={() => toggleSort("eid")}>Resource EID{renderSortIcon("eid")}</button>
                  </th>
                  <th aria-sort={ariaSort("email")}>
                    <button type="button" className="sort-btn" onClick={() => toggleSort("email")}>Email{renderSortIcon("email")}</button>
                  </th>
                  <th aria-sort={ariaSort("team")}>
                    <button type="button" className="sort-btn" onClick={() => toggleSort("team")}>Team{renderSortIcon("team")}</button>
                  </th>
                  <th aria-sort={ariaSort("role")}>
                    <button type="button" className="sort-btn" onClick={() => toggleSort("role")}>Role{renderSortIcon("role")}</button>
                  </th>
                  <th aria-sort={ariaSort("active")}>
                    <button type="button" className="sort-btn" onClick={() => toggleSort("active")}>Employment Status{renderSortIcon("active")}</button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => {
                  const rowErrs = rowErrorsById.get(r.id) || {};
                  const hasActiveTeamOption = teams.some((t) => t.id === r.team_id);
                  return (
                  <tr key={r.id} className={dirtyIds.has(r.id) ? "row-dirty" : ""}>
                    <td>
                      <div className="emp-cell">
                        <span className={`avatar-chip ${r.role === "admin" ? "is-admin" : ""}`} aria-hidden="true">
                          {initials(r.name)}
                        </span>
                        <input
                          className={`cell-input is-name ${rowErrs.name ? "is-invalid" : ""}`}
                          value={r.name}
                          disabled={!canEdit}
                          onChange={(e) => editRow(r.id, { name: e.target.value })}
                          aria-label={`Resource name for ${r.eid}`}
                          aria-invalid={Boolean(rowErrs.name)}
                          title={rowErrs.name || ""}
                        />
                      </div>
                      {rowErrs.name && <div className="field-err" role="alert">{rowErrs.name}</div>}
                    </td>
                    <td>
                      <input
                        className={`cell-input is-mono ${rowErrs.eid ? "is-invalid" : ""}`}
                        value={r.eid}
                        disabled={!canEdit}
                        onChange={(e) => editRow(r.id, { eid: e.target.value })}
                        aria-label={`Resource EID for ${r.name}`}
                        aria-invalid={Boolean(rowErrs.eid)}
                        title={rowErrs.eid || ""}
                      />
                      {rowErrs.eid && <div className="field-err" role="alert">{rowErrs.eid}</div>}
                    </td>
                    <td>
                      <input
                        className={`cell-input is-email ${rowErrs.email ? "is-invalid" : ""}`}
                        value={r.email}
                        disabled={!canEdit}
                        onChange={(e) => editRow(r.id, { email: e.target.value })}
                        aria-label={`Email for ${r.name}`}
                        aria-invalid={Boolean(rowErrs.email)}
                        title={rowErrs.email || ""}
                      />
                      {rowErrs.email && <div className="field-err" role="alert">{rowErrs.email}</div>}
                    </td>
                    <td>
                      <select
                        className="cell-select is-team"
                        value={String(r.team_id)}
                        disabled={!canEdit}
                        onChange={(e) => editRow(r.id, { team_id: Number(e.target.value) })}
                        aria-label={`Team for ${r.name}`}
                      >
                        {!hasActiveTeamOption && (
                          <option value={String(r.team_id)} disabled>{r.team_name} (Archived)</option>
                        )}
                        {teams.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
                      </select>
                    </td>
                    <td>
                      <select
                        className={`cell-select is-role ${rowErrs.role ? "is-invalid" : ""}`}
                        value={r.role}
                        disabled={!canEdit}
                        onChange={(e) => editRow(r.id, { role: e.target.value as Role })}
                        aria-label={`Role for ${r.name}`}
                        aria-invalid={Boolean(rowErrs.role)}
                      >
                        {ROLES.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
                      </select>
                      {rowErrs.role && <div className="field-err" role="alert">{rowErrs.role}</div>}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`badge ${r.active ? "b-Completed" : "b-NotApplicable"}`}
                        disabled={!canEdit}
                        aria-pressed={r.active}
                        onClick={() => editRow(r.id, { active: !r.active })}
                      >
                        <span className="status-dot" aria-hidden="true" />
                        {r.active ? "Active" : "Inactive"}
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {newOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="newEmpTitle" onClick={(e) => e.target === e.currentTarget && closeNewModal()}>
          <div className="modal" style={{ overflow: "visible" }}>
            <div className="modal-head">
              <h2 id="newEmpTitle">Add New Resource</h2>
              <button type="button" className="icon-btn" onClick={closeNewModal} aria-label="Close modal">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            {newErr && <div className="alert alert-err" role="alert">{newErr}</div>}
            <form noValidate onSubmit={(e) => void handleCreate(e)}>
              <div className="field">
                <label className="lbl" htmlFor="neName">FullName *</label>
                <input
                  id="neName"
                  type="text"
                  className={`input input-full ${newFieldErr("name") ? "is-invalid" : ""}`}
                  placeholder="Enter a Name or Email Address"
                  value={newForm.name}
                  onChange={(e) => {
                    setNewForm({ ...newForm, name: e.target.value });
                    if (newServerErrors.name) setNewServerErrors((p) => ({ ...p, name: "" }));
                  }}
                  onBlur={() => setNewTouched((p) => ({ ...p, name: true }))}
                  aria-invalid={Boolean(newFieldErr("name"))}
                  required
                />
                {newFieldErr("name") && <div className="field-err" role="alert">{newFieldErr("name")}</div>}
              </div>

              <div className="field">
                <label className="lbl" htmlFor="neEid">Resource EID *</label>
                <input
                  id="neEid"
                  type="text"
                  className={`input input-full ${newFieldErr("eid") ? "is-invalid" : ""}`}
                  placeholder="Enter Resource EID"
                  value={newForm.eid}
                  onChange={(e) => {
                    setNewForm({ ...newForm, eid: e.target.value });
                    if (newServerErrors.eid) setNewServerErrors((p) => ({ ...p, eid: "" }));
                  }}
                  onBlur={() => setNewTouched((p) => ({ ...p, eid: true }))}
                  aria-invalid={Boolean(newFieldErr("eid"))}
                  required
                />
                {newFieldErr("eid") && <div className="field-err" role="alert">{newFieldErr("eid")}</div>}
              </div>

              <div className="field">
                <label className="lbl" htmlFor="neTeamSearch">Team</label>
                <div className="combo-wrap">
                  <input
                    id="neTeamSearch"
                    type="text"
                    role="combobox"
                    aria-expanded={teamMenuOpen}
                    aria-controls="neTeamList"
                    aria-autocomplete="list"
                    aria-invalid={Boolean(newFieldErr("team_id"))}
                    className={`input input-full ${newFieldErr("team_id") ? "is-invalid" : ""}`}
                    placeholder="Find items"
                    value={teamQuery}
                    onFocus={() => setTeamMenuOpen(true)}
                    onChange={(e) => {
                      setTeamQuery(e.target.value);
                      setNewForm((f) => ({ ...f, team_id: "" }));
                      if (newServerErrors.team_id) setNewServerErrors((p) => ({ ...p, team_id: "" }));
                      setTeamMenuOpen(true);
                    }}
                    onBlur={() => {
                      setNewTouched((p) => ({ ...p, team_id: true }));
                      setTimeout(() => setTeamMenuOpen(false), 150);
                    }}
                  />
                  {teamMenuOpen && (
                    <div id="neTeamList" className="combo-menu" role="listbox">
                      {filteredModalTeams.length === 0 ? (
                        <div className="combo-empty">No matching active teams</div>
                      ) : (
                        filteredModalTeams.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            role="option"
                            aria-selected={String(t.id) === newForm.team_id}
                            className={`combo-option ${String(t.id) === newForm.team_id ? "selected" : ""}`}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setNewForm((f) => ({ ...f, team_id: String(t.id) }));
                              setTeamQuery(t.name);
                              if (newServerErrors.team_id) setNewServerErrors((p) => ({ ...p, team_id: "" }));
                              setTeamMenuOpen(false);
                            }}
                          >
                            {t.name}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
                {newFieldErr("team_id") && <div className="field-err" role="alert">{newFieldErr("team_id")}</div>}
              </div>

              <div className="field">
                <label className="lbl" htmlFor="neStatus">ResourceStatus *</label>
                <select
                  id="neStatus"
                  className={`select input-full ${newFieldErr("status") ? "is-invalid" : ""}`}
                  value={newForm.status}
                  onChange={(e) => {
                    setNewForm({ ...newForm, status: e.target.value as "" | "Active" | "Inactive" });
                    if (newServerErrors.status) setNewServerErrors((p) => ({ ...p, status: "" }));
                  }}
                  onBlur={() => setNewTouched((p) => ({ ...p, status: true }))}
                  aria-invalid={Boolean(newFieldErr("status"))}
                  required
                >
                  <option value="">Find items</option>
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
                {newFieldErr("status") && <div className="field-err" role="alert">{newFieldErr("status")}</div>}
              </div>

              <div className="modal-foot">
                <button type="button" className="btn btn-secondary" onClick={closeNewModal}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving || !isNewValid}>
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
