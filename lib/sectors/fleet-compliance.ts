import { queryAs } from "@/lib/db";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export type FleetLogType =
  | "DAILY_DVIR"
  | "PM_A"
  | "PM_B"
  | "PM_C"
  | "PM_D"
  | "ANNUAL_DOT"
  | "TANK_WASH";

export interface FleetMaintenanceLogRecord {
  id: string;
  conveyance_id: string | null;
  unit_label: string;
  log_type: FleetLogType;
  odometer_miles: number | null;
  defects_found: boolean;
  defect_notes: string | null;
  out_of_service: boolean;
  certified_by: string | null;
  performed_at: string;
}

export interface HosDispatchCheckInput {
  driveRemainingHours: number;
  windowRemainingHours: number;
  estimatedTransitHours: number;
  hasOutOfServiceDvir?: boolean;
  nextPmDueAt?: string | null;
  requiresHazmat?: boolean;
  hazmatCertified?: boolean;
  requiresTankWash?: boolean;
  tankWashCertifiedAt?: string | null;
  now?: Date;
}

export interface HosDispatchCheckResult {
  eligible: boolean;
  blockingReasons: string[];
  warnings: string[];
}

/**
 * FMCSA 49 CFR Part 395 (HOS) & Part 396 (DVIR / PM / Tank Wash) Dispatch Guardrail.
 */
export function evaluateHosDispatchGuardrail(
  input: HosDispatchCheckInput,
): HosDispatchCheckResult {
  const now = input.now ?? new Date();
  const blockingReasons: string[] = [];
  const warnings: string[] = [];

  if (input.hasOutOfServiceDvir) {
    blockingReasons.push("OUT_OF_SERVICE_DVIR: Active unresolved safety defect under 49 CFR § 396.11.");
  }

  if (input.driveRemainingHours < input.estimatedTransitHours) {
    blockingReasons.push(
      `HOS_11HR_EXCEEDED: Driver has ${input.driveRemainingHours.toFixed(1)}h drive time remaining for a ${input.estimatedTransitHours.toFixed(1)}h leg.`,
    );
  }

  if (input.windowRemainingHours < input.estimatedTransitHours + 0.5) {
    blockingReasons.push(
      `HOS_14HR_WINDOW_RISK: Only ${input.windowRemainingHours.toFixed(1)}h left in 14-hour unpausable duty window (includes 30-min dock/break buffer).`,
    );
  }

  if (input.requiresHazmat && !input.hazmatCertified) {
    blockingReasons.push("HAZMAT_ENDORSEMENT_MISSING: Unit/driver lacks active Hazmat certification.");
  }

  if (input.requiresTankWash) {
    if (!input.tankWashCertifiedAt) {
      blockingReasons.push("TANK_WASH_REQUIRED: Bulk tank cargo requires a certified washout ticket before loading.");
    } else {
      const ageHours = (now.getTime() - new Date(input.tankWashCertifiedAt).getTime()) / 3_600_000;
      if (ageHours > 72) {
        blockingReasons.push(`TANK_WASH_EXPIRED: Wash certificate is ${Math.round(ageHours)}h old (max 72h).`);
      }
    }
  }

  if (input.nextPmDueAt) {
    const pmDueMs = new Date(input.nextPmDueAt).getTime();
    if (pmDueMs < now.getTime()) {
      warnings.push("PM_OVERDUE: Preventative Maintenance interval is past due — schedule PM service immediately.");
    }
  }

  return {
    eligible: blockingReasons.length === 0,
    blockingReasons,
    warnings,
  };
}

export async function recordFleetMaintenanceLog(
  orgId: string,
  input: {
    conveyanceId?: string | null;
    unitLabel: string;
    logType: FleetLogType;
    odometerMiles?: number | null;
    defectsFound?: boolean;
    defectNotes?: string | null;
    outOfService?: boolean;
    certifiedBy?: string | null;
  },
): Promise<FleetMaintenanceLogRecord> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "recordFleetMaintenanceLog");
  const rows = await queryAs<FleetMaintenanceLogRecord>(
    verifiedOrgId,
    `INSERT INTO fleet_maintenance_logs (
       org_id, conveyance_id, unit_label, log_type, odometer_miles,
       defects_found, defect_notes, out_of_service, certified_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, conveyance_id, unit_label, log_type, odometer_miles,
               defects_found, defect_notes, out_of_service, certified_by, performed_at`,
    [
      verifiedOrgId,
      input.conveyanceId ?? null,
      input.unitLabel.trim().toUpperCase(),
      input.logType,
      input.odometerMiles ?? null,
      Boolean(input.defectsFound),
      input.defectNotes?.trim() ?? null,
      Boolean(input.outOfService),
      input.certifiedBy?.trim() ?? null,
    ],
  );

  // If this is a certified TANK_WASH on a conveyance, update tank_wash_certified_at
  if (input.conveyanceId && input.logType === "TANK_WASH" && !input.outOfService) {
    await queryAs(
      verifiedOrgId,
      `UPDATE conveyances SET tank_wash_certified_at = now() WHERE id = $1`,
      [input.conveyanceId],
    );
  }

  return rows[0];
}

export async function listFleetMaintenanceLogs(
  orgId: string,
  unitLabel?: string,
): Promise<FleetMaintenanceLogRecord[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listFleetMaintenanceLogs");
  if (unitLabel?.trim()) {
    return queryAs<FleetMaintenanceLogRecord>(
      verifiedOrgId,
      `SELECT id, conveyance_id, unit_label, log_type, odometer_miles,
              defects_found, defect_notes, out_of_service, certified_by, performed_at
         FROM fleet_maintenance_logs
        WHERE upper(unit_label) = upper($1)
        ORDER BY performed_at DESC
        LIMIT 50`,
      [unitLabel.trim()],
    );
  }
  return queryAs<FleetMaintenanceLogRecord>(
    verifiedOrgId,
    `SELECT id, conveyance_id, unit_label, log_type, odometer_miles,
            defects_found, defect_notes, out_of_service, certified_by, performed_at
       FROM fleet_maintenance_logs
      ORDER BY performed_at DESC
      LIMIT 100`,
    [],
  );
}
