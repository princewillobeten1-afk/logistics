"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  Building2,
  Compass,
  Mail,
  Phone,
  Plus,
  Save,
  Search,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { Pill } from "@/app/components";
import { AddCustomerForm } from "@/components/network-crud";
import { dispatchOpenOnboarding } from "@/components/onboarding-modal";
import { formatStateLabel } from "@/lib/view-helpers";
import type { CustomerRow } from "@/lib/queries";
import type { ThirdPartyClientRecord } from "@/lib/verticals/freight-and-3pl";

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

function safeEmailHref(raw?: string): string | null {
  const email = (raw ?? "").trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return `mailto:${email}`;
}

function safePhoneHref(raw?: string): string | null {
  const phone = (raw ?? "").trim();
  const cleaned = phone.replace(/[^\d+]/g, "");
  if (cleaned.length < 5) return null;
  return `tel:${cleaned}`;
}

export function ProfileClient({
  initialProfile,
  customers,
  thirdPartyClients,
  canEditCustomers,
  canRenameOrg,
}: {
  initialProfile: WorkspaceProfileSummary;
  customers: CustomerRow[];
  thirdPartyClients: ThirdPartyClientRecord[];
  canEditCustomers: boolean;
  canRenameOrg: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialProfile.name);
  const [orgName, setOrgName] = useState(initialProfile.orgName);
  const [saving, setSaving] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [queryText, setQueryText] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "AT_RISK" | "INACTIVE">("ALL");
  const [showAddCustomer, setShowAddCustomer] = useState(false);

  const stats = useMemo(() => {
    const activeCount = customers.filter((c) => c.active).length;
    const atRiskCount = customers.filter((c) => Number(c.late) > 0).length;
    const totalShipments = customers.reduce((sum, c) => sum + Number(c.total || 0), 0);
    const openShipments = customers.reduce((sum, c) => sum + Number(c.open || 0), 0);
    return { activeCount, atRiskCount, totalShipments, openShipments };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter === "ACTIVE" && !c.active) return false;
      if (statusFilter === "INACTIVE" && c.active) return false;
      if (statusFilter === "AT_RISK" && Number(c.late) === 0) return false;
      if (!q) return true;
      const contactHay = (c.contacts ?? [])
        .map((ct) => `${ct.name ?? ""} ${ct.email ?? ""} ${ct.phone ?? ""} ${ct.role ?? ""}`)
        .join(" ");
      const hay = `${c.code} ${c.name} ${c.payment_terms ?? ""} ${c.default_currency} ${contactHay}`.toLowerCase();
      return hay.includes(q);
    });
  }, [customers, queryText, statusFilter]);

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
    <>
      <dl className="tiles" aria-label="Customer and workspace summary">
        <div className="tile">
          <dt>Customer Accounts</dt>
          <dd>{customers.length.toLocaleString()}</dd>
        </div>
        <div className="tile ok">
          <dt>Active Accounts</dt>
          <dd>{stats.activeCount.toLocaleString()}</dd>
        </div>
        <div className="tile">
          <dt>Open Shipments</dt>
          <dd>{stats.openShipments.toLocaleString()}</dd>
        </div>
        <div className={`tile${stats.atRiskCount > 0 ? " alert" : ""}`}>
          <dt>SLA At-Risk Accounts</dt>
          <dd>{stats.atRiskCount.toLocaleString()}</dd>
        </div>
      </dl>

      <div className="grid-2" style={{ marginBottom: "1.5rem" }}>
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

      <section className="panel" style={{ marginBottom: "1.5rem" }}>
        <header>
          <h2>Customer directory &amp; contact details</h2>
          <div className="row-center" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
            {canEditCustomers ? (
              <button
                type="button"
                className="btn-ghost-sm row-center"
                onClick={() => setShowAddCustomer((v) => !v)}
              >
                <Plus size={13} strokeWidth={2} aria-hidden="true" />
                <span>{showAddCustomer ? "Hide new customer" : "Add customer"}</span>
              </button>
            ) : null}
            <Link href="/customers" className="btn-ghost-sm row-center">
              <Users size={13} strokeWidth={2} aria-hidden="true" />
              <span>Full directory</span>
            </Link>
          </div>
        </header>

        {showAddCustomer && canEditCustomers ? (
          <div className="body" style={{ borderBottom: "1px solid var(--rule)" }}>
            <AddCustomerForm />
          </div>
        ) : null}

        <div className="prof-filter-bar">
          <label className="prof-search-wrap" aria-label="Search customer details">
            <Search size={14} strokeWidth={1.85} aria-hidden="true" />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search customer code, company, contact name, email, phone, or terms…"
            />
          </label>
          <div className="prof-segmented" role="group" aria-label="Filter customer status">
            {(
              [
                { id: "ALL", label: `All (${customers.length})` },
                { id: "ACTIVE", label: `Active (${stats.activeCount})` },
                { id: "AT_RISK", label: `At SLA risk (${stats.atRiskCount})` },
                { id: "INACTIVE", label: `Inactive (${customers.length - stats.activeCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className="prof-seg-btn"
                aria-pressed={statusFilter === tab.id}
                onClick={() => setStatusFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredCustomers.length === 0 ? (
          <div className="body">
            <p className="text-muted text-sm" style={{ margin: 0 }}>
              {customers.length === 0
                ? "No customer accounts have been created in this workspace yet."
                : "No customer accounts match your current search or filter."}
            </p>
          </div>
        ) : (
          <div className="scroller" tabIndex={0} role="region" aria-label="Customer accounts and contacts">
            <table>
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Customer &amp; SLA</th>
                  <th scope="col">Primary Contact</th>
                  <th scope="col">Email &amp; Phone</th>
                  <th scope="col">Terms &amp; Currency</th>
                  <th scope="col">Shipments</th>
                  <th scope="col">Status</th>
                  <th scope="col">Profile</th>
                </tr>
              </thead>
              <tbody>
                {filteredCustomers.map((c) => {
                  const primary = c.contacts?.[0];
                  const extraContacts = Math.max(0, (c.contacts?.length ?? 0) - 1);
                  const mailHref = safeEmailHref(primary?.email);
                  const telHref = safePhoneHref(primary?.phone);
                  return (
                    <tr key={c.id}>
                      <td className="ref">
                        <Link href={`/customers/${encodeURIComponent(c.code)}`}>
                          {c.code}
                        </Link>
                      </td>
                      <td>
                        <Link
                          href={`/customers/${encodeURIComponent(c.code)}`}
                          style={{ fontWeight: 600, color: "var(--ink)" }}
                        >
                          {c.name}
                        </Link>
                        <div className="text-xs text-faint">
                          {c.sla_hours ? `${c.sla_hours}h SLA` : "Order-driven SLA"}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>
                          {primary?.name || "Unassigned"}
                        </div>
                        <div className="text-xs text-faint">
                          {primary?.role ? formatStateLabel(primary.role) : "Contact"}
                          {extraContacts > 0 ? ` · +${extraContacts} more` : ""}
                        </div>
                      </td>
                      <td>
                        <div className="prof-contact-cell">
                          {mailHref ? (
                            <a href={mailHref} className="row-center text-xs">
                              <Mail size={12} strokeWidth={1.85} aria-hidden="true" />
                              <span>{primary?.email}</span>
                            </a>
                          ) : (
                            <span className="text-xs text-faint">No email</span>
                          )}
                          {telHref ? (
                            <a href={telHref} className="row-center text-xs text-muted">
                              <Phone size={12} strokeWidth={1.85} aria-hidden="true" />
                              <span>{primary?.phone}</span>
                            </a>
                          ) : (
                            <span className="text-xs text-faint">No phone</span>
                          )}
                        </div>
                      </td>
                      <td className="text-muted">
                        <div>{c.payment_terms ?? "Net 30"}</div>
                        <div className="text-xs text-faint font-mono">{c.default_currency}</div>
                      </td>
                      <td className="num">
                        <div>{c.total} total</div>
                        <div className="text-xs text-faint">
                          {c.open} open
                          {Number(c.late) > 0 ? ` · ${c.late} late` : ""}
                        </div>
                      </td>
                      <td>
                        {Number(c.late) > 0 ? (
                          <Pill state="ALERT" />
                        ) : (
                          <Pill state={c.active ? "ACTIVE" : "INACTIVE"} />
                        )}
                      </td>
                      <td>
                        <Link
                          href={`/customers/${encodeURIComponent(c.code)}`}
                          className="btn-ghost-sm row-center"
                          style={{ width: "fit-content" }}
                        >
                          <span>Open</span>
                          <ArrowRight size={12} strokeWidth={2} aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {thirdPartyClients.length > 0 ? (
        <section className="panel">
          <header>
            <h2>3PL client accounts</h2>
            <span className="hint">{thirdPartyClients.length} client accounts</span>
          </header>
          <div className="scroller" tabIndex={0} role="region" aria-label="3PL client accounts">
            <table>
              <thead>
                <tr>
                  <th scope="col">Client Code</th>
                  <th scope="col">Name</th>
                  <th scope="col">Contact Email</th>
                  <th scope="col">Billing Model</th>
                  <th scope="col">SLA Hours</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {thirdPartyClients.map((client) => {
                  const mailHref = safeEmailHref(client.contactEmail ?? undefined);
                  return (
                    <tr key={client.id}>
                      <td className="ref font-mono">{client.clientCode}</td>
                      <td>
                        <span className="row-center" style={{ gap: "0.4rem" }}>
                          <Building2 size={14} strokeWidth={1.75} aria-hidden="true" />
                          <strong>{client.clientName}</strong>
                        </span>
                      </td>
                      <td>
                        {mailHref ? (
                          <a href={mailHref} className="text-xs">{client.contactEmail}</a>
                        ) : (
                          <span className="text-faint">—</span>
                        )}
                      </td>
                      <td className="text-muted">{formatStateLabel(client.billingModel)}</td>
                      <td className="num">{client.slaHours} h</td>
                      <td>
                        <Pill state={client.active ? "ACTIVE" : "INACTIVE"} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <div className="prof-footnote text-xs text-faint row-center">
        <UserCheck size={14} strokeWidth={1.85} aria-hidden="true" />
        <span>
          Click any customer code or &ldquo;Open&rdquo; to edit billing terms, SLA targets, and full contact lists.
        </span>
      </div>
    </>
  );
}
