import React, { useEffect, useRef, useState } from "react";
import { api, extractFieldErrors } from "../api.ts";
import type { Training, User } from "../types.ts";
import { CATEGORIES, FISCAL_YEARS, PRIORITIES, categoryClass, formatDate, isValidHttpUrl, isValidIsoDate } from "./helpers.ts";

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
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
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
    setTouched({});
    setServerErrors({});
    setCreating(true);
    setForm(EMPTY_FORM);
    setBaseline(EMPTY_FORM);
    setTimeout(() => nameInputRef.current?.focus(), 0);
  }

  function selectTraining(t: Training): void {
    const next = toForm(t);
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

  const effectiveFy = form.fiscal_year.trim() || "FY27";
  const clientErrors: Record<string, string> = {};
  const trimmedName = form.name.trim();
  const trimmedLink = form.training_link.trim();
  const trimmedDue = form.due_date.trim();

  if (!trimmedName) {
    clientErrors.name = "TrainingName is required.";
  } else if (
    list.some(
      (t) =>
        t.id !== form.id &&
        t.fiscal_year === effectiveFy &&
        t.name.trim().toLowerCase() === trimmedName.toLowerCase()
    )
  ) {
    clientErrors.name = `A training named "${trimmedName}" already exists in ${effectiveFy}.`;
  }
  if (!form.category.trim()) {
    clientErrors.category = "Category is required.";
  } else if (!(CATEGORIES as readonly string[]).includes(form.category.trim())) {
    clientErrors.category = "Select one of the 8 standardized categories.";
  }
  if (form.priority && !(PRIORITIES as readonly string[]).includes(form.priority)) {
    clientErrors.priority = "Priority must be High, Medium, or Low.";
  }
  if (!trimmedDue) {
    clientErrors.due_date = "DueDate is required.";
  } else if (!isValidIsoDate(trimmedDue)) {
    clientErrors.due_date = "DueDate must be a valid YYYY-MM-DD date.";
  }
  if (form.fiscal_year && !(FISCAL_YEARS as readonly string[]).includes(form.fiscal_year as (typeof FISCAL_YEARS)[number])) {
    clientErrors.fiscal_year = `FY must be one of: ${FISCAL_YEARS.join(", ")}.`;
  }
  if (!trimmedLink) {
    clientErrors.training_link = "TrainingLink is required.";
  } else if (!isValidHttpUrl(trimmedLink)) {
    clientErrors.training_link = "TrainingLink must be a valid http:// or https:// URL.";
  }

  const fieldError = (key: string): string => serverErrors[key] || (touched[key] ? clientErrors[key] || "" : "");
  const markTouched = (key: string): void => setTouched((prev) => ({ ...prev, [key]: true }));
  const updateField = <K extends keyof TrainingForm>(key: K, value: TrainingForm[K]): void => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setServerErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const isFormValid = Object.keys(clientErrors).length === 0;

  const isDirty =
    form.name.trim() !== baseline.name.trim() ||
    form.category !== baseline.category ||
    form.priority !== baseline.priority ||
    form.due_date !== baseline.due_date ||
    form.fiscal_year !== baseline.fiscal_year ||
    form.training_link.trim() !== baseline.training_link.trim();

  async function handleSave(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setTouched({ name: true, category: true, priority: true, due_date: true, fiscal_year: true, training_link: true });
    if (!isFormValid || !isDirty || saving) return;
    setMsg(null);
    setServerErrors({});
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        category: form.category.trim(),
        priority: form.priority || undefined,
        due_date: form.due_date.trim(),
        fiscal_year: form.fiscal_year.trim() || undefined,
        training_link: form.training_link.trim()
      };
      if (form.id && !creating) {
        await api.updateTraining(form.id, payload);
        setTouched({});
        setMsg({ type: "ok", text: "Training updated and logged." });
        await load(form.id);
      } else {
        const created = await api.createTraining(payload);
        setTouched({});
        setMsg({ type: "ok", text: "Training created and logged." });
        await load(created.training.id);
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
            {form.training_link && isValidHttpUrl(form.training_link) && (
              <a className="ext-link ext-link-sm" href={form.training_link.trim()} target="_blank" rel="noopener noreferrer">
                Open Link
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </a>
            )}
          </div>

          <form className="form-pad" noValidate onSubmit={(e) => void handleSave(e)}>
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
                className={`input input-full ${fieldError("name") ? "is-invalid" : ""}`}
                placeholder="Enter training name"
                value={form.name}
                onChange={(e) => updateField("name", e.target.value)}
                onBlur={() => markTouched("name")}
                aria-invalid={Boolean(fieldError("name"))}
                disabled={!canEdit}
                required
              />
              {fieldError("name") && <div className="field-err" role="alert">{fieldError("name")}</div>}
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trCat">Category *</label>
              <select
                id="trCat"
                className={`select input-full ${fieldError("category") ? "is-invalid" : ""}`}
                value={form.category}
                onChange={(e) => updateField("category", e.target.value)}
                onBlur={() => markTouched("category")}
                aria-invalid={Boolean(fieldError("category"))}
                disabled={!canEdit}
                required
              >
                <option value="">Select category</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              {fieldError("category") && <div className="field-err" role="alert">{fieldError("category")}</div>}
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trPrio">Priority</label>
              <select
                id="trPrio"
                className={`select input-full ${fieldError("priority") ? "is-invalid" : ""}`}
                value={form.priority}
                onChange={(e) => updateField("priority", e.target.value as "" | "Low" | "Medium" | "High")}
                onBlur={() => markTouched("priority")}
                aria-invalid={Boolean(fieldError("priority"))}
                disabled={!canEdit}
              >
                <option value="">Select priority</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
              {fieldError("priority") && <div className="field-err" role="alert">{fieldError("priority")}</div>}
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trDue">DueDate *</label>
              <input
                id="trDue"
                type="date"
                className={`input input-full ${fieldError("due_date") ? "is-invalid" : ""}`}
                placeholder="Select a due date..."
                value={form.due_date}
                onChange={(e) => updateField("due_date", e.target.value)}
                onBlur={() => markTouched("due_date")}
                aria-invalid={Boolean(fieldError("due_date"))}
                disabled={!canEdit}
                required
              />
              {fieldError("due_date") && <div className="field-err" role="alert">{fieldError("due_date")}</div>}
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trFy">FY</label>
              <select
                id="trFy"
                className={`select input-full ${fieldError("fiscal_year") ? "is-invalid" : ""}`}
                value={form.fiscal_year}
                onChange={(e) => updateField("fiscal_year", e.target.value)}
                onBlur={() => markTouched("fiscal_year")}
                aria-invalid={Boolean(fieldError("fiscal_year"))}
                disabled={!canEdit}
              >
                <option value="">Select FY</option>
                <option value="FY26">FY26</option>
                <option value="FY27">FY27</option>
                <option value="FY28">FY28</option>
              </select>
              {fieldError("fiscal_year") && <div className="field-err" role="alert">{fieldError("fiscal_year")}</div>}
            </div>

            <div className="field">
              <label className="lbl" htmlFor="trLink">TrainingLink *</label>
              <input
                id="trLink"
                type="url"
                className={`input input-full ${fieldError("training_link") ? "is-invalid" : ""}`}
                placeholder="https://learning.example.com/course"
                value={form.training_link}
                onChange={(e) => updateField("training_link", e.target.value)}
                onBlur={() => markTouched("training_link")}
                aria-invalid={Boolean(fieldError("training_link"))}
                disabled={!canEdit}
                required
              />
              {fieldError("training_link") && <div className="field-err" role="alert">{fieldError("training_link")}</div>}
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
