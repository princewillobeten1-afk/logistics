import { Offline } from "@/app/components";
import { ClaimsWorkspace } from "@/components/claims/claims-workspace";
import { LiabilityCalculator } from "@/components/claims/liability-calculator";
import { currentUser, may } from "@/lib/auth";
import { listClaims } from "@/lib/claims/store";

export const dynamic = "force-dynamic";

export default async function ClaimsPage({
  searchParams,
}: {
  searchParams: Promise<{ ref?: string }>;
}) {
  const [user, { ref }] = await Promise.all([currentUser(), searchParams]);
  if (!user) return null;
  const canEdit = may(user.role, "EDIT_SHIPMENT") || may(user.role, "ADMINISTER") || may(user.role, "APPROVE");

  try {
    const claims = await listClaims(user.orgId);
    return (
      <>
        <div className="page-head">
          <h1>Cargo Claims &amp; Recovery</h1>
          <p>
            Track damage, loss, shortage, delay, and temperature excursion claims
            from intake through carrier recovery and settlement.
          </p>
        </div>
        <LiabilityCalculator />
        <ClaimsWorkspace initialClaims={claims} canEdit={canEdit} initialShipmentRef={ref || ""} />
      </>
    );
  } catch (err) {
    return (
      <>
        <div className="page-head"><h1>Cargo Claims</h1></div>
        <Offline error={err instanceof Error ? err.message : String(err)} />
      </>
    );
  }
}
