import { calculateShipmentPlan, type PlanningBusinessContext } from "@/lib/planning";

/**
 * Strips any accidental leakage of internal warehouse Pickup OTPs, driver magic links,
 * carrier buy rates / margins, internal backend agent names, or raw stack/API errors
 * from customer-facing chat replies.
 */
export function sanitizeSupportOutboundReply(
  rawText: string,
  companyName?: string | null,
): string {
  const brand = companyName?.trim() || "our team";
  return rawText
    // Redact internal driver magic links (/driver/<token>)
    .replace(/https?:\/\/[^\s]*\/driver\/[a-zA-Z0-9_-]+/gi, "[internal link redacted]")
    .replace(/\/driver\/[a-zA-Z0-9_-]{8,}/gi, "[internal link redacted]")
    // Redact internal Pickup OTP codes
    .replace(/\b(pickup\s*otp|otp\s*code)\s*[:#-]?\s*[A-Z0-9]{4,10}\b/gi, "[internal verification code]")
    // Redact carrier buy-rate / gross margin internal pricing terms
    .replace(/\b(buy[_\s-]?rate|carrier[_\s-]?buy[_\s-]?cost|gross[_\s-]?margin)\s*[:=]?\s*[\$€£₦]?\s*[\d,]+(\.\d+)?%?/gi, "")
    // Replace internal multi-agent / platform jargon with tenant-branded language
    .replace(/\b(AI\s+)?Orchestrator\s+Agent\b/gi, brand)
    .replace(/\b(Order Management|Route Optimization|Carrier Management|Warehouse Coordination|Fleet Management)\s+Agent\b/gi, "our operations team")
    .replace(/\b(LangGraph|PostgreSQL|Supabase|Redis|pg_pool|EACCES|ERR_ASSERTION)\b/gi, "our system")
    // Strip leaked API key prefixes
    .replace(/\b(nvapi-[A-Za-z0-9_-]+|AIza[A-Za-z0-9_-]+|sk_(live|test)_[A-Za-z0-9]+)\b/g, "[redacted]")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Builds a tenant-branded welcome greeting without ever leaking generic platform names.
 */
export function buildTenantBrandedGreeting(input: {
  companyName?: string | null;
  customerName?: string | null;
  activeOwnedShipmentNote?: string;
}): string {
  const brand = input.companyName?.trim() || "Logistics";
  const greetName =
    input.customerName &&
    !/^(Customer|Visitor|Website\s+Visitor|Web\s+Visitor|Telegram\s+\d+|WhatsApp\s+\d+|Widget\s+|hub-sandbox|portal:)/i.test(
      input.customerName.trim(),
    )
      ? ` ${input.customerName.trim()}`
      : "";
  return (
    `Hello${greetName}! Welcome to ${brand} Support — I'm here to help with your shipments and bookings.\n\n` +
    `You can:\n` +
    `• Book a shipment (just share the pickup city, delivery city, what items you're sending, and the weight)\n` +
    `• Track an active shipment (share your tracking reference)\n` +
    `• Request a route update or report a delivery issue${input.activeOwnedShipmentNote ?? ""}`
  );
}

/**
 * Privacy-safe prompt when a customer asks to track a shipment without providing
 * a reference. NEVER exposes other customers' tracking numbers or routes.
 */
export function buildPrivacySafeTrackingPrompt(companyName?: string | null): string {
  const brand = companyName?.trim() || "our team";
  return `I'd be happy to check on your shipment with ${brand}! Please share your tracking reference (for example LG-10421) so I can pull up your live status, or tell me your pickup city, delivery city, cargo, and weight if you'd like to book a new shipment.`;
}

/**
 * Pre-booking scope check: politely warns the customer up front if their requested
 * corridor/mode is outside what this connected business operates.
 */
export function checkSupportBookingScope(input: {
  originCity?: string | null;
  destinationCity?: string | null;
  preferredMode?: string | null;
  weightKg?: number | null;
  businessContext?: PlanningBusinessContext | null;
}): { inScope: boolean; customerNotice: string | null } {
  if (!input.originCity?.trim() || !input.destinationCity?.trim() || !input.businessContext) {
    return { inScope: true, customerNotice: null };
  }
  const plan = calculateShipmentPlan({
    originCity: input.originCity,
    destinationCity: input.destinationCity,
    weightKg: input.weightKg,
    preferredMode: input.preferredMode,
    businessContext: input.businessContext,
  });
  if (!plan.scopeViolation) {
    return { inScope: true, customerNotice: null };
  }
  const brand = input.businessContext.companyName?.trim() || "Our team";
  const modes = input.businessContext.allowedModes?.join(", ") || "configured modes";
  return {
    inScope: false,
    customerNotice: `${brand} currently operates ${modes} transport and cannot automatically book an intercontinental corridor (${input.originCity} → ${input.destinationCity}). I can pass your inquiry to our operations desk to check partner options if you'd like.`,
  };
}
