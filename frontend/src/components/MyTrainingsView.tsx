import React, { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { AssignmentRow, AssignmentStatus, User } from "../types.ts";
import { CATEGORIES, STATUSES, categoryClass, formatDate, isPastDue, statusClass } from "./helpers.ts";
import AssignmentModal from "./AssignmentModal.tsx";

export default function MyTrainingsView({ user }: { user: User }): React.ReactElement {
  const [rows, setRows] = useState<AssignmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [filterOpen, setFilterOpen] = useState(true);
  const [nameSearch, setNameSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [selectedStatuses, setSelectedStatuses] = useState<AssignmentStatus[]>(["Not Started", "In Progress"]);
  const [activeAssignment, setActiveAssignment] = useState<AssignmentRow | null>(null);

  async function loadMine(): Promise<void> {
    setLoading(true);
    setLoadErr("");
    try {
      const res = await api.getAssignments({
        mine: "true",
        q: nameSearch,
        category,
        statuses: selectedStatuses.join(","),
        pageSize: 100
      });
      setRows(res.rows || []);
    } catch (err) {
      setLoadErr(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMine();
  }, [user.eid, nameSearch, category, selectedStatuses.join(",")]);

  function toggleStatus(s: AssignmentStatus): void {
    setSelectedStatuses((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  }

  function clearFilters(): void {
    setNameSearch("");
    setCategory("all");
    setSelectedStatuses([]);
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">My Trainings</h1>
          <div className="panel-sub">
            Assigned trainings for {user.name} ({user.team_name}) · {loading ? "Updating..." : `${rows.length} showing`}
          </div>
        </div>
      </div>

      <section className="collapsible-bar" aria-label="My trainings filters">
        <button type="button" className="collapsible-head" onClick={() => setFilterOpen((o) => !o)} aria-expanded={filterOpen}>
          <span className="collapsible-title">
            <svg
              className={`chevron-icon ${filterOpen ? "open" : ""}`}
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              aria-hidden="true"
            >
              <path d="M9 18l6-6-6-6" />
            </svg>
            Filters
          </span>
          <span className="panel-sub">Default: Not Started &amp; In Progress</span>
        </button>

        {filterOpen && (
          <div className="collapsible-body">
            <div>
              <label className="lbl" htmlFor="myNameInput">Training Name</label>
              <input id="myNameInput" type="search" className="input" style={{ minWidth: 220 }} placeholder="Search training name..." value={nameSearch} onChange={(e) => setNameSearch(e.target.value)} />
            </div>

            <div>
              <label className="lbl" htmlFor="myCatSelect">Training Category</label>
              <select id="myCatSelect" className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="all">All Categories</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>

            <div>
              <span className="lbl">Training Status</span>
              <div className="checks">
                {STATUSES.map((s) => (
                  <label key={s}>
                    <input type="checkbox" checked={selectedStatuses.includes(s)} onChange={() => toggleStatus(s)} />
                    <span>{s}</span>
                  </label>
                ))}
              </div>
            </div>

            <button type="button" className="btn btn-secondary" onClick={clearFilters}>Clear Filter</button>
          </div>
        )}
      </section>

      {loadErr && <div className="alert alert-err" role="alert">Could not load trainings: {loadErr}</div>}

      {loading ? (
        <div className="card-grid" aria-busy="true" aria-label="Loading trainings">
          {[1, 2, 3].map((n) => (
            <div className="tr-card skeleton-card" key={n} aria-hidden="true">
              <div className="skeleton-line short" />
              <div className="skeleton-line wide" />
              <div className="skeleton-line med" />
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="panel empty-state">
          <div className="empty-title">No trainings match your current filters</div>
          <div className="panel-sub">Try clearing filters to view all assigned trainings.</div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>Clear Filter</button>
        </div>
      ) : (
        <section className="card-grid" aria-label="My assigned trainings">
          {rows.map((a) => (
            <article className="tr-card" key={a.id}>
              <div className="tr-card-top">
                <span className={`cat-tag ${categoryClass(a.category)}`}>{a.category}</span>
                <span
                  className="evidence-pill"
                  data-state={a.verification_status === "Verified" ? "ok" : (a.verification_status === "Needs Review" || a.verification_status === "Rejected") ? "err" : "none"}
                  title={a.verification_reason || "No evidence attached"}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                  </svg>
                  {a.evidence_id ? a.verification_status : "No attachment"}
                </span>
              </div>

              <h2 className="tr-title">{a.training_name}</h2>

              <div className={`panel-sub ${isPastDue(a.due_date, a.status) ? "due-late" : ""}`}>
                Due: {formatDate(a.due_date)} · {a.fiscal_year}
                {a.completion_date ? ` · Completed ${formatDate(a.completion_date)}` : ""}
              </div>

              {a.verification_status === "Rejected" && a.verification_reason && (
                <div className="panel-sub" style={{ color: "var(--danger)" }}>{a.verification_reason}</div>
              )}
              {a.remarks && <div className="panel-sub">Remarks: {a.remarks}</div>}

              <div className="tr-card-foot">
                <button
                  type="button"
                  className={`badge ${statusClass(a.status)}`}
                  onClick={() => setActiveAssignment(a)}
                  aria-label={`Update ${a.training_name} (currently ${a.status})`}
                >
                  {a.status}
                </button>
                <a className="ext-link" href={a.training_link} target="_blank" rel="noopener noreferrer">
                  Go to training page
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                </a>
              </div>
            </article>
          ))}
        </section>
      )}

      {activeAssignment && (
        <AssignmentModal
          assignment={activeAssignment}
          user={user}
          onClose={() => setActiveAssignment(null)}
          onSaved={() => void loadMine()}
        />
      )}
    </div>
  );
}
