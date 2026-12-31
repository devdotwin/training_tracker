import React, { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { AuditLogEntry, User } from "../types.ts";

export default function AuditLogView({ user }: { user: User }): React.ReactElement {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");

  useEffect(() => {
    setLoading(true);
    setLoadErr("");
    void api.getAudit(100)
      .then((res) => setLogs(res.logs || []))
      .catch((err) => setLoadErr(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  }, [user.eid]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Audit Log</h1>
          <div className="panel-sub">Immutable history of creates, updates, archives, and automated verification events</div>
        </div>
      </div>

      {loadErr && <div className="alert alert-err" role="alert">Could not load audit log: {loadErr}</div>}

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">Compliance Audit Trail</h2>
          <span className="panel-sub">{loading ? "Loading..." : `${logs.length} recent events`}</span>
        </div>

        {loading && logs.length === 0 ? (
          <div className="panel-skeleton" aria-busy="true" aria-label="Loading audit log">
            {[1, 2, 3, 4].map((n) => <div className="skeleton-line wide" key={n} aria-hidden="true" />)}
          </div>
        ) : logs.length === 0 ? (
          <div className="empty-state compact">No audit events recorded yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Summary</th>
                  <th>Before &rarr; After</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{String(l.created_at).slice(0, 19).replace("T", " ")}</td>
                    <td>
                      {l.actor === "system:python-verifier" ? (
                        <span className="cat-tag cat-Workday">{l.actor}</span>
                      ) : (
                        <strong>{l.actor}</strong>
                      )}
                    </td>
                    <td><span className="cat-tag">{l.action}</span></td>
                    <td style={{ whiteSpace: "nowrap" }}>{l.entity_type} #{l.entity_id}</td>
                    <td>{l.summary}</td>
                    <td>
                      <span className="code-json" title={`Before: ${JSON.stringify(l.before_data)} | After: ${JSON.stringify(l.after_data)}`}>
                        {l.before_data ? JSON.stringify(l.before_data) : "∅"} &rarr; {l.after_data ? JSON.stringify(l.after_data) : "∅"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
