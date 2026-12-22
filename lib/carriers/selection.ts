import { evaluateCarrierRisk, type CarrierRiskAssessment } from "@/lib/guardrails/fraud";
import { calculateRateChargeMinor, type CarrierRateRecord } from "@/lib/rates/store";
import { costScores, scoreCarrier } from "@/lib/scoring";

export interface CarrierCandidate {
  id: string;
  code: string;
  name: string;
  modes?: string[] | null;
  approved?: boolean | null;
  on_time_rate?: number | string | null;
  damage_rate?: number | string | null;
  availability_rate?: number | string | null;
  service_score?: number | string | null;
  shipments_count?: number | string | null;
  reliability_score?: number | string | null;
  authority_type?: string | null;
  authority_status?: string | null;
  coi_expires_at?: string | null;
  verified_email_domain?: string | null;
  bank_change_locked_until?: string | null;
}

export interface EvaluatedCarrierQuote {
  carrier: CarrierCandidate;
  amountMinor: number;
  rateSource: "CONTRACTED" | "ESTIMATED";
  rateCardId: string | null;
  totalScore: number;
  fraudBlocked: boolean;
  risk: CarrierRiskAssessment | null;
  approved: boolean;
  selected: boolean;
}

export interface CarrierSelectionInput {
  carriers: CarrierCandidate[];
  rates?: CarrierRateRecord[];
  mode: string;
  originCity?: string | null;
  destinationCity?: string | null;
  weightKg?: number | null;
  distanceKm?: number | null;
  estimatedCostMinor: number;
  currency: string;
  autoSpendCapMinor: number;
  companyName?: string | null;
  primarySector?: string | null;
  nowMs?: number;
}

export interface CarrierSelectionResult {
  decision: "BOOKED" | "AWAITING_APPROVAL";
  winner: EvaluatedCarrierQuote | null;
  quotes: EvaluatedCarrierQuote[];
  disqualifiedFraudCount: number;
  carrierName: string;
  carrierCode: string;
  carrierId: string | null;
  finalAmountMinor: number;
  usedOwnedFleetFallback: boolean;
  approvalReason: string | null;
}

const ASSET_LIGHT_BROKER_SECTORS = new Set([
  "FREIGHT_BROKERAGE_3PL",
  "GLOBAL_FORWARDER_MARITIME",
]);

function normRateUnit(val: number | string | null | undefined, fallback: number): number {
  if (val === null || val === undefined || val === "") return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return n > 1 ? Math.min(1, n / 100) : Math.max(0, Math.min(1, n));
}

function findCarrierRateCard(
  carrierId: string,
  rates: CarrierRateRecord[],
  mode: string,
  currency: string,
  origin?: string | null,
  destination?: string | null,
): CarrierRateRecord | null {
  const m = mode.trim().toUpperCase();
  const c = currency.trim().toUpperCase();
  const o = (origin ?? "").trim().toLowerCase();
  const d = (destination ?? "").trim().toLowerCase();

  const matching = rates.filter((r) => {
    if (r.carrier_id !== carrierId) return false;
    if (r.mode.trim().toUpperCase() !== m) return false;
    if (r.currency.trim().toUpperCase() !== c) return false;
    if (r.origin_region && o && !o.includes(r.origin_region.trim().toLowerCase())) return false;
    if (r.destination_region && d && !d.includes(r.destination_region.trim().toLowerCase())) return false;
    return true;
  });
  if (matching.length === 0) return null;
  // Prefer contracted + lane-specific rate cards first
  matching.sort((a, b) => {
    const aSpec = (a.origin_region ? 1 : 0) + (a.destination_region ? 1 : 0);
    const bSpec = (b.origin_region ? 1 : 0) + (b.destination_region ? 1 : 0);
    if (a.contracted !== b.contracted) return a.contracted ? -1 : 1;
    return bSpec - aSpec;
  });
  return matching[0];
}

/**
 * Pure, deterministic Carrier Management selection & cascade engine.
 * - Strictly filters to mode-compliant carriers (never books AIR/SEA on a ROAD-only carrier).
 * - Prices each carrier using its real contracted rate card when available.
 * - Screens EVERY candidate for anti-double-brokering / COI / authority fraud BEFORE awarding
 *   and cascades automatically to the highest-scoring clean, vetted carrier.
 * - Uses canonical 6-factor scoring (`scoreCarrier`).
 * - Uses the connected business's own fleet name (`${companyName} Fleet`) for asset-based fleets
 *   when no external carriers are configured — never leaks generic platform branding.
 */
export function evaluateCarrierSelection(
  input: CarrierSelectionInput,
): CarrierSelectionResult {
  const modeUpper = input.mode.trim().toUpperCase();
  const currencyUpper = input.currency.trim().toUpperCase();
  const sectorUpper = input.primarySector?.trim().toUpperCase() ?? "";
  const isAssetLightBroker = ASSET_LIGHT_BROKER_SECTORS.has(sectorUpper);
  const ownedFleetName = input.companyName?.trim()
    ? `${input.companyName.trim()} Fleet`
    : "Owned Fleet";
  const rates = input.rates ?? [];
  const baseEstimate = Math.max(10_000, Math.round(input.estimatedCostMinor));

  // 1. Strict mode filtering (never silently fall back to incompatible modes)
  const modeMatching = input.carriers.filter((c) => {
    if (!Array.isArray(c.modes) || c.modes.length === 0) return true;
    return c.modes.some((m) => String(m).trim().toUpperCase() === modeUpper);
  });

  // 2. No mode-compliant external carriers available
  if (modeMatching.length === 0) {
    if (isAssetLightBroker) {
      return {
        decision: "AWAITING_APPROVAL",
        winner: null,
        quotes: [],
        disqualifiedFraudCount: 0,
        carrierName: "Spot Market Carrier Required",
        carrierCode: "SPOT-REQUIRED",
        carrierId: null,
        finalAmountMinor: baseEstimate,
        usedOwnedFleetFallback: false,
        approvalReason: `No active ${modeUpper}-compliant external carrier is onboarded for ${input.companyName?.trim() || "this brokerage"}. Add a vetted ${modeUpper} carrier or approve spot market tendering.`,
      };
    }
    const withinCap = baseEstimate <= input.autoSpendCapMinor;
    return {
      decision: withinCap ? "BOOKED" : "AWAITING_APPROVAL",
      winner: null,
      quotes: [],
      disqualifiedFraudCount: 0,
      carrierName: ownedFleetName,
      carrierCode: "OWNED-FLEET",
      carrierId: null,
      finalAmountMinor: baseEstimate,
      usedOwnedFleetFallback: true,
      approvalReason: withinCap
        ? null
        : `Estimated freight cost (${(baseEstimate / 100).toLocaleString("en-US")} ${currencyUpper}) exceeds autonomous spend cap (${(input.autoSpendCapMinor / 100).toLocaleString("en-US")} ${currencyUpper}).`,
    };
  }

  // 3. Price every candidate from real contracted rate card (or baseEstimate) & screen for fraud
  const priced = modeMatching.map((carrier) => {
    const card = findCarrierRateCard(
      carrier.id,
      rates,
      modeUpper,
      currencyUpper,
      input.originCity,
      input.destinationCity,
    );
    const cardAmount = card
      ? calculateRateChargeMinor(card, {
          weightKg: input.weightKg ?? undefined,
          distanceKm: input.distanceKm ?? undefined,
        })
      : 0;
    const amountMinor = card && cardAmount > 0 ? cardAmount : baseEstimate;
    const rateSource: "CONTRACTED" | "ESTIMATED" = card && cardAmount > 0 ? "CONTRACTED" : "ESTIMATED";

    const hasComplianceData = Boolean(
      carrier.authority_status || carrier.coi_expires_at || carrier.bank_change_locked_until,
    );
    const risk = hasComplianceData
      ? evaluateCarrierRisk(
          {
            authorityType: carrier.authority_type || "MOTOR_CARRIER",
            authorityStatus: carrier.authority_status || "UNVERIFIED",
            coiExpiresAt: carrier.coi_expires_at ?? null,
            verifiedEmailDomain: carrier.verified_email_domain ?? null,
            bankChangeLockedUntil: carrier.bank_change_locked_until ?? null,
          },
          input.nowMs,
        )
      : null;

    return {
      carrier,
      amountMinor,
      rateSource,
      rateCardId: card?.id ?? null,
      risk,
      fraudBlocked: Boolean(risk?.blocked),
      approved: carrier.approved !== false,
    };
  });

  // 4. Canonical 6-factor scoring via scoreCarrier() + costScores()
  const cScores = costScores(priced.map((p) => p.amountMinor));
  const quotes: EvaluatedCarrierQuote[] = priced.map((p, idx) => {
    const fallbackRel = normRateUnit(p.carrier.reliability_score, 0.9);
    const onTimeRate = normRateUnit(p.carrier.on_time_rate, fallbackRel);
    const damageRate =
      p.carrier.damage_rate !== null && p.carrier.damage_rate !== undefined
        ? normRateUnit(p.carrier.damage_rate, 0.02)
        : 0.02;
    const availabilityRate = normRateUnit(p.carrier.availability_rate, 0.92);
    const serviceScore = normRateUnit(p.carrier.service_score, fallbackRel);
    const shipmentsCount =
      p.carrier.shipments_count !== null && p.carrier.shipments_count !== undefined
        ? Number(p.carrier.shipments_count)
        : 50;

    const breakdown = scoreCarrier({
      costScore: cScores[idx] ?? 0.5,
      onTimeRate,
      availabilityRate,
      damageRate,
      shipmentsCount: Number.isFinite(shipmentsCount) ? shipmentsCount : 50,
      serviceScore,
    });

    // Slight preference bonus for contracted rate cards & pre-approved carriers
    const contractBonus = p.rateSource === "CONTRACTED" ? 0.03 : 0;
    const approvalFactor = p.approved ? 1.0 : 0.85;
    const totalScore = Number(
      Math.min(1, (breakdown.normalised + contractBonus) * approvalFactor).toFixed(4),
    );

    return {
      carrier: p.carrier,
      amountMinor: p.amountMinor,
      rateSource: p.rateSource,
      rateCardId: p.rateCardId,
      totalScore,
      fraudBlocked: p.fraudBlocked,
      risk: p.risk,
      approved: p.approved,
      selected: false,
    };
  });

  // Sort: clean (non-fraud-blocked) carriers first, then highest 6-factor score, then lowest cost
  quotes.sort((a, b) => {
    if (a.fraudBlocked !== b.fraudBlocked) return a.fraudBlocked ? 1 : -1;
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    return a.amountMinor - b.amountMinor;
  });

  const disqualifiedFraudCount = quotes.filter((q) => q.fraudBlocked).length;
  const cleanWinner = quotes.find((q) => !q.fraudBlocked) ?? null;

  // All matching carriers failed anti-double-brokering / COI screening -> hold in AWAITING_APPROVAL
  if (!cleanWinner) {
    const blockedTop = quotes[0];
    const flagText = blockedTop.risk?.flags.map((f) => f.detail).join(" ") ?? "Failed carrier vetting.";
    return {
      decision: "AWAITING_APPROVAL",
      winner: blockedTop,
      quotes,
      disqualifiedFraudCount,
      carrierName: blockedTop.carrier.name,
      carrierCode: blockedTop.carrier.code,
      carrierId: blockedTop.carrier.id,
      finalAmountMinor: blockedTop.amountMinor,
      usedOwnedFleetFallback: false,
      approvalReason: `Anti-double-brokering hold: all ${quotes.length} matching ${modeUpper} carrier(s) failed compliance screening (top carrier ${blockedTop.carrier.name} risk ${blockedTop.risk?.riskScore ?? 100}/100: ${flagText}).`,
    };
  }

  cleanWinner.selected = true;
  const withinAutoCap = cleanWinner.amountMinor <= input.autoSpendCapMinor && cleanWinner.approved;

  if (withinAutoCap) {
    return {
      decision: "BOOKED",
      winner: cleanWinner,
      quotes,
      disqualifiedFraudCount,
      carrierName: cleanWinner.carrier.name,
      carrierCode: cleanWinner.carrier.code,
      carrierId: cleanWinner.carrier.id,
      finalAmountMinor: cleanWinner.amountMinor,
      usedOwnedFleetFallback: false,
      approvalReason: null,
    };
  }

  const approvalReason = !cleanWinner.approved
    ? `Selected carrier ${cleanWinner.carrier.name} is not pre-approved and requires supervisor sign-off.`
    : `Estimated freight cost (${(cleanWinner.amountMinor / 100).toLocaleString("en-US")} ${currencyUpper}) exceeds autonomous spend cap (${(input.autoSpendCapMinor / 100).toLocaleString("en-US")} ${currencyUpper}).`;

  return {
    decision: "AWAITING_APPROVAL",
    winner: cleanWinner,
    quotes,
    disqualifiedFraudCount,
    carrierName: cleanWinner.carrier.name,
    carrierCode: cleanWinner.carrier.code,
    carrierId: cleanWinner.carrier.id,
    finalAmountMinor: cleanWinner.amountMinor,
    usedOwnedFleetFallback: false,
    approvalReason,
  };
}
