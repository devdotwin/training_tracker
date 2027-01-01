import React, { useEffect, useRef, useState } from "react";
import { api, extractFieldErrors } from "../api.ts";
import type { Team, User } from "../types.ts";

interface TeamForm {
  id: number | null;
  name: string;
  manager_lead: string;
  description: string;
  archived: boolean;
}

const EMPTY: TeamForm = { id: null, name: "", manager_lead: "", description: "", archived: false };

export default function ManageTeamsView({ user }: { user: User }): React.ReactElement {
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [q, setQ] = useState("");
  const [stateFilter, setStateFilter] = useState<"active" | "archived" | "all">("active");
  const [form, setForm] = useState<TeamForm>(EMPTY);
  const [baseline, setBaseline] = useState<TeamForm>(EMPTY);
  const [creating, setCreating] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const canEdit = user.role === "admin";

  async function load(selectId?: number): Promise<void> {
    setLoading(true);
    setLoadErr("");
    try {
      const res = await api.getTeams(true);
      const rows = res.teams || [];
      setTeams(rows);
      if (selectId !== undefined) {
        const found = rows.find((t) => t.id === selectId);
        if (found) {
          const next = { ...found };
          setCreating(false);
          setForm(next);
          setBaseline(next);
        }
      } else {
        let nextForm: TeamForm | null = null;
        if (form.id) {
          const updated = rows.find((t) => t.id === form.id);
          if (updated) nextForm = { ...updated };
        } else if (!creating) {
          const first = rows.find((t) => !t.archived) || rows[0];
          nextForm = first ? { ...first } : EMPTY;
        }
        if (nextForm) {
          setForm(nextForm);
          setBaseline(nextForm);
        }
      }
    } catch (err) {
      setLoadErr(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [user.eid]);

  function startCreate(): void {
    setMsg(null);
    setTouched({});
    setServerErrors({});
    setCreating(true);
    setForm(EMPTY);
    setBaseline(EMPTY);
    setTimeout(() => nameInputRef.current?.focus(), 0);
  }

  function selectTeam(t: Team): void {
    const next = { ...t };
    setMsg(null);
    setTouched({});
    setServerErrors({});
    setCreating(false);
    setForm(next);
    setBaseline(next);
  }

  function handleCancel(): void {
    setMsg(null);
    setTouched({});
    setServerErrors({});
    if (creating) {
      const fallback = teams.find((t) => !t.archived) || teams[0];
      if (fallback) {
        const next = { ...fallback };
        setCreating(false);
        setForm(next);
        setBaseline(next);
      } else {
        setForm(EMPTY);
        setBaseline(EMPTY);
      }
      return;
    }
    setForm(baseline);
  }

  const trimmedTeamName = form.name.trim();
  const clientNameErr = !trimmedTeamName
    ? "Team name is required."
    : teams.some((t) => t.id !== form.id && t.name.trim().toLowerCase() === trimmedTeamName.toLowerCase())
      ? "A team with that name already exists."
      : "";
  const nameErr = serverErrors.name || (touched.name ? clientNameErr : "");

  const isFormValid = !clientNameErr;
  const isDirty =
    form.name.trim() !== baseline.name.trim() ||
    (form.manager_lead || "").trim() !== (baseline.manager_lead || "").trim() ||
    (form.description || "").trim() !== (baseline.description || "").trim();

  async function handleSave(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setTouched({ name: true });
    if (!isFormValid || !isDirty || saving) return;
    setMsg(null);
    setServerErrors({});
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        manager_lead: (form.manager_lead || "").trim(),
        description: (form.description || "").trim()
      };
      if (form.id && !creating) {
        const r = await api.updateTeam(form.id, payload);
        setTouched({});
        setMsg({ type: "ok", text: "Team updated." });
        await load(r.team.id);
      } else {
        const r = await api.createTeam(payload);
        setTouched({});
        setMsg({ type: "ok", text: "Team created." });
        await load(r.team.id);
      }
    } catch (err) {
      setServerErrors(extractFieldErrors(err));
      setMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(): Promise<void> {
    if (!form.id) return;
    setSaving(true);
    try {
      const r = await api.updateTeam(form.id, { archived: !form.archived });
      setMsg({ type: "ok", text: r.team.archived ? "Team archived (hidden from dropdowns, kept for history)." : "Team restored." });
      await load(r.team.id);
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  const activeTeams = teams.filter((t) => !t.archived);
  const archivedCount = teams.length - activeTeams.length;
  const totalHeadcount = activeTeams.reduce((sum, t) => sum + (t.active_count ?? 0), 0);
  const avgTeamSize = activeTeams.length ? (totalHeadcount / activeTeams.length).toFixed(1) : "0";

  const filtered = teams.filter((t) => {
    if (stateFilter === "active" && t.archived) return false;
    if (stateFilter === "archived" && !t.archived) return false;
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      const hay = `${t.name} ${t.manager_lead || ""} ${t.description || ""}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  const selectedTeam = !creating && form.id ? teams.find((t) => t.id === form.id) : null;
  const hasFilters = q.trim() !== "" || stateFilter !== "active";

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Manage Teams</h1>
          <div className="panel-sub">Organizational directory · Archived teams stay in history but are hidden from active dropdowns</div>
        </div>
        <button type="button" className="btn btn-primary" disabled={!canEdit || creating} onClick={startCreate}>
          + New Team
        </button>
      </div>

      {loadErr && <div className="alert alert-err" role="alert">Could not load teams: {loadErr}</div>}

      <section className="kpi-ledger kpi-4" aria-label="Team directory summary">
        <div className="kpi-cell">
          <span className="kpi-label">Active Teams</span>
          <span className="kpi-val primary">{activeTeams.length}</span>
          <span className="panel-sub">Visible in assignment dropdowns</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Active Headcount</span>
          <span className="kpi-val">{totalHeadcount}</span>
          <span className="panel-sub">Assigned employees across teams</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Avg Team Size</span>
          <span className="kpi-val">{avgTeamSize}</span>
          <span className="panel-sub">Active members per team</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Archived Teams</span>
          <span className="kpi-val">{archivedCount}</span>
          <span className="panel-sub">Preserved for compliance history</span>
        </div>
      </section>

      <div className="split-teams">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Team Directory</h2>
            <span className="panel-sub">Showing {filtered.length} of {teams.length}</span>
          </div>

          <div className="filters">
            <input
              type="search"
              className="input filter-search"
              placeholder="Search team, manager/lead, or description..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search teams"
            />
            <div className="seg-control" role="group" aria-label="Filter team lifecycle">
              <button type="button" className={stateFilter === "active" ? "active" : ""} onClick={() => setStateFilter("active")}>Active</button>
              <button type="button" className={stateFilter === "archived" ? "active" : ""} onClick={() => setStateFilter("archived")}>Archived</button>
              <button type="button" className={stateFilter === "all" ? "active" : ""} onClick={() => setStateFilter("all")}>All</button>
            </div>
          </div>

          {loading && teams.length === 0 ? (
            <div className="panel-skeleton" aria-busy="true" aria-label="Loading teams">
              {[1, 2, 3].map((n) => <div className="skeleton-line wide" key={n} aria-hidden="true" />)}
            </div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">
              <div className="empty-title">No teams match your filter</div>
              <div className="panel-sub">Adjust the search query or switch lifecycle state to view archived teams.</div>
              {hasFilters && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setQ(""); setStateFilter("active"); }}>
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Team</th>
                    <th>Manager / Lead</th>
                    <th>Team Name Description</th>
                    <th className="col-center">Members</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((t) => (
                    <tr
                      key={t.id}
                      tabIndex={0}
                      className={`row-clickable ${!creating && form.id === t.id ? "row-selected" : ""}`}
                      aria-selected={!creating && form.id === t.id}
                      onClick={() => selectTeam(t)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          selectTeam(t);
                        }
                      }}
                    >
                      <td><strong>{t.name}</strong></td>
                      <td style={{ whiteSpace: "nowrap" }}>{t.manager_lead || "—"}</td>
                      <td><span className="meta-line">{t.description || "—"}</span></td>
                      <td className="col-center"><span className="count-pill">{t.active_count ?? 0}</span></td>
                      <td><span className={`badge ${t.archived ? "b-NotApplicable" : "b-Completed"}`}>{t.archived ? "Archived" : "Active"}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel panel-sticky">
          <div className="panel-head">
            <h2 className="panel-title">{form.id ? "Team Details" : "Create New Team"}</h2>
            <span className={`badge ${form.id ? (form.archived ? "b-NotApplicable" : "b-Completed") : "b-NotStarted"}`}>
              {form.id ? (form.archived ? "Archived" : "Active") : "Draft"}
            </span>
          </div>

          {selectedTeam && (
            <div className="inspector-summary">
              <div>
                <div className="inspector-stat-label">Active Members</div>
                <div className="inspector-stat-val">{selectedTeam.active_count ?? 0} assigned</div>
              </div>
              <div>
                <div className="inspector-stat-label">Dropdown Visibility</div>
                <div className="inspector-stat-val">{selectedTeam.archived ? "Hidden (History only)" : "Visible in selectors"}</div>
              </div>
            </div>
          )}

          <form className="form-pad" noValidate onSubmit={(e) => void handleSave(e)}>
            {msg && (
              <div className={`alert ${msg.type === "ok" ? "alert-ok" : "alert-err"}`} role={msg.type === "err" ? "alert" : "status"}>
                {msg.text}
              </div>
            )}

            <div className="form-section">
              <div className="form-section-title">Team Profile</div>
              <div className="field">
                <label className="lbl" htmlFor="tmName">Team *</label>
                <input
                  ref={nameInputRef}
                  id="tmName"
                  className={`input input-full ${nameErr ? "is-invalid" : ""}`}
                  placeholder="e.g., Retail Ops — North"
                  value={form.name}
                  onChange={(e) => {
                    setForm({ ...form, name: e.target.value });
                    if (serverErrors.name) setServerErrors((prev) => ({ ...prev, name: "" }));
                  }}
                  onBlur={() => setTouched((prev) => ({ ...prev, name: true }))}
                  aria-invalid={Boolean(nameErr)}
                  disabled={!canEdit}
                  required
                />
                {nameErr && <div className="field-err" role="alert">{nameErr}</div>}
              </div>
              <div className="field">
                <label className="lbl" htmlFor="tmLead">Manager / Lead</label>
                <input id="tmLead" className="input input-full" placeholder="e.g., Elena Rostova" value={form.manager_lead} onChange={(e) => setForm({ ...form, manager_lead: e.target.value })} disabled={!canEdit} />
              </div>
              <div className="field">
                <label className="lbl" htmlFor="tmDesc">Team Name Description</label>
                <textarea id="tmDesc" className="textarea input-full" rows={3} placeholder="Operational scope, region, or compliance responsibilities..." value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} disabled={!canEdit} />
              </div>
            </div>

            <div className="form-footer">
              <div>
                {form.id && (
                  <button type="button" className="btn btn-danger" disabled={!canEdit || saving} onClick={() => void handleArchive()}>
                    {form.archived ? "Restore Team" : "Archive Team"}
                  </button>
                )}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={handleCancel} disabled={!creating && !isDirty}>
                  {creating ? "Cancel" : "Reset"}
                </button>
                <button type="submit" className="btn btn-primary" disabled={!canEdit || saving || !isFormValid || !isDirty}>
                  {saving ? "Saving..." : form.id && !creating ? "Save Changes" : "Create Team"}
                </button>
              </div>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
