import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import type { Training, User } from "../types.ts";
import { CATEGORIES, FISCAL_YEARS, categoryClass, formatDate } from "./helpers.ts";

interface TrainingForm {
  id: number | null;
  name: string;
  category: string;
  priority: "" | "Low" | "Medium" | "High";
  due_date: string;
  fiscal_year: string;
  training_link: string;
  archived: boolean;
}

const EMPTY_FORM: TrainingForm = {
  id: null,
  name: "",
  category: "",
  priority: "",
  due_date: "",
  fiscal_year: "",
  training_link: "",
  archived: false
};

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function toForm(t: Training): TrainingForm {
  return {
    id: t.id,
    name: t.name,
    category: t.category,
    priority: t.priority || "",
    due_date: t.due_date,
    fiscal_year: t.fiscal_year,
    training_link: t.training_link,
    archived: t.archived
  };
}

export default function ManageTrainingsView({ user }: { user: User }): React.ReactElement {
  const [list, setList] = useState<Training[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [q, setQ] = useState("");
  const [fyFilter, setFyFilter] = useState("all");
  const [catFilter, setCatFilter] = useState("all");
  const [stateFilter, setStateFilter] = useState<"active" | "archived" | "all">("active");
  const [form, setForm] = useState<TrainingForm>(EMPTY_FORM);
  const [baseline, setBaseline] = useState<TrainingForm>(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const canEdit = user.role === "admin";

  async function load(selectId?: number): Promise<void> {
    setLoading(true);
    setLoadErr("");
    try {
      const res = await api.getTrainings({ includeArchived: "true" });
      const rows = res.trainings || [];
      setList(rows);
      if (selectId !== undefined) {
        const found = rows.find((t) => t.id === selectId);
        if (found) {
          const next = toForm(found);
          setCreating(false);
          setForm(next);
          setBaseline(next);
        }
      } else {
        let nextForm: TrainingForm | null = null;
        if (form.id) {
          const updated = rows.find((t) => t.id === form.id);
          if (updated) nextForm = toForm(updated);
        } else if (!creating) {
          const first = rows.find((t) => !t.archived) || rows[0];
          nextForm = first ? toForm(first) : EMPTY_FORM;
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
    setCreating(true);
    setForm(EMPTY_FORM);
    setBaseline(EMPTY_FORM);
    setTimeout(() => nameInputRef.current?.focus(), 0);
  }

  function selectTraining(t: Training): void {
    const next = toForm(t);
    setMsg(null);
    setCreating(false);
    setForm(next);
    setBaseline(next);
  }

  function handleCancel(): void {
    setMsg(null);
    if (creating) {
      const fallback = list.find((t) => !t.archived) || list[0];
      if (fallback) {
        const next = toForm(fallback);
        setCreating(false);
        setForm(next);
        setBaseline(next);
      } else {
        setForm(EMPTY_FORM);
        setBaseline(EMPTY_FORM);
      }
      return;
    }
    setForm(baseline);
  }

  const isFormValid =
    form.name.trim().length > 0 &&
    form.category.trim().length > 0 &&
    form.due_date.trim().length > 0 &&
    isValidHttpUrl(form.training_link);

  const isDirty =
    form.name.trim() !== baseline.name.trim() ||
    form.category !== baseline.category ||
    form.priority !== baseline.priority ||
    form.due_date !== baseline.due_date ||
    form.fiscal_year !== baseline.fiscal_year ||
    form.training_link.trim() !== baseline.training_link.trim();

  async function handleSave(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!isFormValid || !isDirty || saving) return;
    setMsg(null);
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        category: form.category,
        priority: form.priority || undefined,
        due_date: form.due_date,
        fiscal_year: form.fiscal_year || undefined,
        training_link: form.training_link.trim()
      };
      if (form.id && !creating) {
        await api.updateTraining(form.id, payload);
        setMsg({ type: "ok", text: "Training updated and logged." });
        await load(form.id);
      } else {
        const created = await api.createTraining(payload);
        setMsg({ type: "ok", text: "Training created and logged." });
        await load(created.training.id);
      }
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(): Promise<void> {
    if (!form.id) return;
    setSaving(true);
    try {
      const res = await api.updateTraining(form.id, { archived: !form.archived });
      setMsg({ type: "ok", text: res.training.archived ? "Training archived." : "Training restored." });
      await load(res.training.id);
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  const activeCount = list.filter((t) => !t.archived).length;
  const archivedCount = list.length - activeCount;
  const mandatoryCount = list.filter((t) => !t.archived && t.mandatory).length;
  const categoryCount = new Set(list.filter((t) => !t.archived).map((t) => t.category)).size;

  const filtered = list.filter((t) => {
    if (stateFilter === "active" && t.archived) return false;
    if (stateFilter === "archived" && !t.archived) return false;
    if (fyFilter !== "all" && t.fiscal_year !== fyFilter) return false;
    if (catFilter !== "all" && t.category !== catFilter) return false;
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      if (!t.name.toLowerCase().includes(needle) && !(t.code || "").toLowerCase().includes(needle)) return false;
    }
    return true;
  });

  const hasFilters = q.trim() !== "" || fyFilter !== "all" || catFilter !== "all" || stateFilter !== "active";

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Manage Trainings</h1>
          <div className="panel-sub">Enterprise course catalog · Unique training name enforced per fiscal year</div>
        </div>
        <button type="button" className="btn btn-primary" disabled={!canEdit || creating} onClick={startCreate}>
          + New Training
        </button>
      </div>

      {loadErr && <div className="alert alert-err" role="alert">Could not load trainings: {loadErr}</div>}

      <section className="kpi-ledger kpi-4" aria-label="Training catalog summary">
        <div className="kpi-cell">
          <span className="kpi-label">Active Modules</span>
          <span className="kpi-val primary">{activeCount}</span>
          <span className="panel-sub">Available for assignment</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Mandatory</span>
          <span className="kpi-val">{mandatoryCount}</span>
          <span className="panel-sub">Required compliance courses</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Categories</span>
          <span className="kpi-val">{categoryCount}</span>
          <span className="panel-sub">Active compliance tracks</span>
        </div>
        <div className="kpi-cell">
          <span className="kpi-label">Archived</span>
          <span className="kpi-val">{archivedCount}</span>
          <span className="panel-sub">Retained for audit history</span>
        </div>
      </section>

      <div className="split-catalog">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Training Catalog</h2>
            <span className="panel-sub">Showing {filtered.length} of {list.length}</span>
          </div>

          <div className="filters">
            <input
              type="search"
              className="input filter-search"
              placeholder="Search title or code..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search training catalog"
            />
            <select className="select" value={fyFilter} onChange={(e) => setFyFilter(e.target.value)} aria-label="Filter catalog by fiscal year">
              <option value="all">All FY</option>
              {FISCAL_YEARS.map((fy) => <option key={fy} value={fy}>{fy}</option>)}
              <option value="FY28">FY28</option>
            </select>
            <select className="select" value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="Filter catalog by category">
              <option value="all">All Categories</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <div className="seg-control" role="group" aria-label="Filter catalog lifecycle">
              <button type="button" className={stateFilter === "active" ? "active" : ""} onClick={() => setStateFilter("active")}>Active</button>
              <button type="button" className={stateFilter === "archived" ? "active" : ""} onClick={() => setStateFilter("archived")}>Archived</button>
              <button type="button" className={stateFilter === "all" ? "active" : ""} onClick={() => setStateFilter("all")}>All</button>
            </div>
          </div>

          {loading && list.length === 0 ? (
            <div className="panel-skeleton" aria-busy="true" aria-label="Loading catalog">
              {[1, 2, 3, 4].map((n) => <div className="skeleton-line wide" key={n} aria-hidden="true" />)}
            </div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">
              <div className="empty-title">No trainings match your filter</div>
              <div className="panel-sub">Try adjusting the search term, fiscal year, category, or lifecycle filter.</div>
              {hasFilters && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => { setQ(""); setFyFilter("all"); setCatFilter("all"); setStateFilter("active"); }}
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <div className="catalog-list">
              {filtered.map((t) => (
                <button
                  type="button"
                  key={t.id}
                  className={`catalog-item ${!creating && form.id === t.id ? "active" : ""} ${t.archived ? "is-archived" : ""}`}
                  onClick={() => selectTraining(t)}
                >
                  <div className="catalog-item-head">
                    <span className="catalog-item-title">{t.name}</span>
                    <span className="cat-tag">{t.fiscal_year}</span>
                  </div>
                  <div className="catalog-item-meta">
                    {t.code && <span className="code-chip">{t.code}</span>}
                    <span className={`cat-tag ${categoryClass(t.category)}`}>{t.category}</span>
                    <span className={`prio-tag prio-${t.priority}`}>{t.priority}</span>
                    {t.archived && <span className="badge b-NotApplicable">Archived</span>}
                  </div>
                  <div className="catalog-item-foot">
                    <span>Due {formatDate(t.due_date)}</span>
                    <span>{t.mandatory ? "Mandatory" : "Optional"}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="panel panel-sticky">
          <div className="panel-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h2 className="panel-title">{form.id ? "Training Details" : "Create New Training"}</h2>
              <span className={`badge ${form.id ? (form.archived ? "b-NotApplicable" : "b-Completed") : "b-NotStarted"}`}>
                {form.id ? (form.archived ? "Archived" : "Active") : "Draft"}
              </span>
            </div>
            {form.training_link && form.training_link.startsWith("http") && (
              <a className="ext-link ext-link-sm" href={form.training_link} target="_blank" rel="noopener noreferrer">
                Open Link
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </a>
            )}
          </div>

          <form className="form-pad" onSubmit={(e) => void handleSave(e)}>
            {msg && (
              <div className={`alert ${msg.type === "ok" ? "alert-ok" : "alert-err"}`} role={msg.type === "err" ? "alert" : "status"}>
                {msg.text}
              </div>
            )}

            <div className="field">
              <label className="lbl" htmlFor="trName">TrainingName *</label>
              <input
                ref={nameInputRef}
                id="trName"
                type="text"
                className="input input-full"
                placeholder="Enter training name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                disabled={!canEdit}
                required
              />
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trCat">Category *</label>
              <select
                id="trCat"
                className="select input-full"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                disabled={!canEdit}
                required
              >
                <option value="">Select category</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trPrio">Priority</label>
              <select
                id="trPrio"
                className="select input-full"
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value as "" | "Low" | "Medium" | "High" })}
                disabled={!canEdit}
              >
                <option value="">Select priority</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trDue">DueDate *</label>
              <input
                id="trDue"
                type="date"
                className="input input-full"
                placeholder="Select a due date..."
                value={form.due_date}
                onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                disabled={!canEdit}
                required
              />
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trFy">FY</label>
              <select
                id="trFy"
                className="select input-full"
                value={form.fiscal_year}
                onChange={(e) => setForm({ ...form, fiscal_year: e.target.value })}
                disabled={!canEdit}
              >
                <option value="">Select FY</option>
                <option value="FY26">FY26</option>
                <option value="FY27">FY27</option>
                <option value="FY28">FY28</option>
              </select>
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trLink">TrainingLink *</label>
              <input
                id="trLink"
                type="url"
                className="input input-full"
                placeholder="Enter training link"
                value={form.training_link}
                onChange={(e) => setForm({ ...form, training_link: e.target.value })}
                disabled={!canEdit}
                required
              />
            </div>

            <div className="form-footer">
              <div>
                {form.id && !creating && (
                  <button type="button" className="btn btn-danger" disabled={!canEdit || saving} onClick={() => void handleArchive()}>
                    {form.archived ? "Restore" : "Archive"}
                  </button>
                )}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={handleCancel} disabled={!creating && !isDirty}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={!canEdit || saving || !isFormValid || !isDirty}>
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
