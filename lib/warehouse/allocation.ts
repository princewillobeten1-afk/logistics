export interface WarehouseStockLine {
  warehouse_id?: string | null;
  warehouse: string;
  city?: string | null;
  dispatch_lead_hours?: number | string | null;
  handles_hazmat?: boolean | null;
  handles_reefer?: boolean | null;
  sku: string;
  on_hand: number | string;
  reserved: number | string;
  available?: number | string;
}

export interface WarehouseAllocationInput {
  sku: string;
  neededQty: number;
  originCity?: string | null;
  deadlineIso?: string | null;
  hazmat?: boolean;
  reefer?: boolean;
  primarySector?: string | null;
  stockRows: WarehouseStockLine[];
  nowMs?: number;
}

export interface PlannedReservationLine {
  warehouse_id: string | null;
  warehouse: string;
  city: string | null;
  sku: string;
  quantity: number;
  dispatchLeadHours: number;
}

export interface WarehouseAllocationPlan {
  blocked: boolean;
  blockKind: "HANDLING_COMPLIANCE_BLOCK" | "ALLOCATION_SHORT" | null;
  blockReason: string | null;
  allocationMode: "WAREHOUSE_STOCK" | "DIRECT_SHIPPER_PICKUP";
  resolvedSku: string;
  reservations: PlannedReservationLine[];
  totalAvailableCompliant: number;
  leadTimeWarning: string | null;
}

const WAREHOUSE_FULFILLMENT_SECTORS = new Set([
  "ECOMMERCE_FULFILLMENT_3PL",
  "COLD_CHAIN_WMS",
]);

function availableQty(row: WarehouseStockLine): number {
  const raw =
    row.available !== undefined && row.available !== null
      ? Number(row.available)
      : Number(row.on_hand) - Number(row.reserved);
  return Number.isFinite(raw) ? Math.max(0, raw) : 0;
}

function leadHours(row: WarehouseStockLine): number {
  const n = Number(row.dispatch_lead_hours ?? 4);
  return Number.isFinite(n) && n >= 0 ? n : 4;
}

/**
 * Pure, deterministic Warehouse Coordination allocation engine.
 * - Matches exact SKU first (falling back to DEFAULT only if SKU-specific rows are absent).
 * - Strictly enforces hazmat & reefer warehouse certifications (never silently falls back to uncertified warehouses).
 * - Distinguishes warehouse-fulfillment 3PLs from direct-pickup carriers/brokers.
 * - Checks warehouse dispatch lead time against order deadline.
 */
export function planWarehouseAllocation(
  input: WarehouseAllocationInput,
): WarehouseAllocationPlan {
  const nowMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const neededQty = Math.max(1, Math.round(input.neededQty || 1));
  const requestedSku = input.sku?.trim().toUpperCase() || "DEFAULT";
  const originLower = input.originCity?.trim().toLowerCase() ?? "";
  const sector = input.primarySector?.trim().toUpperCase() ?? "";
  const isWarehouseSector = WAREHOUSE_FULFILLMENT_SECTORS.has(sector);
  const requireHazmat = Boolean(input.hazmat);
  const requireReefer = Boolean(input.reefer || sector === "COLD_CHAIN_WMS");

  // Filter rows matching exact SKU first; fall back to DEFAULT only when exact SKU has no stock rows
  const exactSkuRows = input.stockRows.filter(
    (r) => r.sku.trim().toUpperCase() === requestedSku && availableQty(r) > 0,
  );
  const defaultSkuRows =
    requestedSku !== "DEFAULT"
      ? input.stockRows.filter(
          (r) => r.sku.trim().toUpperCase() === "DEFAULT" && availableQty(r) > 0,
        )
      : [];

  const relevantRows = exactSkuRows.length > 0 ? exactSkuRows : defaultSkuRows;
  const resolvedSku =
    exactSkuRows.length > 0
      ? requestedSku
      : defaultSkuRows.length > 0
        ? "DEFAULT"
        : requestedSku;

  // No warehouse inventory rows exist at all for this SKU
  if (relevantRows.length === 0) {
    if (isWarehouseSector && input.stockRows.length > 0) {
      return {
        blocked: true,
        blockKind: "ALLOCATION_SHORT",
        blockReason: `Inventory shortfall: 0 of ${neededQty} unit(s) available for SKU ${requestedSku} across active fulfillment warehouses.`,
        allocationMode: "WAREHOUSE_STOCK",
        resolvedSku,
        reservations: [],
        totalAvailableCompliant: 0,
        leadTimeWarning: null,
      };
    }
    return {
      blocked: false,
      blockKind: null,
      blockReason: null,
      allocationMode: "DIRECT_SHIPPER_PICKUP",
      resolvedSku,
      reservations: [],
      totalAvailableCompliant: 0,
      leadTimeWarning: null,
    };
  }

  // Strict handling compliance filter — NEVER silently fall back to uncertified warehouses
  const compliantRows = relevantRows.filter((row) => {
    if (requireHazmat && row.handles_hazmat === false) return false;
    if (requireReefer && row.handles_reefer === false) return false;
    return availableQty(row) > 0;
  });

  if (compliantRows.length === 0) {
    const missingCerts = [
      requireHazmat ? "HAZMAT-certified" : null,
      requireReefer ? "REEFER / cold-chain" : null,
    ]
      .filter(Boolean)
      .join(" and ");
    return {
      blocked: true,
      blockKind: "HANDLING_COMPLIANCE_BLOCK",
      blockReason: `Handling compliance block: stock for SKU ${resolvedSku} exists only in non-compliant warehouses; no ${missingCerts} warehouse has available stock.`,
      allocationMode: "WAREHOUSE_STOCK",
      resolvedSku,
      reservations: [],
      totalAvailableCompliant: 0,
      leadTimeWarning: null,
    };
  }

  const totalAvailableCompliant = compliantRows.reduce((sum, r) => sum + availableQty(r), 0);
  if (totalAvailableCompliant < neededQty) {
    return {
      blocked: true,
      blockKind: "ALLOCATION_SHORT",
      blockReason: `Inventory shortfall: only ${totalAvailableCompliant} of ${neededQty} compliant unit(s) available for SKU ${resolvedSku}.`,
      allocationMode: "WAREHOUSE_STOCK",
      resolvedSku,
      reservations: [],
      totalAvailableCompliant,
      leadTimeWarning: null,
    };
  }

  const deadlineMs = input.deadlineIso ? Date.parse(input.deadlineIso) : NaN;
  const hoursToDeadline = Number.isFinite(deadlineMs)
    ? (deadlineMs - nowMs) / 3_600_000
    : null;

  // Rank compliant warehouses: origin city match -> lead time fits deadline -> highest stock -> lowest lead time
  const ranked = [...compliantRows].sort((a, b) => {
    const aCity = (a.city?.trim().toLowerCase() ?? "") === originLower && originLower !== "" ? 0 : 1;
    const bCity = (b.city?.trim().toLowerCase() ?? "") === originLower && originLower !== "" ? 0 : 1;
    if (aCity !== bCity) return aCity - bCity;

    if (hoursToDeadline !== null) {
      const aFits = leadHours(a) <= hoursToDeadline ? 0 : 1;
      const bFits = leadHours(b) <= hoursToDeadline ? 0 : 1;
      if (aFits !== bFits) return aFits - bFits;
    }

    const diffAvail = availableQty(b) - availableQty(a);
    if (diffAvail !== 0) return diffAvail;

    return leadHours(a) - leadHours(b);
  });

  const reservations: PlannedReservationLine[] = [];
  let remaining = neededQty;
  let maxSelectedLeadHours = 0;

  for (const row of ranked) {
    if (remaining <= 0) break;
    const avail = availableQty(row);
    const take = Math.min(remaining, avail);
    if (take <= 0) continue;
    const lh = leadHours(row);
    if (lh > maxSelectedLeadHours) maxSelectedLeadHours = lh;
    reservations.push({
      warehouse_id: row.warehouse_id ?? null,
      warehouse: row.warehouse,
      city: row.city ?? null,
      sku: row.sku,
      quantity: take,
      dispatchLeadHours: lh,
    });
    remaining -= take;
  }

  let leadTimeWarning: string | null = null;
  if (hoursToDeadline !== null && maxSelectedLeadHours > hoursToDeadline) {
    leadTimeWarning = `Warehouse dispatch lead time (${maxSelectedLeadHours}h) exceeds remaining deadline window (${Math.max(0, Math.round(hoursToDeadline))}h); expedite picking/packing.`;
  }

  return {
    blocked: false,
    blockKind: null,
    blockReason: null,
    allocationMode: "WAREHOUSE_STOCK",
    resolvedSku,
    reservations,
    totalAvailableCompliant,
    leadTimeWarning,
  };
}
