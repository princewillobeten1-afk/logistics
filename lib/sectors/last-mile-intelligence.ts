/**
 * Jitsu-grade Last-Mile Delivery Intelligence:
 *   1. Strict Haversine Geofence Lock for Driver ePOD (default 150m radius)
 *   2. Gemini Vision + Structural POD Photo Quality Assurance
 *   3. Pre-Dispatch Address Validation & Auto-Correction
 */

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6_371_000; // Earth radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export interface GeofenceCheckResult {
  allowed: boolean;
  distanceMeters: number | null;
  maxRadiusMeters: number;
  status:
    | "INSIDE_GEOFENCE"
    | "OUTSIDE_GEOFENCE_BLOCKED"
    | "OUTSIDE_GEOFENCE_OVERRIDDEN"
    | "COORDS_UNAVAILABLE";
  message: string;
}

export function evaluateDeliveryGeofence(params: {
  driverLat: number | null | undefined;
  driverLng: number | null | undefined;
  destLat: number | null | undefined;
  destLng: number | null | undefined;
  maxRadiusMeters?: number;
  overrideReason?: string | null;
}): GeofenceCheckResult {
  const maxRadiusMeters = Math.max(25, params.maxRadiusMeters ?? 150);
  const hasDriver =
    typeof params.driverLat === "number" &&
    Number.isFinite(params.driverLat) &&
    typeof params.driverLng === "number" &&
    Number.isFinite(params.driverLng);
  const hasDest =
    typeof params.destLat === "number" &&
    Number.isFinite(params.destLat) &&
    typeof params.destLng === "number" &&
    Number.isFinite(params.destLng);

  if (!hasDriver || !hasDest) {
    return {
      allowed: true,
      distanceMeters: null,
      maxRadiusMeters,
      status: "COORDS_UNAVAILABLE",
      message: "Destination or driver GPS coordinates unavailable; geofence check skipped.",
    };
  }

  const distanceMeters = haversineDistanceMeters(
    params.driverLat as number,
    params.driverLng as number,
    params.destLat as number,
    params.destLng as number,
  );

  if (distanceMeters <= maxRadiusMeters) {
    return {
      allowed: true,
      distanceMeters,
      maxRadiusMeters,
      status: "INSIDE_GEOFENCE",
      message: `Driver verified ${distanceMeters}m from delivery point (within ${maxRadiusMeters}m geofence).`,
    };
  }

  if (params.overrideReason && params.overrideReason.trim().length >= 5) {
    return {
      allowed: true,
      distanceMeters,
      maxRadiusMeters,
      status: "OUTSIDE_GEOFENCE_OVERRIDDEN",
      message: `Driver ${distanceMeters}m outside ${maxRadiusMeters}m geofence — override logged: "${params.overrideReason.trim()}".`,
    };
  }

  return {
    allowed: false,
    distanceMeters,
    maxRadiusMeters,
    status: "OUTSIDE_GEOFENCE_BLOCKED",
    message: `GEOFENCE LOCK: Driver is ${distanceMeters}m from the delivery address (max ${maxRadiusMeters}m). Move closer to the drop-off point or supply a geofence override reason.`,
  };
}

export interface PodPhotoQaResult {
  accepted: boolean;
  verdict: "VERIFIED_BY_VISION" | "PASSED_STRUCTURAL" | "REJECTED_LOW_QUALITY";
  confidence: number;
  reason: string;
}

function hasValidImageMagicBytes(bytes: Buffer): boolean {
  if (bytes.length < 12) return false;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng =
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isWebp =
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP";
  return isJpeg || isPng || isWebp;
}

/**
 * Verifies ePOD photo integrity structurally and (when GEMINI_API_KEY is present)
 * runs Gemini Vision QA to confirm a real delivery proof photo rather than a blank/blurry capture.
 */
export async function verifyPodPhotoQuality(params: {
  bytes: Buffer;
  contentType: string;
  enableVision?: boolean;
}): Promise<PodPhotoQaResult> {
  if (!hasValidImageMagicBytes(params.bytes)) {
    return {
      accepted: false,
      verdict: "REJECTED_LOW_QUALITY",
      confidence: 0.99,
      reason: "POD photo rejected: file is not a valid JPEG, PNG, or WebP image.",
    };
  }

  if (params.bytes.length < 2_048) {
    return {
      accepted: false,
      verdict: "REJECTED_LOW_QUALITY",
      confidence: 0.95,
      reason: `POD photo rejected: image is too small (${params.bytes.length} bytes) and likely blank or corrupted.`,
    };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (params.enableVision !== false && apiKey) {
    try {
      const model = process.env.GEMINI_HYDROGEN_MODEL?.trim() || "gemini-2.5-flash";
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(6000),
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: 'You are a Proof-of-Delivery (POD) QA inspector. Inspect this delivery photo and reply with strict JSON only: {"valid": boolean, "confidence": number, "reason": string}. Reject ONLY if the image is completely pitch black, completely blank/white, severely unreadable blur, or clearly unrelated (e.g. accidental pocket shot).',
                  },
                  {
                    inline_data: {
                      mime_type: params.contentType,
                      data: params.bytes.toString("base64"),
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.1,
            },
          }),
        },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const raw = json.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        const parsed = JSON.parse(raw) as {
          valid?: boolean;
          confidence?: number;
          reason?: string;
        };
        if (typeof parsed.valid === "boolean") {
          return {
            accepted: parsed.valid,
            verdict: parsed.valid ? "VERIFIED_BY_VISION" : "REJECTED_LOW_QUALITY",
            confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.85,
            reason:
              parsed.reason?.trim() ||
              (parsed.valid ? "Delivery photo verified by Gemini Vision." : "Delivery photo failed Vision QA."),
          };
        }
      }
    } catch {
      // Fall through cleanly to structural verification so offline drivers are never blocked
    }
  }

  return {
    accepted: true,
    verdict: "PASSED_STRUCTURAL",
    confidence: 0.78,
    reason: `Valid ${params.contentType} image (${Math.round(params.bytes.length / 1024)} KB) passed structural POD QA.`,
  };
}

export interface AddressValidationInput {
  address: string;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
}

export interface AddressValidationResult {
  valid: boolean;
  deliverabilityScore: number;
  normalized: {
    address: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  issues: string[];
  suggestions: string[];
}

const STREET_ABBREVIATIONS: Array<[RegExp, string]> = [
  [/\bSTREET\b/gi, "St"],
  [/\bAVENUE\b/gi, "Ave"],
  [/\bBOULEVARD\b/gi, "Blvd"],
  [/\bROAD\b/gi, "Rd"],
  [/\bDRIVE\b/gi, "Dr"],
  [/\bLANE\b/gi, "Ln"],
  [/\bCOURT\b/gi, "Ct"],
  [/\bAPARTMENT\b/gi, "Apt"],
  [/\bSUITE\b/gi, "Ste"],
];

/**
 * Pre-dispatch address validator & normalizer (catches missing house numbers,
 * invalid ZIP/postal formats, PO Boxes, and missing apartment/unit numbers before label print).
 */
export function validateAndNormalizeAddress(
  input: AddressValidationInput,
): AddressValidationResult {
  const issues: string[] = [];
  const suggestions: string[] = [];
  let score = 100;

  let cleanAddr = input.address.replace(/\s+/g, " ").trim();
  const cleanCity = (input.city ?? "").replace(/\s+/g, " ").trim();
  const cleanState = (input.state ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  const cleanPostal = (input.postalCode ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  const cleanCountry = (input.country ?? "US").trim().toUpperCase();

  if (cleanAddr.length < 5) {
    issues.push("Street address is too short or incomplete.");
    score -= 45;
  }

  if (/\bP\.?\s*O\.?\s*BOX\b/i.test(cleanAddr)) {
    issues.push("PO Box detected — residential/courier last-mile carriers require a physical street address.");
    suggestions.push("Request a physical street address from the recipient before dispatching.");
    score -= 35;
  } else if (!/^\d+[A-Z]?\b/i.test(cleanAddr) && !/\bPLOT\s+\d+/i.test(cleanAddr)) {
    issues.push("Missing primary street/building number.");
    suggestions.push("Confirm exact building or house number with the recipient.");
    score -= 25;
  }

  if (
    /\b(TOWER|PLAZA|COMPLEX|APARTMENTS|RESIDENCES|CONDO|MALL)\b/i.test(cleanAddr) &&
    !/\b(APT|STE|UNIT|FL|FLOOR|RM|ROOM|#)\b/i.test(cleanAddr)
  ) {
    issues.push("Multi-unit building detected without an Apt / Suite / Unit number.");
    suggestions.push("Add unit/apartment number to prevent a failed first delivery attempt.");
    score -= 15;
  }

  if (!cleanCity) {
    issues.push("City is missing.");
    score -= 20;
  }

  if (cleanCountry === "US" || cleanCountry === "USA") {
    if (!/^\d{5}(-\d{4})?$/.test(cleanPostal)) {
      issues.push(`Invalid US ZIP code "${cleanPostal || "(empty)"}" (expected 5-digit or ZIP+4).`);
      score -= 25;
    }
    if (!/^[A-Z]{2}$/.test(cleanState)) {
      issues.push(`Expected 2-letter US state code (got "${cleanState || "(empty)"}").`);
      score -= 10;
    }
  } else if (cleanCountry === "NG" || cleanCountry === "NGA") {
    if (cleanPostal && !/^\d{6}$/.test(cleanPostal)) {
      issues.push(`Nigerian postal code "${cleanPostal}" should be 6 digits.`);
      score -= 10;
    }
  }

  for (const [pattern, replacement] of STREET_ABBREVIATIONS) {
    cleanAddr = cleanAddr.replace(pattern, replacement);
  }

  const finalScore = Math.max(0, Math.min(100, score));
  return {
    valid: finalScore >= 70 && !issues.some((i) => i.includes("PO Box") || i.includes("too short")),
    deliverabilityScore: finalScore,
    normalized: {
      address: cleanAddr,
      city: cleanCity,
      state: cleanState,
      postalCode: cleanPostal,
      country: cleanCountry,
    },
    issues,
    suggestions,
  };
}
