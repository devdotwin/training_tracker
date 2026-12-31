import React, { useEffect, useState } from "react";
import { api, getDevEid, setDevEid } from "./api.ts";
import type { User } from "./types.ts";
import { roleLabel } from "./components/helpers.ts";
import MyTrainingsView from "./components/MyTrainingsView.tsx";
import DashboardTrackerView from "./components/DashboardTrackerView.tsx";
import ManageTrainingsView from "./components/ManageTrainingsView.tsx";
import ManageResourcesView from "./components/ManageResourcesView.tsx";
import ManageTeamsView from "./components/ManageTeamsView.tsx";
import EvidenceGalleryView from "./components/EvidenceGalleryView.tsx";
import AuditLogView from "./components/AuditLogView.tsx";

type TabId = "my" | "dashboard" | "trainings" | "resources" | "teams" | "certifications" | "audit";

export default function App(): React.ReactElement {
  const [user, setUser] = useState<User | null>(null);
  const [devUsers, setDevUsers] = useState<User[]>([]);
  const [tab, setTab] = useState<TabId>("dashboard");
  const [err, setErr] = useState("");

  async function loadUser(): Promise<void> {
    try {
      const [meRes, usersRes] = await Promise.all([api.getMe(), api.getDevUsers()]);
      setUser(meRes.user);
      setDevUsers(usersRes.users || []);
      setTab(meRes.user.role === "admin" ? "dashboard" : "my");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    void loadUser();
  }, []);

  async function handleRoleSwitch(eid: string): Promise<void> {
    setDevEid(eid);
    const meRes = await api.getMe();
    setUser(meRes.user);
    setTab(meRes.user.role === "admin" ? "dashboard" : "my");
  }

  if (err) {
    return (
      <div className="container">
        <div className="alert alert-err">API Connection Error: {err}. Make sure the Node.js API is running on port 4000.</div>
      </div>
    );
  }
  if (!user) {
    return <div className="container"><div className="panel" style={{ padding: 28 }}>Loading workspace...</div></div>;
  }

  const isAdmin = user.role === "admin";
  const tabs: Array<{ id: TabId; label: string }> = isAdmin
    ? [
        { id: "my", label: "My Trainings" },
        { id: "dashboard", label: "Dashboard & Tracker" },
        { id: "trainings", label: "Manage Trainings" },
        { id: "resources", label: "Manage Resources" },
        { id: "teams", label: "Manage Teams" },
        { id: "certifications", label: "All Certifications" },
        { id: "audit", label: "Audit Log" }
      ]
    : [{ id: "my", label: "My Trainings" }];

  const activeTab: TabId = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;

  return (
    <div>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M9 11l3 3L22 4" />
                <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
              </svg>
            </div>
            <div>
              <div className="brand-title display">TrainLedger</div>
              <div className="brand-sub">Workday &amp; Compliance Training Tracker</div>
            </div>
          </div>

          <div className="user-right">
            <div className="sso-pill" title="Microsoft SSO Dev Role Switcher (Admin / Employee)">
              <svg width="13" height="13" viewBox="0 0 21 21" aria-hidden="true">
                <rect x="1" y="1" width="9" height="9" fill="#F25022" />
                <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
                <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
                <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
              </svg>
              <select value={getDevEid()} onChange={(e) => void handleRoleSwitch(e.target.value)} aria-label="Switch dev user and role">
                {devUsers.map((u) => (
                  <option key={u.eid} value={u.eid}>
                    {roleLabel(u.role)} — {u.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="user-meta">
              <div className="user-name">{user.name}</div>
              <div className="user-title">{user.job_title} · {user.team_name}</div>
            </div>
          </div>
        </div>

        <nav className="subnav" aria-label="Main navigation">
          <div className="subnav-inner">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className={activeTab === t.id ? "active" : ""}
                aria-current={activeTab === t.id ? "page" : undefined}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </nav>
      </header>

      <main className="container">
        {activeTab === "my" && <MyTrainingsView user={user} />}
        {isAdmin && activeTab === "dashboard" && <DashboardTrackerView user={user} />}
        {isAdmin && activeTab === "trainings" && <ManageTrainingsView user={user} />}
        {isAdmin && activeTab === "resources" && <ManageResourcesView user={user} />}
        {isAdmin && activeTab === "teams" && <ManageTeamsView user={user} />}
        {isAdmin && activeTab === "certifications" && <EvidenceGalleryView user={user} />}
        {isAdmin && activeTab === "audit" && <AuditLogView user={user} />}
      </main>
    </div>
  );
}
