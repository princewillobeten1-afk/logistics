import { createHash } from "node:crypto";
import type { ProductRecord } from "@/lib/catalog/store";
import { checkIncotermWarnings, isCogsaSinglePackageRisk } from "@/lib/guardrails/incoterms";
import type { PlanningBusinessContext, ShipmentPlanEstimate } from "@/lib/planning";

export interface OrderIntakePayload {
  customerName?: string | null;
  originCity?: string | null;
  destinationCity?: string | null;
  originCountry?: string | null;
  destinationCountry?: string | null;
  cargoDescription?: string | null;
  weightKg?: number | null;
  quantity?: number | null;
  preferredMode?: string | null;
  deadlineIso?: string | null;
  hsCode?: string | null;
  incoterm?: string | null;
  hazmat?: boolean;
  reefer?: boolean;
  sku?: string | null;
}

export interface OrderValidationResult {
  valid: boolean;
  stage: "VALIDATED" | "NEEDS_INFO";
  blockingReasons: string[];
  complianceWarnings: string[];
  matchedSku: string;
  matchedProduct: ProductRecord | null;
  resolvedWeightKg: number;
  weightEstimated: boolean;
  resolvedVolumeCbm: number | null;
  resolvedHazmat: boolean;
  resolvedReefer: boolean;
  isCrossBorder: boolean;
  shouldScheduleDocCutoff: boolean;
  shouldScheduleIsfCutoff: boolean;
  dedupFingerprint: string;
}

/**
 * Matches an order's explicit SKU or cargo description against the workspace's
 * configured SKU / Product Catalog.
 */
export function matchCatalogProduct(
  cargoDescription: string | null | undefined,
  explicitSku: string | null | undefined,
  catalog: ProductRecord[],
): ProductRecord | null {
  if (!catalog || catalog.length === 0) return null;
  const cleanSku = explicitSku?.trim().toLowerCase() ?? "";
  if (cleanSku) {
    const exact = catalog.find((p) => p.sku.trim().toLowerCase() === cleanSku);
    if (exact) return exact;
  }
  const text = cargoDescription?.trim().toLowerCase() ?? "";
  if (!text) return null;

  // 1. Check if cargo text directly contains a catalog SKU token
  for (const p of catalog) {
    const skuLower = p.sku.trim().toLowerCase();
    if (skuLower.length >= 3 && text.includes(skuLower)) {
      return p;
    }
  }
  // 2. Check if cargo text matches a product name (exact or substring)
  for (const p of catalog) {
    const nameLower = p.name.trim().toLowerCase();
    if (nameLower.length >= 4 && (text.includes(nameLower) || nameLower.includes(text))) {
      return p;
    }
  }
  // 3. Token overlap (>= 2 significant words matching product name)
  const words = text
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4);
  if (words.length >= 2) {
    let best: ProductRecord | null = null;
    let bestScore = 0;
    for (const p of catalog) {
      const target = `${p.name} ${p.description ?? ""}`.toLowerCase();
      let score = 0;
      for (const w of words) {
        if (target.includes(w)) score += 1;
      }
      if (score >= 2 && score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    if (best) return best;
  }
  return null;
}

/**
 * Generates a deterministic idempotency fingerprint for accidental duplicate-order
 * detection across retried webhooks, API calls, and double-sent chat orders.
 */
export function computeOrderDedupFingerprint(input: {
  customerName?: string | null;
  originCity?: string | null;
  destinationCity?: string | null;
  cargoDescription?: string | null;
  weightKg: number;
  quantity: number;
}): string {
  const canonical = [
    (input.customerName ?? "").trim().toLowerCase(),
    (input.originCity ?? "").trim().toLowerCase(),
    (input.destinationCity ?? "").trim().toLowerCase(),
    (input.cargoDescription ?? "").trim().toLowerCase().slice(0, 80),
    String(Math.round(input.weightKg * 100) / 100),
    String(Math.max(1, Math.round(input.quantity || 1))),
  ].join("|");
  return createHash("sha256").update(canonical).digest("hex").slice(0, 20);
}

/**
 * Pure, deterministic Order Management Agent validation & enrichment engine.
 * Enforces workspace SKU catalog enrichment, business-scope boundaries,
 * deadline plausibility, sector-specific handling flags, and international cutoff rules.
 */
export function validateAndEnrichOrderIntake(input: {
  orderInput: OrderIntakePayload;
  planEstimate: ShipmentPlanEstimate;
  businessContext?: PlanningBusinessContext | null;
  catalog?: ProductRecord[];
  nowMs?: number;
}): OrderValidationResult {
  const { orderInput, planEstimate, businessContext } = input;
  const nowMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const quantity = Math.max(1, Math.round(orderInput.quantity || 1));

  // 1. SKU Catalog Enrichment
  const matchedProduct = matchCatalogProduct(
    orderInput.cargoDescription,
    orderInput.sku,
    input.catalog ?? [],
  );
  const matchedSku = matchedProduct?.sku ?? (orderInput.sku?.trim() || "DEFAULT");

  const userProvidedWeight =
    typeof orderInput.weightKg === "number" &&
    Number.isFinite(orderInput.weightKg) &&
    orderInput.weightKg > 0;
  let resolvedWeightKg = planEstimate.weightKg;
  let weightEstimated = false;
  if (userProvidedWeight) {
    resolvedWeightKg = orderInput.weightKg!;
  } else if (matchedProduct?.weight_kg && matchedProduct.weight_kg > 0) {
    resolvedWeightKg = Math.round(matchedProduct.weight_kg * quantity * 1000) / 1000;
  } else {
    weightEstimated = true;
  }

  let resolvedVolumeCbm: number | null = null;
  if (
    matchedProduct?.length_cm &&
    matchedProduct?.width_cm &&
    matchedProduct?.height_cm
  ) {
    const unitCbm =
      (matchedProduct.length_cm * matchedProduct.width_cm * matchedProduct.height_cm) / 1_000_000;
    resolvedVolumeCbm = Math.round(unitCbm * quantity * 10000) / 10000;
  }

  const sector = businessContext?.primarySector?.trim().toUpperCase() ?? "";
  const productHazmat = Boolean(matchedProduct?.hazmat_class || matchedProduct?.un_number);
  const productReefer =
    matchedProduct?.temp_min_c !== null && matchedProduct?.temp_min_c !== undefined
      ? true
      : matchedProduct?.temp_max_c !== null && matchedProduct?.temp_max_c !== undefined;

  const resolvedHazmat = Boolean(orderInput.hazmat || productHazmat);
  const resolvedReefer = Boolean(
    orderInput.reefer || productReefer || sector === "COLD_CHAIN_WMS",
  );

  // 2. Blocking Validation Checks (DRAFT -> NEEDS_INFO)
  const blockingReasons: string[] = [];
  const originClean = orderInput.originCity?.trim() ?? "";
  const destClean = orderInput.destinationCity?.trim() ?? "";

  if (!originClean) {
    blockingReasons.push("Missing origin city/hub.");
  }
  if (!destClean) {
    blockingReasons.push("Missing destination city/hub.");
  }

  const reqTs = orderInput.deadlineIso ? Date.parse(orderInput.deadlineIso) : NaN;
  if (Boolean(orderInput.deadlineIso) && Number.isFinite(reqTs) && reqTs < nowMs - 60_000) {
    blockingReasons.push("Requested delivery deadline is in the past.");
  }

  if (planEstimate.scopeViolation && planEstimate.scopeViolationReason) {
    blockingReasons.push(planEstimate.scopeViolationReason);
  }

  // 3. Non-blocking Compliance & Operational Advisories
  const complianceWarnings: string[] = [];
  if (weightEstimated) {
    complianceWarnings.push(
      `Weight not provided and no matching catalog SKU found; defaulted to ${resolvedWeightKg} kg estimate — verify actual weight at warehouse packing.`,
    );
  }
  if (matchedProduct && productHazmat) {
    complianceWarnings.push(
      `SKU ${matchedProduct.sku} flagged as HAZMAT (Class ${matchedProduct.hazmat_class ?? "N/A"}${matchedProduct.un_number ? `, ${matchedProduct.un_number}` : ""}).`,
    );
  }
  if (matchedProduct && productReefer) {
    complianceWarnings.push(
      `SKU ${matchedProduct.sku} requires cold-chain temperature control (${matchedProduct.temp_min_c ?? "?"}°C to ${matchedProduct.temp_max_c ?? "?"}°C).`,
    );
  }

  const effectiveMode = (planEstimate.mode || orderInput.preferredMode || "ROAD")
    .trim()
    .toUpperCase();
  const incoWarnings = checkIncotermWarnings({
    incoterm: orderInput.incoterm,
    mode: effectiveMode,
    cargoText: orderInput.cargoDescription ?? "",
  });
  for (const w of incoWarnings) {
    complianceWarnings.push(w.message);
  }

  const cogsaRisk = isCogsaSinglePackageRisk({
    pieces: quantity,
    weightKg: resolvedWeightKg,
    cargoText: orderInput.cargoDescription ?? "",
  });
  if (cogsaRisk) {
    complianceWarnings.push(
      "COGSA single-package risk: itemize inner cartons on BOL to avoid $500/container liability cap.",
    );
  }

  // Cross-border & Ocean (SEA) cutoff detection
  const explicitCountryDiff = Boolean(
    orderInput.originCountry &&
      orderInput.destinationCountry &&
      orderInput.originCountry.trim().toLowerCase() !==
        orderInput.destinationCountry.trim().toLowerCase(),
  );
  const isCrossBorder = Boolean(planEstimate.customsRequired || explicitCountryDiff);
  const isOcean =
    effectiveMode === "SEA" ||
    effectiveMode === "OCEAN" ||
    String(orderInput.preferredMode ?? "").trim().toUpperCase() === "OCEAN";

  if (isCrossBorder) {
    if (!orderInput.hsCode?.trim()) {
      complianceWarnings.push(
        "Cross-border shipment missing HS Code — required for customs declaration and tariff classification.",
      );
    }
    if (!orderInput.incoterm?.trim()) {
      complianceWarnings.push(
        "Cross-border shipment missing Incoterm (e.g., FOB, CIF, FCA, DDP) — confirm buyer/seller risk transfer.",
      );
    }
  }

  const dedupFingerprint = computeOrderDedupFingerprint({
    customerName: orderInput.customerName,
    originCity: originClean,
    destinationCity: destClean,
    cargoDescription: orderInput.cargoDescription,
    weightKg: resolvedWeightKg,
    quantity,
  });

  const valid = blockingReasons.length === 0;
  return {
    valid,
    stage: valid ? "VALIDATED" : "NEEDS_INFO",
    blockingReasons,
    complianceWarnings,
    matchedSku,
    matchedProduct,
    resolvedWeightKg,
    weightEstimated,
    resolvedVolumeCbm,
    resolvedHazmat,
    resolvedReefer,
    isCrossBorder,
    shouldScheduleDocCutoff: isOcean || isCrossBorder || Boolean(orderInput.incoterm?.trim()),
    shouldScheduleIsfCutoff: isOcean,
    dedupFingerprint,
  };
}
