import { queryAs } from "@/lib/db";

export interface WarehouseBinRecord {
  id: string;
  warehouse_id: string;
  warehouse_name?: string;
  code: string;
  zone: string;
  aisle: number;
  rack: number;
  level: number;
  pick_sequence: number;
  velocity_class: "A" | "B" | "C";
  sku: string | null;
  qty_on_hand: number;
}

export interface PickStop {
  binCode: string;
  zone: string;
  aisle: number;
  rack: number;
  level: number;
  sku: string | null;
  qty: number;
}

export interface PickWaveRecord {
  id: string;
  warehouse_id: string;
  wave_number: string;
  status: "OPEN" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  shipment_refs: string[];
  stops: PickStop[];
  assigned_to: string | null;
  naive_walk_m: number;
  optimized_walk_m: number;
  saved_pct: number;
  created_at: string;
  completed_at: string | null;
}

/**
 * Estimates warehouse walking distance (in meters) between two bin coordinates,
 * respecting physical shelving racks (cross-aisles only at rack 0 and rack 12).
 * Assumes 4m per aisle spacing, 2m per rack bay, 15m per zone jump.
 */
function stopDistanceM(a: Pick<PickStop, "zone" | "aisle" | "rack">, b: Pick<PickStop, "zone" | "aisle" | "rack">): number {
  const zonePenalty = a.zone === b.zone ? 0 : 15;
  if (a.zone === b.zone && a.aisle === b.aisle) {
    return Math.abs(a.rack - b.rack) * 2;
  }
  const aisleDist = Math.abs(a.aisle - b.aisle) * 4;
  const maxRack = Math.max(12, a.rack, b.rack);
  const viaFront = (a.rack + b.rack) * 2;
  const viaBack = ((maxRack - a.rack) + (maxRack - b.rack)) * 2;
  return zonePenalty + aisleDist + Math.min(viaFront, viaBack);
}

export function totalWalkDistanceM(stops: PickStop[]): number {
  if (stops.length === 0) return 0;
  const origin = { zone: "A", aisle: 0, rack: 0 };
  let total = stopDistanceM(origin, stops[0]);
  for (let i = 1; i < stops.length; i++) {
    total += stopDistanceM(stops[i - 1], stops[i]);
  }
  total += stopDistanceM(stops[stops.length - 1], origin);
  return Math.round(total);
}

/**
 * Serpentine (S-shape) pick-path optimizer:
 * Groups by zone ascending, aisle ascending, and alternates rack direction
 * (ascending on odd aisles, descending on even aisles) to eliminate backtracking.
 */
export function optimizePickPath(stops: PickStop[]): {
  ordered: PickStop[];
  naiveWalkM: number;
  optimizedWalkM: number;
  savedPct: number;
} {
  const naiveWalkM = totalWalkDistanceM(stops);
  const ordered = [...stops].sort((a, b) => {
    if (a.zone !== b.zone) return a.zone.localeCompare(b.zone);
    if (a.aisle !== b.aisle) return a.aisle - b.aisle;
    const dir = a.aisle % 2 === 1 ? 1 : -1;
    if (a.rack !== b.rack) return (a.rack - b.rack) * dir;
    return a.level - b.level;
  });
  const optimizedWalkM = totalWalkDistanceM(ordered);
  const savedPct =
    naiveWalkM > 0 ? Math.max(0, Math.round(((naiveWalkM - optimizedWalkM) / naiveWalkM) * 100)) : 0;
  return { ordered, naiveWalkM, optimizedWalkM, savedPct };
}

export async function listWarehouseBins(orgId: string, warehouseId?: string): Promise<WarehouseBinRecord[]> {
  const params: unknown[] = [];
  const where = warehouseId ? (params.push(warehouseId), `WHERE b.warehouse_id = $1`) : "";
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT b.*, w.name AS warehouse_name
       FROM public.warehouse_bins b
       LEFT JOIN public.warehouses w ON w.id = b.warehouse_id
       ${where}
      ORDER BY b.zone ASC, b.aisle ASC, b.rack ASC, b.level ASC
      LIMIT 300`,
    params,
  );
  return rows.map((r) => ({
    id: String(r.id),
    warehouse_id: String(r.warehouse_id),
    warehouse_name: r.warehouse_name ? String(r.warehouse_name) : undefined,
    code: String(r.code),
    zone: String(r.zone ?? "A"),
    aisle: Number(r.aisle ?? 1),
    rack: Number(r.rack ?? 1),
    level: Number(r.level ?? 1),
    pick_sequence: Number(r.pick_sequence ?? 0),
    velocity_class: (String(r.velocity_class ?? "B") as "A" | "B" | "C"),
    sku: r.sku ? String(r.sku) : null,
    qty_on_hand: Number(r.qty_on_hand ?? 0),
  }));
}

export async function upsertWarehouseBin(
  orgId: string,
  input: {
    warehouseId: string;
    code?: string;
    zone: string;
    aisle: number;
    rack: number;
    level?: number;
    velocityClass?: "A" | "B" | "C";
    sku?: string | null;
    qtyOnHand?: number;
  },
): Promise<WarehouseBinRecord> {
  const zone = (input.zone || "A").trim().toUpperCase().slice(0, 4);
  const aisle = Math.max(1, Math.round(Number(input.aisle || 1)));
  const rack = Math.max(1, Math.round(Number(input.rack || 1)));
  const level = Math.max(1, Math.round(Number(input.level || 1)));
  const code =
    (input.code ?? "").trim().toUpperCase() ||
    `${zone}-${String(aisle).padStart(2, "0")}-${String(rack).padStart(2, "0")}-L${level}`;

  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `INSERT INTO public.warehouse_bins (
       org_id, warehouse_id, code, zone, aisle, rack, level, velocity_class, sku, qty_on_hand
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (org_id, warehouse_id, code)
     DO UPDATE SET zone = EXCLUDED.zone, aisle = EXCLUDED.aisle, rack = EXCLUDED.rack,
                   level = EXCLUDED.level, velocity_class = EXCLUDED.velocity_class,
                   sku = EXCLUDED.sku, qty_on_hand = EXCLUDED.qty_on_hand
     RETURNING *`,
    [
      orgId,
      input.warehouseId,
      code,
      zone,
      aisle,
      rack,
      level,
      input.velocityClass && ["A", "B", "C"].includes(input.velocityClass) ? input.velocityClass : "B",
      input.sku?.trim().toUpperCase() || null,
      Math.max(0, Math.round(Number(input.qtyOnHand ?? 0))),
    ],
  );
  const r = rows[0];
  return {
    id: String(r.id),
    warehouse_id: String(r.warehouse_id),
    code: String(r.code),
    zone: String(r.zone),
    aisle: Number(r.aisle),
    rack: Number(r.rack),
    level: Number(r.level),
    pick_sequence: Number(r.pick_sequence ?? 0),
    velocity_class: String(r.velocity_class) as "A" | "B" | "C",
    sku: r.sku ? String(r.sku) : null,
    qty_on_hand: Number(r.qty_on_hand),
  };
}

export async function listPickWaves(orgId: string): Promise<PickWaveRecord[]> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT * FROM public.pick_waves ORDER BY created_at DESC LIMIT 50`,
  );
  return rows.map((r) => {
    const naive = Number(r.naive_walk_m ?? 0);
    const opt = Number(r.optimized_walk_m ?? 0);
    return {
      id: String(r.id),
      warehouse_id: String(r.warehouse_id),
      wave_number: String(r.wave_number),
      status: String(r.status) as PickWaveRecord["status"],
      shipment_refs: Array.isArray(r.shipment_refs) ? r.shipment_refs.map(String) : [],
      stops: Array.isArray(r.stops) ? (r.stops as PickStop[]) : [],
      assigned_to: r.assigned_to ? String(r.assigned_to) : null,
      naive_walk_m: naive,
      optimized_walk_m: opt,
      saved_pct: naive > 0 ? Math.max(0, Math.round(((naive - opt) / naive) * 100)) : 0,
      created_at: new Date(String(r.created_at)).toISOString(),
      completed_at: r.completed_at ? new Date(String(r.completed_at)).toISOString() : null,
    };
  });
}

export async function createPickWave(
  orgId: string,
  input: { warehouseId: string; shipmentRefs: string[]; binIds: string[]; assignedTo?: string | null },
): Promise<PickWaveRecord> {
  const bins = await listWarehouseBins(orgId, input.warehouseId);
  const selected =
    input.binIds.length > 0
      ? bins.filter((b) => input.binIds.includes(b.id))
      : bins.filter((b) => b.qty_on_hand > 0).slice(0, 12);
  if (selected.length === 0) throw new Error("Select at least one stocked bin to build a pick wave.");

  // Preserve original unsorted order (by binIds or reverse-aisle if auto) to show real savings
  const stops: PickStop[] = selected.map((b) => ({
    binCode: b.code,
    zone: b.zone,
    aisle: b.aisle,
    rack: b.rack,
    level: b.level,
    sku: b.sku,
    qty: Math.min(1, b.qty_on_hand || 1),
  }));
  const { ordered, naiveWalkM, optimizedWalkM, savedPct } = optimizePickPath(stops);
  const waveNumber = `WV-${new Date().getUTCFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;

  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `INSERT INTO public.pick_waves (
       org_id, warehouse_id, wave_number, status, shipment_refs, stops, assigned_to, naive_walk_m, optimized_walk_m
     ) VALUES ($1,$2,$3,'OPEN',$4,$5::jsonb,$6,$7,$8)
     RETURNING *`,
    [
      orgId,
      input.warehouseId,
      waveNumber,
      input.shipmentRefs,
      JSON.stringify(ordered),
      input.assignedTo?.trim() || null,
      naiveWalkM,
      optimizedWalkM,
    ],
  );
  const r = rows[0];
  return {
    id: String(r.id),
    warehouse_id: String(r.warehouse_id),
    wave_number: waveNumber,
    status: "OPEN",
    shipment_refs: input.shipmentRefs,
    stops: ordered,
    assigned_to: r.assigned_to ? String(r.assigned_to) : null,
    naive_walk_m: naiveWalkM,
    optimized_walk_m: optimizedWalkM,
    saved_pct: savedPct,
    created_at: new Date(String(r.created_at)).toISOString(),
    completed_at: null,
  };
}
