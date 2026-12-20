import { redirect } from "next/navigation";
import { SectorOpsWorkspace } from "@/components/sectors/sector-ops-workspace";
import { currentUser, may } from "@/lib/auth";
import { getWorkspaceConfiguration } from "@/lib/business-config/store";
import {
  resolveTenantSectorModules,
  SECTOR_CATALOG,
  type SectorModuleTab,
} from "@/lib/business-config/types";
import { listColdStorageLots, listTemperatureReadings } from "@/lib/sectors/cold-chain";
import { listDrayageContainers } from "@/lib/sectors/drayage";
import { listFleetMaintenanceLogs } from "@/lib/sectors/fleet-compliance";
import { listCrossDockManifests } from "@/lib/sectors/forwarding-consolidation";
import { listInboundAsns } from "@/lib/sectors/inbound-rma";
import { listDeliveryRoutes } from "@/lib/sectors/last-mile-routes";
import { listLoadTenders } from "@/lib/sectors/tendering";

export const dynamic = "force-dynamic";

export default async function SectorOpsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const user = await currentUser();
  if (!user) {
    redirect("/login?next=/sectors");
  }

  const canOperate = may(user.role, "EDIT_SHIPMENT") || may(user.role, "ADMINISTER");
  const { tab: requestedTab } = await searchParams;

  const configBundle = await getWorkspaceConfiguration(user.orgId).catch(() => null);
  const primarySectorKey =
    configBundle?.configuration.classification.primarySector ?? "FREIGHT_BROKERAGE_3PL";
  const secondarySectorKeys =
    configBundle?.configuration.classification.secondarySectors ?? [];
  const primarySector = SECTOR_CATALOG[primarySectorKey];

  // Strictly scope modules to ONLY the workspace's chosen primary + secondary sector(s).
  const allowedModules = resolveTenantSectorModules(primarySectorKey, secondarySectorKeys);
  const allowedTabSet = new Set<SectorModuleTab>(allowedModules.map((m) => m.tab));
  const initialTab: SectorModuleTab =
    requestedTab && allowedTabSet.has(requestedTab as SectorModuleTab)
      ? (requestedTab as SectorModuleTab)
      : (allowedModules[0]?.tab ?? "tendering");

  // Only query data for the modules this workspace actually uses (faster page loads!).
  const [
    tenders,
    containers,
    asns,
    routes,
    coldLots,
    tempReadings,
    fleetLogs,
    crossDockManifests,
  ] = await Promise.all([
    allowedTabSet.has("tendering") ? listLoadTenders(user.orgId).catch(() => []) : Promise.resolve([]),
    allowedTabSet.has("drayage") ? listDrayageContainers(user.orgId).catch(() => []) : Promise.resolve([]),
    allowedTabSet.has("asn") ? listInboundAsns(user.orgId).catch(() => []) : Promise.resolve([]),
    allowedTabSet.has("lastmile") ? listDeliveryRoutes(user.orgId).catch(() => []) : Promise.resolve([]),
    allowedTabSet.has("coldchain") ? listColdStorageLots(user.orgId).catch(() => []) : Promise.resolve([]),
    allowedTabSet.has("coldchain") ? listTemperatureReadings(user.orgId, 30).catch(() => []) : Promise.resolve([]),
    allowedTabSet.has("compliance") ? listFleetMaintenanceLogs(user.orgId).catch(() => []) : Promise.resolve([]),
    allowedTabSet.has("compliance") ? listCrossDockManifests(user.orgId).catch(() => []) : Promise.resolve([]),
  ]);

  return (
    <SectorOpsWorkspace
      canOperate={canOperate}
      allowedModules={allowedModules}
      initialTab={initialTab}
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
