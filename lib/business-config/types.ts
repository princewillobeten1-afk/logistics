import type { WorkspaceDepartment } from "@/lib/departments";

export type BusinessTier = "SMALL" | "MEDIUM" | "ENTERPRISE";

export type BusinessArchetype =
  | "COURIER"
  | "REGIONAL_LOGISTICS"
  | "ENTERPRISE_NETWORK"
  | "INTERNATIONAL_FREIGHT"
  | "THIRD_PARTY_LOGISTICS";

export const LOGISTICS_SECTORS = [
  "INTEGRATED_PARCEL_DEDICATED",
  "FREIGHT_BROKERAGE_3PL",
  "LTL_CARRIER",
  "FTL_SPECIALIZED_FLEET",
  "INTERMODAL_DRAYAGE",
  "COLD_CHAIN_WMS",
  "ECOMMERCE_FULFILLMENT_3PL",
  "REGIONAL_LAST_MILE",
  "GLOBAL_FORWARDER_MARITIME",
] as const;

export type LogisticsSector = (typeof LOGISTICS_SECTORS)[number];

export type SectorModuleTab =
  | "tendering"
  | "drayage"
  | "asn"
  | "lastmile"
  | "coldchain"
  | "compliance";

export interface SectorNavItem {
  tab: SectorModuleTab;
  href: string;
  label: string;
}

export const SECTOR_MODULE_MAP: Record<LogisticsSector, SectorNavItem[]> = {
  INTEGRATED_PARCEL_DEDICATED: [
    { tab: "lastmile", href: "/sectors?tab=lastmile", label: "Last-Mile VRP & QA" },
    { tab: "compliance", href: "/sectors?tab=compliance", label: "FTL HOS & LTL Dock" },
  ],
  FREIGHT_BROKERAGE_3PL: [
    { tab: "tendering", href: "/sectors?tab=tendering", label: "Load Tendering" },
  ],
  LTL_CARRIER: [
    { tab: "compliance", href: "/sectors?tab=compliance", label: "LTL Cross-Dock & HOS" },
  ],
  FTL_SPECIALIZED_FLEET: [
    { tab: "compliance", href: "/sectors?tab=compliance", label: "FTL HOS & Compliance" },
  ],
  INTERMODAL_DRAYAGE: [
    { tab: "drayage", href: "/sectors?tab=drayage", label: "Drayage & LFD" },
  ],
  COLD_CHAIN_WMS: [
    { tab: "coldchain", href: "/sectors?tab=coldchain", label: "Cold Chain & IoT" },
  ],
  ECOMMERCE_FULFILLMENT_3PL: [
    { tab: "asn", href: "/sectors?tab=asn", label: "Inbound ASN & OS&D" },
  ],
  REGIONAL_LAST_MILE: [
    { tab: "lastmile", href: "/sectors?tab=lastmile", label: "Last-Mile VRP & QA" },
  ],
  GLOBAL_FORWARDER_MARITIME: [
    { tab: "drayage", href: "/sectors?tab=drayage", label: "Drayage & LFD" },
    { tab: "tendering", href: "/sectors?tab=tendering", label: "Load Tendering" },
  ],
};

/**
 * Returns the deduplicated list of sector-specific sidebar/module items
 * strictly belonging to a workspace's chosen primary + secondary sectors.
 */
export function resolveTenantSectorModules(
  primarySector: LogisticsSector,
  secondarySectors: LogisticsSector[] = [],
): SectorNavItem[] {
  const seen = new Set<SectorModuleTab>();
  const items: SectorNavItem[] = [];
  for (const sector of [primarySector, ...secondarySectors]) {
    const entries = SECTOR_MODULE_MAP[sector] ?? [];
    for (const item of entries) {
      if (!seen.has(item.tab)) {
        seen.add(item.tab);
        items.push(item);
      }
    }
  }
  return items;
}

export interface SectorDefinition {
  key: LogisticsSector;
  segmentNumber: number;
  label: string;
  shortLabel: string;
  description: string;
  defaultArchetype: BusinessArchetype;
  primaryIdentifierLabel: string;
  representativeLeaders: string[];
  defaultFeatures: FeatureKey[];
  benchmarkKpis: string[];
  agentDirectives: string[];
}

export type TransportMode = "ROAD" | "AIR" | "SEA" | "RAIL";

export const FEATURE_KEYS = [
  "CORE_OPERATIONS",
  "FLEET_DISPATCH",
  "WAREHOUSE_WMS",
  "INTERNATIONAL_CUSTOMS",
  "THIRD_PARTY_3PL",
  "AI_AUTONOMOUS_AGENTS",
  "AI_VOICE_COPILOT",
  "BUSINESS_INTELLIGENCE",
  "EXTERNAL_INTEGRATIONS",
  "TACTICS_OPTIMIZATION",
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

export interface FeatureDefinition {
  key: FeatureKey;
  label: string;
  description: string;
  coreRequired?: boolean;
  navHrefs: string[];
}

export const FEATURE_CATALOG: Record<FeatureKey, FeatureDefinition> = {
  CORE_OPERATIONS: {
    key: "CORE_OPERATIONS",
    label: "Core Operations & Tracking",
    description: "Orders, shipments, planning, exceptions, approvals, customers, and live map.",
    coreRequired: true,
    navHrefs: ["/", "/orders", "/shipments", "/planning", "/exceptions", "/approvals", "/map", "/customers"],
  },
  FLEET_DISPATCH: {
    key: "FLEET_DISPATCH",
    label: "Fleet & Driver Dispatch",
    description: "Vehicle capacity assignment, HOS compliance, driver telemetry, and dispatch control.",
    navHrefs: ["/fleet"],
  },
  WAREHOUSE_WMS: {
    key: "WAREHOUSE_WMS",
    label: "Warehouse & Inventory WMS",
    description: "Multi-warehouse inventory tracking, stock turns, cross-docking, and pick/pack instructions.",
    navHrefs: ["/warehouses"],
  },
  INTERNATIONAL_CUSTOMS: {
    key: "INTERNATIONAL_CUSTOMS",
    label: "International Freight & Customs",
    description: "Air/sea container routing, HS code clearance workflows, and export/import documentation.",
    navHrefs: ["/documents"],
  },
  THIRD_PARTY_3PL: {
    key: "THIRD_PARTY_3PL",
    label: "3PL Multi-Client Fulfillment",
    description: "Dedicated client account SLAs, shared warehouse stock segregation, and client reporting.",
    navHrefs: [],
  },
  AI_AUTONOMOUS_AGENTS: {
    key: "AI_AUTONOMOUS_AGENTS",
    label: "Autonomous AI Agent Orchestration",
    description: "Automated order intake, delay investigation, exception escalation, and carrier evaluation.",
    navHrefs: ["/activity", "/queue"],
  },
  AI_VOICE_COPILOT: {
    key: "AI_VOICE_COPILOT",
    label: "Voice Copilot & Live Briefings",
    description: "Real-time bidirectional voice operations assistant over authenticated WebSockets.",
    navHrefs: [],
  },
  BUSINESS_INTELLIGENCE: {
    key: "BUSINESS_INTELLIGENCE",
    label: "Business Intelligence & Executive Analytics",
    description: "Executive KPI comparisons, financial margin analysis, and predictive corridor intelligence.",
    navHrefs: ["/intelligence", "/analytics"],
  },
  EXTERNAL_INTEGRATIONS: {
    key: "EXTERNAL_INTEGRATIONS",
    label: "ERP / TMS / WMS Connectors & EDI",
    description: "SAP, NetSuite, Shopify, EDI X12, SQL sync, and bi-directional webhook ingestion.",
    navHrefs: ["/integrations", "/api-docs"],
  },
  TACTICS_OPTIMIZATION: {
    key: "TACTICS_OPTIMIZATION",
    label: "7-Tactics Logistics Optimization",
    description: "Barcode accuracy, mixed-SKU consolidation, pre-arrival customs, and postponement tracking.",
    navHrefs: ["/tactics"],
  },
};

export const SECTOR_CATALOG: Record<LogisticsSector, SectorDefinition> = {
  INTEGRATED_PARCEL_DEDICATED: {
    key: "INTEGRATED_PARCEL_DEDICATED",
    segmentNumber: 1,
    label: "Integrated Parcel, Express & Dedicated Supply Chain",
    shortLabel: "Integrated & Dedicated",
    description: "Multi-carrier parcel/express networks, dedicated contract carriage, and DSP/ISP fleet operations.",
    defaultArchetype: "ENTERPRISE_NETWORK",
    primaryIdentifierLabel: "Tracking # / Route ID",
    representativeLeaders: ["Amazon Logistics", "UPS", "FedEx", "Ryder", "Penske"],
    defaultFeatures: ["CORE_OPERATIONS", "FLEET_DISPATCH", "WAREHOUSE_WMS", "AI_AUTONOMOUS_AGENTS", "BUSINESS_INTELLIGENCE", "EXTERNAL_INTEGRATIONS"],
    benchmarkKpis: ["On-time delivery >= 98%", "Multi-carrier rate savings 8-15%", "Dedicated fleet utilization >= 85%"],
    agentDirectives: [
      "Rate-shop parcel and express lanes across contracted carriers while enforcing promised delivery windows.",
      "Monitor dedicated route SLA breaches and proactively rebalance overflow capacity.",
    ],
  },
  FREIGHT_BROKERAGE_3PL: {
    key: "FREIGHT_BROKERAGE_3PL",
    segmentNumber: 2,
    label: "Enterprise 3PL, Contract Logistics & Freight Brokerage",
    shortLabel: "Freight Brokerage / 3PL",
    description: "Asset-light truckload/LTL brokerage, managed transportation, and multi-carrier capacity orchestration.",
    defaultArchetype: "THIRD_PARTY_LOGISTICS",
    primaryIdentifierLabel: "Load # / MC # / Rate Con",
    representativeLeaders: ["C.H. Robinson", "GXO", "TQL", "RXO", "Echo", "Loadsmart"],
    defaultFeatures: ["CORE_OPERATIONS", "THIRD_PARTY_3PL", "AI_AUTONOMOUS_AGENTS", "AI_VOICE_COPILOT", "BUSINESS_INTELLIGENCE", "EXTERNAL_INTEGRATIONS"],
    benchmarkKpis: ["Gross margin 14-18%", "Zero double-brokering incidents", "100% 3-way FAP audit before payout"],
    agentDirectives: [
      "Enforce FMCSA authority/bond verification, 72h bank-change lock, and Pickup OTP before releasing any Rate Confirmation.",
      "Execute waterfall load tendering across ranked carriers and trigger Voice Agent check-calls on overdue milestones.",
      "Block carrier AP payout via 3-way FAP audit whenever invoiced amount exceeds rate card tolerance or POD is missing.",
    ],
  },
  LTL_CARRIER: {
    key: "LTL_CARRIER",
    segmentNumber: 3,
    label: "Less-Than-Truckload (LTL) Freight Carrier",
    shortLabel: "LTL Carrier",
    description: "Hub-and-spoke LTL terminal networks, cross-docking, NMFC density rating, and PRO tracking.",
    defaultArchetype: "REGIONAL_LOGISTICS",
    primaryIdentifierLabel: "PRO # / NMFC Class",
    representativeLeaders: ["FedEx Freight", "XPO", "Estes", "ODFL", "Saia", "ArcBest"],
    defaultFeatures: ["CORE_OPERATIONS", "FLEET_DISPATCH", "WAREHOUSE_WMS", "AI_AUTONOMOUS_AGENTS", "EXTERNAL_INTEGRATIONS", "TACTICS_OPTIMIZATION"],
    benchmarkKpis: ["Claims ratio < 0.5%", "NMFC density audit accuracy >= 99%", "On-time terminal cross-dock >= 97%"],
    agentDirectives: [
      "Validate NMFC 13-tier density freight class on every palletized order to prevent reweigh/reclass disputes.",
      "Track PRO numbers across terminal cross-dock legs and flag OS&D damage immediately for claims workflow.",
    ],
  },
  FTL_SPECIALIZED_FLEET: {
    key: "FTL_SPECIALIZED_FLEET",
    segmentNumber: 4,
    label: "Full-Truckload (FTL), Dedicated, Flatbed & Tank Fleet",
    shortLabel: "FTL & Specialized Fleet",
    description: "Asset-based dry van, reefer, flatbed/open-deck, bulk tank, and dedicated tractor-trailer fleets.",
    defaultArchetype: "REGIONAL_LOGISTICS",
    primaryIdentifierLabel: "Load # / Tractor & Trailer #",
    representativeLeaders: ["J.B. Hunt", "Knight-Swift", "Schneider", "Landstar", "KAG", "PS Logistics"],
    defaultFeatures: ["CORE_OPERATIONS", "FLEET_DISPATCH", "AI_AUTONOMOUS_AGENTS", "BUSINESS_INTELLIGENCE", "TACTICS_OPTIMIZATION"],
    benchmarkKpis: ["Empty/deadhead miles < 15%", "Tractor utilization >= 85%", "Zero HOS or overdue PM violations"],
    agentDirectives: [
      "Match empty backhaul corridors within 50km to drive deadhead miles below 15%.",
      "Protect the driver's 14-hour HOS window by flagging dock detention early and applying DOE fuel surcharge formulas.",
    ],
  },
  INTERMODAL_DRAYAGE: {
    key: "INTERMODAL_DRAYAGE",
    segmentNumber: 5,
    label: "Intermodal, Port Drayage & Rail Logistics",
    shortLabel: "Intermodal & Drayage",
    description: "Marine port and Class I rail ramp drayage, chassis pool dispatch, Last Free Day control, and transloading.",
    defaultArchetype: "REGIONAL_LOGISTICS",
    primaryIdentifierLabel: "Container # / Chassis # / LFD",
    representativeLeaders: ["Hub Group", "Evans Delivery", "STG Logistics", "IMC", "RoadOne", "Watco"],
    defaultFeatures: ["CORE_OPERATIONS", "FLEET_DISPATCH", "WAREHOUSE_WMS", "INTERNATIONAL_CUSTOMS", "AI_AUTONOMOUS_AGENTS", "EXTERNAL_INTEGRATIONS"],
    benchmarkKpis: ["Zero avoidable demurrage/detention", "100% gate-out before Last Free Day", "Chassis dwell < 48h"],
    agentDirectives: [
      "Monitor Last Free Day (LFD) countdowns and 4-hour VGM/SI/CY port cutoffs; auto-escalate any container within 24h of LFD.",
      "Audit all steamship/terminal demurrage & detention invoices against FMC 30-day billing rules before approval.",
    ],
  },
  COLD_CHAIN_WMS: {
    key: "COLD_CHAIN_WMS",
    segmentNumber: 6,
    label: "Cold Chain & Temperature-Controlled Warehousing",
    shortLabel: "Cold Chain WMS",
    description: "Multi-zone frozen/chilled warehousing, blast freezing, FEFO lot control, IoT telemetry, and pallet-day billing.",
    defaultArchetype: "THIRD_PARTY_LOGISTICS",
    primaryIdentifierLabel: "LPN / Lot # / Temp Zone",
    representativeLeaders: ["Lineage", "Americold", "USCS", "FreezPak", "Vertical Cold", "Arcadia Cold"],
    defaultFeatures: ["CORE_OPERATIONS", "WAREHOUSE_WMS", "THIRD_PARTY_3PL", "AI_AUTONOMOUS_AGENTS", "BUSINESS_INTELLIGENCE"],
    benchmarkKpis: ["Zero thermal excursion spoilage", "100% FEFO pick compliance", "Pallet-day billing accuracy 100%"],
    agentDirectives: [
      "Enforce strict temperature-zone putaway compatibility (Frozen/Chilled/Ambient) and FEFO lot expiration ordering.",
      "Treat any temperature excursion above threshold as CRITICAL — raise an immediate exception and escalate to operations.",
    ],
  },
  ECOMMERCE_FULFILLMENT_3PL: {
    key: "ECOMMERCE_FULFILLMENT_3PL",
    segmentNumber: 7,
    label: "E-Commerce Fulfillment & Cloud Supply Chain 3PL",
    shortLabel: "E-Com Fulfillment 3PL",
    description: "Distributed DTC/B2B order fulfillment, inbound ASN/WRO receiving, wave picking, 4x6 labels, and RMA returns.",
    defaultArchetype: "THIRD_PARTY_LOGISTICS",
    primaryIdentifierLabel: "Order # / SKU / WRO #",
    representativeLeaders: ["ShipBob", "ShipMonk", "Stord", "Radial/Paxon", "Red Stag", "DCL"],
    defaultFeatures: ["CORE_OPERATIONS", "WAREHOUSE_WMS", "THIRD_PARTY_3PL", "AI_AUTONOMOUS_AGENTS", "EXTERNAL_INTEGRATIONS", "TACTICS_OPTIMIZATION"],
    benchmarkKpis: ["Pick/pack accuracy >= 99.8%", "Same-day ship cutoff >= 99%", "2-day ground coverage >= 90%"],
    agentDirectives: [
      "Optimize serpentine wave picking paths, enforce weight variance checks at packing, and reconcile inbound ASN/WRO discrepancies.",
      "Handle DTC tracking, address fixes, and RMA return triage autonomously across web, WhatsApp, Telegram, and MCP.",
    ],
  },
  REGIONAL_LAST_MILE: {
    key: "REGIONAL_LAST_MILE",
    segmentNumber: 8,
    label: "Regional Parcel & Tech-Enabled Last-Mile Delivery",
    shortLabel: "Regional Last-Mile",
    description: "High-density urban/regional same-day & next-day parcel delivery, multi-stop routing, ePOD, and COD.",
    defaultArchetype: "COURIER",
    primaryIdentifierLabel: "Stop # / Route Batch #",
    representativeLeaders: ["OnTrac", "Veho", "Jitsu", "Better Trucks", "Spee-Dee Delivery"],
    defaultFeatures: ["CORE_OPERATIONS", "FLEET_DISPATCH", "AI_AUTONOMOUS_AGENTS", "EXTERNAL_INTEGRATIONS"],
    benchmarkKpis: ["First-attempt delivery >= 96%", "Stop-density route savings 10-20%", "100% photo/OTP ePOD capture"],
    agentDirectives: [
      "Sequence multi-stop driver batches by corridor density and apply DIM weight pricing (139 divisor) accurately.",
      "Capture photo, signature, GPS, Delivery OTP, and COD settlement on every stop and notify recipients proactively.",
    ],
  },
  GLOBAL_FORWARDER_MARITIME: {
    key: "GLOBAL_FORWARDER_MARITIME",
    segmentNumber: 9,
    label: "Global Freight Forwarder, Air Cargo & Maritime",
    shortLabel: "Forwarder / Air & Ocean",
    description: "International air/ocean forwarding, NVOCC consolidation (MBL/HBL, MAWB/HAWB), customs, and maritime ops.",
    defaultArchetype: "INTERNATIONAL_FREIGHT",
    primaryIdentifierLabel: "MBL / HBL / AWB #",
    representativeLeaders: ["Expeditors", "AIT", "Flexport", "SEKO", "Crane", "Matson", "Crowley"],
    defaultFeatures: ["CORE_OPERATIONS", "INTERNATIONAL_CUSTOMS", "THIRD_PARTY_3PL", "AI_AUTONOMOUS_AGENTS", "BUSINESS_INTELLIGENCE", "EXTERNAL_INTEGRATIONS"],
    benchmarkKpis: ["100% ISF 10+2 & VGM/SI cutoff compliance", "Net margin 3-6%", "Zero customs hold delays"],
    agentDirectives: [
      "Validate Incoterms 2020 (warn on FOB for containers, EXW foreign buyer, CIF minimum insurance) and 6-10 digit HS/HTS codes.",
      "Enforce 4-hour VGM/SI/CY/DOC cutoffs and 24-hour pre-lading ISF 10+2 filings; estimate COGSA/Montreal cargo liability on claims.",
    ],
  },
};

export interface BusinessOperationalProfile {
  businessModel: BusinessArchetype;
  primarySector?: LogisticsSector;
  secondarySectors?: LogisticsSector[];
  employeeCount: number;
  vehicleCount: number;
  warehouseCount: number;
  branchCount: number;
  monthlyShipments: number;
  customerCount: number;
  carrierCount: number;
  transportModes: TransportMode[];
  operatesInternationally: boolean;
  requiresCustomsClearance: boolean;
  managesThirdPartyClients: boolean;
}

export interface RecommendedOperationalConfig {
  defaultSlaHours: number;
  autoApproveLimitMinor: number;
  escalationThresholdMinutes: number;
  recommendedDepartments: WorkspaceDepartment[];
  recommendedFeatures: FeatureKey[];
  multiBranchEnabled: boolean;
  customsWorkflowEnabled: boolean;
  clientPortalReportingEnabled: boolean;
}

export interface BusinessClassificationResult {
  tier: BusinessTier;
  archetype: BusinessArchetype;
  primarySector: LogisticsSector;
  secondarySectors: LogisticsSector[];
  primaryIdentifierLabel: string;
  complexityScore: number;
  complexityBand: "LOW" | "MODERATE" | "HIGH" | "VERY_HIGH";
  rationale: string[];
  recommendedConfig: RecommendedOperationalConfig;
}

export type EntitlementSource = "RECOMMENDED" | "ADMIN_OVERRIDE" | "PLAN";

export interface FeatureEntitlement {
  enabled: boolean;
  source: EntitlementSource;
  updatedBy: string | null;
  updatedAt: string;
}

export type FeatureEntitlementMap = Record<FeatureKey, FeatureEntitlement>;

export interface ApprovedOperationalConfig {
  defaultSlaHours: number;
  autoApproveLimitMinor: number;
  escalationThresholdMinutes: number;
  enabledDepartments: WorkspaceDepartment[];
  multiBranchEnabled: boolean;
  customsWorkflowEnabled: boolean;
  clientPortalReportingEnabled: boolean;
  status: "DRAFT" | "APPROVED";
}

export interface ObservedWorkspaceMetrics {
  activeUsers: number;
  vehicles: number;
  warehouses: number;
  customers: number;
  carriers: number;
  shipments: number;
  orders: number;
}

export interface GrowthReassessment {
  needsReassessment: boolean;
  currentTier: BusinessTier;
  projectedTier: BusinessTier;
  currentComplexityScore: number;
  projectedComplexityScore: number;
  reasons: string[];
  recommendedProfile: BusinessOperationalProfile;
  recommendedClassification: BusinessClassificationResult;
}

export interface GrowthHistoryEntry {
  timestamp: string;
  actor: string;
  fromTier: BusinessTier;
  toTier: BusinessTier;
  fromArchetype: BusinessArchetype;
  toArchetype: BusinessArchetype;
  note: string;
}

export interface WorkspaceConfigurationRecord {
  orgId: string;
  profile: BusinessOperationalProfile;
  classification: BusinessClassificationResult;
  approvedConfig: ApprovedOperationalConfig;
  entitlements: FeatureEntitlementMap;
  growthHistory: GrowthHistoryEntry[];
  approvedBy: string | null;
  approvedAt: string | null;
  updatedAt: string;
}
