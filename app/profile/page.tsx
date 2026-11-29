import { Offline } from "@/app/components";
import { ProfileClient } from "@/components/profile/profile-client";
import { requireUser } from "@/lib/auth";
import { getWorkspaceConfiguration } from "@/lib/business-config/store";
import { identityQuery } from "@/lib/db";
import { relative, when } from "@/lib/format";
import { listCustomers } from "@/lib/queries";
import { listThirdPartyClients } from "@/lib/verticals/store";
import { formatStateLabel } from "@/lib/view-helpers";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const user = await requireUser();

  let userRows, businessConfig, customers, thirdPartyClients;
  try {
    [userRows, businessConfig, customers, thirdPartyClients] = await Promise.all([
      identityQuery<{
        name: string | null;
        created_at: Date | string | null;
        last_login_at: Date | string | null;
      }>(
        `SELECT name, created_at, last_login_at
           FROM users
          WHERE id = $1 AND org_id = $2`,
        [user.id, user.orgId],
      ),
      getWorkspaceConfiguration(user.orgId),
      listCustomers(),
      listThirdPartyClients(user.orgId),
    ]);
  } catch (error) {
    return (
      <>
        <div className="page-head">
          <h1>Profile</h1>
        </div>
        <Offline error={error instanceof Error ? error.message : String(error)} />
      </>
    );
  }

  const userRecord = userRows[0];
  const cfg = businessConfig.configuration;

  return (
    <>
      <div className="page-head">
        <h1>Profile &amp; customer details</h1>
        <p>
          Manage your operator identity, workspace details, and full customer
          directory—including primary contacts, contractual SLAs, payment terms,
          and live shipment counts across your accounts.
        </p>
      </div>

      <ProfileClient
        initialProfile={{
          id: user.id,
          email: user.email,
          name: userRecord?.name ?? user.name ?? "",
          role: user.role,
          orgId: user.orgId,
          orgName: user.orgName,
          departments: user.departments,
          branchCodes: user.branchCodes,
          createdAtLabel: userRecord?.created_at ? when(userRecord.created_at) : null,
          lastLoginLabel: userRecord?.last_login_at ? relative(userRecord.last_login_at) : null,
          tierLabel: formatStateLabel(cfg.classification.tier),
          archetypeLabel: formatStateLabel(cfg.classification.archetype),
          transportModes: cfg.profile.transportModes,
        }}
        customers={customers}
        thirdPartyClients={thirdPartyClients}
        canEditCustomers={user.role !== "VIEWER"}
        canRenameOrg={user.role === "ADMIN"}
      />
    </>
  );
}
