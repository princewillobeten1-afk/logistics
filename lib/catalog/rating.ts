/**
 * Multi-mode DIM / volumetric weight & 2025-2026 NMFC 13-tier LTL density class engine.
 * - Parcel Imperial (USPS July 12, 2026 / FedEx / UPS / DHL): divisor 139 in^3/lb,
 *   fractional inches rounded UP (Aug 2025 rule), final DIM weight rounded UP to whole lb.
 * - Parcel Metric / Courier: divisor 5000 cm^3/kg.
 * - Air Freight: divisor 6000 cm^3/kg (1 cbm = 166.67 kg).
 * - EU Road Groupage: 333 kg/cbm (divisor ~3003 cm^3/kg).
 * - LTL 13-tier density scale (NMFTA Docket 2025-1 / 2026-2): drops 77.5, 110, 150, 200, 500.
 */

export type DimMode = "PARCEL_IN_139" | "PARCEL_CM_5000" | "AIR_CM_6000" | "EU_ROAD_333" | "PARCEL_IN_166";

export interface DimCalculationResult {
  mode: DimMode;
  dimWeight: number;
  actualWeight: number;
  chargeableWeight: number;
  unit: "lb" | "kg";
  divisorLabel: string;
}

export function calculateMultiModeDim(input: {
  mode: DimMode;
  length: number;
  width: number;
  height: number;
  actualWeight: number;
}): DimCalculationResult {
  const { mode, length, width, height, actualWeight } = input;
  const safeActual = Math.max(0, Number(actualWeight) || 0);
  const safeL = Math.max(0, Number(length) || 0);
  const safeW = Math.max(0, Number(width) || 0);
  const safeH = Math.max(0, Number(height) || 0);

  if (mode === "PARCEL_IN_139" || mode === "PARCEL_IN_166") {
    const divisor = mode === "PARCEL_IN_139" ? 139 : 166;
    const billedL = Math.ceil(safeL);
    const billedW = Math.ceil(safeW);
    const billedH = Math.ceil(safeH);
    const volCuIn = billedL * billedW * billedH;
    const dimWeight = volCuIn > 0 ? Math.ceil(volCuIn / divisor) : 0;
    const chargeableWeight = Math.max(Math.ceil(safeActual), dimWeight);
    return {
      mode,
      dimWeight,
      actualWeight: safeActual,
      chargeableWeight,
      unit: "lb",
      divisorLabel: `${divisor} in³/lb (inches rounded up)`,
    };
  }

  const volCm3 = safeL * safeW * safeH;
  if (mode === "AIR_CM_6000") {
    const dimWeight = Number((volCm3 / 6000).toFixed(2));
    return {
      mode,
      dimWeight,
      actualWeight: safeActual,
      chargeableWeight: Number(Math.max(safeActual, dimWeight).toFixed(2)),
      unit: "kg",
      divisorLabel: "6,000 cm³/kg (166.67 kg/CBM)",
    };
  }
  if (mode === "EU_ROAD_333") {
    const cbm = volCm3 / 1_000_000;
    const dimWeight = Number((cbm * 333).toFixed(2));
    return {
      mode,
      dimWeight,
      actualWeight: safeActual,
      chargeableWeight: Number(Math.max(safeActual, dimWeight).toFixed(2)),
      unit: "kg",
      divisorLabel: "333 kg/CBM (EU groupage)",
    };
  }
  // PARCEL_CM_5000
  const dimWeight = Number((volCm3 / 5000).toFixed(2));
  return {
    mode: "PARCEL_CM_5000",
    dimWeight,
    actualWeight: safeActual,
    chargeableWeight: Number(Math.max(safeActual, dimWeight).toFixed(2)),
    unit: "kg",
    divisorLabel: "5,000 cm³/kg",
  };
}

export interface NmfcDensityResult {
  volumeCuFt: number;
  densityLbPerCuFt: number;
  freightClass: number;
  tierLabel: string;
}

const NMFC_13_TIERS: { minDensity: number; freightClass: number; label: string }[] = [
  { minDensity: 50, freightClass: 50, label: "50+ lb/ft³" },
  { minDensity: 35, freightClass: 55, label: "35 to <50 lb/ft³" },
  { minDensity: 30, freightClass: 60, label: "30 to <35 lb/ft³" },
  { minDensity: 22.5, freightClass: 65, label: "22.5 to <30 lb/ft³" },
  { minDensity: 15, freightClass: 70, label: "15 to <22.5 lb/ft³" },
  { minDensity: 12, freightClass: 85, label: "12 to <15 lb/ft³" },
  { minDensity: 10, freightClass: 92.5, label: "10 to <12 lb/ft³" },
  { minDensity: 8, freightClass: 100, label: "8 to <10 lb/ft³" },
  { minDensity: 6, freightClass: 125, label: "6 to <8 lb/ft³" },
  { minDensity: 4, freightClass: 175, label: "4 to <6 lb/ft³" },
  { minDensity: 2, freightClass: 250, label: "2 to <4 lb/ft³" },
  { minDensity: 1, freightClass: 300, label: "1 to <2 lb/ft³" },
  { minDensity: 0, freightClass: 400, label: "<1 lb/ft³" },
];

export function calculateNmfc13TierClass(input: {
  lengthIn: number;
  widthIn: number;
  heightIn: number;
  totalWeightLb: number;
}): NmfcDensityResult | null {
  const { lengthIn, widthIn, heightIn, totalWeightLb } = input;
  if (lengthIn <= 0 || widthIn <= 0 || heightIn <= 0 || totalWeightLb <= 0) return null;
  const volumeCuFt = Number(((lengthIn * widthIn * heightIn) / 1728).toFixed(2));
  if (volumeCuFt <= 0) return null;
  const density = Number((totalWeightLb / volumeCuFt).toFixed(2));
  const tier = NMFC_13_TIERS.find((t) => density >= t.minDensity) ?? NMFC_13_TIERS[NMFC_13_TIERS.length - 1];
  return {
    volumeCuFt,
    densityLbPerCuFt: density,
    freightClass: tier.freightClass,
    tierLabel: tier.label,
  };
}
