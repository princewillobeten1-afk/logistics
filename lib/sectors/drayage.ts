import { queryAs } from "@/lib/db";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export type DrayageStatus =
  | "AT_PORT"
  | "DISPATCHED"
  | "OUTGATED"
  | "AT_WAREHOUSE"
  | "EMPTY_RETURNED";

export interface DrayageContainerRecord {
  id: string;
  shipment_id: string | null;
  shipment_ref: string | null;
  container_number: string;
  container_size: "20FT" | "40FT" | "40HC" | "45FT" | "53FT";
  chassis_number: string | null;
  chassis_pool: "TRAC" | "DCLI" | "FLEXIVAN" | "DIRECT" | "OWNED" | "OTHER";
  port_terminal: string;
  steamship_line: string | null;
  last_free_day_at: string;
  empty_return_depot: string | null;
  transload_status: "NONE" | "SCHEDULED" | "IN_PROGRESS" | "COMPLETED";
  status: DrayageStatus;
  demurrage_daily_minor: number;
  currency: string;
  created_at: string;
}

export interface LfdAlertAssessment {
  containerNumber: string;
  hoursUntilLfd: number;
  severity: "OK" | "WARNING_24H" | "DEMURRAGE_ACCRUING";
  estimatedDemurrageMinor: number;
  recommendedAction: string;
}

/**
 * Pure LFD & Demurrage clock evaluator (Segment 5: Port & Rail Intermodal Drayage).
 */
export function evaluateLfdStatus(
  container: Pick<
    DrayageContainerRecord,
    "container_number" | "last_free_day_at" | "status" | "demurrage_daily_minor"
  >,
  now = new Date(),
): LfdAlertAssessment {
  if (container.status === "OUTGATED" || container.status === "AT_WAREHOUSE" || container.status === "EMPTY_RETURNED") {
    return {
      containerNumber: container.container_number,
      hoursUntilLfd: 0,
      severity: "OK",
      estimatedDemurrageMinor: 0,
      recommendedAction: "Container outgated from terminal; track empty chassis/container return to avoid detention.",
    };
  }

  const lfdMs = new Date(container.last_free_day_at).getTime();
  const diffHours = (lfdMs - now.getTime()) / 3_600_000;

  if (diffHours < 0) {
    const overdueDays = Math.ceil(Math.abs(diffHours) / 24);
    return {
      containerNumber: container.container_number,
      hoursUntilLfd: Number(diffHours.toFixed(1)),
      severity: "DEMURRAGE_ACCRUING",
      estimatedDemurrageMinor: overdueDays * Math.max(0, container.demurrage_daily_minor),
      recommendedAction: `Urgent: ${overdueDays} day(s) past Last Free Day. Book immediate port gate appointment and verify FMC 30-day billing compliance.`,
    };
  }

  if (diffHours <= 24) {
    return {
      containerNumber: container.container_number,
      hoursUntilLfd: Number(diffHours.toFixed(1)),
      severity: "WARNING_24H",
      estimatedDemurrageMinor: 0,
      recommendedAction: `Within ${Math.max(1, Math.round(diffHours))}h of Last Free Day. Assign chassis pool and dispatch drayage driver immediately.`,
    };
  }

  return {
    containerNumber: container.container_number,
    hoursUntilLfd: Number(diffHours.toFixed(1)),
    severity: "OK",
    estimatedDemurrageMinor: 0,
    recommendedAction: "Within free time window.",
  };
}

export async function registerDrayageContainer(
  orgId: string,
  input: {
    shipmentId?: string | null;
    shipmentRef?: string | null;
    containerNumber: string;
    containerSize?: DrayageContainerRecord["container_size"];
    chassisNumber?: string | null;
    chassisPool?: DrayageContainerRecord["chassis_pool"];
    portTerminal: string;
    steamshipLine?: string | null;
    lastFreeDayAt: string;
    emptyReturnDepot?: string | null;
    demurrageDailyMinor?: number;
    currency?: string;
  },
): Promise<DrayageContainerRecord> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "registerDrayageContainer");
  const rows = await queryAs<DrayageContainerRecord>(
    verifiedOrgId,
    `INSERT INTO drayage_containers (
       org_id, shipment_id, shipment_ref, container_number, container_size,
       chassis_number, chassis_pool, port_terminal, steamship_line,
       last_free_day_at, empty_return_depot, demurrage_daily_minor, currency
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id, shipment_id, shipment_ref, container_number, container_size,
               chassis_number, chassis_pool, port_terminal, steamship_line,
               last_free_day_at, empty_return_depot, transload_status, status,
               demurrage_daily_minor::int, currency, created_at`,
    [
      verifiedOrgId,
      input.shipmentId ?? null,
      input.shipmentRef ?? null,
      input.containerNumber.trim().toUpperCase(),
      input.containerSize ?? "40HC",
      input.chassisNumber?.trim().toUpperCase() ?? null,
      input.chassisPool ?? "TRAC",
      input.portTerminal.trim(),
      input.steamshipLine?.trim() ?? null,
      input.lastFreeDayAt,
      input.emptyReturnDepot?.trim() ?? null,
      Math.max(0, Math.round(input.demurrageDailyMinor ?? 15000)),
      (input.currency ?? "USD").toUpperCase().slice(0, 3),
    ],
  );
  return rows[0];
}

export async function updateDrayageContainer(
  orgId: string,
  containerId: string,
  patch: {
    status?: DrayageStatus;
    chassisNumber?: string | null;
    transloadStatus?: DrayageContainerRecord["transload_status"];
    emptyReturnDepot?: string | null;
  },
): Promise<DrayageContainerRecord> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "updateDrayageContainer");
  const rows = await queryAs<DrayageContainerRecord>(
    verifiedOrgId,
    `UPDATE drayage_containers
        SET status = COALESCE($2, status),
            chassis_number = COALESCE($3, chassis_number),
            transload_status = COALESCE($4, transload_status),
            empty_return_depot = COALESCE($5, empty_return_depot)
      WHERE id = $1
    RETURNING id, shipment_id, shipment_ref, container_number, container_size,
              chassis_number, chassis_pool, port_terminal, steamship_line,
              last_free_day_at, empty_return_depot, transload_status, status,
              demurrage_daily_minor::int, currency, created_at`,
    [
      containerId,
      patch.status ?? null,
      patch.chassisNumber ?? null,
      patch.transloadStatus ?? null,
      patch.emptyReturnDepot ?? null,
    ],
  );
  if (!rows[0]) throw new Error("Drayage container not found.");
  return rows[0];
}

export async function listDrayageContainers(
  orgId: string,
): Promise<Array<DrayageContainerRecord & { lfdAlert: LfdAlertAssessment }>> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listDrayageContainers");
  const rows = await queryAs<DrayageContainerRecord>(
    verifiedOrgId,
    `SELECT id, shipment_id, shipment_ref, container_number, container_size,
            chassis_number, chassis_pool, port_terminal, steamship_line,
            last_free_day_at, empty_return_depot, transload_status, status,
            demurrage_daily_minor::int, currency, created_at
       FROM drayage_containers
      ORDER BY last_free_day_at ASC
      LIMIT 100`,
    [],
  );
  return rows.map((row) => ({
    ...row,
    lfdAlert: evaluateLfdStatus(row),
  }));
}
