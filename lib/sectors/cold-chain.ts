import crypto from "node:crypto";
import { queryAs } from "@/lib/db";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export type TempZone = "FROZEN" | "CHILLED" | "AMBIENT";

export const TEMP_ZONE_BANDS: Record<TempZone, { minC: number; maxC: number; label: string }> = {
  FROZEN: { minC: -25, maxC: -15, label: "Frozen (-25°C to -15°C / -13°F to 5°F)" },
  CHILLED: { minC: 0, maxC: 5, label: "Chilled (0°C to 5°C / 32°F to 41°F)" },
  AMBIENT: { minC: 15, maxC: 25, label: "Ambient (15°C to 25°C / 59°F to 77°F)" },
};

export interface ColdStorageLotRecord {
  id: string;
  lpn_code: string;
  warehouse_id: string | null;
  warehouse_code: string | null;
  sku: string;
  lot_number: string;
  temp_zone: TempZone;
  min_temp_c: number;
  max_temp_c: number;
  pallet_count: number;
  pallet_day_rate_minor: number;
  currency: string;
  admitted_at: string;
  expires_at: string | null;
  status: "ACTIVE" | "QUARANTINE" | "EXPIRED" | "RELEASED";
  created_at: string;
}

export interface TemperatureReadingRecord {
  id: string;
  sensor_id: string;
  warehouse_code: string | null;
  shipment_ref: string | null;
  temp_zone: TempZone;
  temperature_c: number;
  humidity_pct: number | null;
  excursion: boolean;
  threshold_note: string | null;
  recorded_at: string;
}

/**
 * Blocks incompatible temperature-zone putaway (e.g., FROZEN SKU into CHILLED/AMBIENT rack).
 */
export function validateTemperatureZonePutaway(
  requiredZone: TempZone,
  targetBinZone: TempZone,
): { allowed: boolean; reason: string } {
  if (requiredZone === targetBinZone) {
    return { allowed: true, reason: `Zone match confirmed (${requiredZone}).` };
  }
  return {
    allowed: false,
    reason: `PUTAWAY BLOCKED: Cargo requires ${requiredZone} zone (${TEMP_ZONE_BANDS[requiredZone].label}) and cannot be placed in ${targetBinZone} zone.`,
  };
}

/**
 * Detects thermal excursion against zone or custom min/max °C thresholds.
 */
export function evaluateTemperatureExcursion(
  zone: TempZone,
  temperatureC: number,
  customMinC?: number,
  customMaxC?: number,
): { excursion: boolean; severity: "OK" | "CRITICAL"; note: string } {
  const band = TEMP_ZONE_BANDS[zone];
  const minC = typeof customMinC === "number" ? customMinC : band.minC;
  const maxC = typeof customMaxC === "number" ? customMaxC : band.maxC;

  if (temperatureC < minC || temperatureC > maxC) {
    return {
      excursion: true,
      severity: "CRITICAL",
      note: `THERMAL EXCURSION in ${zone}: measured ${temperatureC.toFixed(1)}°C outside [${minC}°C, ${maxC}°C].`,
    };
  }
  return {
    excursion: false,
    severity: "OK",
    note: `Nominal ${zone} reading (${temperatureC.toFixed(1)}°C).`,
  };
}

/**
 * Computes accrued Pallet-Day storage charge for a cold-chain lot.
 */
export function computePalletDayCharge(
  lot: Pick<ColdStorageLotRecord, "pallet_count" | "pallet_day_rate_minor" | "admitted_at">,
  asOf = new Date(),
): { daysHeld: number; palletDays: number; totalChargeMinor: number } {
  const admittedMs = new Date(lot.admitted_at).getTime();
  const daysHeld = Math.max(1, Math.ceil((asOf.getTime() - admittedMs) / 86_400_000));
  const palletDays = Math.max(1, lot.pallet_count) * daysHeld;
  return {
    daysHeld,
    palletDays,
    totalChargeMinor: palletDays * Math.max(0, lot.pallet_day_rate_minor),
  };
}

/**
 * Orders active lots strictly by FEFO (First-Expired, First-Out).
 */
export function orderLotsByFefo<T extends Pick<ColdStorageLotRecord, "expires_at" | "admitted_at">>(
  lots: T[],
): T[] {
  return [...lots].sort((a, b) => {
    const ea = a.expires_at ? new Date(a.expires_at).getTime() : Number.MAX_SAFE_INTEGER;
    const eb = b.expires_at ? new Date(b.expires_at).getTime() : Number.MAX_SAFE_INTEGER;
    if (ea !== eb) return ea - eb;
    return new Date(a.admitted_at).getTime() - new Date(b.admitted_at).getTime();
  });
}

export async function createColdStorageLot(
  orgId: string,
  input: {
    lpnCode?: string;
    warehouseId?: string | null;
    warehouseCode?: string | null;
    sku: string;
    lotNumber: string;
    tempZone: TempZone;
    targetBinZone?: TempZone;
    palletCount?: number;
    palletDayRateMinor?: number;
    currency?: string;
    expiresAt?: string | null;
  },
): Promise<ColdStorageLotRecord> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "createColdStorageLot");
  if (input.targetBinZone) {
    const check = validateTemperatureZonePutaway(input.tempZone, input.targetBinZone);
    if (!check.allowed) {
      throw new Error(check.reason);
    }
  }
  const band = TEMP_ZONE_BANDS[input.tempZone];
  const lpnCode =
    input.lpnCode?.trim().toUpperCase() ||
    `LPN-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const rows = await queryAs<ColdStorageLotRecord>(
    verifiedOrgId,
    `INSERT INTO cold_storage_lots (
       org_id, lpn_code, warehouse_id, warehouse_code, sku, lot_number,
       temp_zone, min_temp_c, max_temp_c, pallet_count, pallet_day_rate_minor,
       currency, expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id, lpn_code, warehouse_id, warehouse_code, sku, lot_number,
               temp_zone, min_temp_c::float, max_temp_c::float, pallet_count,
               pallet_day_rate_minor::int, currency, admitted_at, expires_at, status, created_at`,
    [
      verifiedOrgId,
      lpnCode,
      input.warehouseId ?? null,
      input.warehouseCode?.trim().toUpperCase() ?? null,
      input.sku.trim().toUpperCase(),
      input.lotNumber.trim().toUpperCase(),
      input.tempZone,
      band.minC,
      band.maxC,
      Math.max(1, Math.round(input.palletCount ?? 1)),
      Math.max(0, Math.round(input.palletDayRateMinor ?? 350)),
      (input.currency ?? "USD").toUpperCase().slice(0, 3),
      input.expiresAt ?? null,
    ],
  );
  return rows[0];
}

export async function recordTemperatureReading(
  orgId: string,
  input: {
    sensorId: string;
    warehouseCode?: string | null;
    shipmentRef?: string | null;
    tempZone: TempZone;
    temperatureC: number;
    humidityPct?: number | null;
    customMinC?: number;
    customMaxC?: number;
  },
): Promise<{
  reading: TemperatureReadingRecord;
  excursion: boolean;
  thresholdNote: string;
}> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "recordTemperatureReading");
  const evalResult = evaluateTemperatureExcursion(
    input.tempZone,
    input.temperatureC,
    input.customMinC,
    input.customMaxC,
  );

  const rows = await queryAs<TemperatureReadingRecord>(
    verifiedOrgId,
    `INSERT INTO temperature_readings (
       org_id, sensor_id, warehouse_code, shipment_ref, temp_zone,
       temperature_c, humidity_pct, excursion, threshold_note
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, sensor_id, warehouse_code, shipment_ref, temp_zone,
               temperature_c::float, humidity_pct::float, excursion, threshold_note, recorded_at`,
    [
      verifiedOrgId,
      input.sensorId.trim(),
      input.warehouseCode?.trim().toUpperCase() ?? null,
      input.shipmentRef?.trim() ?? null,
      input.tempZone,
      input.temperatureC,
      input.humidityPct ?? null,
      evalResult.excursion,
      evalResult.note,
    ],
  );

  return {
    reading: rows[0],
    excursion: evalResult.excursion,
    thresholdNote: evalResult.note,
  };
}

export async function listColdStorageLots(
  orgId: string,
): Promise<Array<ColdStorageLotRecord & { accruedBilling: ReturnType<typeof computePalletDayCharge> }>> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listColdStorageLots");
  const rows = await queryAs<ColdStorageLotRecord>(
    verifiedOrgId,
    `SELECT id, lpn_code, warehouse_id, warehouse_code, sku, lot_number,
            temp_zone, min_temp_c::float, max_temp_c::float, pallet_count,
            pallet_day_rate_minor::int, currency, admitted_at, expires_at, status, created_at
       FROM cold_storage_lots
      ORDER BY expires_at ASC NULLS LAST, admitted_at ASC
      LIMIT 100`,
    [],
  );
  return rows.map((lot) => ({
    ...lot,
    accruedBilling: computePalletDayCharge(lot),
  }));
}

export async function listTemperatureReadings(
  orgId: string,
  limit = 50,
): Promise<TemperatureReadingRecord[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listTemperatureReadings");
  return queryAs<TemperatureReadingRecord>(
    verifiedOrgId,
    `SELECT id, sensor_id, warehouse_code, shipment_ref, temp_zone,
            temperature_c::float, humidity_pct::float, excursion, threshold_note, recorded_at
       FROM temperature_readings
      ORDER BY recorded_at DESC
      LIMIT $1`,
    [Math.min(100, Math.max(1, limit))],
  );
}
