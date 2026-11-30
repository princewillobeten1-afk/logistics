"use client";

import { useState } from "react";
import {
  UserPlus,
  Copy,
  Check,
  ShieldCheck,
  UserX,
  RotateCcw,
  Users,
  Mail,
  Building2,
} from "lucide-react";
import type { Role } from "@/lib/auth";
import type { WorkspaceDepartment } from "@/lib/tenant-guard";
import type {
  WorkspaceMember,
  WorkspaceInvitation,
} from "@/lib/workspace-admin";

const ALL_DEPARTMENTS: { code: WorkspaceDepartment; label: string }[] = [
  { code: "FLEET", label: "Fleet" },
  { code: "WAREHOUSE", label: "Warehouse" },
  { code: "FREIGHT", label: "Freight & Carriers" },
  { code: "ORDERS", label: "Orders" },
  { code: "SHIPMENTS", label: "Shipments" },
  { code: "FINANCE", label: "Finance" },
  { code: "CUSTOMERS", label: "Customer Service" },
  { code: "COMPLIANCE", label: "Compliance & Customs" },
  { code: "ANALYTICS", label: "Analytics & BI" },
];

const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Admin — Full workspace & settings",
  APPROVER: "Approver — Financial & exception sign-off",
  DISPATCHER: "Operator — Assigned scope execution",
  VIEWER: "Viewer — Read-only within scope",
};

interface Props {
  initialMembers: WorkspaceMember[];
  initialInvitations: WorkspaceInvitation[];
  currentUserId: string;
  origin: string;
}

export function TeamAccessPanel({
  initialMembers,
  initialInvitations,
  currentUserId,
  origin,
}: Props) {
  const [members, setMembers] = useState<WorkspaceMember[]>(initialMembers);
  const [invitations, setInvitations] =
    useState<WorkspaceInvitation[]>(initialInvitations);

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("DISPATCHER");
  const [departments, setDepartments] = useState<WorkspaceDepartment[]>([]);
  const [branchInput, setBranchInput] = useState("");
  const [expiresHours, setExpiresHours] = useState(72);
  const [inviting, setInviting] = useState(false);

  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: "ok" | "err";
    text: string;
  } | null>(null);

  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editRole, setEditRole] = useState<Role>("DISPATCHER");
  const [editDepartments, setEditDepartments] = useState<WorkspaceDepartment[]>(
    [],
  );
  const [editBranches, setEditBranches] = useState("");
  const [savingMemberId, setSavingMemberId] = useState<string | null>(null);

  function toggleDept(
    list: WorkspaceDepartment[],
    code: WorkspaceDepartment,
  ): WorkspaceDepartment[] {
    return list.includes(code)
      ? list.filter((d) => d !== code)
      : [...list, code];
  }

  async function refreshTeam() {
    const res = await fetch("/api/workspace/team");
    if (!res.ok) return;
    const data = (await res.json()) as {
      members?: WorkspaceMember[];
      invitations?: WorkspaceInvitation[];
    };
    if (data.members) setMembers(data.members);
    if (data.invitations) setInvitations(data.invitations);
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setInviting(true);
    setNotice(null);
    setLatestInviteUrl(null);
    try {
      const branchCodes = branchInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/workspace/invites", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          email,
          role,
          departments: role === "ADMIN" ? [] : departments,
          branchCodes: role === "ADMIN" ? [] : branchCodes,
          expiresInHours: expiresHours,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        invitation?: WorkspaceInvitation;
        invitePath?: string;
      };
      if (!res.ok || !data.ok || !data.invitation) {
        setNotice({
          tone: "err",
          text: data.error ?? "Failed to create team invitation.",
        });
        return;
      }
      const url = data.invitePath ? `${origin}${data.invitePath}` : null;
      if (url) setLatestInviteUrl(url);
      setEmail("");
      setDepartments([]);
      setBranchInput("");
      setNotice({
        tone: "ok",
        text: `Invitation created for ${data.invitation.email}. Share the one-time onboarding link below.`,
      });
      await refreshTeam();
    } catch {
      setNotice({
        tone: "err",
        text: "Network error while creating invitation.",
      });
    } finally {
      setInviting(false);
    }
  }

  function startEditMember(m: WorkspaceMember) {
    setEditingMemberId(m.id);
    setEditRole(m.role);
    setEditDepartments(m.departments);
    setEditBranches(m.branchCodes.join(", "));
  }

  async function saveMemberAccess(userId: string) {
    setSavingMemberId(userId);
    setNotice(null);
    try {
      const branchCodes = editBranches
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/workspace/team", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          userId,
          role: editRole,
          departments: editRole === "ADMIN" ? [] : editDepartments,
          branchCodes: editRole === "ADMIN" ? [] : branchCodes,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setNotice({
          tone: "err",
          text: data.error ?? "Could not update member access.",
        });
        return;
      }
      setEditingMemberId(null);
      setNotice({ tone: "ok", text: "Member access permissions updated." });
      await refreshTeam();
    } finally {
      setSavingMemberId(null);
    }
  }

  async function toggleMemberStatus(m: WorkspaceMember) {
    setSavingMemberId(m.id);
    setNotice(null);
    try {
      const nextActive = !m.active;
      const res = await fetch("/api/workspace/team", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({ userId: m.id, active: nextActive }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setNotice({
          tone: "err",
          text: data.error ?? "Could not change member status.",
        });
        return;
      }
      setNotice({
        tone: "ok",
        text: !nextActive
          ? `${m.email} deactivated and active sessions revoked.`
          : `${m.email} reactivated.`,
      });
      await refreshTeam();
    } finally {
      setSavingMemberId(null);
    }
  }

  async function revokeInvite(invitationId: string) {
    setNotice(null);
    const res = await fetch(
      `/api/workspace/invites?id=${encodeURIComponent(invitationId)}`,
      {
        method: "DELETE",
        headers: {
          "X-Requested-With": "XMLHttpRequest",
        },
      },
    );
    if (res.ok) {
      setNotice({ tone: "ok", text: "Invitation revoked." });
      await refreshTeam();
    }
  }

  function copyLink(tokenOrUrl: string, fullUrl: string) {
    navigator.clipboard.writeText(fullUrl);
    setCopiedToken(tokenOrUrl);
    setTimeout(() => setCopiedToken(null), 2000);
  }

  return (
    <div className="ws-panel-stack">
      {notice ? (
        <div role="status" className="biz-notice" data-tone={notice.tone}>
          {notice.text}
        </div>
      ) : null}

      {latestInviteUrl ? (
        <div className="ws-invite-banner">
          <div className="ws-invite-banner-head">
            <span className="ws-invite-banner-title">
              One-Time Workspace Onboarding Link
            </span>
            <button
              type="button"
              onClick={() => copyLink("latest", latestInviteUrl)}
              className="ws-btn ws-btn-sm"
            >
              {copiedToken === "latest" ? (
                <Check size={13} strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <Copy size={13} strokeWidth={2} aria-hidden="true" />
              )}
              <span>{copiedToken === "latest" ? "Copied" : "Copy link"}</span>
            </button>
          </div>
          <code className="ws-invite-banner-code">{latestInviteUrl}</code>
        </div>
      ) : null}

      {/* 1. Invite New Team Member Form */}
      <form onSubmit={handleInvite} className="ws-card">
        <div className="ws-card-head">
          <div className="ws-card-title-group">
            <div className="ws-card-title">
              <UserPlus size={16} strokeWidth={1.85} aria-hidden="true" />
              <span>Invite Team Member to This Workspace</span>
            </div>
            <p className="ws-card-sub">
              Generate a scoped onboarding link bound exclusively to this
              organisation&apos;s tenant boundary.
            </p>
          </div>
        </div>

        <div className="ws-form-grid-3">
          <div className="ws-field">
            <div className="ws-field-head">
              <label htmlFor="team-invite-email" className="ws-field-label">
                Work email
              </label>
            </div>
            <input
              id="team-invite-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colleague@company.com"
              className="ws-input"
            />
          </div>

          <div className="ws-field">
            <div className="ws-field-head">
              <label htmlFor="team-invite-role" className="ws-field-label">
                Role &amp; authority level
              </label>
            </div>
            <select
              id="team-invite-role"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="ws-select"
            >
              {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>

          <div className="ws-field">
            <div className="ws-field-head">
              <label htmlFor="team-invite-expiry" className="ws-field-label">
                Expires in (hours)
              </label>
            </div>
            <input
              id="team-invite-expiry"
              type="number"
              min={1}
              max={720}
              value={expiresHours}
              onChange={(e) => setExpiresHours(Number(e.target.value) || 72)}
              className="ws-input mono"
            />
          </div>
        </div>

        {role !== "ADMIN" ? (
          <div className="ws-scope-grid">
            <div className="ws-dept-section">
              <div className="ws-field-head">
                <span className="ws-field-label">Department access</span>
                <span className="ws-field-hint">
                  Leave unchecked for all workspace departments
                </span>
              </div>
              <div className="ws-dept-grid">
                {ALL_DEPARTMENTS.map((d) => {
                  const checked = departments.includes(d.code);
                  return (
                    <label
                      key={d.code}
                      className="ws-dept-chip"
                      data-checked={checked}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setDepartments((prev) => toggleDept(prev, d.code))
                        }
                      />
                      <span>{d.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="ws-field">
              <div className="ws-field-head">
                <label htmlFor="team-invite-branches" className="ws-field-label">
                  Branch / Warehouse scope
                </label>
                <span className="ws-field-hint">
                  Comma-separated codes · optional
                </span>
              </div>
              <input
                id="team-invite-branches"
                type="text"
                value={branchInput}
                onChange={(e) => setBranchInput(e.target.value)}
                placeholder="e.g. LOS-HQ, ABJ-WH1 (leave blank for all branches)"
                className="ws-input mono"
              />
              <span className="ws-field-subnote">
                Restricts shipment, warehouse, and order visibility to specific
                branch or facility codes.
              </span>
            </div>
          </div>
        ) : null}

        <div className="ws-card-foot">
          <span className="ws-foot-note">
            <Building2 size={13} strokeWidth={2} aria-hidden="true" />
            <span>
              Each email address can belong to only one workspace on the
              platform.
            </span>
          </span>
          <button
            type="submit"
            disabled={inviting}
            className="ws-btn ws-btn-primary"
          >
            <UserPlus size={14} strokeWidth={2} aria-hidden="true" />
            <span>
              {inviting ? "Creating invite..." : "Create Invite Link"}
            </span>
          </button>
        </div>
      </form>

      {/* 2. Active & Deactivated Team Members */}
      <div className="ws-card ws-card-flush">
        <div className="ws-table-head">
          <div className="ws-card-title">
            <Users size={16} strokeWidth={1.85} aria-hidden="true" />
            <span>Workspace Team Members</span>
          </div>
          <span className="ws-card-meta">
            {members.length} total · {members.filter((m) => m.active).length}{" "}
            active
          </span>
        </div>

        <div
          className="scroller"
          tabIndex={0}
          role="region"
          aria-label="Workspace team members"
        >
          <table>
            <thead>
              <tr>
                <th scope="col">Member</th>
                <th scope="col">Role</th>
                <th scope="col">Departments</th>
                <th scope="col">Branches</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const isSelf = m.id === currentUserId;
                const isEditing = editingMemberId === m.id;
                const isBusy = savingMemberId === m.id;
                return (
                  <tr key={m.id}>
                    <td>
                      <div className="ws-member-name">
                        <strong>{m.name ?? m.email}</strong>
                        {isSelf ? (
                          <span className="ws-self-tag">you</span>
                        ) : null}
                      </div>
                      <div className="ws-member-email">{m.email}</div>
                    </td>
                    <td>
                      {isEditing ? (
                        <select
                          aria-label={`Role for ${m.name ?? m.email}`}
                          value={editRole}
                          onChange={(e) => setEditRole(e.target.value as Role)}
                          className="ws-select ws-select-sm"
                        >
                          {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="ref">{m.role}</span>
                      )}
                    </td>
                    <td>
                      {isEditing && editRole !== "ADMIN" ? (
                        <div className="ws-inline-edit-dept">
                          {ALL_DEPARTMENTS.map((d) => {
                            const checked = editDepartments.includes(d.code);
                            return (
                              <label
                                key={d.code}
                                className="ws-dept-chip ws-dept-chip-sm"
                                data-checked={checked}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setEditDepartments((prev) =>
                                      toggleDept(prev, d.code),
                                    )
                                  }
                                />
                                <span>{d.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      ) : m.role === "ADMIN" || m.departments.length === 0 ? (
                        <span className="text-muted">All departments</span>
                      ) : (
                        <div className="ws-scope-chips">
                          {m.departments.map((dept) => (
                            <span key={dept} className="ws-scope-chip">
                              {dept}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      {isEditing && editRole !== "ADMIN" ? (
                        <input
                          type="text"
                          aria-label={`Branch scope for ${m.name ?? m.email}`}
                          value={editBranches}
                          onChange={(e) => setEditBranches(e.target.value)}
                          placeholder="All branches"
                          className="ws-input ws-input-sm mono"
                        />
                      ) : m.role === "ADMIN" || m.branchCodes.length === 0 ? (
                        <span className="text-muted">All branches</span>
                      ) : (
                        <div className="ws-scope-chips">
                          {m.branchCodes.map((b) => (
                            <span key={b} className="ws-scope-chip mono">
                              {b}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className="pill"
                        data-tone={m.active ? "ok" : "crit"}
                      >
                        {m.active ? "ACTIVE" : "DEACTIVATED"}
                      </span>
                    </td>
                    <td>
                      <div className="ws-inline-actions">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => saveMemberAccess(m.id)}
                              className="ws-btn ws-btn-primary ws-btn-sm"
                            >
                              <Check
                                size={13}
                                strokeWidth={2.2}
                                aria-hidden="true"
                              />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMemberId(null)}
                              className="ws-btn ws-btn-sm"
                            >
                              <span>Cancel</span>
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => startEditMember(m)}
                              className="ws-btn ws-btn-sm"
                            >
                              <ShieldCheck
                                size={13}
                                strokeWidth={2}
                                aria-hidden="true"
                              />
                              <span>Permissions</span>
                            </button>
                            {!isSelf ? (
                              m.active ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => toggleMemberStatus(m)}
                                  className="ws-btn ws-btn-danger ws-btn-sm"
                                >
                                  <UserX
                                    size={13}
                                    strokeWidth={2}
                                    aria-hidden="true"
                                  />
                                  <span>Revoke</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => toggleMemberStatus(m)}
                                  className="ws-btn ws-btn-sm"
                                >
                                  <RotateCcw
                                    size={13}
                                    strokeWidth={2}
                                    aria-hidden="true"
                                  />
                                  <span>Reactivate</span>
                                </button>
                              )
                            ) : null}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Pending & Historical Invitations */}
      {invitations.length > 0 ? (
        <div className="ws-card ws-card-flush">
          <div className="ws-table-head">
            <div className="ws-card-title">
              <Mail size={16} strokeWidth={1.85} aria-hidden="true" />
              <span>Team Invitations</span>
            </div>
            <span className="ws-card-meta">
              {invitations.filter((i) => i.status === "PENDING").length} pending
            </span>
          </div>

          <div
            className="scroller"
            tabIndex={0}
            role="region"
            aria-label="Workspace invitations"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Scope</th>
                  <th scope="col">Status</th>
                  <th scope="col">Expires</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {invitations.map((inv) => (
                  <tr key={inv.id}>
                    <td className="ref">{inv.email}</td>
                    <td className="ref">{inv.role}</td>
                    <td className="text-muted">
                      {inv.role === "ADMIN"
                        ? "Full workspace"
                        : [
                            inv.departments.length
                              ? inv.departments.join(", ")
                              : "All depts",
                            inv.branchCodes.length
                              ? inv.branchCodes.join(", ")
                              : "All branches",
                          ].join(" · ")}
                    </td>
                    <td>
                      <span
                        className="pill"
                        data-tone={
                          inv.status === "ACCEPTED"
                            ? "ok"
                            : inv.status === "PENDING"
                              ? "warn"
                              : "neutral"
                        }
                      >
                        {inv.status}
                      </span>
                    </td>
                    <td className="num text-muted">
                      {new Date(inv.expiresAt).toLocaleDateString()}
                    </td>
                    <td>
                      {inv.status === "PENDING" ? (
                        <div className="ws-inline-actions">
                          <button
                            type="button"
                            onClick={() => revokeInvite(inv.id)}
                            className="ws-btn ws-btn-danger ws-btn-sm"
                          >
                            <span>Revoke</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
