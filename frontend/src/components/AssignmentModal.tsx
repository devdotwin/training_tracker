import React, { useEffect, useRef, useState } from "react";
import { api, extractFieldErrors } from "../api.ts";
import type { AssignmentRow, AssignmentStatus, User, VerificationStatus } from "../types.ts";
import { STATUSES, isValidIsoDate, validateEvidenceFileClient } from "./helpers.ts";

interface Props {
  assignment: AssignmentRow;
  user: User;
  onClose: () => void;
  onSaved: () => void;
}

export default function AssignmentModal({ assignment, user, onClose, onSaved }: Props): React.ReactElement {
  const [status, setStatus] = useState<AssignmentStatus>(assignment.status);
  const [completionDate, setCompletionDate] = useState(assignment.completion_date || "");
  const [remarks, setRemarks] = useState(assignment.remarks || "");
  const [savedBaseline, setSavedBaseline] = useState<{ status: AssignmentStatus; completion_date: string; remarks: string }>({
    status: assignment.status,
    completion_date: assignment.completion_date || "",
    remarks: assignment.remarks || ""
  });
  const [latestEvidence, setLatestEvidence] = useState<{
    id: number | null;
    name: string | null;
    status: VerificationStatus | null;
    reason: string | null;
    signedUrl: string | null;
  }>({
    id: assignment.evidence_id,
    name: assignment.evidence_name,
    status: assignment.verification_status,
    reason: assignment.verification_reason,
    signedUrl: assignment.signed_view_url
  });
  const [reviewNotes, setReviewNotes] = useState("");
  const [reviewNoteErr, setReviewNoteErr] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [evidenceDate, setEvidenceDate] = useState(assignment.completion_date || new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [evMsg, setEvMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [statusTouched, setStatusTouched] = useState<Record<string, boolean>>({});
  const [statusServerErrs, setStatusServerErrs] = useState<Record<string, string>>({});
  const [evTouched, setEvTouched] = useState<Record<string, boolean>>({});
  const [evServerErrs, setEvServerErrs] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const effectiveCompDate = status === "Completed" ? completionDate.trim() : "";
  const baselineCompDate = savedBaseline.status === "Completed" ? savedBaseline.completion_date.trim() : "";

  const statusClientErrs: Record<string, string> = {};
  if (!STATUSES.includes(status)) {
    statusClientErrs.status = "Select a valid training status.";
  }
  if (status === "Completed") {
    if (!effectiveCompDate) {
      statusClientErrs.completion_date = "Completion date is required when status is Completed.";
    } else if (!isValidIsoDate(effectiveCompDate)) {
      statusClientErrs.completion_date = "Completion date must be a valid YYYY-MM-DD date.";
    }
  }
  const statusFieldErr = (key: string): string =>
    statusServerErrs[key] || ((statusTouched[key] || (key === "completion_date" && status === "Completed")) ? statusClientErrs[key] || "" : "");

  const isStatusValid = Object.keys(statusClientErrs).length === 0;
  const isStatusDirty =
    status !== savedBaseline.status ||
    effectiveCompDate !== baselineCompDate ||
    remarks.trim() !== savedBaseline.remarks.trim();

  const evClientErrs: Record<string, string> = {};
  const clientFileErr = validateEvidenceFileClient(file);
  if (!file) {
    evClientErrs.file = "Attach a PNG, JPG, or PDF file (max 5 MB).";
  } else if (clientFileErr) {
    evClientErrs.file = clientFileErr;
  }
  const trimmedEvDate = evidenceDate.trim();
  if (!trimmedEvDate) {
    evClientErrs.completion_date = "Completion date is required for automated verification.";
  } else if (!isValidIsoDate(trimmedEvDate)) {
    evClientErrs.completion_date = "Completion date must be a valid YYYY-MM-DD date.";
  }
  const evFieldErr = (key: string): string =>
    evServerErrs[key] || ((evTouched[key] || (key === "file" && Boolean(clientFileErr))) ? evClientErrs[key] || "" : "");

  const isEvidenceValid = Object.keys(evClientErrs).length === 0;

  async function handleSaveStatus(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setStatusTouched({ status: true, completion_date: true });
    if (!isStatusValid || !isStatusDirty || saving) return;
    setStatusMsg(null);
    setStatusServerErrs({});
    setSaving(true);
    try {
      const nextComp = status === "Completed" ? completionDate.trim() : null;
      const nextRemarks = remarks.trim();
      await api.updateAssignment(assignment.id, {
        status,
        completion_date: nextComp,
        remarks: nextRemarks
      });
      setRemarks(nextRemarks);
      setSavedBaseline({ status, completion_date: nextComp || "", remarks: nextRemarks });
      setStatusTouched({});
      setStatusMsg({ type: "ok", text: "Status and remarks saved (recorded in Audit Log)." });
      onSaved();
    } catch (err) {
      setStatusServerErrs(extractFieldErrors(err));
      setStatusMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  async function handleUploadEvidence(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setEvTouched({ file: true, completion_date: true });
    if (!isEvidenceValid || uploading || !file) return;
    setEvMsg(null);
    setEvServerErrs({});
    setUploading(true);
    try {
      const cleanDate = evidenceDate.trim();
      const res = await api.uploadEvidence(assignment.id, file, cleanDate);
      setFile(null);
      setEvTouched({});
      if (fileInputRef.current) fileInputRef.current.value = "";
      setLatestEvidence({
        id: res.evidence.id,
        name: res.evidence.original_name,
        status: res.evidence.verification_status,
        reason: res.evidence.verification_reason,
        signedUrl: res.evidence.signed_view_url
      });
      setReviewNotes("");
      setReviewNoteErr("");
      if (res.autoCompleted) {
        setStatus("Completed");
        setCompletionDate(cleanDate);
        setSavedBaseline((prev) => ({ ...prev, status: "Completed", completion_date: cleanDate }));
        setEvMsg({ type: "ok", text: `${res.verification.reason} Status auto-updated to Completed.` });
      } else {
        setEvMsg({ type: "err", text: `${res.verification.reason} Flagged for manual Admin review.` });
      }
      onSaved();
    } catch (err) {
      setEvServerErrs(extractFieldErrors(err));
      setEvMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setUploading(false);
    }
  }

  async function handleAdminReview(decision: "approve" | "reject"): Promise<void> {
    if (!latestEvidence.id || reviewing) return;
    const cleanNotes = reviewNotes.trim();
    if (decision === "reject" && !cleanNotes) {
      setReviewNoteErr("Review notes are required when rejecting evidence.");
      return;
    }
    setReviewNoteErr("");
    setEvMsg(null);
    setReviewing(true);
    try {
      const res = await api.reviewEvidence(latestEvidence.id, { decision, notes: cleanNotes });
      setLatestEvidence({
        id: res.evidence.id,
        name: res.evidence.original_name,
        status: res.evidence.verification_status,
        reason: res.evidence.verification_reason,
        signedUrl: res.evidence.signed_view_url
      });
      setStatus(res.assignment.status);
      setCompletionDate(res.assignment.completion_date || "");
      setSavedBaseline((prev) => ({
        ...prev,
        status: res.assignment.status,
        completion_date: res.assignment.completion_date || ""
      }));
      setReviewNotes("");
      setEvMsg({
        type: "ok",
        text:
          decision === "approve"
            ? "Evidence approved — assignment marked Completed and logged."
            : "Evidence rejected — cleared from Verification Queue and logged."
      });
      onSaved();
    } catch (err) {
      const fieldErrs = extractFieldErrors(err);
      if (fieldErrs.notes) setReviewNoteErr(fieldErrs.notes);
      else setEvMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setReviewing(false);
    }
  }

  const latestAlertClass = latestEvidence.status === "Verified" ? "alert-ok" : "alert-err";

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="asgModalTitle" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head">
          <div>
            <h2 id="asgModalTitle">Update Training &amp; Evidence</h2>
            <div className="panel-sub" style={{ marginTop: 2 }}>
              <strong>{assignment.employee_name}</strong> ({assignment.eid}) · {assignment.training_name} ({assignment.fiscal_year})
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form noValidate onSubmit={(e) => void handleSaveStatus(e)}>
          {statusMsg && (
            <div className={`alert ${statusMsg.type === "ok" ? "alert-ok" : "alert-err"}`} role={statusMsg.type === "err" ? "alert" : "status"}>
              {statusMsg.text}
            </div>
          )}
          <div className="form-grid-2">
            <div className="field">
              <label className="lbl" htmlFor="mStatus">Status *</label>
              <select
                id="mStatus"
                className={`select input-full ${statusFieldErr("status") ? "is-invalid" : ""}`}
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as AssignmentStatus);
                  if (statusServerErrs.status) setStatusServerErrs((p) => ({ ...p, status: "" }));
                }}
                onBlur={() => setStatusTouched((p) => ({ ...p, status: true }))}
                aria-invalid={Boolean(statusFieldErr("status"))}
              >
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              {statusFieldErr("status") && <div className="field-err" role="alert">{statusFieldErr("status")}</div>}
            </div>
            <div className="field">
              <label className="lbl" htmlFor="mCompDate">Completion Date {status === "Completed" ? "*" : ""}</label>
              <input
                id="mCompDate"
                type="date"
                className={`input input-full ${statusFieldErr("completion_date") ? "is-invalid" : ""}`}
                value={completionDate}
                onChange={(e) => {
                  setCompletionDate(e.target.value);
                  if (statusServerErrs.completion_date) setStatusServerErrs((p) => ({ ...p, completion_date: "" }));
                }}
                onBlur={() => setStatusTouched((p) => ({ ...p, completion_date: true }))}
                aria-invalid={Boolean(statusFieldErr("completion_date"))}
                disabled={status !== "Completed"}
                required={status === "Completed"}
              />
              {statusFieldErr("completion_date") && <div className="field-err" role="alert">{statusFieldErr("completion_date")}</div>}
            </div>
          </div>
          <div className="field">
            <label className="lbl" htmlFor="mRemarks">Remarks</label>
            <textarea id="mRemarks" className="textarea input-full" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Add progress notes or admin review remarks..." />
          </div>
          <div className="modal-foot" style={{ marginTop: 8 }}>
            <button type="submit" className="btn btn-primary" disabled={saving || !isStatusValid || !isStatusDirty}>
              {saving ? "Saving..." : "Save Status & Remarks"}
            </button>
          </div>
        </form>

        <hr className="modal-divider" />

        <form noValidate onSubmit={(e) => void handleUploadEvidence(e)}>
          <h3 style={{ fontSize: 15, marginBottom: 6 }}>Evidence Upload &amp; Automated Verification</h3>
          <div className="panel-sub" style={{ marginBottom: 10 }}>
            Upload PNG, JPG, or PDF (max 5 MB). Automated OCR/PDF verification checks the training name &amp; completion date, auto-completing on pass or flagging mismatches for Admin review.
          </div>

          {latestEvidence.signedUrl && (
            <div className={`alert ${latestAlertClass}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div>
                <span>Latest file: <strong>{latestEvidence.name}</strong> ({latestEvidence.status})</span>
                {latestEvidence.reason && (
                  <div style={{ fontSize: 12, marginTop: 3 }}>{latestEvidence.reason}</div>
                )}
              </div>
              <a className="ext-link" href={latestEvidence.signedUrl} target="_blank" rel="noopener noreferrer">
                Open (5m link)
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </a>
            </div>
          )}

          {user.role === "admin" && latestEvidence.id && latestEvidence.status === "Needs Review" && (
            <div className="review-panel" style={{ marginBottom: 12 }} aria-label="Admin manual evidence review">
              <label className="lbl" htmlFor="mAdminReviewNotes">Admin Manual Review Note</label>
              <input
                id="mAdminReviewNotes"
                type="text"
                className={`input input-full ${reviewNoteErr ? "is-invalid" : ""}`}
                placeholder="Optional to approve; required to reject..."
                value={reviewNotes}
                disabled={reviewing}
                aria-invalid={Boolean(reviewNoteErr)}
                onChange={(e) => {
                  setReviewNotes(e.target.value);
                  if (reviewNoteErr) setReviewNoteErr("");
                }}
              />
              {reviewNoteErr && <div className="field-err" role="alert">{reviewNoteErr}</div>}
              <div className="review-actions">
                <button
                  type="button"
                  className="btn btn-ok btn-sm"
                  disabled={reviewing}
                  onClick={() => void handleAdminReview("approve")}
                >
                  {reviewing ? "Saving..." : "Approve & Complete"}
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={reviewing}
                  onClick={() => void handleAdminReview("reject")}
                >
                  Reject Evidence
                </button>
              </div>
            </div>
          )}

          {evMsg && (
            <div className={`alert ${evMsg.type === "ok" ? "alert-ok" : "alert-err"}`} role={evMsg.type === "err" ? "alert" : "status"}>
              {evMsg.text}
            </div>
          )}

          <div className="form-grid-2">
            <div className="field">
              <label className="lbl" htmlFor="mEvFile">Certificate / Screenshot *</label>
              <input
                ref={fileInputRef}
                id="mEvFile"
                type="file"
                className={`input input-full ${evFieldErr("file") ? "is-invalid" : ""}`}
                accept=".png,.jpg,.jpeg,.pdf"
                aria-invalid={Boolean(evFieldErr("file"))}
                onChange={(e) => {
                  const picked = e.target.files?.[0] || null;
                  setFile(picked);
                  setEvTouched((p) => ({ ...p, file: true }));
                  if (evServerErrs.file) setEvServerErrs((p) => ({ ...p, file: "" }));
                }}
              />
              {evFieldErr("file") && <div className="field-err" role="alert">{evFieldErr("file")}</div>}
            </div>
            <div className="field">
              <label className="lbl" htmlFor="mEvDate">Completion Date *</label>
              <input
                id="mEvDate"
                type="date"
                className={`input input-full ${evFieldErr("completion_date") ? "is-invalid" : ""}`}
                value={evidenceDate}
                onChange={(e) => {
                  setEvidenceDate(e.target.value);
                  if (evServerErrs.completion_date) setEvServerErrs((p) => ({ ...p, completion_date: "" }));
                }}
                onBlur={() => setEvTouched((p) => ({ ...p, completion_date: true }))}
                aria-invalid={Boolean(evFieldErr("completion_date"))}
                required
              />
              {evFieldErr("completion_date") && <div className="field-err" role="alert">{evFieldErr("completion_date")}</div>}
            </div>
          </div>

          <div className="modal-foot">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
            <button type="submit" className="btn btn-primary" disabled={uploading || !isEvidenceValid}>
              {uploading ? "Verifying evidence..." : "Upload & Verify Evidence"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
