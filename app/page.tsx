import dynamicModule from "next/dynamic";
import { Offline } from "@/app/components";
import { LandingPage } from "@/components/landing/landing-page";
import { currentUser } from "@/lib/auth";
import { controlTowerSummary, deadWork } from "@/lib/queries";

const ControlTowerDashboard = dynamicModule(() =>
  import("@/components/control-tower/control-tower-dashboard").then(
    (mod) => mod.ControlTowerDashboard,
  ),
);

export const dynamic = "force-dynamic";

export default async function Overview() {
  const user = await currentUser();
  if (!user) {
    return <LandingPage isAuthenticated={false} />;
  }

  let summary, dead;
  try {
    [summary, dead] = await Promise.all([
      controlTowerSummary(),
      deadWork(),
    ]);
  } catch (error) {
    return (
      <>
        <div className="page-head">
          <h1>LogisOps</h1>
        </div>
        <Offline error={error instanceof Error ? error.message : String(error)} />
      </>
    );
  }

  return (
    <ControlTowerDashboard
      operatorName={user.name || user.email || "Operator"}
      kpis={summary.kpis}
      quoteBookingTrend={summary.quoteBookingTrend}
      modeVolumeTrend={summary.modeVolumeTrend}
      todayQuoteBookingTrend={summary.todayQuoteBookingTrend}
      todayModeVolumeTrend={summary.todayModeVolumeTrend}
      performanceTrend7d={summary.performanceTrend7d}
      shipments={summary.shipments}
      locations={summary.locations}
      deadCount={dead.length}
    />
  );
}
