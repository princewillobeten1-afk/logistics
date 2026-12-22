export type TransportMode = "ROAD" | "AIR" | "SEA" | "RAIL";

export type GeoRegion =
  | "AFRICA"
  | "NORTH_AMERICA"
  | "EUROPE"
  | "ASIA"
  | "MIDDLE_EAST"
  | "OCEANIA"
  | "SOUTH_AMERICA";

export interface HubGeoInfo {
  lat: number;
  lon: number;
  country: string;
  region: GeoRegion;
}

/**
 * Built-in global logistics hub directory for accurate Haversine distance,
 * cross-border customs detection, and intercontinental mode feasibility.
 * Workspace-specific `locations` coordinates take precedence when provided.
 */
export const HUB_GEO_DIRECTORY: Record<string, HubGeoInfo> = {
  // Africa
  lagos: { lat: 6.5244, lon: 3.3792, country: "NG", region: "AFRICA" },
  apapa: { lat: 6.4488, lon: 3.359, country: "NG", region: "AFRICA" },
  "apapa port": { lat: 6.4488, lon: 3.359, country: "NG", region: "AFRICA" },
  ikeja: { lat: 6.6018, lon: 3.3515, country: "NG", region: "AFRICA" },
  abuja: { lat: 9.0765, lon: 7.3986, country: "NG", region: "AFRICA" },
  kano: { lat: 12.0022, lon: 8.592, country: "NG", region: "AFRICA" },
  "port harcourt": { lat: 4.8156, lon: 7.0498, country: "NG", region: "AFRICA" },
  ibadan: { lat: 7.3775, lon: 3.947, country: "NG", region: "AFRICA" },
  calabar: { lat: 4.9757, lon: 8.3417, country: "NG", region: "AFRICA" },
  onitsha: { lat: 6.1498, lon: 6.7857, country: "NG", region: "AFRICA" },
  kaduna: { lat: 10.5105, lon: 7.4165, country: "NG", region: "AFRICA" },
  benin: { lat: 6.335, lon: 5.6037, country: "NG", region: "AFRICA" },
  "benin city": { lat: 6.335, lon: 5.6037, country: "NG", region: "AFRICA" },
  accra: { lat: 5.6037, lon: -0.187, country: "GH", region: "AFRICA" },
  tema: { lat: 5.6698, lon: -0.0166, country: "GH", region: "AFRICA" },
  "tema port": { lat: 5.6698, lon: -0.0166, country: "GH", region: "AFRICA" },
  abidjan: { lat: 5.36, lon: -4.0083, country: "CI", region: "AFRICA" },
  cotonou: { lat: 6.3703, lon: 2.3912, country: "BJ", region: "AFRICA" },
  nairobi: { lat: -1.2921, lon: 36.8219, country: "KE", region: "AFRICA" },
  mombasa: { lat: -4.0435, lon: 39.6682, country: "KE", region: "AFRICA" },
  johannesburg: { lat: -26.2041, lon: 28.0473, country: "ZA", region: "AFRICA" },
  durban: { lat: -29.8587, lon: 31.0218, country: "ZA", region: "AFRICA" },
  "cape town": { lat: -33.9249, lon: 18.4241, country: "ZA", region: "AFRICA" },
  cairo: { lat: 30.0444, lon: 31.2357, country: "EG", region: "AFRICA" },
  // North America
  "new york": { lat: 40.7128, lon: -74.006, country: "US", region: "NORTH_AMERICA" },
  newark: { lat: 40.7357, lon: -74.1724, country: "US", region: "NORTH_AMERICA" },
  chicago: { lat: 41.8781, lon: -87.6298, country: "US", region: "NORTH_AMERICA" },
  dallas: { lat: 32.7767, lon: -96.797, country: "US", region: "NORTH_AMERICA" },
  houston: { lat: 29.7604, lon: -95.3698, country: "US", region: "NORTH_AMERICA" },
  atlanta: { lat: 33.749, lon: -84.388, country: "US", region: "NORTH_AMERICA" },
  "los angeles": { lat: 34.0522, lon: -118.2437, country: "US", region: "NORTH_AMERICA" },
  "long beach": { lat: 33.7701, lon: -118.1937, country: "US", region: "NORTH_AMERICA" },
  savannah: { lat: 32.0809, lon: -81.0912, country: "US", region: "NORTH_AMERICA" },
  miami: { lat: 25.7617, lon: -80.1918, country: "US", region: "NORTH_AMERICA" },
  seattle: { lat: 47.6062, lon: -122.3321, country: "US", region: "NORTH_AMERICA" },
  memphis: { lat: 35.1495, lon: -90.049, country: "US", region: "NORTH_AMERICA" },
  denver: { lat: 39.7392, lon: -104.9903, country: "US", region: "NORTH_AMERICA" },
  phoenix: { lat: 33.4484, lon: -112.074, country: "US", region: "NORTH_AMERICA" },
  "san francisco": { lat: 37.7749, lon: -122.4194, country: "US", region: "NORTH_AMERICA" },
  toronto: { lat: 43.6532, lon: -79.3832, country: "CA", region: "NORTH_AMERICA" },
  vancouver: { lat: 49.2827, lon: -123.1207, country: "CA", region: "NORTH_AMERICA" },
  "mexico city": { lat: 19.4326, lon: -99.1332, country: "MX", region: "NORTH_AMERICA" },
  // Europe
  london: { lat: 51.5074, lon: -0.1278, country: "GB", region: "EUROPE" },
  manchester: { lat: 53.4808, lon: -2.2426, country: "GB", region: "EUROPE" },
  rotterdam: { lat: 51.9244, lon: 4.4777, country: "NL", region: "EUROPE" },
  amsterdam: { lat: 52.3676, lon: 4.9041, country: "NL", region: "EUROPE" },
  hamburg: { lat: 53.5511, lon: 9.9937, country: "DE", region: "EUROPE" },
  frankfurt: { lat: 50.1109, lon: 8.6821, country: "DE", region: "EUROPE" },
  munich: { lat: 48.1351, lon: 11.582, country: "DE", region: "EUROPE" },
  antwerp: { lat: 51.2194, lon: 4.4025, country: "BE", region: "EUROPE" },
  paris: { lat: 48.8566, lon: 2.3522, country: "FR", region: "EUROPE" },
  madrid: { lat: 40.4168, lon: -3.7038, country: "ES", region: "EUROPE" },
  milan: { lat: 45.4642, lon: 9.19, country: "IT", region: "EUROPE" },
  // Middle East, Asia & Oceania
  dubai: { lat: 25.2048, lon: 55.2708, country: "AE", region: "MIDDLE_EAST" },
  jeddah: { lat: 21.4858, lon: 39.1925, country: "SA", region: "MIDDLE_EAST" },
  singapore: { lat: 1.3521, lon: 103.8198, country: "SG", region: "ASIA" },
  shanghai: { lat: 31.2304, lon: 121.4737, country: "CN", region: "ASIA" },
  shenzhen: { lat: 22.5431, lon: 114.0579, country: "CN", region: "ASIA" },
  "hong kong": { lat: 22.3193, lon: 114.1694, country: "HK", region: "ASIA" },
  tokyo: { lat: 35.6762, lon: 139.6503, country: "JP", region: "ASIA" },
  mumbai: { lat: 19.076, lon: 72.8777, country: "IN", region: "ASIA" },
  sydney: { lat: -33.8688, lon: 151.2093, country: "AU", region: "OCEANIA" },
  melbourne: { lat: -37.8136, lon: 144.9631, country: "AU", region: "OCEANIA" },
  // South America
  "sao paulo": { lat: -23.5505, lon: -46.6333, country: "BR", region: "SOUTH_AMERICA" },
  "buenos aires": { lat: -34.6037, lon: -58.3816, country: "AR", region: "SOUTH_AMERICA" },
};

export const KNOWN_HUB_KM: Record<string, number> = {
  "lagos->abuja": 755,
  "abuja->lagos": 755,
  "lagos->kano": 1030,
  "kano->lagos": 1030,
  "lagos->port harcourt": 620,
  "port harcourt->lagos": 620,
  "lagos->ibadan": 130,
  "ibadan->lagos": 130,
  "lagos->accra": 470,
  "accra->lagos": 470,
  "lagos->abidjan": 985,
  "abidjan->lagos": 985,
  "lagos->tema": 445,
  "tema->lagos": 445,
  "lagos->cotonou": 120,
  "cotonou->lagos": 120,
  "kano->abuja": 420,
  "abuja->kano": 420,
  "abuja->port harcourt": 610,
  "port harcourt->abuja": 610,
  "port harcourt->kano": 1025,
  "kano->port harcourt": 1025,
  "apapa port->tema port": 480,
  "tema port->apapa port": 480,
  "lagos->london": 5000,
  "london->lagos": 5000,
  "lagos->rotterdam": 7100,
  "rotterdam->lagos": 7100,
  "hamburg->rotterdam": 460,
  "rotterdam->hamburg": 460,
  "dallas->los angeles": 2310,
  "los angeles->dallas": 2310,
};

const MODE_PROFILE: Record<
  TransportMode,
  {
    speedKmh: number;
    minHours: number;
    costMultiplier: number;
    co2eGramsPerTonneKm: number;
    circuityFactor: number;
    customsBufferHours: number;
  }
> = {
  ROAD: { speedKmh: 55, minHours: 8, costMultiplier: 1.0, co2eGramsPerTonneKm: 62, circuityFactor: 1.25, customsBufferHours: 12 },
  AIR: { speedKmh: 550, minHours: 4, costMultiplier: 3.2, co2eGramsPerTonneKm: 500, circuityFactor: 1.05, customsBufferHours: 8 },
  RAIL: { speedKmh: 45, minHours: 10, costMultiplier: 0.78, co2eGramsPerTonneKm: 22, circuityFactor: 1.2, customsBufferHours: 12 },
  SEA: { speedKmh: 30, minHours: 24, costMultiplier: 0.55, co2eGramsPerTonneKm: 16, circuityFactor: 1.18, customsBufferHours: 24 },
};

const CURRENCY_RATE_TABLE: Record<
  string,
  { perKm: number; perKg: number; airPerKg: number; minMajor: number }
> = {
  NGN: { perKm: 850, perKg: 120, airPerKg: 5500, minMajor: 0 },
  USD: { perKm: 1.45, perKg: 0.08, airPerKg: 4.2, minMajor: 75 },
  EUR: { perKm: 1.35, perKg: 0.075, airPerKg: 3.9, minMajor: 70 },
  GBP: { perKm: 1.15, perKg: 0.065, airPerKg: 3.4, minMajor: 60 },
  CAD: { perKm: 2.0, perKg: 0.11, airPerKg: 5.8, minMajor: 95 },
  AUD: { perKm: 2.2, perKg: 0.12, airPerKg: 6.3, minMajor: 105 },
  ZAR: { perKm: 26, perKg: 1.4, airPerKg: 75, minMajor: 850 },
  KES: { perKm: 190, perKg: 10, airPerKg: 540, minMajor: 6500 },
  GHS: { perKm: 22, perKg: 1.2, airPerKg: 62, minMajor: 750 },
  AED: { perKm: 5.3, perKg: 0.3, airPerKg: 15.5, minMajor: 250 },
};

const ASSET_LIGHT_SECTORS = new Set([
  "FREIGHT_BROKERAGE_3PL",
  "GLOBAL_FORWARDER_MARITIME",
]);

const ASSET_BASED_SECTORS = new Set([
  "FTL_SPECIALIZED_FLEET",
  "LTL_CARRIER",
  "REGIONAL_LAST_MILE",
  "COLD_CHAIN_WMS",
  "INTERMODAL_DRAYAGE",
  "INTEGRATED_PARCEL_DEDICATED",
]);

function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLon * sinLon;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lookupHubGeo(city?: string | null): HubGeoInfo | null {
  if (!city) return null;
  const cleaned = city.trim().toLowerCase();
  if (!cleaned) return null;
  if (HUB_GEO_DIRECTORY[cleaned]) return HUB_GEO_DIRECTORY[cleaned];
  // Strip state/country suffix like "Chicago, IL" or "Lagos, Nigeria"
  const primary = cleaned.split(",")[0]?.trim() ?? "";
  if (primary && HUB_GEO_DIRECTORY[primary]) return HUB_GEO_DIRECTORY[primary];
  return null;
}

/**
 * Returns true when two regions are separated by an ocean or require non-road
 * international air/sea transit (e.g., North America <-> Europe, Africa <-> Europe).
 */
export function isIntercontinentalCorridor(
  originRegion?: GeoRegion | null,
  destinationRegion?: GeoRegion | null,
): boolean {
  if (!originRegion || !destinationRegion) return false;
  if (originRegion === destinationRegion) return false;
  // Connected landmass pairs where road/rail is physically possible
  const landConnected = new Set([
    "EUROPE->ASIA",
    "ASIA->EUROPE",
    "EUROPE->MIDDLE_EAST",
    "MIDDLE_EAST->EUROPE",
    "ASIA->MIDDLE_EAST",
    "MIDDLE_EAST->ASIA",
    "AFRICA->MIDDLE_EAST",
    "MIDDLE_EAST->AFRICA",
  ]);
  return !landConnected.has(`${originRegion}->${destinationRegion}`);
}

export function normalizeTransportMode(raw?: string | null): TransportMode {
  const upper = raw?.trim().toUpperCase();
  if (upper === "AIR" || upper === "SEA" || upper === "RAIL" || upper === "ROAD") {
    return upper;
  }
  return "ROAD";
}

export function estimateLaneKm(
  origin?: string | null,
  destination?: string | null,
  options?: {
    mode?: TransportMode;
    originCoords?: { lat: number; lon: number } | null;
    destinationCoords?: { lat: number; lon: number } | null;
  },
): number {
  const cleanOrigin = origin?.trim().toLowerCase() ?? "";
  const cleanDest = destination?.trim().toLowerCase() ?? "";
  if (!cleanOrigin || !cleanDest) return 450;
  if (cleanOrigin === cleanDest) return 25;

  const mode = options?.mode ?? "ROAD";
  const circuity = MODE_PROFILE[mode].circuityFactor;

  // 1. Explicit workspace location coordinates take highest priority
  if (options?.originCoords && options?.destinationCoords) {
    const rawKm = haversineKm(options.originCoords, options.destinationCoords);
    return Math.max(15, Math.round(rawKm * circuity));
  }

  // 2. Exact calibrated corridor table
  const key = `${cleanOrigin}->${cleanDest}`;
  if (KNOWN_HUB_KM[key]) return KNOWN_HUB_KM[key];
  const primaryOrigin = cleanOrigin.split(",")[0]?.trim() ?? cleanOrigin;
  const primaryDest = cleanDest.split(",")[0]?.trim() ?? cleanDest;
  const primaryKey = `${primaryOrigin}->${primaryDest}`;
  if (KNOWN_HUB_KM[primaryKey]) return KNOWN_HUB_KM[primaryKey];

  // 3. Global logistics hub Haversine fallback
  const geoA = lookupHubGeo(cleanOrigin);
  const geoB = lookupHubGeo(cleanDest);
  if (geoA && geoB) {
    const rawKm = haversineKm(geoA, geoB);
    return Math.max(15, Math.round(rawKm * circuity));
  }

  return 520;
}

export interface PlanningBusinessContext {
  companyName?: string | null;
  primarySector?: string | null;
  secondarySectors?: string[];
  allowedModes?: TransportMode[];
  defaultCurrency?: string | null;
  defaultSlaHours?: number | null;
  originCoords?: { lat: number; lon: number; country?: string | null } | null;
  destinationCoords?: { lat: number; lon: number; country?: string | null } | null;
  isCrossBorder?: boolean;
  reeferRequired?: boolean;
  hazmatRequired?: boolean;
}

export interface ShipmentPlanInput {
  originCity?: string | null;
  destinationCity?: string | null;
  weightKg?: number | null;
  volumeCbm?: number | null;
  preferredMode?: string | null;
  deadlineIso?: string | null;
  currency?: string | null;
  nowMs?: number;
  businessContext?: PlanningBusinessContext | null;
}

export interface ShipmentPlanEstimate {
  mode: TransportMode;
  distanceKm: number;
  weightKg: number;
  chargeableWeightKg: number;
  transitHours: number;
  estimatedCostMinor: number;
  currency: string;
  co2eKg: number;
  deadlineIso: string;
  projectedDeliveryIso: string;
  meetsDeadline: boolean;
  loadType: string;
  executionModel: "OWNED_FLEET" | "BROKERED_CARRIER" | "HYBRID";
  customsRequired: boolean;
  isIntercontinental: boolean;
  scopeViolation: boolean;
  scopeViolationReason: string | null;
  modeAdjustmentReason: string | null;
}

function resolveLoadType(
  mode: TransportMode,
  weightKg: number,
  primarySector?: string | null,
  reeferRequired?: boolean,
): string {
  const sector = primarySector?.trim().toUpperCase() ?? "";
  if (sector === "REGIONAL_LAST_MILE" || (sector === "INTEGRATED_PARCEL_DEDICATED" && weightKg <= 70)) {
    return "PARCEL";
  }
  if (reeferRequired || sector === "COLD_CHAIN_WMS") {
    return weightKg >= 5000 ? "REEFER_FTL" : "REEFER_LTL";
  }
  if (mode === "SEA") return weightKg >= 10000 ? "FCL" : "LCL";
  if (mode === "AIR") return "AIR_CARGO";
  if (mode === "RAIL") return "INTERMODAL";
  return weightKg >= 5000 ? "FTL" : "LTL";
}

function resolveExecutionModel(primarySector?: string | null): "OWNED_FLEET" | "BROKERED_CARRIER" | "HYBRID" {
  const sector = primarySector?.trim().toUpperCase() ?? "";
  if (ASSET_LIGHT_SECTORS.has(sector)) return "BROKERED_CARRIER";
  if (ASSET_BASED_SECTORS.has(sector)) return "OWNED_FLEET";
  return "HYBRID";
}

function computeModeCostMinor(
  mode: TransportMode,
  distanceKm: number,
  actualWeightKg: number,
  chargeableWeightKg: number,
  currency: string,
): number {
  const profile = MODE_PROFILE[mode];
  // Preserve exact NGN pricing formula for backward compatibility
  if (currency === "NGN") {
    const baseMajorCost = distanceKm * 850 + actualWeightKg * 120;
    return Math.round(baseMajorCost * profile.costMultiplier * 100);
  }
  const rates = CURRENCY_RATE_TABLE[currency] ?? CURRENCY_RATE_TABLE.USD;
  let major = 0;
  if (mode === "AIR") {
    major = Math.max(
      rates.minMajor * 2,
      chargeableWeightKg * rates.airPerKg + distanceKm * rates.perKm * 0.18,
    );
  } else if (mode === "SEA") {
    major = Math.max(
      rates.minMajor * 3,
      distanceKm * rates.perKm * 0.25 + Math.min(chargeableWeightKg, 25000) * rates.perKg * 1.2,
    );
  } else if (mode === "RAIL") {
    major = Math.max(
      rates.minMajor,
      (distanceKm * rates.perKm + Math.min(chargeableWeightKg, 18000) * rates.perKg) * 0.78,
    );
  } else {
    // ROAD
    major = Math.max(
      rates.minMajor,
      distanceKm * rates.perKm + Math.min(chargeableWeightKg, 12000) * rates.perKg,
    );
  }
  return Math.round(major * 100);
}

export function calculateShipmentPlan(input: ShipmentPlanInput): ShipmentPlanEstimate {
  const nowMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const biz = input.businessContext ?? null;
  const allowedModes: TransportMode[] =
    biz?.allowedModes && biz.allowedModes.length > 0
      ? Array.from(new Set(biz.allowedModes.map((m) => normalizeTransportMode(m))))
      : [];

  const originGeo = lookupHubGeo(input.originCity);
  const destGeo = lookupHubGeo(input.destinationCity);
  const originCountry = (biz?.originCoords?.country ?? originGeo?.country ?? "").trim().toUpperCase();
  const destCountry = (biz?.destinationCoords?.country ?? destGeo?.country ?? "").trim().toUpperCase();
  const customsRequired =
    Boolean(biz?.isCrossBorder) ||
    Boolean(originCountry && destCountry && originCountry !== destCountry);
  const intercontinental = isIntercontinentalCorridor(originGeo?.region, destGeo?.region);

  const requestedModeExplicit = Boolean(input.preferredMode && input.preferredMode.trim());
  let mode: TransportMode = requestedModeExplicit
    ? normalizeTransportMode(input.preferredMode)
    : allowedModes[0] ?? "ROAD";

  let scopeViolation = false;
  let scopeViolationReason: string | null = null;
  let modeAdjustmentReason: string | null = null;
  const bizLabel = biz?.companyName?.trim() || "this workspace";

  // Enforce business-profile allowed modes and physical intercontinental feasibility
  if (intercontinental) {
    const intlModes: TransportMode[] = allowedModes.length > 0
      ? allowedModes.filter((m) => m === "AIR" || m === "SEA")
      : ["SEA", "AIR"];
    if (mode === "ROAD" || mode === "RAIL") {
      if (allowedModes.length > 0 && intlModes.length === 0) {
        scopeViolation = true;
        scopeViolationReason = `Corridor ${input.originCity ?? "origin"} -> ${input.destinationCity ?? "destination"} is intercontinental and requires AIR or SEA transport, which is outside ${bizLabel}'s configured modes (${allowedModes.join(", ")}).`;
      } else if (biz) {
        const chosenIntl = intlModes.includes("SEA") ? "SEA" : "AIR";
        modeAdjustmentReason = `Switched ${mode} -> ${chosenIntl} because ${input.originCity ?? "origin"} -> ${input.destinationCity ?? "destination"} is an intercontinental corridor.`;
        mode = chosenIntl;
      }
    } else if (allowedModes.length > 0 && !allowedModes.includes(mode)) {
      if (intlModes.length > 0) {
        modeAdjustmentReason = `Aligned ${mode} -> ${intlModes[0]} to match ${bizLabel}'s configured international modes (${intlModes.join(", ")}).`;
        mode = intlModes[0];
      } else {
        scopeViolation = true;
        scopeViolationReason = `Requested mode ${mode} is outside ${bizLabel}'s configured modes (${allowedModes.join(", ")}).`;
      }
    }
  } else if (allowedModes.length > 0 && !allowedModes.includes(mode)) {
    const fallbackAllowed = allowedModes.includes("ROAD") ? "ROAD" : allowedModes[0];
    if (requestedModeExplicit && (mode === "AIR" || mode === "SEA")) {
      modeAdjustmentReason = `Aligned requested ${mode} -> ${fallbackAllowed} because ${bizLabel} operates ${allowedModes.join(", ")}.`;
      mode = fallbackAllowed;
    } else {
      modeAdjustmentReason = `Aligned ${mode} -> ${fallbackAllowed} to match ${bizLabel}'s configured modes (${allowedModes.join(", ")}).`;
      mode = fallbackAllowed;
    }
  }

  const weightKg =
    typeof input.weightKg === "number" && Number.isFinite(input.weightKg) && input.weightKg > 0
      ? input.weightKg
      : 250;

  const parsedDeadline = input.deadlineIso ? new Date(input.deadlineIso) : null;
  const defaultSlaHours =
    typeof biz?.defaultSlaHours === "number" && Number.isFinite(biz.defaultSlaHours) && biz.defaultSlaHours > 0
      ? biz.defaultSlaHours
      : 72;
  const deadlineMs =
    parsedDeadline && !Number.isNaN(parsedDeadline.getTime())
      ? parsedDeadline.getTime()
      : nowMs + defaultSlaHours * 3_600_000;

  const computeTransitForMode = (m: TransportMode) => {
    const p = MODE_PROFILE[m];
    const dist = estimateLaneKm(input.originCity, input.destinationCity, {
      mode: m,
      originCoords: biz?.originCoords ?? null,
      destinationCoords: biz?.destinationCoords ?? null,
    });
    const baseHours = Math.max(p.minHours, Math.round(dist / p.speedKmh));
    const customsExtra = biz && customsRequired ? p.customsBufferHours : 0;
    return { dist, hours: baseHours + customsExtra };
  };

  let { dist: distanceKm, hours: transitHours } = computeTransitForMode(mode);
  let projectedDeliveryMs = nowMs + transitHours * 3_600_000;
  let meetsDeadline = projectedDeliveryMs <= deadlineMs;

  // If deadline cannot be met and the business allows a faster mode (e.g., AIR), upgrade within allowedModes
  if (!meetsDeadline && !scopeViolation && allowedModes.length > 1) {
    const fasterOrder: TransportMode[] = intercontinental
      ? ["AIR", "SEA"]
      : ["AIR", "ROAD", "RAIL", "SEA"];
    for (const candidate of fasterOrder) {
      if (candidate === mode || !allowedModes.includes(candidate)) continue;
      if (intercontinental && (candidate === "ROAD" || candidate === "RAIL")) continue;
      const attempt = computeTransitForMode(candidate);
      if (nowMs + attempt.hours * 3_600_000 <= deadlineMs) {
        modeAdjustmentReason = `Upgraded ${mode} -> ${candidate} within ${bizLabel}'s allowed modes to meet SLA deadline (${attempt.hours}h vs ${transitHours}h).`;
        mode = candidate;
        distanceKm = attempt.dist;
        transitHours = attempt.hours;
        projectedDeliveryMs = nowMs + transitHours * 3_600_000;
        meetsDeadline = true;
        break;
      }
    }
  }

  const profile = MODE_PROFILE[mode];
  // Volumetric chargeable weight when volumeCbm is supplied (AIR 1:6000 = 166.67 kg/cbm; ROAD/SEA 333 kg/cbm)
  const volumetricKg =
    typeof input.volumeCbm === "number" && Number.isFinite(input.volumeCbm) && input.volumeCbm > 0
      ? Math.round(input.volumeCbm * (mode === "AIR" ? 166.67 : 333) * 100) / 100
      : 0;
  const chargeableWeightKg = Math.max(weightKg, volumetricKg);

  const currency =
    input.currency?.trim().toUpperCase() ||
    biz?.defaultCurrency?.trim().toUpperCase() ||
    "NGN";

  const estimatedCostMinor = computeModeCostMinor(
    mode,
    distanceKm,
    weightKg,
    chargeableWeightKg,
    currency,
  );

  // Convert grams CO2e / tonne-km into kg CO2e for the shipment
  const co2eKg =
    Math.round(distanceKm * (weightKg / 1000) * (profile.co2eGramsPerTonneKm / 1000) * 100) / 100;

  return {
    mode,
    distanceKm,
    weightKg,
    chargeableWeightKg,
    transitHours,
    estimatedCostMinor,
    currency,
    co2eKg,
    deadlineIso: new Date(deadlineMs).toISOString(),
    projectedDeliveryIso: new Date(projectedDeliveryMs).toISOString(),
    meetsDeadline,
    loadType: resolveLoadType(mode, weightKg, biz?.primarySector, biz?.reeferRequired),
    executionModel: resolveExecutionModel(biz?.primarySector),
    customsRequired,
    isIntercontinental: intercontinental,
    scopeViolation,
    scopeViolationReason,
    modeAdjustmentReason,
  };
}

export interface ConveyanceCandidate {
  registration: string | null;
  active: boolean;
  assigned_to: string | null;
  capacity_kg: number | string | null;
  reefer: boolean;
  hazmat_certified: boolean;
  mode?: string | null;
}

export interface ShipmentRequirement {
  weightKg?: number | null;
  hazmat?: boolean;
  reefer?: boolean;
  preferredMode?: string | null;
}

function parseCapacityKg(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Selects the best-fit idle, active, compliant conveyance for a shipment.
 * Enforces hazmat, reefer, and weight capacity constraints and chooses the
 * tightest-capacity match so oversized vehicles stay free for heavier loads.
 */
export function matchBestConveyance(
  req: ShipmentRequirement,
  conveyances: ConveyanceCandidate[],
  excludedRegistrations?: ReadonlySet<string>,
): ConveyanceCandidate | null {
  const requiredWeight =
    typeof req.weightKg === "number" && Number.isFinite(req.weightKg) && req.weightKg > 0
      ? req.weightKg
      : 0;
  const preferredMode = req.preferredMode ? normalizeTransportMode(req.preferredMode) : null;

  const eligible = conveyances.filter((v) => {
    if (!v.active || v.assigned_to || !v.registration?.trim()) return false;
    const regKey = v.registration.trim().toUpperCase();
    if (excludedRegistrations?.has(regKey)) return false;
    if (req.hazmat && !v.hazmat_certified) return false;
    if (req.reefer && !v.reefer) return false;
    const cap = parseCapacityKg(v.capacity_kg);
    if (requiredWeight > 0 && cap !== null && cap < requiredWeight) {
      return false;
    }
    return true;
  });

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    if (preferredMode) {
      const aModeMatch = a.mode?.trim().toUpperCase() === preferredMode ? 0 : 1;
      const bModeMatch = b.mode?.trim().toUpperCase() === preferredMode ? 0 : 1;
      if (aModeMatch !== bModeMatch) return aModeMatch - bModeMatch;
    }
    const aCap = parseCapacityKg(a.capacity_kg) ?? Number.MAX_SAFE_INTEGER;
    const bCap = parseCapacityKg(b.capacity_kg) ?? Number.MAX_SAFE_INTEGER;
    if (aCap !== bCap) return aCap - bCap;
    return (a.registration ?? "").localeCompare(b.registration ?? "");
  });

  return eligible[0];
}

export type StockHealth = "CRITICAL" | "REORDER" | "HEALTHY";

export interface InventoryEconomicsInput {
  onHand: number;
  reserved: number;
  safetyStock: number;
  reorderPoint: number;
  reorderQuantity: number;
  unitCostMinor: number;
  annualHoldingRate: number;
}

export interface InventoryEconomics {
  available: number;
  stockHealth: StockHealth;
  inventoryValueMinor: number;
  annualHoldingCostMinor: number;
  dailyHoldingCostMinor: number;
  suggestedReorderQty: number;
}

/** Compute stock health, valuation, carrying cost, and replenishment size. */
export function computeInventoryEconomics(input: InventoryEconomicsInput): InventoryEconomics {
  const onHand = Math.max(0, Math.round(input.onHand));
  const reserved = Math.max(0, Math.round(input.reserved));
  const available = Math.max(0, onHand - reserved);
  const safety = Math.max(0, Math.round(input.safetyStock));
  const rop = Math.max(0, Math.round(input.reorderPoint));
  const reorderQty = Math.max(1, Math.round(input.reorderQuantity || 100));
  const unitCost = Math.max(0, Math.round(input.unitCostMinor));
  const rate = Number.isFinite(input.annualHoldingRate) && input.annualHoldingRate >= 0
    ? input.annualHoldingRate
    : 0.2;

  const inventoryValueMinor = onHand * unitCost;
  const annualHoldingCostMinor = Math.round(inventoryValueMinor * rate);
  const dailyHoldingCostMinor = annualHoldingCostMinor > 0 ? Math.round(annualHoldingCostMinor / 365) : 0;

  let stockHealth: StockHealth = "HEALTHY";
  if (available <= safety) {
    stockHealth = "CRITICAL";
  } else if (available <= rop) {
    stockHealth = "REORDER";
  }

  const target = rop + safety + reorderQty;
  const suggestedReorderQty = stockHealth === "HEALTHY" ? 0 : Math.max(reorderQty, target - available);

  return {
    available,
    stockHealth,
    inventoryValueMinor,
    annualHoldingCostMinor,
    dailyHoldingCostMinor,
    suggestedReorderQty,
  };
}

export interface ConsolidationCandidateItem {
  shipmentId: string;
  reference: string;
  originCity: string;
  destinationCity: string;
  mode: string;
  loadType: string;
  weightKg: number;
  volumeCbm?: number;
  estimatedCostMinor?: number;
  currency?: string;
}

export interface ConsolidationPoolResult {
  originCity: string;
  destinationCity: string;
  mode: TransportMode;
  loadType: "CONSOLIDATED_LTL" | "CONSOLIDATED_LCL";
  items: ConsolidationCandidateItem[];
  totalWeightKg: number;
  totalVolumeCbm: number;
  utilizationPct: number;
  estimatedSavingsMinor: number;
  currency: string;
}

const CONSOLIDATABLE_TYPES = new Set(["LTL", "LCL", "CONSOLIDATED"]);

/** Pool >= 2 small LTL/LCL shipments on the same lane/mode within vehicle capacity. */
export function poolConsolidatableShipments(
  candidates: ConsolidationCandidateItem[],
  options?: { maxWeightKg?: number; maxVolumeCbm?: number },
): ConsolidationPoolResult[] {
  const maxWeightKg = options?.maxWeightKg && options.maxWeightKg > 0 ? options.maxWeightKg : 15_000;
  const maxVolumeCbm = options?.maxVolumeCbm && options.maxVolumeCbm > 0 ? options.maxVolumeCbm : 45;

  const byLane = new Map<string, ConsolidationCandidateItem[]>();
  for (const cand of candidates) {
    const loadType = cand.loadType.trim().toUpperCase();
    if (!CONSOLIDATABLE_TYPES.has(loadType)) continue;
    const origin = cand.originCity.trim();
    const dest = cand.destinationCity.trim();
    if (!origin || !dest || origin === "—" || dest === "—") continue;
    const mode = normalizeTransportMode(cand.mode);
    const key = `${origin.toLowerCase()}->${dest.toLowerCase()}::${mode}`;
    const list = byLane.get(key) ?? [];
    list.push(cand);
    byLane.set(key, list);
  }

  const pools: ConsolidationPoolResult[] = [];
  for (const items of byLane.values()) {
    if (items.length < 2) continue;
    const sorted = [...items].sort((a, b) => b.weightKg - a.weightKg || a.reference.localeCompare(b.reference));
    let bucket: ConsolidationCandidateItem[] = [];
    let wSum = 0;
    let vSum = 0;

    const flush = () => {
      if (bucket.length < 2) return;
      const mode = normalizeTransportMode(bucket[0].mode);
      const util = Math.round(
        Math.min(100, Math.max((wSum / maxWeightKg) * 100, (vSum / maxVolumeCbm) * 100)) * 100,
      ) / 100;
      const separateCost = bucket.reduce((acc, item) => acc + Math.max(0, item.estimatedCostMinor ?? 0), 0);
      const estimatedSavingsMinor =
        separateCost > 0 ? Math.round(separateCost * 0.28) : (bucket.length - 1) * 4_500_000;
      pools.push({
        originCity: bucket[0].originCity.trim(),
        destinationCity: bucket[0].destinationCity.trim(),
        mode,
        loadType: mode === "SEA" ? "CONSOLIDATED_LCL" : "CONSOLIDATED_LTL",
        items: [...bucket],
        totalWeightKg: Math.round(wSum * 1000) / 1000,
        totalVolumeCbm: Math.round(vSum * 10000) / 10000,
        utilizationPct: util,
        estimatedSavingsMinor,
        currency: bucket[0].currency?.trim().toUpperCase() || "NGN",
      });
    };

    for (const item of sorted) {
      const w = Math.max(0, Number.isFinite(item.weightKg) ? item.weightKg : 0);
      const v =
        typeof item.volumeCbm === "number" && Number.isFinite(item.volumeCbm) && item.volumeCbm > 0
          ? item.volumeCbm
          : Math.max(0.05, w / 333);
      if (bucket.length > 0 && (wSum + w > maxWeightKg || vSum + v > maxVolumeCbm)) {
        flush();
        bucket = [item];
        wSum = w;
        vSum = v;
      } else {
        bucket.push(item);
        wSum += w;
        vSum += v;
      }
    }
    flush();
  }

  return pools;
}
