import crypto from "node:crypto";
import { queryAs } from "@/lib/db";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export interface CrossDockManifestRecord {
  id: string;
  manifest_number: string;
  terminal_code: string;
  inbound_trailer: string;
  outbound_trailer: string | null;
  dock_door: string | null;
  pro_numbers: string[];
  total_pallets: number;
  total_weight_kg: number;
  status: "STAGED" | "STRIPPING" | "CROSS_DOCKING" | "LOADED" | "DISPATCHED";
  created_at: string;
}

/**
 * US CBP Section 321 / Type 86 De Minimis Screening ($800 USD daily per-person threshold).
 */
export function evaluateSection321Eligibility(params: {
  declaredValueMinor: number;
  currency?: string;
  isRestrictedCommodity?: boolean;
}): { eligible: boolean; reason: string; maxThresholdUsd: number } {
  const maxThresholdUsd = 800;
  const currency = (params.currency ?? "USD").toUpperCase();
  if (params.isRestrictedCommodity) {
    return {
      eligible: false,
      reason: "Ineligible for Section 321: regulated/PGA/antidumping or restricted commodity requires formal CBP Entry 3461/7501.",
      maxThresholdUsd,
    };
  }
  if (currency !== "USD") {
    return {
      eligible: false,
      reason: `Convert declared value from ${currency} to USD to verify $800 Section 321 de minimis threshold.`,
      maxThresholdUsd,
    };
  }
  const usdValue = params.declaredValueMinor / 100;
  if (usdValue <= maxThresholdUsd && usdValue > 0) {
    return {
      eligible: true,
      reason: `Eligible for Section 321 / Type 86 duty-free clearance ($${usdValue.toFixed(2)} <= $800.00).`,
      maxThresholdUsd,
    };
  }
  return {
    eligible: false,
    reason: `Exceeds $800 Section 321 cap ($${usdValue.toFixed(2)}). Route to formal CBP Form 3461/7501 customs entry.`,
    maxThresholdUsd,
  };
}

export function generateProNumber(carrierPrefix = "PRO"): string {
  const prefix = carrierPrefix.replace(/[^A-Z0-9]/gi, "").slice(0, 4).toUpperCase() || "PRO";
  const digits = String(crypto.randomInt(100_000_000, 999_999_999));
  return `${prefix}-${digits}`;
}

export function generateMasterHouseNumbers(
  mode: "AIR" | "SEA",
  carrierCode = "LGX",
): { masterNumber: string; houseNumber: string } {
  const code = carrierCode.replace(/[^A-Z0-9]/gi, "").slice(0, 4).toUpperCase() || "LGX";
  const seq = crypto.randomBytes(3).toString("hex").toUpperCase();
  if (mode === "AIR") {
    return {
      masterNumber: `MAWB-${code}-${seq}`,
      houseNumber: `HAWB-${code}-${seq}-01`,
    };
  }
  return {
    masterNumber: `MBL-${code}-${seq}`,
    houseNumber: `HBL-${code}-${seq}-01`,
  };
}

export async function createCrossDockManifest(
  orgId: string,
  input: {
    manifestNumber?: string;
    terminalCode: string;
    inboundTrailer: string;
    outboundTrailer?: string | null;
    dockDoor?: string | null;
    proNumbers: string[];
    totalPallets?: number;
    totalWeightKg?: number;
  },
): Promise<CrossDockManifestRecord> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "createCrossDockManifest");
  const manifestNumber =
    input.manifestNumber?.trim().toUpperCase() ||
    `XDOCK-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const rows = await queryAs<CrossDockManifestRecord>(
    verifiedOrgId,
    `INSERT INTO cross_dock_manifests (
       org_id, manifest_number, terminal_code, inbound_trailer, outbound_trailer,
       dock_door, pro_numbers, total_pallets, total_weight_kg
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
     RETURNING id, manifest_number, terminal_code, inbound_trailer, outbound_trailer,
               dock_door, pro_numbers, total_pallets, total_weight_kg::float, status, created_at`,
    [
      verifiedOrgId,
      manifestNumber,
      input.terminalCode.trim().toUpperCase(),
      input.inboundTrailer.trim().toUpperCase(),
      input.outboundTrailer?.trim().toUpperCase() ?? null,
      input.dockDoor?.trim().toUpperCase() ?? null,
      JSON.stringify(input.proNumbers.map((p) => p.trim().toUpperCase())),
      Math.max(0, Math.round(input.totalPallets ?? 0)),
      Math.max(0, Number(input.totalWeightKg ?? 0)),
    ],
  );
  return rows[0];
}

export async function listCrossDockManifests(
  orgId: string,
): Promise<CrossDockManifestRecord[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listCrossDockManifests");
  return queryAs<CrossDockManifestRecord>(
    verifiedOrgId,
    `SELECT id, manifest_number, terminal_code, inbound_trailer, outbound_trailer,
            dock_door, pro_numbers, total_pallets, total_weight_kg::float, status, created_at
       FROM cross_dock_manifests
      ORDER BY created_at DESC
      LIMIT 100`,
    [],
  );
}

export async function assignShipmentForwardingNumbers(
  orgId: string,
  params: {
    shipmentRef: string;
    proNumber?: string | null;
    masterBolNumber?: string | null;
    houseBolNumber?: string | null;
    declaredValueMinor?: number | null;
    currency?: string;
    isRestrictedCommodity?: boolean;
  },
): Promise<{
  shipmentRef: string;
  proNumber: string | null;
  masterBolNumber: string | null;
  houseBolNumber: string | null;
  section321: ReturnType<typeof evaluateSection321Eligibility> | null;
}> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "assignShipmentForwardingNumbers");
  const section321 =
    typeof params.declaredValueMinor === "number"
      ? evaluateSection321Eligibility({
          declaredValueMinor: params.declaredValueMinor,
          currency: params.currency,
          isRestrictedCommodity: params.isRestrictedCommodity,
        })
      : null;

  const rows = await queryAs<{
    reference: string;
    pro_number: string | null;
    master_bol_number: string | null;
    house_bol_number: string | null;
  }>(
    verifiedOrgId,
    `UPDATE shipments
        SET pro_number = COALESCE($2, pro_number),
            master_bol_number = COALESCE($3, master_bol_number),
            house_bol_number = COALESCE($4, house_bol_number),
            declared_value_minor = COALESCE($5, declared_value_minor),
            section_321_eligible = COALESCE($6, section_321_eligible)
      WHERE upper(reference) = upper($1)
    RETURNING reference, pro_number, master_bol_number, house_bol_number`,
    [
      params.shipmentRef.trim(),
      params.proNumber?.trim().toUpperCase() ?? null,
      params.masterBolNumber?.trim().toUpperCase() ?? null,
      params.houseBolNumber?.trim().toUpperCase() ?? null,
      params.declaredValueMinor ?? null,
      section321 ? section321.eligible : null,
    ],
  );
  if (!rows[0]) throw new Error("Shipment not found.");

  return {
    shipmentRef: rows[0].reference,
    proNumber: rows[0].pro_number,
    masterBolNumber: rows[0].master_bol_number,
    houseBolNumber: rows[0].house_bol_number,
    section321,
  };
}
