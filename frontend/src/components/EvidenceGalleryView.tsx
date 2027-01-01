import React, { useEffect, useState } from "react";
import { api, extractFieldErrors } from "../api.ts";
import type { EvidenceItem, Training, User } from "../types.ts";
import { categoryClass, formatDate, verificationClass } from "./helpers.ts";

export default function EvidenceGalleryView({ user }: { user: User }): React.ReactElement {
  const [items, setItems] = useState<EvidenceItem[]>([]);
  const [trainings, setTrainings] = useState<Training[]>([]);
  const [trainingId, setTrainingId] = useState("all");
  const [vStatus, setVStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [notesById, setNotesById] = useState<Record<number, string>>({});
  const [errById, setErrById] = useState<Record<number, string>>({});
  const [submittingId, setSubmittingId] = useState<number | null>(null);
  const [actionMsg, setActionMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function load(): Promise<void> {
    setLoading(true);
    setLoadErr("");
    try {
      const [evRes, trRes] = await Promise.all([
        api.getEvidence({ trainingId, verificationStatus: vStatus }),
        api.getTrainings({ includeArchived: "true" })
      ]);
      setItems(evRes.items || []);
      setTrainings(trRes.trainings || []);
    } catch (err) {
      setLoadErr(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [user.eid, trainingId, vStatus]);

  async function handleReview(item: EvidenceItem, decision: "approve" | "reject"): Promise<void> {
    const notes = (notesById[item.id] || "").trim();
    if (decision === "reject" && !notes) {
      setErrById((prev) => ({ ...prev, [item.id]: "Review notes are required when rejecting evidence." }));
      return;
    }
    setErrById((prev) => ({ ...prev, [item.id]: "" }));
    setActionMsg(null);
    setSubmittingId(item.id);
    try {
      await api.reviewEvidence(item.id, { decision, notes });
      setNotesById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setActionMsg({
        type: "ok",
        text:
          decision === "approve"
            ? `Approved "${item.original_name}" for ${item.employee_name} — assignment marked Completed.`
            : `Rejected "${item.original_name}" for ${item.employee_name} — cleared from Verification Queue.`
      });
      await load();
    } catch (err) {
      const fieldErrs = extractFieldErrors(err);
      if (fieldErrs.notes) {
        setErrById((prev) => ({ ...prev, [item.id]: fieldErrs.notes }));
      } else {
        setActionMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      setSubmittingId(null);
    }
  }

  const hasFilters = trainingId !== "all" || vStatus !== "all";

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">All Certifications &amp; Evidence Gallery</h1>
          <div className="panel-sub">Private compliance archive · Signed preview links expire automatically after 5 minutes</div>
        </div>
        <div className="page-actions">
          <select className="select" value={trainingId} onChange={(e) => setTrainingId(e.target.value)} aria-label="Filter by certification">
            <option value="all">All Trainings / Certifications</option>
            {trainings.map((t) => <option key={t.id} value={String(t.id)}>[{t.fiscal_year}] {t.name}</option>)}
          </select>
          <select className="select" value={vStatus} onChange={(e) => setVStatus(e.target.value)} aria-label="Filter by verification status">
            <option value="all">All Verification States</option>
            <option value="Verified">Verified</option>
            <option value="Needs Review">Needs Review</option>
            <option value="Rejected">Rejected</option>
          </select>
        </div>
      </div>

      {loadErr && <div className="alert alert-err" role="alert">Could not load certifications: {loadErr}</div>}
      {actionMsg && (
        <div className={`alert ${actionMsg.type === "ok" ? "alert-ok" : "alert-err"}`} role={actionMsg.type === "err" ? "alert" : "status"}>
          {actionMsg.text}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="card-grid" aria-busy="true" aria-label="Loading certifications">
          {[1, 2, 3].map((n) => (
            <div className="tr-card skeleton-card" key={n} aria-hidden="true">
              <div className="skeleton-line short" />
              <div className="skeleton-line wide" />
              <div className="skeleton-line med" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="panel empty-state">
          <div className="empty-title">No evidence certificates match the selected filters</div>
          <div className="panel-sub">Adjust the training or verification status filter to view archived certificates.</div>
          {hasFilters && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setTrainingId("all"); setVStatus("all"); }}>
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <section className="card-grid" aria-label="Evidence gallery">
          {items.map((item) => {
            const noteVal = notesById[item.id] || "";
            const noteErr = errById[item.id] || "";
            const busy = submittingId === item.id;
            const reasonColor =
              item.verification_status === "Verified"
                ? "var(--ok)"
                : item.verification_status === "Needs Review"
                  ? "var(--warn)"
                  : "var(--danger)";
            return (
              <article className="tr-card" key={item.id}>
                <div className="tr-card-top">
                  <span className={`cat-tag ${categoryClass(item.category)}`}>{item.fiscal_year} · {item.category}</span>
                  <span className={`badge ${verificationClass(item.verification_status)}`}>
                    {item.verification_status}
                  </span>
                </div>
                <h2 className="tr-title">{item.training_name}</h2>
                <div className="panel-sub">
                  <strong>{item.employee_name}</strong> ({item.eid}) · {item.team_name}<br />
                  Completion Date: <strong>{formatDate(item.submitted_completion_date)}</strong> · File: {item.original_name}
                </div>
                <div className="panel-sub" style={{ color: reasonColor }}>
                  {item.verification_reason}
                </div>

                {user.role === "admin" && item.verification_status === "Needs Review" && (
                  <div className="review-panel" aria-label={`Admin review for ${item.original_name}`}>
                    <label className="lbl" htmlFor={`revNote-${item.id}`}>Admin Review Note</label>
                    <input
                      id={`revNote-${item.id}`}
                      type="text"
                      className={`input input-full ${noteErr ? "is-invalid" : ""}`}
                      placeholder="Optional to approve; required to reject..."
                      value={noteVal}
                      disabled={busy}
                      aria-invalid={Boolean(noteErr)}
                      onChange={(e) => {
                        setNotesById((prev) => ({ ...prev, [item.id]: e.target.value }));
                        if (noteErr) setErrById((prev) => ({ ...prev, [item.id]: "" }));
                      }}
                    />
                    {noteErr && <div className="field-err" role="alert">{noteErr}</div>}
                    <div className="review-actions">
                      <button
                        type="button"
                        className="btn btn-ok btn-sm"
                        disabled={busy}
                        onClick={() => void handleReview(item, "approve")}
                      >
                        {busy ? "Saving..." : "Approve & Complete"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={busy}
                        onClick={() => void handleReview(item, "reject")}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                )}

                <div className="tr-card-foot">
                  <span className="panel-sub">Uploaded by {item.uploaded_by}</span>
                  <a className="ext-link" href={item.signed_view_url} target="_blank" rel="noopener noreferrer">
                    Secure Preview (5m)
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                      <path d="M9 18l6-6-6-6" />
                    </svg>
                  </a>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
