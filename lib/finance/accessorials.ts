/**
 * Standard logistics accessorial codes, Fuel Surcharge (FSC) calculator,
 * and FMC 30-day Demurrage & Detention billing rule check (effective May 28, 2024).
 */

export interface AccessorialDef {
  code: string;
  label: string;
  benchmark: string;
  requiresReceipt: boolean;
}

export const ACCESSORIAL_CATALOG: AccessorialDef[] = [
  { code: "DETENTION", label: "Detention (after 2h free)", benchmark: "$50–$75/hr", requiresReceipt: false },
  { code: "LAYOVER", label: "Overnight Layover", benchmark: "$250–$500 flat", requiresReceipt: false },
  { code: "TONU", label: "Truck Order Not Used (TONU)", benchmark: "$150–$300 dry van", requiresReceipt: true },
  { code: "LUMPER", label: "Lumper Fee (unloading)", benchmark: "$25–$458 pass-through", requiresReceipt: true },
  { code: "LIFTGATE", label: "Liftgate Service", benchmark: "$30–$106", requiresReceipt: false },
  { code: "TARPING", label: "Flatbed Tarping", benchmark: "$100–$150", requiresReceipt: false },
  { code: "REDELIVERY", label: "Redelivery Attempt", benchmark: "$75–$500", requiresReceipt: false },
  { code: "CHASSIS_SPLIT", label: "Chassis Split", benchmark: "$75–$100", requiresReceipt: false },
  { code: "BOL_CORRECTION", label: "BOL Correction", benchmark: "$10–$75+", requiresReceipt: false },
  { code: "DEMURRAGE", label: "Port Demurrage (inside terminal)", benchmark: "$50–$250/day", requiresReceipt: true },
  { code: "PER_DIEM", label: "Container Detention / Per Diem", benchmark: "$75–$100/day", requiresReceipt: true },
];

export function computeFuelSurchargePerMile(input: {
  currentDieselPerGal: number;
  basePegPerGal: number;
  assumedMpg: number;
}): number {
  const { currentDieselPerGal, basePegPerGal, assumedMpg } = input;
  if (assumedMpg <= 0 || currentDieselPerGal <= basePegPerGal) return 0;
  return Number(((currentDieselPerGal - basePegPerGal) / assumedMpg).toFixed(4));
}

export function computeFscTotalMinor(input: {
  miles: number;
  currentDieselPerGal: number;
  basePegPerGal: number;
  assumedMpg: number;
}): { perMile: number; totalUsd: number; totalMinor: number } {
  const perMile = computeFuelSurchargePerMile(input);
  const totalUsd = Number((perMile * Math.max(0, input.miles)).toFixed(2));
  return { perMile, totalUsd, totalMinor: Math.round(totalUsd * 100) };
}

/**
 * FMC Final Rule on Demurrage & Detention Billing Practices (46 CFR Part 541, May 28, 2024):
 * VOCCs/MTOs/NVOCCs must issue D&D invoices within 30 calendar days of last incurred charge;
 * omitting deadlines or billing past 30 days eliminates obligation to pay.
 */
export function checkFmcDdBillingRule(input: {
  lastChargeDateIso: string;
  invoiceIssuedIso: string;
}): { daysElapsed: number; compliant: boolean; note: string } {
  const start = new Date(input.lastChargeDateIso).getTime();
  const issued = new Date(input.invoiceIssuedIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(issued)) {
    return { daysElapsed: 0, compliant: true, note: "Enter both dates to evaluate." };
  }
  const daysElapsed = Math.floor((issued - start) / 86400_000);
  if (daysElapsed > 30) {
    return {
      daysElapsed,
      compliant: false,
      note: `Issued ${daysElapsed} days after last D&D charge (>30-day FMC limit). Potentially VOID — dispute before paying.`,
    };
  }
  return {
    daysElapsed,
    compliant: true,
    note: `Issued within ${Math.max(0, daysElapsed)} days (≤30-day FMC window). Standard 30-day mitigation window applies.`,
  };
}
