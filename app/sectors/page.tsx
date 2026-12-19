import { redirect } from "next/navigation";
import { SectorOpsWorkspace } from "@/components/sectors/sector-ops-workspace";
import { currentUser, may } from "@/lib/auth";
import { getWorkspaceConfiguration } from "@/lib/business-config/store";
import { SECTOR_CATALOG } from "@/lib/business-config/types";
import { listColdStorageLots, listTemperatureReadings } from "@/lib/sectors/cold-chain";
import { listDrayageContainers } from "@/lib/sectors/drayage";
import { listFleetMaintenanceLogs } from "@/lib/sectors/fleet-compliance";
import { listCrossDockManifests } from "@/lib/sectors/forwarding-consolidation";
import { listInboundAsns } from "@/lib/sectors/inbound-rma";
import { listDeliveryRoutes } from "@/lib/sectors/last-mile-routes";
import { listLoadTenders } from "@/lib/sectors/tendering";

export const dynamic = "force-dynamic";

export default async function SectorOpsPage() {
  const user = await currentUser();
  if (!user) {
    redirect("/login?next=/sectors");
  }

  const canOperate = may(user.role, "EDIT_SHIPMENT") || may(user.role, "ADMINISTER");

  const [
    configBundle,
    tenders,
    containers,
    asns,
    routes,
    coldLots,
    tempReadings,
    fleetLogs,
    crossDockManifests,
  ] = await Promise.all([
    getWorkspaceConfiguration(user.orgId).catch(() => null),
    listLoadTenders(user.orgId).catch(() => []),
    listDrayageContainers(user.orgId).catch(() => []),
    listInboundAsns(user.orgId).catch(() => []),
    listDeliveryRoutes(user.orgId).catch(() => []),
    listColdStorageLots(user.orgId).catch(() => []),
    listTemperatureReadings(user.orgId, 30).catch(() => []),
    listFleetMaintenanceLogs(user.orgId).catch(() => []),
    listCrossDockManifests(user.orgId).catch(() => []),
  ]);

  const primarySectorKey =
    configBundle?.configuration.classification.primarySector ?? "FREIGHT_BROKERAGE_3PL";
  const secondarySectorKeys =
    configBundle?.configuration.classification.secondarySectors ?? [];
  const primarySector = SECTOR_CATALOG[primarySectorKey];

  return (
    <SectorOpsWorkspace
      canOperate={canOperate}
      primarySector={{
        key: primarySector.key,
        label: primarySector.label,
        primaryIdentifierLabel: primarySector.primaryIdentifierLabel,
        benchmarkKpis: primarySector.benchmarkKpis,
      }}
      secondarySectors={secondarySectorKeys.map((k) => SECTOR_CATALOG[k]?.shortLabel ?? k)}
      initialData={{
        tenders,
        containers,
        asns,
        routes,
        coldLots,
        tempReadings,
        fleetLogs,
        crossDockManifests,
      }}
    />
  );
}
