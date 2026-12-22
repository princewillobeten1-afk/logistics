export interface AnalyticsShipmentSignal {
  state: string;
  mode?: string | null;
  distanceKm?: number | null;
  co2eKg?: number | null;
  costMinor?: number | null;
  meetsDeadline?: boolean | null;
}

export interface ExecutiveKpiScorecard {
  totalShipments: number;
  deliveredCount: number;
  exceptionCount: number;
  exceptionRatePct: number;
  onTimeDeliveryPct: number | null;
  sectorTargetOtdPct: number;
  otdStatus: "MEETING_TARGET" | "BELOW_TARGET" | "NO_DELIVERIES";
  totalDistanceKm: number;
  totalCo2eKg: number;
  co2eGramsPerKm: number;
  avgCostMinor: number;
  modeBreakdown: Record<string, { count: number; pct: number }>;
}

export function getSectorTargetOtdPct(primarySector?: string | null): number {
  const sector = primarySector?.trim().toUpperCase() ?? "";
  if (
    sector === "REGIONAL_LAST_MILE" ||
    sector === "INTEGRATED_PARCEL_DEDICATED" ||
    sector === "COLD_CHAIN_WMS"
  ) {
    return 98;
  }
  if (sector === "GLOBAL_FORWARDER_MARITIME") {
    return 90;
  }
  return 95;
}

/**
 * Deterministically computes executive KPIs for Logistics Analytics Agent briefings
 * so OTIF %, exception rates, carbon intensity, and averages never rely on LLM math.
 */
export function computeExecutiveKpiScorecard(input: {
  shipments: AnalyticsShipmentSignal[];
  primarySector?: string | null;
}): ExecutiveKpiScorecard {
  const totalShipments = input.shipments.length;
  const sectorTargetOtdPct = getSectorTargetOtdPct(input.primarySector);

  let deliveredCount = 0;
  let onTimeDeliveredCount = 0;
  let exceptionCount = 0;
  let totalDistanceKm = 0;
  let totalCo2eKg = 0;
  let totalCostMinor = 0;
  let costedCount = 0;
  const modeCounts: Record<string, number> = {};

  for (const s of input.shipments) {
    const st = s.state.trim().toUpperCase();
    if (st === "DELIVERED" || st === "CLOSED") {
      deliveredCount += 1;
      if (s.meetsDeadline !== false) onTimeDeliveredCount += 1;
    }
    if (st === "EXCEPTION") exceptionCount += 1;

    if (typeof s.distanceKm === "number" && Number.isFinite(s.distanceKm) && s.distanceKm > 0) {
      totalDistanceKm += s.distanceKm;
    }
    if (typeof s.co2eKg === "number" && Number.isFinite(s.co2eKg) && s.co2eKg > 0) {
      totalCo2eKg += s.co2eKg;
    }
    if (typeof s.costMinor === "number" && Number.isFinite(s.costMinor) && s.costMinor > 0) {
      totalCostMinor += s.costMinor;
      costedCount += 1;
    }
    const mode = (s.mode ?? "ROAD").trim().toUpperCase();
    modeCounts[mode] = (modeCounts[mode] ?? 0) + 1;
  }

  const exceptionRatePct =
    totalShipments > 0 ? Math.round((exceptionCount / totalShipments) * 1000) / 10 : 0;
  const onTimeDeliveryPct =
    deliveredCount > 0 ? Math.round((onTimeDeliveredCount / deliveredCount) * 1000) / 10 : null;
  const otdStatus: ExecutiveKpiScorecard["otdStatus"] =
    onTimeDeliveryPct === null
      ? "NO_DELIVERIES"
      : onTimeDeliveryPct >= sectorTargetOtdPct
        ? "MEETING_TARGET"
        : "BELOW_TARGET";
  const co2eGramsPerKm =
    totalDistanceKm > 0 ? Math.round((totalCo2eKg * 1000) / totalDistanceKm) : 0;
  const avgCostMinor = costedCount > 0 ? Math.round(totalCostMinor / costedCount) : 0;

  const modeBreakdown: Record<string, { count: number; pct: number }> = {};
  for (const [m, count] of Object.entries(modeCounts)) {
    modeBreakdown[m] = {
      count,
      pct: totalShipments > 0 ? Math.round((count / totalShipments) * 1000) / 10 : 0,
    };
  }

  return {
    totalShipments,
    deliveredCount,
    exceptionCount,
    exceptionRatePct,
    onTimeDeliveryPct,
    sectorTargetOtdPct,
    otdStatus,
    totalDistanceKm: Math.round(totalDistanceKm),
    totalCo2eKg: Math.round(totalCo2eKg * 100) / 100,
    co2eGramsPerKm,
    avgCostMinor,
    modeBreakdown,
  };
}
