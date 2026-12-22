import { sanitizeSupportOutboundReply } from "@/lib/support/guardrails";

export type CustomerMilestoneKind =
  | "BOOKED"
  | "IN_TRANSIT"
  | "DELAYED"
  | "DELIVERED"
  | "AWAITING_APPROVAL"
  | "EXCEPTION";

export interface MilestoneMessageInput {
  companyName?: string | null;
  customerName?: string | null;
  shipmentReference: string;
  orderReference?: string | null;
  milestone: CustomerMilestoneKind;
  originCity?: string | null;
  destinationCity?: string | null;
  etaText?: string | null;
  detail?: string | null;
  trackingUrl?: string | null;
}

/**
 * Formats a tenant-branded, zero-leakage proactive customer milestone update.
 */
export function formatCustomerMilestoneMessage(
  input: MilestoneMessageInput,
): string {
  const brand = input.companyName?.trim() || "Operations Team";
  const greeting = input.customerName?.trim() ? `Hi ${input.customerName.trim()},` : "Hello,";
  const lane =
    input.originCity && input.destinationCity
      ? ` (${input.originCity} → ${input.destinationCity})`
      : "";
  const orderPart = input.orderReference ? ` / Order ${input.orderReference}` : "";

  let headline = "";
  switch (input.milestone) {
    case "BOOKED":
      headline = `Your shipment ${input.shipmentReference}${orderPart}${lane} is confirmed and booked with ${brand}.`;
      break;
    case "IN_TRANSIT":
      headline = `Your shipment ${input.shipmentReference}${lane} has departed and is now in transit with ${brand}.`;
      break;
    case "DELAYED":
      headline = `Proactive update from ${brand}: your shipment ${input.shipmentReference}${lane} has an updated arrival window.`;
      break;
    case "DELIVERED":
      headline = `Great news from ${brand} — your shipment ${input.shipmentReference}${lane} has been delivered.`;
      break;
    case "AWAITING_APPROVAL":
      headline = `Update from ${brand}: your shipment ${input.shipmentReference}${orderPart}${lane} is under final operations review before dispatch.`;
      break;
    case "EXCEPTION":
      headline = `Update from ${brand}: our operations team is actively resolving a transit exception on shipment ${input.shipmentReference}${lane}.`;
      break;
  }

  const lines = [greeting, "", headline];
  if (input.etaText?.trim()) {
    lines.push(`Estimated arrival: ${input.etaText.trim()}`);
  }
  if (input.detail?.trim()) {
    lines.push(input.detail.trim());
  }
  if (input.trackingUrl?.trim()) {
    lines.push("", `Track live: ${input.trackingUrl.trim()}`);
  }
  lines.push("", `— ${brand}`);

  return sanitizeSupportOutboundReply(lines.join("\n"), brand);
}
