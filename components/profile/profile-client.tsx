"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Compass,
  Save,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { dispatchOpenOnboarding } from "@/components/onboarding-modal";
import { formatStateLabel } from "@/lib/view-helpers";

export type WorkspaceProfileSummary = {
  id: string;
  email: string;
  name: string;
  role: string;
  orgId: string;
  orgName: string;
  departments: string[];
  branchCodes: string[];
  createdAtLabel: string | null;
  lastLoginLabel: string | null;
  tierLabel: string;
  archetypeLabel: string;
  transportModes: string[];
};

export function ProfileClient({
  initialProfile,
  canRenameOrg,
}: {
  initialProfile: WorkspaceProfileSummary;
  canRenameOrg: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialProfile.name);
  const [orgName, setOrgName] = useState(initialProfile.orgName);
  const [saving, setSaving] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleProfileSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    setProfileNotice(null);

    const trimmedName = name.trim();
    const trimmedOrg = orgName.trim();
    if (trimmedName.length < 2) {
      setProfileNotice({ ok: false, text: "Display name must be at least 2 characters." });
      return;
    }
    if (canRenameOrg && trimmedOrg.length < 2) {
      setProfileNotice({ ok: false, text: "Company name must be at least 2 characters." });
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/workspace/profile", {
        method: "PATCH",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          name: trimmedName,
          ...(canRenameOrg ? { orgName: trimmedOrg } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        profile?: { name?: string; orgName?: string };
      };
      if (!res.ok || !data.ok) {
        setProfileNotice({
          ok: false,
          text: data.error ?? "Could not update profile details.",
        });
        return;
      }
      setProfileNotice({ ok: true, text: "Profile details saved." });
      router.refresh();
    } catch {
      setProfileNotice({ ok: false, text: "Unable to reach the workspace service." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid-2">
      <section className="panel">
        <header>
          <h2>Operator &amp; company profile</h2>
          <span className="hint">{initialProfile.role}</span>
        </header>
        <div className="body">
          <form className="intake-form" onSubmit={handleProfileSubmit}>
            <div className="intake-grid">
              <label htmlFor="prof-name">
                <span>Full name</span>
                <input
                  id="prof-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your display name"
                  required
                />
              </label>
              <label htmlFor="prof-email">
                <span>Work email</span>
                <input
                  id="prof-email"
                  value={initialProfile.email}
                  disabled
                  readOnly
                />
              </label>
              <label htmlFor="prof-org">
                <span>Company / Workspace</span>
                <input
                  id="prof-org"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  disabled={!canRenameOrg}
                  readOnly={!canRenameOrg}
                  required
                />
              </label>
              <label htmlFor="prof-role">
                <span>Access role</span>
                <input
                  id="prof-role"
                  value={formatStateLabel(initialProfile.role)}
                  disabled
                  readOnly
                />
              </label>
            </div>
            <div className="intake-footer">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                <Save size={14} strokeWidth={2} aria-hidden="true" />
                <span>{saving ? "Saving…" : "Save profile"}</span>
              </button>
              {profileNotice ? (
                <span
                  className={profileNotice.ok ? "text-muted text-xs" : "text-crit text-xs"}
                  role="status"
                >
                  {profileNotice.text}
                </span>
              ) : null}
            </div>
          </form>
        </div>
      </section>

      <section className="panel">
        <header>
          <h2>Workspace configuration &amp; access</h2>
          <span className="hint">{initialProfile.tierLabel}</span>
        </header>
        <div className="body">
          <dl className="kv">
            <dt>Operational mode</dt>
            <dd>{initialProfile.archetypeLabel}</dd>
            <dt>Active corridors</dt>
            <dd>
              {initialProfile.transportModes.length > 0
                ? initialProfile.transportModes.join(" · ")
                : "Road"}
            </dd>
            <dt>Departments</dt>
            <dd>
              {initialProfile.departments.length > 0
                ? initialProfile.departments.join(" · ")
                : "All departments"}
            </dd>
            <dt>Branch scope</dt>
            <dd>
              {initialProfile.branchCodes.length > 0
                ? initialProfile.branchCodes.join(" · ")
                : "All branches"}
            </dd>
            <dt>Member since</dt>
            <dd className="num">{initialProfile.createdAtLabel ?? "Active"}</dd>
            <dt>Last sign-in</dt>
            <dd className="num">{initialProfile.lastLoginLabel ?? "Current session"}</dd>
          </dl>

          <div className="prof-quick-actions">
            <Link href="/settings" className="btn">
              <Settings size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Workspace settings</span>
            </Link>
            <Link href="/forgot-password" className="btn">
              <ShieldCheck size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Reset password</span>
            </Link>
            <button
              type="button"
              className="btn"
              onClick={dispatchOpenOnboarding}
            >
              <Compass size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Replay onboarding tour</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
