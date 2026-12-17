import Link from "next/link";
import { headers } from "next/headers";
import { Empty, Offline, Panel, Pill } from "@/app/components";
import { ChannelCards } from "@/app/settings/channels";
import { listChannels } from "@/app/settings/channel-actions";
import { BusinessConfigurationPanel } from "@/components/settings/business-configuration-panel";
import { SlackOpsPanel } from "@/components/settings/slack-ops-panel";
import { TeamAccessPanel } from "@/components/settings/team-access-panel";
import { WorkspaceSecurityPanel } from "@/components/settings/workspace-security-panel";
import { currentUser } from "@/lib/auth";
import { getWorkspaceConfiguration } from "@/lib/business-config/store";
import { getWorkspaceSlackConfig } from "@/lib/dispatch/handover";
import { money, when } from "@/lib/format";
import { isMailConfigured } from "@/lib/mail";
import { activePolicy, currencies } from "@/lib/queries";
import {
  getWorkspaceSecurityProfile,
  listTeamInvitations,
  listWorkspaceMembers,
} from "@/lib/workspace-admin";

export const dynamic = "force-dynamic";

export default async function Settings() {
  // The widget snippet must point at wherever this dashboard is actually
  // served from, not a hardcoded localhost.
  const head = await headers();
  const origin = `${head.get("x-forwarded-proto") ?? "http"}://${
    head.get("host") ?? "localhost:3000"
  }`;
  const keyConfigured = Boolean(process.env.CREDENTIALS_KEY);

  const user = await currentUser();
  const isAdmin = user?.role === "ADMIN";
  let policy,
    currencyList,
    channels,
    teamMembers,
    teamInvitations,
    workspaceSecurity,
    businessConfig,
    slackConfig;
  try {
    [
      policy,
      currencyList,
      channels,
      teamMembers,
      teamInvitations,
      workspaceSecurity,
      businessConfig,
      slackConfig,
    ] = await Promise.all([
      activePolicy(),
      currencies(),
      listChannels(),
      user && isAdmin ? listWorkspaceMembers(user.orgId) : Promise.resolve([]),
      user && isAdmin ? listTeamInvitations(user.orgId) : Promise.resolve([]),
      user && isAdmin
        ? getWorkspaceSecurityProfile(user.orgId)
        : Promise.resolve(null),
      user ? getWorkspaceConfiguration(user.orgId) : Promise.resolve(null),
      user && isAdmin ? getWorkspaceSlackConfig(user.orgId) : Promise.resolve(null),
    ]);
  } catch (error) {
    return (
      <>
        <div className="page-head">
          <h1>Settings and integrations</h1>
        </div>
        <Offline error={error instanceof Error ? error.message : String(error)} />
      </>
    );
  }

  const rules = (policy?.rules ?? {}) as Record<string, any>;
  const actions = (rules.actions ?? {}) as Record<string, any>;
  const triggers = (rules.require_approval_when ?? {}) as Record<string, unknown>;
  const base = (rules.base_currency as string) ?? "NGN";
  const maxAge = Number(rules.fx_max_age_hours ?? 24);

  return (
    <>
      <div className="page-head">
        <h1>Settings and integrations</h1>
        <p>
          Configure customer support channels, versioned spending thresholds,
          and supported currencies. To connect external company
          ERP, TMS, WMS, EDI, or webhook feeds, open{" "}
          <Link href="/integrations" className="auth-link">
            System integrations
          </Link>
          .
        </p>
      </div>

      {user && businessConfig ? (
        <Panel
          title="Business classification & feature entitlements"
          hint={`${businessConfig.configuration.classification.tier} · ${businessConfig.configuration.classification.archetype.replace(/_/g, " ")}`}
        >
          <BusinessConfigurationPanel
            initialBundle={businessConfig}
            canEdit={isAdmin}
          />
        </Panel>
      ) : null}

      {user && isAdmin ? (
        <>
          <Panel
            title="Team & access control"
            hint={`${teamMembers.length} member${teamMembers.length === 1 ? "" : "s"} · single workspace per email`}
          >
            <TeamAccessPanel
              initialMembers={teamMembers}
              initialInvitations={teamInvitations}
              currentUserId={user.id}
              origin={origin}
            />
          </Panel>

          {workspaceSecurity && (
            <Panel
              title="Workspace webhook & intake security"
              hint="per-workspace signed endpoints and API keys"
            >
              <WorkspaceSecurityPanel
                initialSecurity={workspaceSecurity}
                origin={origin}
              />
            </Panel>
          )}

          {slackConfig && (
            <Panel
              title="Internal team & Slack dispatch alerts"
              hint={slackConfig.configured ? `connected · ${slackConfig.channelLabel ?? "#ops-dispatch"}` : "in-app bell + email + optional Slack"}
            >
              <SlackOpsPanel
                initialConfig={slackConfig}
                mailConfigured={isMailConfigured()}
              />
            </Panel>
          )}
        </>
      ) : user ? (
        <Panel title="Your workspace access scope" hint={user.orgName}>
          <dl className="kv">
            <dt>Role</dt>
            <dd className="ref">{user.role}</dd>
            <dt>Departments</dt>
            <dd>
              {user.departments.length > 0
                ? user.departments.join(", ")
                : "All workspace departments"}
            </dd>
            <dt>Branches</dt>
            <dd>
              {user.branchCodes.length > 0
                ? user.branchCodes.join(", ")
                : "All workspace branches"}
            </dd>
          </dl>
        </Panel>
      ) : null}

      <Panel
        title="Customer channels"
        hint="how customers reach your support agent"
      >
        <p className="prose" style={{ marginBottom: 16 }}>
          Customers never see this dashboard. They message one of these
          channels, and the support agent answers on whichever one they used —
          from live shipment data, and only ever about their own shipment.
        </p>
        <ChannelCards
          channels={channels}
          keyConfigured={keyConfigured}
          origin={origin}
          webhookToken={workspaceSecurity?.webhookToken ?? null}
        />
      </Panel>

      <Panel
        title="Active policy"
        hint={policy ? `version ${policy.version} · ${policy.name}` : "none"}
      >
        {!policy ? (
          <Empty
            message="No spending rules configured"
            hint="Until rules exist, nothing that costs money is allowed to proceed on its own — every booking waits for a person. Ask your administrator to configure them."
          />
        ) : (
          <dl className="kv">
            <dt>Base currency</dt>
            <dd>
              {base}{" "}
              <span className="text-faint">
                — all amounts convert here before comparison
              </span>
            </dd>
            <dt>Max FX age</dt>
            <dd>
              {maxAge} h{" "}
              <span className="text-faint">
                — rates older than this require manual review
              </span>
            </dd>
            <dt>Auto-execute tiers</dt>
            <dd className="num">
              {(rules.auto_execute_tiers as number[])?.join(", ") ?? "—"}
            </dd>
            <dt>Default rule</dt>
            <dd>
              <Pill state={String(rules.default_decision ?? "REQUIRE_APPROVAL")} />
            </dd>
            <dt>Effective since</dt>
            <dd>{when(policy.created_at)}</dd>
          </dl>
        )}
      </Panel>

      <div className="grid-2">
        <Panel title="Spend caps" hint="per action" flush>
          {Object.keys(actions).length === 0 ? (
            <Empty
              message="No spend caps configured"
              hint="Per-action spending limits will appear once an active policy is published."
            />
          ) : (
            <div
              className="scroller"
              tabIndex={0}
              role="region"
              aria-label="Spend caps"
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">Action</th>
                    <th scope="col">Auto-approve below</th>
                    <th scope="col">Hard ceiling</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(actions).map(([action, rule]) => (
                    <tr key={action}>
                      <td className="ref">{action}</td>
                      <td className="num">
                        {rule.auto_approve_below_minor === null ? (
                          <span className="text-warn">never automatic</span>
                        ) : rule.auto_approve_below_minor === 0 ? (
                          <span className="text-warn">always approved by a human</span>
                        ) : (
                          money(rule.auto_approve_below_minor, base)
                        )}
                      </td>
                      <td className="num">
                        {rule.hard_deny_above_minor
                          ? money(rule.hard_deny_above_minor, base)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Non-monetary approval triggers" hint="apply regardless of amount">
          {Object.keys(triggers).length === 0 ? (
            <Empty
              message="No approval triggers configured"
              hint="Rule-based escalation triggers appear here once a policy is active."
            />
          ) : (
            <dl className="kv">
              {Object.entries(triggers).map(([key, value]) => (
                <div key={key} style={{ display: "contents" }}>
                  <dt>{key.replace(/_/g, " ")}</dt>
                  <dd>
                    {typeof value === "boolean" ? (
                      <Pill state={value ? "OK" : "PENDING"} />
                    ) : (
                      <span className="num">{money(Number(value), base)}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Panel>
      </div>

      <Panel title="Currencies" hint="minor units are per-currency" flush>
        {currencyList.length === 0 ? (
          <Empty
            message="No currencies configured"
            hint="Supported operating currencies appear once configured in the database."
          />
        ) : (
          <div
            className="scroller"
            tabIndex={0}
            role="region"
            aria-label="Currencies"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Name</th>
                  <th scope="col">Minor units</th>
                </tr>
              </thead>
              <tbody>
                {currencyList.map((c) => (
                  <tr key={c.code}>
                    <td className="ref">{c.code}</td>
                    <td>{c.name}</td>
                    <td className="num">10^{c.minor_unit_exponent}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
