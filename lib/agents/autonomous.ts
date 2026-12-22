import { classifyGeminiError, selectOrchestratorSpecialists, type CoreAgentId } from "./catalog";
import { getServerGeminiKey } from "./gemini-client";
import { scheduleBackgroundAgent } from "./background";
import {
  executeAgentTask,
  runCustomerSupportWithGemini,
  type SupportAutonomousHandoff,
} from "./orchestrator";
import { continueShipmentWithLangGraph } from "./langgraph-orchestrator";
import { recordAudit } from "@/lib/audit";
import { identityQuery, query, runWithOrgScope } from "@/lib/db";
import { calculateShipmentPlan } from "@/lib/planning";
import { getWorkspaceConfiguration } from "@/lib/business-config/store";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export type IntakeSourceChannel =
  | "WEBSITE_CHAT"
  | "WIDGET"
  | "WHATSAPP"
  | "TELEGRAM"
  | "GMAIL"
  | "EMAIL"
  | "WEB_FORM_ORDER"
  | "WEB_FORM_PLANNING"
  | "EXTERNAL_API";

export type AutonomousIntent =
  | SupportAutonomousHandoff["intent"]
  | "FLEET_OPTIMIZE"
  | "APPROVAL_DECISION";

export interface AutonomousStructuredInput {
  originCity?: string | null;
  originAddress?: string | null;
  originCountry?: string | null;
  destinationCity?: string | null;
  destinationAddress?: string | null;
  destinationCountry?: string | null;
  cargoDescription?: string | null;
  weightKg?: number | null;
  quantity?: number | null;
  deadlineIso?: string | null;
  preferredMode?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  shipperName?: string | null;
  shipperPhone?: string | null;
  shipperEmail?: string | null;
  receiverName?: string | null;
  receiverPhone?: string | null;
  receiverEmail?: string | null;
  hsCode?: string | null;
  incoterm?: string | null;
  hazmat?: boolean;
  reefer?: boolean;
  currency?: string | null;
  notes?: string | null;
  missingFields?: string[];
}

export interface AutonomousIntakeInput {
  sourceChannel: IntakeSourceChannel;
  intentHint?: AutonomousIntent;
  message: string;
  reference?: string | null;
  contactId?: string | null;
  externalId?: string | null;
  displayName?: string | null;
  orgId: string | null;
  actorEmail?: string | null;
  structured?: AutonomousStructuredInput;
  mode?: "sync_orchestrate" | "background_orchestrate";
  skipEntityCreation?: boolean;
}

export interface AutonomousDispatchResult {
  intent: AutonomousIntent;
  startedWork: boolean;
  orderReference: string | null;
  shipmentReference: string | null;
  shipmentId: string | null;
  delegatedAgents: CoreAgentId[];
  draftSaved: boolean;
  orchestrationSummary: string | null;
  aiWarning: string | null;
}

export function mapIntakeToSourceAndVia(sourceChannel: IntakeSourceChannel): {
  orderSource: "API" | "ERP" | "CRM" | "EMAIL" | "WHATSAPP" | "CSV" | "PORTAL" | "MANUAL";
  shipmentCreatedVia: "API" | "CHAT" | "CSV" | "EMAIL" | "ERP" | "MANUAL";
  contactChannel: "WIDGET" | "WHATSAPP" | "TELEGRAM" | "GMAIL" | null;
} {
  switch (sourceChannel) {
    case "WHATSAPP":
      return { orderSource: "WHATSAPP", shipmentCreatedVia: "CHAT", contactChannel: "WHATSAPP" };
    case "TELEGRAM":
      return { orderSource: "API", shipmentCreatedVia: "CHAT", contactChannel: "TELEGRAM" };
    case "GMAIL":
    case "EMAIL":
      return { orderSource: "EMAIL", shipmentCreatedVia: "EMAIL", contactChannel: "GMAIL" };
    case "WEB_FORM_ORDER":
      return { orderSource: "PORTAL", shipmentCreatedVia: "MANUAL", contactChannel: null };
    case "WEB_FORM_PLANNING":
      return { orderSource: "MANUAL", shipmentCreatedVia: "MANUAL", contactChannel: null };
    case "EXTERNAL_API":
      return { orderSource: "API", shipmentCreatedVia: "API", contactChannel: null };
    case "WEBSITE_CHAT":
    case "WIDGET":
    default:
      return { orderSource: "PORTAL", shipmentCreatedVia: "CHAT", contactChannel: "WIDGET" };
  }
}

export function classifyAutonomousIntent(
  message: string,
  intentHint?: AutonomousIntent,
  structured?: AutonomousStructuredInput,
): AutonomousIntent {
  if (intentHint) return intentHint;
  const lower = message.toLowerCase();

  if (/\b(damage|damaged|lost|stolen|missing cargo|delay|delayed|late|broken|complaint|refund|claim|accident|stuck|issue|problem)\b/i.test(lower)) {
    return "EXCEPTION_REPORT";
  }
  if (
    Boolean(structured?.originCity && structured?.destinationCity) ||
    /\bfrom\s+[A-Za-z][A-Za-z\s,-]{1,38}?\s+to\s+[A-Za-z]/i.test(lower) ||
    /\b(book|booking|create shipment|new shipment|new order|place order|want to ship|need to ship|send\s+\d+|send\s+cargo|deliver|dispatch|ship\s+\d+|ship\s+cargo|ship\s+from|transport|pickup from|pickup in|deliver to|move\s+\d+)\b/i.test(
      lower,
    )
  ) {
    return "NEW_ORDER";
  }
  if (/\b(reroute|route|re-route|replan|re-plan|planning|optimize|optimise|corridor|vehicle|truck|schedule|dispatch|mode)\b/i.test(lower)) {
    return "PLANNING_ROUTING";
  }
  if (/\b(customs|hs code|clearance|manifest|waybill|bol|awb|pod|document|invoice|certificate)\b/i.test(lower)) {
    return /\b(invoice|payment|billing|charge|cost|fee|rate)\b/i.test(lower)
      ? "BILLING_INVOICE"
      : "CUSTOMS_DOCS";
  }
  if (/\b(invoice|billing|payment|overdue|charge|price|quote)\b/i.test(lower)) {
    return "BILLING_INVOICE";
  }
  if (/\b(cancel|hold|reschedule|update address|change delivery|expedite|priority)\b/i.test(lower)) {
    return "SHIPMENT_ACTION";
  }
  return "TRACKING_INQUIRY";
}

const STRICT_NON_CITY_WORDS = new Set([
  "and",
  "or",
  "city",
  "cities",
  "needed",
  "required",
  "missing",
  "unknown",
  "unspecified",
  "null",
  "none",
  "tbd",
  "pending",
  "ship",
  "shipping",
  "book",
  "booking",
  "order",
  "orders",
  "send",
  "sending",
  "move",
  "moving",
  "deliver",
  "delivery",
  "delivering",
  "pickup",
  "picking",
  "origin",
  "destination",
  "cargo",
  "freight",
  "shipment",
  "shipments",
  "package",
  "packages",
  "pallet",
  "pallets",
  "carton",
  "cartons",
  "box",
  "boxes",
  "container",
  "containers",
  "weight",
  "kg",
  "kgs",
  "tons",
  "lbs",
  "units",
  "items",
  "goods",
  "please",
  "today",
  "tomorrow",
  "urgent",
  "urgently",
  "asap",
  "yes",
  "no",
  "confirm",
  "track",
  "status",
  "where",
  "what",
  "which",
  "how",
  "when",
  "who",
  "hello",
  "hi",
  "hey",
  "thanks",
  "thank",
  "wanna",
  "want",
  "wants",
  "need",
  "needs",
  "like",
  "would",
  "could",
  "should",
  "can",
  "will",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "i",
  "me",
  "my",
  "we",
  "us",
  "our",
  "you",
  "your",
  "you'd",
  "i'd",
  "to",
  "from",
  "in",
  "at",
  "on",
  "for",
  "with",
  "by",
  "of",
  "the",
  "a",
  "an",
  "details",
  "detail",
  "info",
  "information",
  "first",
  "before",
  "system",
  "platform",
  "team",
  "agent",
  "orchestrator",
]);

export function cleanExtractedCity(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^[.,;:\s-]+|[.,;:\s-]+$/g, "")
    .replace(/\s+/g, " ");
  if (!cleaned || cleaned.length < 2 || cleaned.length > 38) return null;
  if (/\d/.test(cleaned)) return null;
  const words = cleaned.split(/\s+/);
  if (words.length > 3) return null;
  if (words.length === 1 && words[0].toLowerCase() === "new") return null;
  for (const w of words) {
    const normalized = w.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, "");
    if (!normalized || STRICT_NON_CITY_WORDS.has(normalized)) {
      return null;
    }
  }
  return cleaned;
}

export function cleanExtractedCargo(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^[.,;:\s-]+|[.,;:\s-]+$/g, "")
    .replace(/\s+/g, " ");
  if (!cleaned || cleaned.length < 2 || cleaned.length > 120) return null;
  if (
    /^(?:a\s+|an\s+|the\s+|my\s+|some\s+)?(?:new\s+)?(?:order|orders|shipment|shipments|booking|bookings|cargo|freight|package|packages|parcel|parcels|delivery|deliveries|goods|items|something|stuff|it|this|that|unknown|unspecified|needed|required|missing|pending|tbd|n\/a|null|none)$/i.test(
      cleaned,
    )
  ) {
    return null;
  }
  if (
    /\b(?:wanna\s+send|want\s+to\s+send|want\s+to\s+book|want\s+to\s+ship|need\s+to\s+ship|need\s+to\s+send|like\s+to\s+send|like\s+to\s+book|like\s+to\s+ship|book\s+a\s+new|send\s+a\s+new|place\s+an?\s+order|cities\s+are\s+needed|details\s+first|pick\s*up\s+from|deliver\s+to)\b/i.test(
      cleaned,
    )
  ) {
    return null;
  }
  if (/^\d+(?:\.\d+)?\s*(?:kg|kgs|kilograms?|tons?|tonnes?|lbs?|pounds?)$/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function extractOrderFieldsFromText(message: string): Partial<AutonomousStructuredInput> & {
  shipmentReference?: string;
} {
  const out: Partial<AutonomousStructuredInput> & { shipmentReference?: string } = {};
  // Support internal, WPCargo, and major international carrier reference formats:
  // LG-xxxxx, CX-xxxxxx, PO-YYYY-xxxx, DEMO-xxx, SHP-xxx, WPC-xxx, WP-TRK-xxx,
  // AWB/DHL/FX/UPS/FLT/TEST prefixed refs, ISO-6346 containers (e.g. MSKU1234567),
  // and explicit tracking/shipment numeric codes (e.g. "shipment 0576420").
  const prefixedRefMatch = message.match(
    /\b((?:LG|CX|DEMO|SHP|WPC|WP-TRK|AWB|DHL|FX|UPS|FLT|TEST)-[A-Z0-9]{2,12}|PO-\d{4}-\d{3,6}|[A-Z]{3}[UJZ]\d{7})\b/i,
  );
  if (prefixedRefMatch) {
    out.shipmentReference = prefixedRefMatch[1].toUpperCase();
  } else {
    const unitSuffixLookahead =
      "(?!\\s*(?:kg|kgs|kilograms?|g|lbs?|tons?|tonnes?|km|miles?|cartons?|boxes?|pallets?|units?|crates?|bags?|drums?|containers?|items?|packages?|usd|ngn|eur)\\b)";
    const labeledRefMatch = message.match(
      new RegExp(
        `\\b(?:shipment|tracking(?:\\s+(?:number|no|id))?|waybill|awb|bol|ref(?:erence)?)\\s*(?:#|:|is)?\\s*([A-Z0-9][A-Z0-9-]{4,21})\\b${unitSuffixLookahead}`,
        "i",
      ),
    );
    if (labeledRefMatch && /\d/.test(labeledRefMatch[1])) {
      out.shipmentReference = labeledRefMatch[1].toUpperCase();
    } else {
      const actionRefMatch = message.match(
        new RegExp(
          `\\b(?:track|locate|find|status(?:\\s+of)?|check|where\\s+is)\\s*(?:#|:|is)?\\s*([A-Z0-9][A-Z0-9-]{5,21})\\b${unitSuffixLookahead}`,
          "i",
        ),
      );
      if (actionRefMatch && /\d/.test(actionRefMatch[1])) {
        out.shipmentReference = actionRefMatch[1].toUpperCase();
      }
    }
  }

  const cityStopLookahead =
    "(?=[.,;!\\n]|(?:\\s+(?:and|to|from|deliver|delivery|delivering|destination|origin|pickup|pick|drop|dropoff|by|before|with|weight|weighing|cargo|containing|of|on|for|urgently|immediately|today|tomorrow|asap|please|now|via|using|mode)\\b)|$)";

  // Pattern 1: "from <Origin> to <Destination>"
  const fromToMatch = message.match(
    new RegExp(
      `\\bfrom\\s+([A-Za-z][A-Za-z\\s'-]{1,34}?)\\s+to\\s+([A-Za-z][A-Za-z\\s'-]{1,34}?)${cityStopLookahead}`,
      "i",
    ),
  );
  if (fromToMatch) {
    out.originCity = cleanExtractedCity(fromToMatch[1]) ?? undefined;
    out.destinationCity = cleanExtractedCity(fromToMatch[2]) ?? undefined;
  }

  // Pattern 2: "origin: <Origin> ... destination: <Destination>" or "pickup in <Origin> ... deliver to <Destination>"
  if (!out.originCity || !out.destinationCity) {
    const pickupDeliverMatch = message.match(
      new RegExp(
        `\\b(?:origin(?:\\s+city)?|pick\\s*up(?:\\s+is)?(?:\\s+in|\\s+at|\\s+from|\\s+city)?)\\s*(?:is|:|-)?\\s*([A-Za-z][A-Za-z\\s'-]{1,32}?)[\\s,;]+(?:and\\s+)?(?:destination(?:\\s+city)?|deliver(?:y)?(?:\\s+is)?(?:\\s+to|\\s+in|\\s+at|\\s+city)?|drop[- ]?off(?:\\s+in|\\s+at|\\s+to)?|to)\\s*(?:is|:|-)?\\s*([A-Za-z][A-Za-z\\s'-]{1,32}?)${cityStopLookahead}`,
        "i",
      ),
    );
    if (pickupDeliverMatch) {
      out.originCity = out.originCity ?? cleanExtractedCity(pickupDeliverMatch[1]) ?? undefined;
      out.destinationCity =
        out.destinationCity ?? cleanExtractedCity(pickupDeliverMatch[2]) ?? undefined;
    }
  }

  // Pattern 3: "between <Origin> and <Destination>"
  if (!out.originCity || !out.destinationCity) {
    const betweenMatch = message.match(
      new RegExp(
        `\\bbetween\\s+([A-Za-z][A-Za-z\\s'-]{1,32}?)\\s+and\\s+([A-Za-z][A-Za-z\\s'-]{1,32}?)${cityStopLookahead}`,
        "i",
      ),
    );
    if (betweenMatch) {
      out.originCity = out.originCity ?? cleanExtractedCity(betweenMatch[1]) ?? undefined;
      out.destinationCity = out.destinationCity ?? cleanExtractedCity(betweenMatch[2]) ?? undefined;
    }
  }

  // Pattern 4: "<Origin> -> <Destination>" or "<Origin> → <Destination>"
  if (!out.originCity || !out.destinationCity) {
    const arrowMatch = message.match(
      /\b([A-Za-z][A-Za-z\s'-]{1,28}?)\s*(?:->|→|=>)\s*([A-Za-z][A-Za-z\s'-]{1,28}?)(?=[.,;!\n]|\s+(?:by|with|for|\d)|$)/i,
    );
    if (arrowMatch) {
      out.originCity = out.originCity ?? cleanExtractedCity(arrowMatch[1]) ?? undefined;
      out.destinationCity = out.destinationCity ?? cleanExtractedCity(arrowMatch[2]) ?? undefined;
    }
  }

  // Pattern 5: "<Origin> to <Destination>" without "from" (e.g. "Book a shipment Lagos to Abuja 500kg")
  if (!out.originCity || !out.destinationCity) {
    const bareToMatch = message.match(
      new RegExp(
        `(?:\\b(?:book|booking|ship|shipping|send|sending|move|moving|transport|dispatch|order|freight|cargo|route|lane)\\b[^.\\n]{0,65}?\\s+)([A-Z][A-Za-z'-]+(?:\\s+[A-Z][A-Za-z'-]+){0,2})\\s+to\\s+([A-Z][A-Za-z'-]+(?:\\s+[A-Z][A-Za-z'-]+){0,2})${cityStopLookahead}`,
      ),
    );
    if (bareToMatch) {
      const candOrigin = cleanExtractedCity(bareToMatch[1]);
      const candDest = cleanExtractedCity(bareToMatch[2]);
      if (candOrigin && candDest) {
        out.originCity = out.originCity ?? candOrigin;
        out.destinationCity = out.destinationCity ?? candDest;
      }
    }
  }

  // Pattern 6: Single-slot origin or destination in multi-turn conversations
  if (!out.originCity) {
    const singleOriginMatch = message.match(
      new RegExp(
        `\\b(?:(?:origin|pick\\s*up|picking\\s+up|depart(?:ing|ure)?|start(?:ing)?)(?:\\s+(?:city|location|point|is|will\\s+be|in|at|from|:|-))+|(?:ship(?:ping)?|send(?:ing)?)\\s+from(?:\\s+(?:city|is|:|-))*|from(?:\\s+city)?(?:\\s+(?:is|:|-))*)\\s*([A-Za-z][A-Za-z\\s'-]{1,30}?)${cityStopLookahead}`,
        "i",
      ),
    );
    if (singleOriginMatch) {
      const cand = cleanExtractedCity(singleOriginMatch[1]);
      if (cand) out.originCity = cand;
    }
  }
  if (!out.destinationCity) {
    const singleDestMatch = message.match(
      new RegExp(
        `\\b(?:(?:destination|deliver(?:y|ing)?|drop[- ]?off)(?:\\s+(?:city|location|point|is|will\\s+be|to|in|at|:|-))+|(?:ship(?:ping)?|send(?:ing)?|going|heading)\\s+to(?:\\s+(?:city|is|:|-))*|to\\s+city(?:\\s+(?:is|:|-))*)\\s*([A-Za-z][A-Za-z\\s'-]{1,30}?)${cityStopLookahead}`,
        "i",
      ),
    );
    if (singleDestMatch) {
      const cand = cleanExtractedCity(singleDestMatch[1]);
      if (cand) out.destinationCity = cand;
    }
  }

  const weightKgMatch = message.match(/(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilograms?)\b/i);
  if (weightKgMatch) {
    out.weightKg = Number(weightKgMatch[1]);
  } else {
    const tonsMatch = message.match(/(\d+(?:\.\d+)?)\s*(?:tons?|tonnes?|mt)\b/i);
    if (tonsMatch) {
      out.weightKg = Math.round(Number(tonsMatch[1]) * 1000);
    } else {
      const lbsMatch = message.match(/(\d+(?:\.\d+)?)\s*(?:lbs?|pounds?)\b/i);
      if (lbsMatch) {
        out.weightKg = Math.max(1, Math.round(Number(lbsMatch[1]) * 0.453592));
      }
    }
  }

  const qtyMatch = message.match(
    /(\d+)\s*(?:cartons?|boxes?|pallets?|units?|crates?|bags?|drums?|containers?|items?|packages?|pieces?)\b/i,
  );
  if (qtyMatch) {
    out.quantity = Number(qtyMatch[1]);
  }

  // Extract cargo description when phrased like:
  // - "cargo: solar panels"
  // - "500kg of electronics" / "500kg electronics" / "12 pallets of medical supplies"
  // - "medical supplies, 450kg"
  // - "send solar panels from Lagos to Abuja"
  const cargoLabeledMatch = message.match(
    /\b(?:cargo|commodity|goods|contents?|items?|sending|shipping)\s*(?:is|are|:|-)\s*([A-Za-z0-9][A-Za-z0-9\s,&/-]{1,55}?)(?=\s+(?:from|to|between|origin|destination|pickup|deliver|weight|weighing|\d+\s*(?:kg|tons?|lbs?))\b|[.,;!\n]|$)/i,
  );
  if (cargoLabeledMatch) {
    out.cargoDescription = cleanExtractedCargo(cargoLabeledMatch[1]) ?? undefined;
  }
  if (!out.cargoDescription) {
    const cargoAfterUnitMatch = message.match(
      /\b(?:\d+(?:\.\d+)?\s*(?:kg|kgs|kilograms?|tons?|tonnes?|lbs?|pounds?|cartons?|boxes?|pallets?|units?|crates?|bags?|drums?|containers?|items?|packages?|pieces?)\s+(?:of\s+)?)([A-Za-z][A-Za-z0-9\s,&/-]{1,50}?)(?=\s+(?:from|to|between|origin|destination|pickup|deliver|delivery|by|via|on|for|in|at|weighing|weight)\b|[.,;!\n]|$)/i,
    );
    if (cargoAfterUnitMatch) {
      out.cargoDescription = cleanExtractedCargo(cargoAfterUnitMatch[1]) ?? undefined;
    }
  }
  if (!out.cargoDescription) {
    const cargoBeforeFromMatch = message.match(
      /\b(?:send|sending|ship|shipping|move|moving|transport|deliver|delivering)\s+(?:(?:\d+(?:\.\d+)?\s*(?:kg|kgs|tons?|lbs?|pallets?|cartons?|boxes?|crates?|units?|bags?|drums?)\s+(?:of\s+)?)?)([A-Za-z][A-Za-z0-9\s,&/-]{2,45}?)\s+(?:from|between)\s+[A-Za-z]/i,
    );
    if (cargoBeforeFromMatch) {
      out.cargoDescription = cleanExtractedCargo(cargoBeforeFromMatch[1]) ?? undefined;
    }
  }
  if (!out.cargoDescription) {
    const cargoBeforeWeightMatch = message.match(
      /(?:^|\b(?:send|sending|ship|shipping|book|booking|move|moving|transport|carrying|deliver|delivering)\s+)([A-Za-z][A-Za-z0-9\s,&/-]{2,45}?)(?:[,\s]+(?:weighing\s+)?)(?=\d+(?:\.\d+)?\s*(?:kg|kgs|kilograms?|tons?|tonnes?|lbs?|pounds?|cartons?|boxes?|pallets?|units?|crates?|bags?|drums?|containers?)\b)/i,
    );
    if (cargoBeforeWeightMatch) {
      out.cargoDescription = cleanExtractedCargo(cargoBeforeWeightMatch[1]) ?? undefined;
    }
  }

  // Extract transport mode preference
  if (/\b(air\s+freight|by\s+air|via\s+air|air\s+mode|air\s+cargo)\b/i.test(message)) {
    out.preferredMode = "AIR";
  } else if (/\b(sea\s+freight|ocean\s+freight|by\s+sea|by\s+ocean|via\s+sea|sea\s+mode)\b/i.test(message)) {
    out.preferredMode = "SEA";
  } else if (/\b(rail\s+freight|by\s+rail|via\s+rail|train)\b/i.test(message)) {
    out.preferredMode = "RAIL";
  } else if (/\b(road\s+freight|by\s+road|by\s+truck|trucking|via\s+road)\b/i.test(message)) {
    out.preferredMode = "ROAD";
  }

  // Extract customer name if introduced in conversation
  const customerIntroMatch = message.match(
    /\b(?:my\s+name\s+is|i\s+am|i'm|this\s+is)\s+([A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20}){0,2})(?=\s+(?:from|and|here|booking|looking|calling|at)\b|[.,;!\n]|$)/,
  );
  if (customerIntroMatch) {
    const candidateName = customerIntroMatch[1].trim();
    if (!/^(Looking|Trying|Hoping|Booking|Shipping|Tracking|Checking|Having|Writing)$/i.test(candidateName)) {
      out.customerName = candidateName;
    }
  }

  if (/\b(reefer|refrigerat|cold[- ]chain|frozen|chilled|temperature)\b/i.test(message)) {
    out.reefer = true;
  }
  if (/\b(hazmat|hazardous|flammable|chemical|dangerous goods)\b/i.test(message)) {
    out.hazmat = true;
  }

  // Extract shipper / sender and receiver / consignee details when provided in text
  const senderMatch = message.match(
    /\b(?:sender|shipper|from\s+contact)(?:'s\s+name)?\s*(?::|-|\bis\b)\s*([A-Za-z][A-Za-z .'-]{1,45})(?:\s*\(\s*([+\d][\d\s()-]{6,20})\s*\))?/i,
  );
  if (senderMatch) {
    const candidate = senderMatch[1].trim();
    if (!/^(?:s\s+name|name|phone|number|contact|details?|info)$/i.test(candidate)) {
      out.shipperName = candidate;
    }
    if (senderMatch[2]) out.shipperPhone = senderMatch[2].trim();
  }
  const receiverMatch = message.match(
    /\b(?:receiver|recipient|consignee|to\s+contact)(?:'s\s+name)?\s*(?::|-|\bis\b)\s*([A-Za-z][A-Za-z .'-]{1,45})(?:\s*\(\s*([+\d][\d\s()-]{6,20})\s*\))?/i,
  );
  if (receiverMatch) {
    const candidate = receiverMatch[1].trim();
    if (!/^(?:s\s+name|name|phone|number|contact|details?|info)$/i.test(candidate)) {
      out.receiverName = candidate;
    }
    if (receiverMatch[2]) out.receiverPhone = receiverMatch[2].trim();
  }
  const pickupAddrMatch = message.match(
    /\bpickup\s+address\s*(?::|-)?\s*([^;\n.]{5,90})/i,
  );
  if (pickupAddrMatch) {
    out.originAddress = pickupAddrMatch[1].trim();
  }
  const deliveryAddrMatch = message.match(
    /\bdeliver(?:y)?\s+address\s*(?::|-)?\s*([^;\n.]{5,90})/i,
  );
  if (deliveryAddrMatch) {
    out.destinationAddress = deliveryAddrMatch[1].trim();
  }
  return out;
}

export function selectDelegatedSpecialistsForIntent(
  intent: AutonomousIntent,
  taskText: string,
): CoreAgentId[] {
  const baseByIntent: Record<AutonomousIntent, CoreAgentId[]> = {
    NEW_ORDER: [
      "order-management",
      "warehouse-coordination",
      "shipment-management",
      "route-optimization",
    ],
    PLANNING_ROUTING: [
      "route-optimization",
      "fleet-management",
      "carrier-management",
    ],
    SHIPMENT_ACTION: [
      "shipment-management",
      "shipment-tracking",
      "customer-communication",
    ],
    EXCEPTION_REPORT: [
      "exception-resolution",
      "human-escalation",
      "customer-communication",
    ],
    CUSTOMS_DOCS: ["workflow-automation", "shipment-management", "human-escalation"],
    BILLING_INVOICE: ["financial-management", "carrier-management"],
    TRACKING_INQUIRY: ["shipment-tracking", "ai-customer-support"],
    FLEET_OPTIMIZE: [
      "route-optimization",
      "fleet-management",
      "shipment-tracking",
      "financial-management",
    ],
    APPROVAL_DECISION: [
      "human-escalation",
      "carrier-management",
      "financial-management",
      "shipment-management",
    ],
  };

  const merged = new Set<CoreAgentId>(baseByIntent[intent] ?? ["shipment-management"]);
  for (const s of selectOrchestratorSpecialists(taskText)) {
    merged.add(s.agentId);
  }
  return Array.from(merged).slice(0, 4);
}

/**
 * Deprecated fail-closed stub. Multi-tenant isolation forbids routing
 * unauthenticated or unscoped requests into the first workspace.
 */
export async function resolveDefaultOrgId(): Promise<string | null> {
  return null;
}

function generateOrderRef(): string {
  const suffix = Math.floor(1000 + Math.random() * 8999);
  return `PO-2026-${suffix}`;
}

function generateShipmentRef(): string {
  const suffix = Math.floor(10000 + Math.random() * 89999);
  return `LG-${suffix}`;
}

const CONVERSATIONAL_SUPPORT_CHANNELS = new Set<IntakeSourceChannel>([
  "TELEGRAM",
  "WHATSAPP",
  "WEBSITE_CHAT",
  "WIDGET",
  "GMAIL",
  "EMAIL",
]);

export async function dispatchToAutonomousAgent(
  input: AutonomousIntakeInput,
): Promise<AutonomousDispatchResult> {
  const effectiveOrgId = assertVerifiedOrgId(
    input.orgId,
    "dispatchToAutonomousAgent",
  );
  const textExtracted = extractOrderFieldsFromText(input.message);
  const sanitizedOrigin =
    cleanExtractedCity(input.structured?.originCity) || textExtracted.originCity || null;
  const sanitizedDestination =
    cleanExtractedCity(input.structured?.destinationCity) || textExtracted.destinationCity || null;
  const sanitizedCargo =
    cleanExtractedCargo(input.structured?.cargoDescription) ||
    textExtracted.cargoDescription ||
    null;

  const structured: AutonomousStructuredInput = {
    ...textExtracted,
    ...(input.structured ?? {}),
    originCity: sanitizedOrigin,
    destinationCity: sanitizedDestination,
    cargoDescription: sanitizedCargo,
    weightKg: input.structured?.weightKg ?? textExtracted.weightKg ?? null,
    quantity: input.structured?.quantity ?? textExtracted.quantity ?? null,
    preferredMode:
      input.structured?.preferredMode?.trim() || textExtracted.preferredMode || null,
    customerName:
      input.structured?.customerName?.trim() || textExtracted.customerName || null,
    receiverName:
      input.structured?.receiverName?.trim() || textExtracted.receiverName || null,
    hazmat: Boolean(input.structured?.hazmat ?? textExtracted.hazmat),
    reefer: Boolean(input.structured?.reefer ?? textExtracted.reefer),
  };

  const intent = classifyAutonomousIntent(input.message, input.intentHint, structured);
  const { orderSource, shipmentCreatedVia } = mapIntakeToSourceAndVia(input.sourceChannel);
  const delegatedAgents = selectDelegatedSpecialistsForIntent(intent, input.message);

  let orderReference: string | null = null;
  const requestedReference: string | null =
    input.reference?.trim().toUpperCase() || textExtracted.shipmentReference || null;
  let shipmentReference: string | null = requestedReference;
  let shipmentId: string | null = null;
  let draftSaved = false;
  let startedWork = false;
  let orchestrationSummary: string | null = null;
  let aiWarning: string | null = null;

  await runWithOrgScope(effectiveOrgId, async () => {
    // Resolve existing shipment for ANY reference format (LG-, CX-, WPCargo numeric,
    // DEMO-, ISO-6346 container, carrier AWB, or customer PO reference).
    if (shipmentReference) {
      try {
        const existing = await query<{ id: string; reference: string }>(
          `SELECT id, reference
             FROM shipments
            WHERE upper(reference) = $1 OR upper(customer_ref) = $1
            LIMIT 1`,
          [shipmentReference],
        );
        if (existing[0]) {
          shipmentId = existing[0].id;
          shipmentReference = existing[0].reference;
        } else {
          shipmentReference = null;
        }
      } catch {
        shipmentReference = null;
      }
    }

    const hasBothRouteCities = Boolean(
      structured.originCity && structured.destinationCity,
    );
    const isConversationalSupport = CONVERSATIONAL_SUPPORT_CHANNELS.has(
      input.sourceChannel,
    );
    const hasCargoAndMeasure = Boolean(
      structured.cargoDescription &&
        ((typeof structured.weightKg === "number" && structured.weightKg > 0) ||
          (typeof structured.quantity === "number" && structured.quantity > 0)),
    );
    const candidateCustomerName = (
      structured.customerName ||
      structured.shipperName ||
      input.displayName ||
      ""
    ).trim();
    const hasRealCustomerName = Boolean(
      candidateCustomerName.length >= 2 &&
        /[A-Za-z]{2,}/.test(candidateCustomerName) &&
        !/(-_-|\^_\^|o_o|x_x|@|https?:\/\/)/i.test(candidateCustomerName) &&
        !/^(direct customer|customer|user|guest|anonymous|visitor|website\s+visitor|web\s+visitor|telegram(\s+\d+|\s+user)?|whatsapp(\s+\d+|\s+user)?|widget(\s+\w+)?|unknown|needed|missing)$/i.test(
          candidateCustomerName,
        ),
    );
    const hasRequiredOrderDetails = isConversationalSupport
      ? hasBothRouteCities && hasCargoAndMeasure && hasRealCustomerName
      : hasBothRouteCities;

    const canCreateOrderAndShipment =
      !input.skipEntityCreation &&
      hasRequiredOrderDetails &&
      (intent === "NEW_ORDER" ||
        input.intentHint === "NEW_ORDER" ||
        ((intent === "PLANNING_ROUTING" || intent === "SHIPMENT_ACTION") &&
          !shipmentId));

    if (canCreateOrderAndShipment) {
      orderReference = generateOrderRef();
      const candidateShipRef = generateShipmentRef();
      const quantity = structured.quantity ?? 1;
      const [bizConfigBundle, orgMetaRows] = await Promise.all([
        getWorkspaceConfiguration(effectiveOrgId).catch(() => null),
        query<{ name: string | null; default_currency: string | null }>(
          `SELECT name, default_currency FROM organisations WHERE id = $1 LIMIT 1`,
          [effectiveOrgId],
        ).catch(() => []),
      ]);
      const bizProfile = bizConfigBundle?.configuration?.profile ?? null;
      const bizApproved = bizConfigBundle?.configuration?.approvedConfig ?? null;
      const planEstimate = calculateShipmentPlan({
        originCity: structured.originCity,
        destinationCity: structured.destinationCity,
        weightKg: structured.weightKg,
        preferredMode: structured.preferredMode,
        deadlineIso: structured.deadlineIso,
        currency: structured.currency,
        businessContext: {
          companyName: orgMetaRows[0]?.name ?? null,
          primarySector: bizProfile?.primarySector ?? null,
          secondarySectors: bizProfile?.secondarySectors ?? [],
          allowedModes: bizProfile?.transportModes ?? [],
          defaultCurrency: orgMetaRows[0]?.default_currency ?? null,
          defaultSlaHours: bizApproved?.defaultSlaHours ?? null,
        },
      });

      const rawOrder = {
        channel: input.sourceChannel,
        customerName:
          structured.customerName ||
          structured.shipperName ||
          input.displayName ||
          input.actorEmail ||
          "Direct Customer",
        customerEmail:
          structured.customerEmail || structured.shipperEmail || null,
        originCity: structured.originCity,
        destinationCity: structured.destinationCity,
        cargoDescription:
          structured.cargoDescription ||
          `${quantity} ${quantity === 1 ? "unit" : "units"} general cargo (${structured.originCity} to ${structured.destinationCity})`,
        weightKg: planEstimate.weightKg,
        quantity,
        itemsCount: quantity,
        hsCode: structured.hsCode || null,
        incoterm: structured.incoterm || null,
        notes: structured.notes || input.message.slice(0, 400),
      };

      // Upsert or resolve customer record when a real customer/shipper name is available
      let customerId: string | null = null;
      const custName = rawOrder.customerName.trim();
      if (
        custName &&
        !/^(direct customer|customer|visitor|website\s+visitor|web\s+visitor|telegram\s+\d+|whatsapp\s+\d+|widget\s+|hub-sandbox|portal:)/i.test(
          custName,
        )
      ) {
        try {
          const code =
            custName
              .toUpperCase()
              .replace(/[^A-Z0-9]+/g, "-")
              .replace(/^-|-$/g, "")
              .slice(0, 18) || `CUST-${Math.floor(1000 + Math.random() * 8999)}`;
          const existingCust = await query<{ id: string }>(
            `SELECT id FROM customers WHERE lower(name) = lower($1) OR upper(code) = upper($2) LIMIT 1`,
            [custName, code],
          );
          if (existingCust[0]) {
            customerId = existingCust[0].id;
          } else {
            const insertedCust = await query<{ id: string }>(
              `INSERT INTO customers (code, name, default_currency, contacts)
               VALUES ($1, $2, $3, $4::jsonb)
               ON CONFLICT (org_id, code) DO UPDATE SET name = EXCLUDED.name
               RETURNING id`,
              [
                code,
                custName,
                planEstimate.currency,
                JSON.stringify([
                  {
                    name: custName,
                    email: rawOrder.customerEmail ?? undefined,
                    phone: structured.shipperPhone ?? undefined,
                    role: "primary",
                  },
                ]),
              ],
            );
            customerId = insertedCust[0]?.id ?? null;
          }
        } catch {
          customerId = null;
        }
      }

      const reqTs = planEstimate.deadlineIso ? Date.parse(planEstimate.deadlineIso) : NaN;
      const deadlineBlocked =
        Boolean(structured.deadlineIso) && Number.isFinite(reqTs) && reqTs < Date.now() - 60_000;

      const orderRows = await query<{ id: string; reference: string }>(
        `INSERT INTO orders (reference, state, source, currency, required_by, raw)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         RETURNING id, reference`,
        [
          orderReference,
          "RECEIVED",
          orderSource,
          planEstimate.currency,
          planEstimate.deadlineIso,
          JSON.stringify(rawOrder),
        ],
      );
      const orderId = orderRows[0]?.id ?? null;
      if (orderRows[0]?.reference) {
        orderReference = orderRows[0].reference;
      }

      if (orderId) {
        if (customerId) {
          await query(`UPDATE orders SET customer_id = $1 WHERE id = $2`, [
            customerId,
            orderId,
          ]).catch(() => {});
        }
        await query(
          `INSERT INTO order_items (order_id, line_no, sku, description, quantity)
           VALUES ($1, 1, 'DEFAULT', $2, $3)
           ON CONFLICT (order_id, line_no) DO NOTHING`,
          [orderId, rawOrder.cargoDescription, Math.max(1, Math.round(quantity))],
        ).catch(() => {});
      }

      const planPayload = {
        lane_label: `${structured.originCity} → ${structured.destinationCity}`,
        modes: [planEstimate.mode],
        preferred_mode: planEstimate.mode,
        distance_km: planEstimate.distanceKm,
        transit_hours: planEstimate.transitHours,
        estimated_cost_minor: planEstimate.estimatedCostMinor,
        currency: planEstimate.currency,
        co2e_kg: planEstimate.co2eKg,
        meets_deadline: planEstimate.meetsDeadline,
        routing_solver: "autonomous-orchestrator",
        requested_via: input.sourceChannel,
        notes: structured.notes || null,
        projected_delivery: planEstimate.projectedDeliveryIso,
      };

      const originObj: Record<string, unknown> = {
        city: structured.originCity,
        ...(structured.originAddress ? { address: structured.originAddress } : {}),
        ...(structured.originCountry ? { country: structured.originCountry } : {}),
        ...(structured.shipperName ? { contact_name: structured.shipperName } : {}),
        ...(structured.shipperPhone ? { contact_phone: structured.shipperPhone } : {}),
        ...(structured.shipperEmail ? { contact_email: structured.shipperEmail } : {}),
      };
      const destObj: Record<string, unknown> = {
        city: structured.destinationCity,
        ...(structured.destinationAddress ? { address: structured.destinationAddress } : {}),
        ...(structured.destinationCountry ? { country: structured.destinationCountry } : {}),
        ...(structured.receiverName ? { contact_name: structured.receiverName } : {}),
        ...(structured.receiverPhone ? { contact_phone: structured.receiverPhone } : {}),
        ...(structured.receiverEmail ? { contact_email: structured.receiverEmail } : {}),
      };

      const shipRows = await query<{ id: string; reference: string }>(
        `INSERT INTO shipments
           (reference, state, customer_ref, origin, destination, cargo, deadline, plan, created_via, origin_contact_id)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8::jsonb, $9, $10)
         RETURNING id, reference`,
        [
          candidateShipRef,
          "DRAFT",
          orderReference,
          JSON.stringify(originObj),
          JSON.stringify(destObj),
          JSON.stringify({
            description: rawOrder.cargoDescription,
            weight_kg: planEstimate.weightKg,
            quantity,
            preferred_mode: planEstimate.mode,
            ...(structured.hsCode ? { hs_code: structured.hsCode } : {}),
            ...(structured.incoterm ? { incoterm: structured.incoterm } : {}),
            hazmat: Boolean(structured.hazmat),
            reefer: Boolean(structured.reefer),
          }),
          planEstimate.deadlineIso,
          JSON.stringify(planPayload),
          shipmentCreatedVia,
          input.contactId ?? null,
        ],
      );

      if (shipRows[0]?.id && orderId) {
        await query(`UPDATE shipments SET order_id = $1 WHERE id = $2`, [
          orderId,
          shipRows[0].id,
        ]).catch(() => {});
      }

      if (shipRows[0]?.id && customerId) {
        await query(`UPDATE shipments SET customer_id = $1 WHERE id = $2`, [
          customerId,
          shipRows[0].id,
        ]).catch(() => {});
      }

      shipmentId = shipRows[0]?.id ?? null;
      shipmentReference = shipRows[0]?.reference ?? candidateShipRef;
      startedWork = true;

      if (shipmentId) {
        await query(
          `INSERT INTO shipment_events
             (shipment_id, seq, type, from_state, to_state, payload, actor)
           VALUES ($1, 1, $2, $3, $4, $5::jsonb, $6)`,
          [
            shipmentId,
            "order.received",
            null,
            "DRAFT",
            JSON.stringify({
              sourceChannel: input.sourceChannel,
              orderReference,
              delegatedAgents,
            }),
            "agent:orchestrator",
          ],
        );

        if (deadlineBlocked) {
          if (orderId) {
            await query(`UPDATE orders SET state = $1 WHERE id = $2`, [
              "NEEDS_INFO",
              orderId,
            ]).catch(() => {});
          }
          await query(
            `UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`,
            ["NEEDS_INFO", shipmentId],
          );
          await query(
            `INSERT INTO shipment_events
               (shipment_id, seq, type, from_state, to_state, payload, actor)
             VALUES ($1, 2, $2, $3, $4, $5::jsonb, $6)`,
            [
              shipmentId,
              "order.info_requested",
              "DRAFT",
              "NEEDS_INFO",
              JSON.stringify({
                reason: "Requested delivery deadline is in the past.",
                orderReference,
              }),
              "agent:order",
            ],
          );
          orchestrationSummary = `Order ${orderReference} / Shipment ${shipmentReference} held in NEEDS_INFO because deadline is in the past.`;
        } else {
          // Canonical step 2: order.validate (DRAFT -> VALIDATED)
          if (orderId) {
            await query(`UPDATE orders SET state = $1 WHERE id = $2`, [
              "VALIDATED",
              orderId,
            ]).catch(() => {});
          }
          await query(
            `UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`,
            ["VALIDATED", shipmentId],
          );
          await query(
            `INSERT INTO shipment_events
               (shipment_id, seq, type, from_state, to_state, payload, actor)
             VALUES ($1, 2, $2, $3, $4, $5::jsonb, $6)`,
            [
              shipmentId,
              "order.validated",
              "DRAFT",
              "VALIDATED",
              JSON.stringify({
                orderReference,
                weight_kg: planEstimate.weightKg,
                quantity,
                validated_by: "ts-deterministic-gate",
              }),
              "agent:order",
            ],
          );

          // Canonical step 3: warehouse.allocate (VALIDATED -> ALLOCATED | EXCEPTION)
          const neededQty = Math.max(1, Math.round(quantity));
          const stockRows = await query<{
            warehouse_id?: string | null;
            warehouse: string;
            city?: string | null;
            handles_hazmat?: boolean;
            handles_reefer?: boolean;
            dispatch_lead_hours?: number | string | null;
            sku: string;
            on_hand: number | string;
            reserved: number | string;
            available?: number | string;
          }>(
            `SELECT w.id AS warehouse_id,
                    w.code AS warehouse,
                    l.city AS city,
                    w.handles_hazmat,
                    w.handles_reefer,
                    w.dispatch_lead_hours,
                    i.sku,
                    i.on_hand,
                    i.reserved,
                    (i.on_hand - i.reserved) AS available
               FROM inventory i
               JOIN warehouses w ON w.id = i.warehouse_id
               LEFT JOIN locations l ON l.id = w.location_id
              WHERE w.active
                AND upper(i.sku) = upper($1)
                AND (i.on_hand - i.reserved) > 0
              ORDER BY (lower(COALESCE(l.city, '')) = lower($2)) DESC,
                       (i.on_hand - i.reserved) DESC,
                       w.dispatch_lead_hours ASC`,
            ["DEFAULT", structured.originCity ?? ""],
          ).catch(() => []);

          const compliantRows = stockRows.filter((row) => {
            if (structured.hazmat && row.handles_hazmat === false) return false;
            if (structured.reefer && row.handles_reefer === false) return false;
            return Number(row.available ?? Number(row.on_hand) - Number(row.reserved)) > 0;
          });
          const candidateStock = compliantRows.length > 0 ? compliantRows : stockRows;
          const totalAvailable = candidateStock.reduce(
            (sum, row) =>
              sum + Math.max(0, Number(row.available ?? Number(row.on_hand) - Number(row.reserved))),
            0,
          );

          let finalAllocState: "ALLOCATED" | "EXCEPTION" = "ALLOCATED";
          let allocationSummary = `Allocated staging & dispatch slot in ${structured.originCity} for ${planEstimate.weightKg}kg payload.`;

          if (stockRows.length > 0 && totalAvailable < neededQty) {
            finalAllocState = "EXCEPTION";
            allocationSummary = `Inventory shortfall: ${totalAvailable} of ${neededQty} units available for SKU DEFAULT.`;
            if (orderId) {
              await query(`UPDATE orders SET state = $1 WHERE id = $2`, [
                "EXCEPTION",
                orderId,
              ]).catch(() => {});
            }
            await query(
              `UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`,
              ["EXCEPTION", shipmentId],
            );
            await query(
              `INSERT INTO shipment_events
                 (shipment_id, seq, type, from_state, to_state, payload, actor)
               VALUES ($1, 3, $2, $3, $4, $5::jsonb, $6)`,
              [
                shipmentId,
                "warehouse.allocation_short",
                "VALIDATED",
                "EXCEPTION",
                JSON.stringify({
                  sku: "DEFAULT",
                  needed: neededQty,
                  available: totalAvailable,
                  shortfall: neededQty - totalAvailable,
                }),
                "agent:warehouse",
              ],
            );
            await query(
              `INSERT INTO exceptions
                 (shipment_id, kind, severity, state, detected_by, summary, detail)
               VALUES ($1, 'ALLOCATION_SHORT', 'HIGH', 'OPEN', 'agent:warehouse', $2, $3::jsonb)
               ON CONFLICT DO NOTHING`,
              [
                shipmentId,
                allocationSummary,
                JSON.stringify({
                  sku: "DEFAULT",
                  needed: neededQty,
                  available: totalAvailable,
                  shortfall: neededQty - totalAvailable,
                }),
              ],
            ).catch(() => {});
            await query(
              `INSERT INTO work_items (shipment_id, kind, state, payload, priority, dedupe_key)
               VALUES ($1, 'exception.investigate', 'PENDING', $2::jsonb, 10, $3)
               ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
              [
                shipmentId,
                JSON.stringify({ sourceChannel: input.sourceChannel, kind: "ALLOCATION_SHORT" }),
                `exc:${shipmentId}:ALLOCATION_SHORT`,
              ],
            );
          } else {
            const reservedLines: Array<{ warehouse: string; quantity: number }> = [];
            let remaining = neededQty;

            if (candidateStock.length > 0) {
              for (const line of candidateStock) {
                if (remaining <= 0) break;
                const lineAvail = Math.max(
                  0,
                  Number(line.available ?? Number(line.on_hand) - Number(line.reserved)),
                );
                const take = Math.min(remaining, lineAvail);
                if (take <= 0) continue;

                const heldWh = line.warehouse_id
                  ? await query<{ warehouse_id: string }>(
                      `UPDATE inventory
                          SET reserved = reserved + $1, updated_at = now()
                        WHERE warehouse_id = $2
                          AND upper(sku) = upper($3)
                          AND (on_hand - reserved) >= $1
                       RETURNING warehouse_id`,
                      [take, line.warehouse_id, line.sku],
                    )
                  : await query<{ warehouse: string }>(
                      `UPDATE inventory
                          SET reserved = reserved + $1
                        WHERE warehouse = $2 AND sku = $3`,
                      [take, line.warehouse, line.sku],
                    );

                if (heldWh.length > 0) {
                  if (line.warehouse_id) {
                    await query(
                      `INSERT INTO inventory_reservations (shipment_id, warehouse_id, sku, quantity, state)
                       VALUES ($1, $2, $3, $4, 'HELD')
                       ON CONFLICT (shipment_id, warehouse_id, sku) WHERE state = 'HELD' DO NOTHING`,
                      [shipmentId, line.warehouse_id, line.sku, take],
                    );
                  }
                  reservedLines.push({ warehouse: line.warehouse, quantity: take });
                  remaining -= take;
                }
              }
            }

            if (candidateStock.length > 0 && remaining > 0) {
              // Concurrent reservation consumed stock between check and hold;
              // release any partial hold from this call before flagging contention.
              if (reservedLines.length > 0) {
                for (const rl of reservedLines) {
                  const matched = candidateStock.find((c) => c.warehouse === rl.warehouse);
                  if (matched?.warehouse_id) {
                    await query(
                      `UPDATE inventory
                          SET reserved = GREATEST(0, reserved - $1), updated_at = now()
                        WHERE warehouse_id = $2 AND upper(sku) = upper($3)`,
                      [rl.quantity, matched.warehouse_id, matched.sku],
                    ).catch(() => {});
                  }
                }
                await query(
                  `UPDATE inventory_reservations
                      SET state = 'RELEASED', updated_at = now()
                    WHERE shipment_id = $1 AND state = 'HELD'`,
                  [shipmentId],
                ).catch(() => {});
              }
              finalAllocState = "EXCEPTION";
              allocationSummary = `Concurrent stock contention prevented reserving ${neededQty} unit(s) for SKU DEFAULT.`;
              await query(
                `UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`,
                ["EXCEPTION", shipmentId],
              );
              await query(
                `INSERT INTO shipment_events
                   (shipment_id, seq, type, from_state, to_state, payload, actor)
                 VALUES ($1, 3, $2, $3, $4, $5::jsonb, $6)`,
                [
                  shipmentId,
                  "warehouse.allocation_short",
                  "VALIDATED",
                  "EXCEPTION",
                  JSON.stringify({ sku: "DEFAULT", needed: neededQty, reason: allocationSummary }),
                  "agent:warehouse",
                ],
              );
            } else {
              const allocPayload = {
                sku: "DEFAULT",
                quantity: neededQty,
                lines: reservedLines,
                meets_deadline: planEstimate.meetsDeadline,
                rationale:
                  reservedLines.length > 0
                    ? `Reserved ${neededQty} unit(s) across ${reservedLines.map((l) => `${l.warehouse} (${l.quantity})`).join(", ")}`
                    : `No warehouse SKU stock rows configured in workspace; staged ${neededQty} unit(s) for dispatch`,
                reserved_at: new Date().toISOString(),
              };
              allocationSummary = allocPayload.rationale;
              if (orderId) {
                await query(`UPDATE orders SET state = $1 WHERE id = $2`, [
                  "ALLOCATED",
                  orderId,
                ]).catch(() => {});
              }
              await query(
                `UPDATE shipments SET state = $1, allocation = $2::jsonb, updated_at = now() WHERE id = $3`,
                ["ALLOCATED", JSON.stringify(allocPayload), shipmentId],
              );
              await query(
                `INSERT INTO shipment_events
                   (shipment_id, seq, type, from_state, to_state, payload, actor)
                 VALUES ($1, 3, $2, $3, $4, $5::jsonb, $6)`,
                [
                  shipmentId,
                  "warehouse.allocation_reserved",
                  "VALIDATED",
                  "ALLOCATED",
                  JSON.stringify(allocPayload),
                  "agent:warehouse",
                ],
              );

              // Always enqueue wpcargo.sync for external portal synchronization
              await query(
                `INSERT INTO work_items (shipment_id, kind, state, payload, priority, dedupe_key)
                 VALUES ($1, 'wpcargo.sync', 'PENDING', $2::jsonb, 20, $3)
                 ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
                [
                  shipmentId,
                  JSON.stringify({
                    sourceChannel: input.sourceChannel,
                    orderReference,
                    customerName: rawOrder.customerName,
                    customerEmail: rawOrder.customerEmail,
                  }),
                  `wpcargo:${shipmentId}`,
                ],
              );

              // Run LangGraph Supervisor-Worker fulfillment directly for interactive web form &
              // conversational orders (NO competing `planning.plan` work_item unless LangGraph fails
              // or caller explicitly requested background mode -> eliminates TS/Python race condition!).
              let langGraphCompleted = false;
              if (
                shipmentId &&
                orderReference &&
                shipmentReference &&
                (input.mode === "sync_orchestrate" || isConversationalSupport)
              ) {
                try {
                  const graphOut = await continueShipmentWithLangGraph({
                    orgId: effectiveOrgId,
                    actorEmail: input.actorEmail,
                    sourceChannel: input.sourceChannel,
                    contactId: input.contactId ?? null,
                    externalId: input.externalId ?? null,
                    orderId,
                    orderReference,
                    shipmentId,
                    shipmentReference,
                    orderInput: {
                      customerName: rawOrder.customerName,
                      customerEmail: rawOrder.customerEmail,
                      customerPhone: structured.shipperPhone ?? null,
                      originCity: structured.originCity ?? "",
                      originAddress: structured.originAddress ?? null,
                      originCountry: structured.originCountry ?? null,
                      destinationCity: structured.destinationCity ?? "",
                      destinationAddress: structured.destinationAddress ?? null,
                      destinationCountry: structured.destinationCountry ?? null,
                      cargoDescription: rawOrder.cargoDescription,
                      weightKg: planEstimate.weightKg,
                      quantity,
                      preferredMode: planEstimate.mode,
                      deadlineIso: planEstimate.deadlineIso,
                      hazmat: Boolean(structured.hazmat),
                      reefer: Boolean(structured.reefer),
                      hsCode: structured.hsCode ?? null,
                      incoterm: structured.incoterm ?? null,
                      currency: planEstimate.currency,
                      notes: structured.notes ?? null,
                    },
                  });
                  orchestrationSummary = graphOut.finalSummary || orchestrationSummary;
                  langGraphCompleted = true;
                } catch (err) {
                  console.warn(
                    "[Autonomous] LangGraph fulfillment fallback to background queue:",
                    err instanceof Error ? err.message : String(err),
                  );
                }
              }

              if (!langGraphCompleted) {
                await query(
                  `INSERT INTO work_items (shipment_id, kind, state, payload, priority, dedupe_key)
                   VALUES ($1, 'planning.plan', 'PENDING', $2::jsonb, 10, $3)
                   ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
                  [
                    shipmentId,
                    JSON.stringify({
                      sourceChannel: input.sourceChannel,
                      orderReference,
                      shipmentReference,
                    }),
                    `plan:${shipmentId}`,
                  ],
                );
              }
            }
          }

          if (!orchestrationSummary) {
            orchestrationSummary = `Order ${orderReference} and Shipment ${shipmentReference} were created. Route planning and WPCargo synchronization were queued.`;
          }
        }
      }

      if (input.contactId && shipmentId) {
        await query(
          `UPDATE channel_contacts
              SET last_shipment_id = $1, draft = NULL, last_seen_at = now()
            WHERE id = $2`,
          [shipmentId, input.contactId],
        );
      }
    } else if (
      input.contactId &&
      (intent === "NEW_ORDER" ||
        input.intentHint === "NEW_ORDER" ||
        Boolean(
          structured.originCity ||
            structured.destinationCity ||
            structured.cargoDescription ||
            structured.weightKg ||
            structured.quantity,
        ))
    ) {
      // Partial order or multi-turn booking memory: persist accumulated fields on channel_contacts.draft
      const missing: string[] = [];
      if (!structured.originCity) missing.push("originCity");
      if (!structured.destinationCity) missing.push("destinationCity");
      if (!structured.cargoDescription) missing.push("cargoDescription");
      if (
        !(typeof structured.weightKg === "number" && structured.weightKg > 0) &&
        !(typeof structured.quantity === "number" && structured.quantity > 0)
      ) {
        missing.push("weightKg");
      }
      const draftObj = {
        origin: structured.originCity ?? null,
        destination: structured.destinationCity ?? null,
        cargo: structured.cargoDescription ?? null,
        weight_kg: structured.weightKg ?? null,
        quantity: structured.quantity ?? null,
        preferred_mode: structured.preferredMode ?? null,
        customer_name: structured.customerName ?? null,
        receiver_name: structured.receiverName ?? null,
        hazmat: Boolean(structured.hazmat),
        reefer: Boolean(structured.reefer),
        active_intent: "NEW_ORDER",
        missing,
        updated_via: input.sourceChannel,
        updated_at: new Date().toISOString(),
      };
      await query(
        `UPDATE channel_contacts SET draft = $1::jsonb, last_seen_at = now() WHERE id = $2`,
        [JSON.stringify(draftObj), input.contactId],
      );
      draftSaved = true;
      startedWork = true;
    }

    if (
      (intent === "PLANNING_ROUTING" || intent === "SHIPMENT_ACTION") &&
      shipmentId &&
      !canCreateOrderAndShipment
    ) {
      const planUpdate = {
        reroute_requested: intent === "PLANNING_ROUTING",
        action_requested: intent === "SHIPMENT_ACTION",
        requested_via: input.sourceChannel,
        ...(structured.preferredMode ? { preferred_mode: structured.preferredMode } : {}),
        routing_notes: structured.notes || input.message.slice(0, 240),
        routing_solver: "autonomous-orchestrator",
        requested_at: new Date().toISOString(),
      };
      await query(
        `UPDATE shipments
            SET plan = COALESCE(plan, '{}'::jsonb) || $1::jsonb,
                updated_at = now()
          WHERE id = $2`,
        [JSON.stringify(planUpdate), shipmentId],
      );
      await query(
        `INSERT INTO shipment_events
           (shipment_id, seq, type, from_state, to_state, payload, actor)
         VALUES (
           $1,
           (SELECT COALESCE(MAX(seq), 0) + 1 FROM shipment_events WHERE shipment_id = $1),
           $2, $3, $4, $5::jsonb, $6
         )`,
        [
          shipmentId,
          intent === "PLANNING_ROUTING"
            ? "route.replan_requested"
            : "shipment.action_requested",
          null,
          null,
          JSON.stringify({
            sourceChannel: input.sourceChannel,
            message: input.message.slice(0, 300),
            delegatedAgents,
          }),
          "agent:orchestrator",
        ],
      );
      if (intent === "PLANNING_ROUTING") {
        await query(
          `INSERT INTO work_items (shipment_id, kind, state, payload, priority, dedupe_key)
           VALUES ($1, 'planning.plan', 'PENDING', $2::jsonb, 10, $3)
           ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
          [
            shipmentId,
            JSON.stringify({
              sourceChannel: input.sourceChannel,
              preferredMode: structured.preferredMode ?? null,
              notes: structured.notes || input.message.slice(0, 240),
            }),
            `replan:${shipmentId}:${Math.floor(Date.now() / 15000)}`,
          ],
        );
      }
      startedWork = true;
    }

    if (intent === "EXCEPTION_REPORT" && shipmentId) {
      const summary = input.message.slice(0, 300);
      await query(
        `INSERT INTO exceptions (shipment_id, kind, severity, detected_by, summary, detail)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (shipment_id, kind) WHERE state NOT IN ('RESOLVED', 'ABANDONED')
         DO UPDATE SET summary = EXCLUDED.summary,
                       detail = EXCLUDED.detail,
                       updated_at = now()`,
        [
          shipmentId,
          "CUSTOMER_REPORTED",
          "HIGH",
          "autonomous_intake",
          summary,
          JSON.stringify({
            sourceChannel: input.sourceChannel,
            summary,
          }),
        ],
      );
      await query(
        `INSERT INTO shipment_events
           (shipment_id, seq, type, from_state, to_state, payload, actor)
         VALUES (
           $1,
           (SELECT COALESCE(MAX(seq), 0) + 1 FROM shipment_events WHERE shipment_id = $1),
           $2, $3, $4, $5::jsonb, $6
         )`,
        [
          shipmentId,
          "exception.reported",
          null,
          null,
          JSON.stringify({
            sourceChannel: input.sourceChannel,
            message: summary,
          }),
          "agent:orchestrator",
        ],
      );
      await query(
        `INSERT INTO work_items (shipment_id, kind, state, payload, priority, dedupe_key)
         VALUES ($1, 'exception.investigate', 'PENDING', $2::jsonb, 5, $3)
         ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
        [
          shipmentId,
          JSON.stringify({
            sourceChannel: input.sourceChannel,
            kind: "CUSTOMER_REPORTED",
            summary,
          }),
          `exc-inv:${shipmentId}:${Math.floor(Date.now() / 15000)}`,
        ],
      );
      startedWork = true;
    }

    const hasUnresolvedTargetReference = Boolean(requestedReference && !shipmentId);

    // Record work delegation ledger items for the queue & support delegation views
    const shouldCreateDelegationWork =
      startedWork ||
      (!hasUnresolvedTargetReference && intent !== "TRACKING_INQUIRY") ||
      (input.sourceChannel !== "WIDGET" && Boolean(shipmentId));
    if (shouldCreateDelegationWork) {
      startedWork = true;
      const effectiveIntentForKind = orderReference ? "NEW_ORDER" : intent;
      const workKind =
        input.sourceChannel === "WHATSAPP" ||
          input.sourceChannel === "TELEGRAM" ||
          input.sourceChannel === "WIDGET" ||
          input.sourceChannel === "WEBSITE_CHAT"
          ? `support.delegated_${effectiveIntentForKind.toLowerCase()}`
          : `autonomous.${effectiveIntentForKind.toLowerCase()}`;

      await query(
        `INSERT INTO work_items (shipment_id, kind, state, payload, priority, dedupe_key)
         VALUES ($1, $2, 'DONE', $3::jsonb, 10, $4)
         ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
        [
          shipmentId,
          workKind,
          JSON.stringify({
            sourceChannel: input.sourceChannel,
            intent: effectiveIntentForKind,
            orderReference,
            shipmentReference,
            delegatedAgents,
          }),
          `auto:${workKind}:${shipmentReference ?? input.externalId ?? "global"}:${Math.floor(Date.now() / 5000)}`,
        ],
      );
    }

    await recordAudit({
      actor: input.actorEmail || input.externalId || input.sourceChannel.toLowerCase(),
      actorType:
        input.sourceChannel === "EXTERNAL_API" ||
          input.sourceChannel === "WHATSAPP" ||
          input.sourceChannel === "TELEGRAM"
          ? "INTEGRATION"
          : "AGENT",
      orgId: effectiveOrgId,
      action: `AUTONOMOUS_${orderReference ? "NEW_ORDER" : intent}`,
      entityType: shipmentReference ?? orderReference ?? input.sourceChannel,
      after: {
        sourceChannel: input.sourceChannel,
        intent: orderReference ? "NEW_ORDER" : intent,
        orderReference,
        shipmentReference,
        delegatedAgents,
      },
    });

    // Orchestrate with Gemini AI Orchestrator Agent (sync for forms/APIs, background for support chat)
    const orchestratorPrompt = [
      `Autonomous intake via ${input.sourceChannel} (${orderReference ? "NEW_ORDER" : intent}).`,
      shipmentReference ? `Target shipment: ${shipmentReference}.` : "",
      orderReference ? `Order reference: ${orderReference}.` : "",
      structured.originCity && structured.destinationCity
        ? `Lane: ${structured.originCity} -> ${structured.destinationCity}.`
        : "",
      `Delegated specialists: ${delegatedAgents.join(", ")}.`,
      `Request: ${input.message.slice(0, 500)}`,
    ]
      .filter(Boolean)
      .join(" ");

    if (input.mode === "sync_orchestrate" && getServerGeminiKey()) {
      try {
        const execOut = await executeAgentTask({
          agentId: "orchestrator",
          task: orchestratorPrompt,
          reference: shipmentReference ?? undefined,
          actorEmail: input.actorEmail ?? "autonomous@control-tower",
          timeoutMs: 45_000,
          specialistIds: delegatedAgents,
        });
        orchestrationSummary = execOut.result.summary;
      } catch (err) {
        aiWarning = classifyGeminiError(err).message;
        scheduleBackgroundAgent({
          workflow: "background.orchestrate",
          orgId: effectiveOrgId,
          reference: shipmentReference ?? undefined,
          task: orchestratorPrompt,
          actorEmail: input.actorEmail ?? "autonomous@control-tower",
          specialistIds: delegatedAgents,
          workKind: `autonomous.${(orderReference ? "NEW_ORDER" : intent).toLowerCase()}`,
          cooldownMs: 5_000,
        });
      }
    } else if (
      getServerGeminiKey() &&
      (startedWork || (!hasUnresolvedTargetReference && intent !== "TRACKING_INQUIRY"))
    ) {
      scheduleBackgroundAgent({
        workflow: "background.orchestrate",
        orgId: effectiveOrgId,
        reference: shipmentReference ?? undefined,
        task: orchestratorPrompt,
        actorEmail: input.actorEmail ?? "autonomous@control-tower",
        specialistIds: delegatedAgents,
        workKind: `autonomous.${(orderReference ? "NEW_ORDER" : intent).toLowerCase()}`,
        cooldownMs: orderReference ? 0 : 10_000,
      });
    }
  });

  return {
    intent: orderReference ? "NEW_ORDER" : intent,
    startedWork,
    orderReference,
    shipmentReference,
    shipmentId,
    delegatedAgents,
    draftSaved,
    orchestrationSummary,
    aiWarning,
  };
}

export interface OmnichannelSupportTurnResult {
  ok: boolean;
  forbidden?: boolean;
  reply?: string;
  reference?: string | null;
  orderReference?: string | null;
  shouldEscalate?: boolean;
  autonomous?: AutonomousDispatchResult;
  error?: string;
}

interface ConversationDraftMemory {
  originCity: string | null;
  destinationCity: string | null;
  cargoDescription: string | null;
  weightKg: number | null;
  quantity: number | null;
  preferredMode: string | null;
  customerName: string | null;
  receiverName: string | null;
  hazmat: boolean;
  reefer: boolean;
  activeIntent: string | null;
}

function sanitizeCustomerFacingReply(text: string): string {
  return text
    .replace(
      /\b(?:our\s+)?(?:autonomous\s+)?orchestrat(?:or|ion)\s+agent\b/gi,
      "our team",
    )
    .replace(/\b(?:the\s+)?orchestrat(?:or|ion)\s+agent\b/gi, "our team")
    .replace(/\bour\s+our\s+team\b/gi, "our team");
}

function accumulateConversationMemory({
  storedDraft,
  history,
  currentMessage,
  currentExtracted,
  displayName,
}: {
  storedDraft: Record<string, unknown> | null;
  history: Array<{ role: string; text: string }>;
  currentMessage: string;
  currentExtracted: Partial<AutonomousStructuredInput> & { shipmentReference?: string };
  displayName?: string | null;
}): ConversationDraftMemory {
  const cleanDisplayName =
    displayName &&
    !/^(Customer|Telegram\s+\d+|WhatsApp\s+\d+|Widget\s+|hub-sandbox|portal:)/i.test(
      displayName.trim(),
    )
      ? displayName.trim()
      : null;

  const mem: ConversationDraftMemory = {
    originCity:
      typeof storedDraft?.origin === "string"
        ? cleanExtractedCity(storedDraft.origin)
        : null,
    destinationCity:
      typeof storedDraft?.destination === "string"
        ? cleanExtractedCity(storedDraft.destination)
        : null,
    cargoDescription:
      typeof storedDraft?.cargo === "string"
        ? cleanExtractedCargo(storedDraft.cargo)
        : null,
    weightKg:
      typeof storedDraft?.weight_kg === "number" && Number.isFinite(storedDraft.weight_kg)
        ? storedDraft.weight_kg
        : null,
    quantity:
      typeof storedDraft?.quantity === "number" && Number.isFinite(storedDraft.quantity)
        ? storedDraft.quantity
        : null,
    preferredMode:
      typeof storedDraft?.preferred_mode === "string" && storedDraft.preferred_mode.trim()
        ? storedDraft.preferred_mode.trim()
        : null,
    customerName:
      (typeof storedDraft?.customer_name === "string" && storedDraft.customer_name.trim()
        ? storedDraft.customer_name.trim()
        : null) ?? cleanDisplayName,
    receiverName:
      typeof storedDraft?.receiver_name === "string" && storedDraft.receiver_name.trim()
        ? storedDraft.receiver_name.trim()
        : null,
    hazmat: Boolean(storedDraft?.hazmat),
    reefer: Boolean(storedDraft?.reefer),
    activeIntent:
      typeof storedDraft?.active_intent === "string" ? storedDraft.active_intent : null,
  };

  // Only scan recent history turns AFTER the most recent completed booking confirmation in this thread
  let startIdx = 0;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const t = history[i];
    if (
      t.role === "agent" &&
      /\b(PO-\d{4}-\d{3,6}|queued under shipment LG-\d+|Shipment LG-\d+.*Order PO-)/i.test(
        t.text,
      )
    ) {
      startIdx = i + 1;
      break;
    }
  }

  const unbookedSlice = history.slice(startIdx);
  for (const turn of unbookedSlice) {
    if (turn.role !== "customer") continue;
    const ext = extractOrderFieldsFromText(turn.text);
    if (ext.originCity) mem.originCity = ext.originCity;
    if (ext.destinationCity) mem.destinationCity = ext.destinationCity;
    if (ext.cargoDescription) mem.cargoDescription = ext.cargoDescription;
    if (ext.weightKg) mem.weightKg = ext.weightKg;
    if (ext.quantity) mem.quantity = ext.quantity;
    if (ext.preferredMode) mem.preferredMode = ext.preferredMode;
    if (ext.customerName) mem.customerName = ext.customerName;
    if (ext.receiverName) mem.receiverName = ext.receiverName;
    if (ext.hazmat) mem.hazmat = true;
    if (ext.reefer) mem.reefer = true;
    if (
      /\b(book|booking|new order|new shipment|place order|want to ship|need to ship|wanna send|want to send|need to send|send a new|send an order|send cargo|ship\s+\d+)\b/i.test(
        turn.text,
      )
    ) {
      mem.activeIntent = "NEW_ORDER";
    }
  }

  // Overlay current message extractions
  if (currentExtracted.originCity) mem.originCity = currentExtracted.originCity;
  if (currentExtracted.destinationCity) mem.destinationCity = currentExtracted.destinationCity;
  if (currentExtracted.cargoDescription) mem.cargoDescription = currentExtracted.cargoDescription;
  if (currentExtracted.weightKg) mem.weightKg = currentExtracted.weightKg;
  if (currentExtracted.quantity) mem.quantity = currentExtracted.quantity;
  if (currentExtracted.preferredMode) mem.preferredMode = currentExtracted.preferredMode;
  if (currentExtracted.customerName) mem.customerName = currentExtracted.customerName;
  if (currentExtracted.receiverName) mem.receiverName = currentExtracted.receiverName;
  if (currentExtracted.hazmat) mem.hazmat = true;
  if (currentExtracted.reefer) mem.reefer = true;

  const prevAgentTurn = [...history]
    .reverse()
    .find((t) => t.role === "agent")?.text;

  // Handle short slot-filling replies (e.g. Agent asked "Which city are we picking up from?" and customer replied "Lagos")
  if (!currentExtracted.originCity && !currentExtracted.destinationCity) {
    const shortCityCandidate = cleanExtractedCity(currentMessage);
    if (shortCityCandidate) {
      const askedOrigin =
        prevAgentTurn &&
        /\b(pickup city|origin city|picking up from|pick up from|where from|departing from|pickup location)\b/i.test(
          prevAgentTurn,
        );
      const askedDest =
        prevAgentTurn &&
        /\b(destination city|delivery city|delivering to|deliver to|where to|drop[- ]?off city|destination location)\b/i.test(
          prevAgentTurn,
        );
      if (askedOrigin && !mem.originCity) {
        mem.originCity = shortCityCandidate;
        mem.activeIntent = "NEW_ORDER";
      } else if (askedDest && !mem.destinationCity) {
        mem.destinationCity = shortCityCandidate;
        mem.activeIntent = "NEW_ORDER";
      } else if (mem.activeIntent === "NEW_ORDER") {
        if (!mem.originCity) {
          mem.originCity = shortCityCandidate;
        } else if (!mem.destinationCity && shortCityCandidate.toLowerCase() !== mem.originCity.toLowerCase()) {
          mem.destinationCity = shortCityCandidate;
        }
      }
    }
  }

  // Handle short cargo slot-filling replies when the agent asked what items/cargo the customer is sending
  if (
    !mem.cargoDescription &&
    !currentExtracted.originCity &&
    !currentExtracted.destinationCity &&
    !currentExtracted.shipmentReference
  ) {
    const askedCargo =
      prevAgentTurn &&
      /\b(what\s+(?:items?|cargo|goods|are\s+you\s+sending|would\s+you\s+like\s+to\s+(?:send|ship))|cargo\s+description|what\s+you(?:'re|\s+are)\s+(?:sending|shipping))\b/i.test(
        prevAgentTurn,
      );
    if (askedCargo || (mem.activeIntent === "NEW_ORDER" && mem.originCity && mem.destinationCity)) {
      const strippedWeight = currentMessage
        .replace(/\b\d+(?:\.\d+)?\s*(?:kg|kgs|kilograms?|tons?|tonnes?|lbs?|pounds?)\b/gi, "")
        .trim();
      const cargoCand = cleanExtractedCargo(strippedWeight || currentMessage);
      if (
        cargoCand &&
        !cleanExtractedCity(cargoCand) &&
        !/^(hi|hello|hey|yes|no|ok|okay|thanks|thank you)\b/i.test(cargoCand)
      ) {
        mem.cargoDescription = cargoCand;
        mem.activeIntent = "NEW_ORDER";
      }
    }
  }

  return mem;
}

/**
 * Single omnichannel entry point for the AI Customer Support Agent across:
 * Website Chat (/track & floating widget), WhatsApp, Telegram, and Email.
 * Every inbound message is answered conversationally with full session memory
 * AND routed to our operations team once all booking details are collected.
 */
export async function processOmnichannelSupportTurn({
  sourceChannel,
  externalId,
  displayName,
  message,
  reference,
  orgId,
  actorEmail,
  allowMutations = true,
}: {
  sourceChannel: "WEBSITE_CHAT" | "WIDGET" | "WHATSAPP" | "TELEGRAM" | "GMAIL";
  externalId: string;
  displayName?: string | null;
  message: string;
  reference?: string | null;
  orgId: string | null;
  actorEmail?: string | null;
  allowMutations?: boolean;
}): Promise<OmnichannelSupportTurnResult> {
  const trimmed = message.trim();
  if (!trimmed) {
    return { ok: false, error: "Type a message first." };
  }
  if (trimmed.length > 2000) {
    return { ok: false, error: "Message is too long (max 2000 characters)." };
  }

  if (!orgId || !orgId.trim()) {
    return {
      ok: false,
      error: "Verified workspace context is required for support processing.",
    };
  }
  const effectiveOrgId = assertVerifiedOrgId(
    orgId,
    "processOmnichannelSupportTurn",
  );
  const dbChannel =
    sourceChannel === "WEBSITE_CHAT" ? "WIDGET" : sourceChannel;
  const trimmedRef = reference?.trim().toUpperCase() || null;

  return runWithOrgScope(effectiveOrgId, async () => {
    let shipmentId: string | null = null;
    let resolvedRef: string | null = trimmedRef;

    // Auto-detect shipment reference in message; explicit reference in message overrides sticky session ref
    const extracted = extractOrderFieldsFromText(trimmed);
    const refCandidate = extracted.shipmentReference || resolvedRef || null;
    const callerPassedExplicitRef =
      Boolean(trimmedRef) &&
      (!extracted.shipmentReference || extracted.shipmentReference === trimmedRef);

    if (refCandidate) {
      const found = await query<{ id: string; reference: string }>(
        `SELECT id, reference
           FROM shipments
          WHERE upper(reference) = $1 OR upper(customer_ref) = $1
          LIMIT 1`,
        [refCandidate],
      );
      if (found[0]) {
        shipmentId = found[0].id;
        resolvedRef = found[0].reference;
      } else if (callerPassedExplicitRef) {
        return { ok: false, error: "We could not find that shipment reference." };
      } else {
        resolvedRef = null;
      }
    }

    const contactRes = await query<{
      id: string;
      last_shipment_id: string | null;
      draft: Record<string, unknown> | null;
    }>(
      `INSERT INTO channel_contacts (channel, external_id, display_name, last_shipment_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (org_id, channel, external_id) DO UPDATE
           SET last_seen_at = now(),
               display_name = COALESCE($3, channel_contacts.display_name),
               last_shipment_id = COALESCE($4, channel_contacts.last_shipment_id)
       RETURNING id, last_shipment_id, draft`,
      [dbChannel, externalId, displayName?.trim() || "Customer", shipmentId],
    );

    const contactId = contactRes[0]?.id;
    const storedDraft = contactRes[0]?.draft ?? null;

    // Fetch the most recent 24 messages in chronological order BEFORE inserting the new turn
    // so history manipulation and slot-filling can see the immediately preceding agent question.
    const priorHistoryRows = contactId
      ? await query<{ direction: string; body: string }>(
          `SELECT direction, body
             FROM (
               SELECT direction, body, created_at
                 FROM communications
                WHERE contact_id = $1
                ORDER BY created_at DESC
                LIMIT 24
             ) recent
            ORDER BY created_at ASC`,
          [contactId],
        )
      : [];

    const priorHistory = priorHistoryRows.map((r) => ({
      role: r.direction === "INBOUND" ? "customer" : "agent",
      text: r.body,
    }));

    const preTurnMemory = accumulateConversationMemory({
      storedDraft,
      history: priorHistory,
      currentMessage: trimmed,
      currentExtracted: extracted,
      displayName,
    });

    const isBookingFlowTurn =
      !extracted.shipmentReference &&
      !callerPassedExplicitRef &&
      (preTurnMemory.activeIntent === "NEW_ORDER" ||
        Boolean(extracted.originCity && extracted.destinationCity) ||
        /\b(book|booking|new order|new shipment|create shipment|place order|want to ship|need to ship|wanna send|want to send|need to send|send a new|send an order|send cargo|ship\s+\d+|pickup from|pickup in)\b/i.test(
          trimmed,
        ));

    // Do not bind an old last_shipment_id when the customer is in the middle of booking a new order
    const effectiveShipmentId = isBookingFlowTurn
      ? null
      : (shipmentId ?? (!refCandidate ? (contactRes[0]?.last_shipment_id ?? null) : null));

    if (isBookingFlowTurn && !callerPassedExplicitRef) {
      resolvedRef = null;
    } else if (!resolvedRef && effectiveShipmentId) {
      const refRow = await query<{ reference: string }>(
        `SELECT reference FROM shipments WHERE id = $1`,
        [effectiveShipmentId],
      );
      resolvedRef = refRow[0]?.reference ?? null;
    }

    // Touch channel_connections.last_inbound_at for WhatsApp/Telegram/Widget
    try {
      await query(
        `UPDATE channel_connections SET last_inbound_at = now() WHERE channel = $1`,
        [dbChannel],
      );
    } catch {
      // Non-fatal
    }

    await query(
      `INSERT INTO communications
          (shipment_id, contact_id, channel, direction, body, recipient, state, safety_checked)
       VALUES ($1, $2, $3, 'INBOUND', $4, $5, 'RECEIVED', true)`,
      [effectiveShipmentId, contactId ?? null, dbChannel, trimmed, externalId],
    );

    const history = [...priorHistory, { role: "customer", text: trimmed }];

    const liveDraftForPrompt: Record<string, unknown> = {
      ...(storedDraft ?? {}),
      origin: preTurnMemory.originCity,
      destination: preTurnMemory.destinationCity,
      cargo: preTurnMemory.cargoDescription,
      weight_kg: preTurnMemory.weightKg,
      quantity: preTurnMemory.quantity,
      preferred_mode: preTurnMemory.preferredMode,
      customer_name: preTurnMemory.customerName,
      receiver_name: preTurnMemory.receiverName,
      hazmat: preTurnMemory.hazmat,
      reefer: preTurnMemory.reefer,
      active_intent: isBookingFlowTurn ? "NEW_ORDER" : preTurnMemory.activeIntent,
    };

    let aiReplyText: string | null = null;
    let shouldEscalate = false;
    let escalationReason: string | null = null;
    let handoff: SupportAutonomousHandoff | null = null;
    let aiError: string | null = null;

    if (!getServerGeminiKey()) {
      aiError = "No server AI provider key (NVIDIA_API_KEY / GEMINI_API_KEY) is configured.";
    } else {
      try {
        const aiRes = await runCustomerSupportWithGemini({
          reference: resolvedRef,
          shipmentId: effectiveShipmentId,
          question: trimmed,
          history,
          sourceChannel,
          draftContext: liveDraftForPrompt,
          contactDisplayName: preTurnMemory.customerName ?? displayName ?? null,
        });
        aiReplyText = aiRes.reply ? sanitizeCustomerFacingReply(aiRes.reply) : null;
        shouldEscalate = aiRes.shouldEscalate;
        escalationReason = aiRes.escalationReason;
        handoff = aiRes.autonomousHandoff;
      } catch (err) {
        aiError = classifyGeminiError(err).message;
      }
    }

    // Strictly validate any LLM-populated handoff fields so placeholder words or
    // sentence fragments from the model never pollute originCity, destinationCity, or cargoDescription.
    const mergedOrigin =
      cleanExtractedCity(handoff?.originCity) ||
      preTurnMemory.originCity ||
      null;
    const mergedDestination =
      cleanExtractedCity(handoff?.destinationCity) ||
      preTurnMemory.destinationCity ||
      null;
    const mergedCargo =
      cleanExtractedCargo(handoff?.cargoDescription) ||
      preTurnMemory.cargoDescription ||
      null;
    const mergedWeightKg =
      (typeof handoff?.weightKg === "number" &&
      Number.isFinite(handoff.weightKg) &&
      handoff.weightKg > 0 &&
      handoff.weightKg <= 5_000_000
        ? handoff.weightKg
        : null) ??
      preTurnMemory.weightKg ??
      null;
    // Reject absurd phone-number-like integers (e.g. 08100611016 parsed as 8.1B items)
    const mergedQuantity =
      (typeof handoff?.quantity === "number" &&
      Number.isFinite(handoff.quantity) &&
      handoff.quantity > 0 &&
      handoff.quantity <= 100_000
        ? Math.round(handoff.quantity)
        : null) ??
      (typeof preTurnMemory.quantity === "number" &&
      preTurnMemory.quantity > 0 &&
      preTurnMemory.quantity <= 100_000
        ? Math.round(preTurnMemory.quantity)
        : null);
    const mergedMode =
      handoff?.preferredMode ||
      preTurnMemory.preferredMode ||
      null;
    const mergedCustomerName =
      handoff?.customerName ||
      preTurnMemory.customerName ||
      displayName ||
      null;
    const mergedReceiverName =
      handoff?.receiverName ||
      preTurnMemory.receiverName ||
      extracted.receiverName ||
      null;
    const mergedHazmat = Boolean(
      handoff?.hazmat || preTurnMemory.hazmat || extracted.hazmat,
    );
    const mergedReefer = Boolean(
      handoff?.reefer || preTurnMemory.reefer || extracted.reefer,
    );

    const hasAllBookingDetails = Boolean(
      mergedOrigin &&
        mergedDestination &&
        mergedCargo &&
        ((typeof mergedWeightKg === "number" && mergedWeightKg > 0) ||
          (typeof mergedQuantity === "number" && mergedQuantity > 0)),
    );

    const replyClaimsBooked =
      Boolean(aiReplyText) &&
      /\b(has been booked|have booked|is booked|booking is confirmed|order is confirmed|is now live in the platform|handed.*(?:team|orchestrator)|started processing your (?:order|shipment)|created your (?:order|shipment)|queued for dispatch)\b/i.test(
        aiReplyText!,
      );

    const isNewOrderIntent =
      handoff?.intent === "NEW_ORDER" ||
      isBookingFlowTurn ||
      (Boolean(mergedOrigin && mergedDestination) &&
        !extracted.shipmentReference &&
        !callerPassedExplicitRef &&
        (replyClaimsBooked ||
          handoff?.intent === "PLANNING_ROUTING" ||
          handoff?.intent === "SHIPMENT_ACTION"));

    const effectiveIntentHint: AutonomousIntent | undefined = isNewOrderIntent
      ? "NEW_ORDER"
      : (handoff?.intent ??
        (aiError
          ? classifyAutonomousIntent(trimmed, undefined, {
              originCity: mergedOrigin,
              destinationCity: mergedDestination,
            })
          : undefined));

    const fallbackIntent = classifyAutonomousIntent(trimmed, effectiveIntentHint, {
      originCity: mergedOrigin,
      destinationCity: mergedDestination,
    });
    const isGreeting =
      !isNewOrderIntent &&
      /^(\/(start|help|menu)\b|hi\b|hello\b|hey\b|good\s+(morning|afternoon|evening)\b)/i.test(
        trimmed,
      ) &&
      trimmed.split(/\s+/).length <= 5;
    const isActionableFallback =
      fallbackIntent !== "TRACKING_INQUIRY" ||
      Boolean(mergedOrigin && mergedDestination);

    let fallbackReply: string | null = null;
    if (aiError) {
      if (isGreeting) {
        let activeNote = "";
        if (resolvedRef && effectiveShipmentId) {
          const rows = await query<{
            reference: string;
            state: string;
            origin: Record<string, unknown>;
            destination: Record<string, unknown>;
          }>(
            `SELECT reference, state, origin, destination FROM shipments WHERE id = $1 LIMIT 1`,
            [effectiveShipmentId],
          );
          if (rows[0]) {
            const o = String(rows[0].origin?.city ?? "origin");
            const d = String(rows[0].destination?.city ?? "destination");
            activeNote = `\n\nYour latest shipment ${rows[0].reference} (${o} to ${d}) is currently ${rows[0].state.replace(/_/g, " ")}.`;
          }
        }
        const greetName =
          mergedCustomerName &&
          !/^(Customer|Visitor|Website\s+Visitor|Web\s+Visitor|Telegram\s+\d+|WhatsApp\s+\d+|Widget\s+|hub-sandbox|portal:)/i.test(
            mergedCustomerName,
          )
            ? ` ${mergedCustomerName}`
            : "";
        fallbackReply =
          `Hello${greetName}! Welcome to Logistics Support — I'm here to help with your shipments and bookings.\n\n` +
          `You can:\n` +
          `• Book a shipment (just tell me the pickup city, delivery city, what items you're sending, and the weight)\n` +
          `• Track an active shipment (share a reference like LG-10421)\n` +
          `• Request a route change or report a delivery issue${activeNote}`;
      } else if (fallbackIntent === "TRACKING_INQUIRY" && !refCandidate && !effectiveShipmentId) {
        const recent = await query<{
          reference: string;
          state: string;
          origin: Record<string, unknown>;
          destination: Record<string, unknown>;
        }>(
          `SELECT reference, state, origin, destination FROM shipments ORDER BY updated_at DESC LIMIT 3`,
        );
        if (recent.length > 0) {
          const list = recent
            .map(
              (r) =>
                `• ${r.reference} (${String(r.origin?.city ?? "?")} → ${String(r.destination?.city ?? "?")}): ${r.state.replace(/_/g, " ")}`,
            )
            .join("\n");
          fallbackReply = `I'd be happy to check on your shipment! Please share your tracking reference (for example ${recent[0].reference}), or let me know your pickup city, delivery city, cargo, and weight if you'd like to book a new order.\n\nRecent active shipments:\n${list}`;
        } else {
          fallbackReply =
            "I'm connected and ready to help! Share a shipment reference (e.g. LG-10421) to track cargo, or tell me your pickup city, delivery city, cargo, and weight to book a new shipment.";
        }
      }
    }

    const effectiveAutonomousIntent = isNewOrderIntent
      ? "NEW_ORDER"
      : (effectiveIntentHint ?? fallbackIntent);
    const requiresMutationPermission =
      isNewOrderIntent || effectiveAutonomousIntent !== "TRACKING_INQUIRY";

    if (!allowMutations && requiresMutationPermission) {
      return {
        ok: false,
        forbidden: true,
        error:
          "Your workspace role (VIEWER) is read-only and cannot create or modify orders, shipments, or exceptions.",
      };
    }

    // Dispatch to autonomous backend pipeline (creates order/shipment ONLY when all 4 booking details are present)
    const autonomousResult =
      isGreeting || (aiError && fallbackReply && !isActionableFallback)
        ? {
            intent: "TRACKING_INQUIRY" as AutonomousIntent,
            startedWork: false,
            orderReference: null,
            shipmentReference: resolvedRef,
            shipmentId: effectiveShipmentId,
            delegatedAgents: [] as CoreAgentId[],
            draftSaved: false,
            orchestrationSummary: null,
            aiWarning: aiError,
          }
        : await dispatchToAutonomousAgent({
            sourceChannel,
            intentHint: effectiveIntentHint,
            message: trimmed,
            reference: isNewOrderIntent
              ? null
              : (handoff?.shipmentReference ?? resolvedRef ?? refCandidate),
            contactId: contactId ?? null,
            externalId,
            displayName: mergedCustomerName ?? displayName ?? null,
            orgId: effectiveOrgId,
            actorEmail: actorEmail ?? null,
            mode: "background_orchestrate",
            structured: {
              originCity: mergedOrigin,
              destinationCity: mergedDestination,
              cargoDescription: mergedCargo,
              weightKg: mergedWeightKg,
              quantity: mergedQuantity,
              preferredMode: mergedMode,
              deadlineIso: handoff?.deadlineIso ?? null,
              customerName: mergedCustomerName,
              receiverName: mergedReceiverName,
              receiverPhone: extracted.receiverPhone ?? null,
              shipperName: extracted.shipperName ?? null,
              shipperPhone: extracted.shipperPhone ?? null,
              originAddress: extracted.originAddress ?? null,
              destinationAddress: extracted.destinationAddress ?? null,
              hazmat: mergedHazmat,
              reefer: mergedReefer,
              missingFields: handoff?.missingFields ?? [],
            },
          });

    const lookupRef = autonomousResult.shipmentReference ?? resolvedRef ?? refCandidate;
    const finalShipmentId = autonomousResult.shipmentId ?? effectiveShipmentId;
    const finalRef = finalShipmentId
      ? (autonomousResult.shipmentReference ?? resolvedRef ?? null)
      : null;

    // Build a conversational summary of what has been remembered in multi-turn draft and ask for remaining details
    const formatRememberedDraftPrompt = (): string => {
      const rememberedParts: string[] = [];
      if (mergedOrigin) rememberedParts.push(`pickup in ${mergedOrigin}`);
      if (mergedDestination) rememberedParts.push(`delivery to ${mergedDestination}`);
      if (mergedCargo) rememberedParts.push(`cargo: ${mergedCargo}`);
      if (mergedWeightKg) rememberedParts.push(`${mergedWeightKg} kg`);
      if (mergedQuantity) rememberedParts.push(`${mergedQuantity} unit(s)`);
      if (mergedMode) rememberedParts.push(`${mergedMode} mode`);

      const missingQuestions: string[] = [];
      const hasKnownName = Boolean(
        mergedCustomerName &&
          mergedCustomerName.trim().length >= 2 &&
          !/^(direct customer|customer|user|guest|anonymous|visitor|website\s+visitor|web\s+visitor|telegram(\s+\d+|\s+user)?|whatsapp(\s+\d+|\s+user)?|widget(\s+\w+)?|unknown|needed|missing)$/i.test(
            mergedCustomerName.trim(),
          ),
      );
      if (!hasKnownName) missingQuestions.push("your full name");
      if (!mergedOrigin) missingQuestions.push("the pickup city");
      if (!mergedDestination) missingQuestions.push("the delivery city");
      if (!mergedCargo) missingQuestions.push("what items or cargo you'd like to send");
      if (
        !(typeof mergedWeightKg === "number" && mergedWeightKg > 0) &&
        !(typeof mergedQuantity === "number" && mergedQuantity > 0)
      ) {
        missingQuestions.push("the estimated weight (in kg) or quantity");
      }

      const prefix = rememberedParts.length
        ? `I've noted your booking details so far (${rememberedParts.join(", ")}). `
        : "I'd be happy to help you book a new shipment! ";

      if (missingQuestions.length === 0) {
        return `${prefix}Could you confirm if you're ready for our team to book this shipment?`;
      }
      if (missingQuestions.length === 1) {
        return `${prefix}Before I log your order with our team, could you share ${missingQuestions[0]}?`;
      }
      const lastQ = missingQuestions[missingQuestions.length - 1];
      const earlierQ = missingQuestions.slice(0, -1).join(", ");
      return `${prefix}To get this logged with our team, could you please share ${earlierQ} and ${lastQ}?`;
    };

    let outboundReply: string;
    if (autonomousResult.orderReference && finalRef) {
      // Order & Shipment were genuinely created in the database after collecting all required details!
      if (aiReplyText) {
        // Strip any hallucinated LG-xxxxx or PO-2026-xxxx that the LLM might have guessed before DB creation
        let sanitizedReply = sanitizeCustomerFacingReply(aiReplyText)
          .replace(/\bLG-\d{4,6}\b/gi, finalRef)
          .replace(/\bPO-\d{4}-\d{3,6}\b/gi, autonomousResult.orderReference);
        if (!sanitizedReply.includes(finalRef) || !sanitizedReply.includes(autonomousResult.orderReference)) {
          sanitizedReply = `${sanitizedReply}\n\nI've passed this to our team — your booking is now live in the platform under Order ${autonomousResult.orderReference} and Shipment ${finalRef} (${mergedOrigin} → ${mergedDestination}, ${mergedCargo}).`;
        }
        outboundReply = sanitizedReply;
      } else {
        outboundReply = `Your booking (${mergedCargo}) from ${mergedOrigin} to ${mergedDestination} has been passed to our team and is now live under Order ${autonomousResult.orderReference} and Shipment ${finalRef}. Route planning and carrier allocation are underway!`;
      }
    } else if (isNewOrderIntent && !hasAllBookingDetails) {
      // Prevent false booking confirmations when any required detail (origin, destination, cargo, or weight/quantity) is still missing
      if (aiReplyText && !replyClaimsBooked) {
        outboundReply = sanitizeCustomerFacingReply(aiReplyText);
      } else {
        outboundReply = formatRememberedDraftPrompt();
      }
    } else if (aiReplyText) {
      outboundReply = replyClaimsBooked
        ? formatRememberedDraftPrompt()
        : sanitizeCustomerFacingReply(aiReplyText);
    } else if (fallbackReply) {
      outboundReply = fallbackReply;
    } else if (lookupRef) {
      // Deterministic allowlisted tracking fallback — never exposes buy rates/margins or internal errors.
      const tracked = await query<{
        reference: string;
        state: string;
        origin: Record<string, unknown> | null;
        destination: Record<string, unknown> | null;
        plan: Record<string, unknown> | null;
        booking: Record<string, unknown> | null;
      }>(
        `SELECT reference, state, origin, destination, plan, booking
           FROM shipments
          WHERE upper(reference) = $1
          LIMIT 1`,
        [lookupRef.toUpperCase()],
      ).catch(() => []);
      const row = tracked[0];
      if (row) {
        const fromCity = String(row.origin?.city ?? row.origin?.address ?? "origin");
        const toCity = String(row.destination?.city ?? row.destination?.address ?? "destination");
        const eta = typeof row.plan?.projected_delivery === "string"
          ? ` Estimated arrival: ${row.plan.projected_delivery}.`
          : "";
        const carrier = typeof row.booking?.carrier_code === "string"
          ? ` Assigned carrier: ${row.booking.carrier_code}.`
          : "";
        outboundReply =
          autonomousResult.intent === "EXCEPTION_REPORT"
            ? `We have logged your issue report for shipment ${row.reference} (${fromCity} to ${toCity}, currently ${row.state.toLowerCase().replace(/_/g, " ")}) and alerted our operations team for immediate review.`
            : `Shipment ${row.reference} (${fromCity} to ${toCity}) is currently ${row.state.toLowerCase().replace(/_/g, " ")}.${carrier}${eta}`;
      } else if (autonomousResult.startedWork && autonomousResult.intent !== "TRACKING_INQUIRY") {
        outboundReply = `Your request (${autonomousResult.intent.toLowerCase().replace(/_/g, " ")}) for shipment ${lookupRef} has been logged and shared with our team.`;
      } else {
        outboundReply = `I couldn't locate shipment ${lookupRef}. Please double-check the reference number, or tell me your pickup city, delivery city, cargo, and weight if you'd like to book a new shipment.`;
      }
    } else if (autonomousResult.startedWork) {
      outboundReply = `Your request (${autonomousResult.intent.toLowerCase().replace(/_/g, " ")}) has been logged and shared with our team.`;
    } else {
      outboundReply =
        "I'm here to help! Share a tracking reference (like LG-82931) to check a shipment, or tell me your pickup city, destination city, cargo, and weight to book a new order.";
    }

    outboundReply = sanitizeCustomerFacingReply(outboundReply);

    await query(
      `INSERT INTO communications
          (shipment_id, contact_id, channel, direction, body, recipient, state, safety_checked)
       VALUES ($1, $2, $3, 'OUTBOUND', $4, $5, 'SENT', true)`,
      [finalShipmentId, contactId ?? null, dbChannel, outboundReply, externalId],
    );

    if (shouldEscalate && contactId) {
      await query(
        `UPDATE channel_contacts
            SET escalated_at = now(), escalation_reason = $1
          WHERE id = $2`,
        [escalationReason ?? "Customer requested escalation", contactId],
      );
    }

    return {
      ok: true,
      reply: outboundReply,
      reference: finalRef,
      orderReference: autonomousResult.orderReference,
      shouldEscalate,
      autonomous: autonomousResult,
    };
  });
}

