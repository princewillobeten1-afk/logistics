import { randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "@/lib/auth";
import {
  classifyBusinessProfile,
  normalizeBusinessProfile,
} from "@/lib/business-config/classifier";
import { saveWorkspaceConfiguration } from "@/lib/business-config/store";
import type { BusinessArchetype, TransportMode } from "@/lib/business-config/types";
import { identityQuery, purgeSimulationOrg, query, queryAs, runWithOrgScope } from "@/lib/db";
import { WORKSPACE_DEPARTMENTS } from "@/lib/departments";
import { processUniversalIngestion } from "@/lib/integrations/engine";
import { createOrgConnector, listOrgConnectors } from "@/lib/integrations/store";
import type { IntegrationConnectorRecord } from "@/lib/local-store";
import { listVoiceCalls } from "@/lib/voice-agent";
import {
  listCarriers,
  listConveyances,
  listCustomers,
  listDrivers,
  listOrders,
  listShipments,
  listWarehouses,
  openApprovals,
  openExceptions,
} from "@/lib/queries";
import { assertSandboxSlug, SANDBOX_SLUG_PREFIX } from "./admin-guard";
import {
  deleteBusinessRecord,
  loadQaState,
  recordQaAdminAudit,
  saveBusinessRecord,
} from "./store";
import type {
  BusinessCategory,
  BusinessTemplateId,
  SandboxEntityCounts,
  SandboxStatus,
  SimulatedBusinessConfig,
  SimulatedBusinessRecord,
} from "./types";

export interface BusinessTemplateSpec {
  id: Exclude<BusinessTemplateId, "custom">;
  code: string;
  label: string;
  tagline: string;
  defaults: SimulatedBusinessConfig;
}

export const BUSINESS_CATEGORIES: Array<{ id: BusinessCategory; label: string; archetype: BusinessArchetype }> = [
  { id: "COURIER_PARCEL", label: "Courier & Parcel Delivery", archetype: "COURIER" },
  { id: "THIRD_PARTY_3PL", label: "Third-Party Logistics (3PL)", archetype: "THIRD_PARTY_LOGISTICS" },
  { id: "FREIGHT_FORWARDING", label: "Freight Forwarding", archetype: "INTERNATIONAL_FREIGHT" },
  { id: "ROAD_TRANSPORT", label: "Road Transportation", archetype: "REGIONAL_LOGISTICS" },
  { id: "AIR_FREIGHT", label: "Air Freight", archetype: "INTERNATIONAL_FREIGHT" },
  { id: "OCEAN_FREIGHT", label: "Ocean Freight", archetype: "INTERNATIONAL_FREIGHT" },
  { id: "WAREHOUSING_DISTRIBUTION", label: "Warehousing & Distribution", archetype: "REGIONAL_LOGISTICS" },
  { id: "SUPPLY_CHAIN_MANAGEMENT", label: "Supply Chain Management", archetype: "ENTERPRISE_NETWORK" },
  { id: "LAST_MILE_DELIVERY", label: "Last-Mile Delivery", archetype: "COURIER" },
  { id: "ECOMMERCE_FULFILLMENT", label: "E-Commerce Fulfillment", archetype: "THIRD_PARTY_LOGISTICS" },
  { id: "COLD_CHAIN_LOGISTICS", label: "Cold-Chain Logistics", archetype: "ENTERPRISE_NETWORK" },
  { id: "MULTIMODAL_TRANSPORT", label: "Multimodal Transportation", archetype: "ENTERPRISE_NETWORK" },
];

export const BUSINESS_TEMPLATES: BusinessTemplateSpec[] = [
  {
    id: "small_courier",
    code: "A",
    label: "Small Courier Business",
    tagline: "Metro parcel fleet, single depot, tight same-day & next-day SLAs.",
    defaults: {
      businessName: "MetroSwift Parcel & Courier",
      businessCategory: "COURIER_PARCEL",
      businessSize: "SMALL",
      templateId: "small_courier",
      archetype: "COURIER",
      employeeCount: 12,
      departmentCount: 3,
      branchCount: 1,
      warehouseCount: 1,
      vehicleCount: 6,
      driverCount: 6,
      carrierCount: 2,
      customerCount: 4,
      supplierCount: 2,
      initialOrderCount: 5,
      initialShipmentCount: 5,
      monthlyShipmentVolume: 450,
      operatingLocations: ["Austin", "Dallas"],
      internationalCoverage: false,
      operatingHours: "Mon-Sat 06:00-20:00",
      transportModes: ["ROAD"],
    },
  },
  {
    id: "medium_logistics",
    code: "B",
    label: "Medium-Sized Logistics Company",
    tagline: "Multi-depot regional trucking & warehouse network with mixed fleet.",
    defaults: {
      businessName: "Heartland Regional Freight & Logistics",
      businessCategory: "ROAD_TRANSPORT",
      businessSize: "MEDIUM",
      templateId: "medium_logistics",
      archetype: "REGIONAL_LOGISTICS",
      employeeCount: 45,
      departmentCount: 6,
      branchCount: 3,
      warehouseCount: 3,
      vehicleCount: 18,
      driverCount: 16,
      carrierCount: 4,
      customerCount: 8,
      supplierCount: 4,
      initialOrderCount: 8,
      initialShipmentCount: 8,
      monthlyShipmentVolume: 3200,
      operatingLocations: ["Chicago", "Indianapolis", "Atlanta", "Memphis"],
      internationalCoverage: false,
      operatingHours: "Mon-Sun 05:00-23:00",
      transportModes: ["ROAD", "RAIL"],
    },
  },
  {
    id: "large_enterprise",
    code: "C",
    label: "Large Logistics Enterprise",
    tagline: "National & cross-border supply chain enterprise with full multi-branch governance.",
    defaults: {
      businessName: "Vanguard Global Supply Chain Corp",
      businessCategory: "SUPPLY_CHAIN_MANAGEMENT",
      businessSize: "ENTERPRISE",
      templateId: "large_enterprise",
      archetype: "ENTERPRISE_NETWORK",
      employeeCount: 180,
      departmentCount: 9,
      branchCount: 6,
      warehouseCount: 5,
      vehicleCount: 30,
      driverCount: 24,
      carrierCount: 6,
      customerCount: 12,
      supplierCount: 8,
      initialOrderCount: 12,
      initialShipmentCount: 12,
      monthlyShipmentVolume: 18500,
      operatingLocations: ["Los Angeles", "Chicago", "New York", "Rotterdam", "Hamburg"],
      internationalCoverage: true,
      operatingHours: "24/7 Continuous Operations",
      transportModes: ["ROAD", "AIR", "SEA", "RAIL"],
    },
  },
  {
    id: "intl_freight",
    code: "D",
    label: "International Freight Forwarding Company",
    tagline: "Air & ocean corridors, HS customs brokerage, and port-to-door handoffs.",
    defaults: {
      businessName: "Meridian Transoceanic Forwarding",
      businessCategory: "FREIGHT_FORWARDING",
      businessSize: "ENTERPRISE",
      templateId: "intl_freight",
      archetype: "INTERNATIONAL_FREIGHT",
      employeeCount: 65,
      departmentCount: 7,
      branchCount: 4,
      warehouseCount: 3,
      vehicleCount: 10,
      driverCount: 10,
      carrierCount: 5,
      customerCount: 7,
      supplierCount: 5,
      initialOrderCount: 7,
      initialShipmentCount: 7,
      monthlyShipmentVolume: 5400,
      operatingLocations: ["Rotterdam", "Shanghai", "Singapore", "Hamburg", "New York"],
      internationalCoverage: true,
      operatingHours: "24/7 Customs & Port Desk",
      transportModes: ["SEA", "AIR", "ROAD"],
    },
  },
  {
    id: "third_party_3pl",
    code: "E",
    label: "Third-Party Logistics Provider (3PL)",
    tagline: "Multi-client fulfillment contracts, segregated SKU stock, and client SLA monitoring.",
    defaults: {
      businessName: "Kestrel Multi-Client 3PL",
      businessCategory: "THIRD_PARTY_3PL",
      businessSize: "MEDIUM",
      templateId: "third_party_3pl",
      archetype: "THIRD_PARTY_LOGISTICS",
      employeeCount: 55,
      departmentCount: 7,
      branchCount: 3,
      warehouseCount: 4,
      vehicleCount: 14,
      driverCount: 12,
      carrierCount: 5,
      customerCount: 10,
      supplierCount: 6,
      initialOrderCount: 9,
      initialShipmentCount: 9,
      monthlyShipmentVolume: 6800,
      operatingLocations: ["Dallas", "Houston", "Atlanta", "Memphis"],
      internationalCoverage: false,
      operatingHours: "Mon-Sat 05:00-22:00",
      transportModes: ["ROAD", "AIR"],
    },
  },
  {
    id: "ecommerce_fulfillment",
    code: "F",
    label: "E-Commerce Fulfillment Business",
    tagline: "High-velocity pick/pack, parcel carrier shopping, returns/RMA, and peak surge handling.",
    defaults: {
      businessName: "ParcelPulse E-Commerce Fulfillment",
      businessCategory: "ECOMMERCE_FULFILLMENT",
      businessSize: "MEDIUM",
      templateId: "ecommerce_fulfillment",
      archetype: "THIRD_PARTY_LOGISTICS",
      employeeCount: 40,
      departmentCount: 5,
      branchCount: 2,
      warehouseCount: 3,
      vehicleCount: 12,
      driverCount: 12,
      carrierCount: 4,
      customerCount: 8,
      supplierCount: 4,
      initialOrderCount: 10,
      initialShipmentCount: 10,
      monthlyShipmentVolume: 12000,
      operatingLocations: ["Newark", "Columbus", "Phoenix"],
      internationalCoverage: false,
      operatingHours: "Mon-Sun 06:00-23:00",
      transportModes: ["ROAD", "AIR"],
    },
  },
  {
    id: "warehouse_distribution",
    code: "G",
    label: "Warehouse & Distribution Company",
    tagline: "High-bay SKU inventory control, cold-chain chambers, cross-docking, and regional linehaul.",
    defaults: {
      businessName: "Summit Cold & Dry Distribution",
      businessCategory: "WAREHOUSING_DISTRIBUTION",
      businessSize: "MEDIUM",
      templateId: "warehouse_distribution",
      archetype: "REGIONAL_LOGISTICS",
      employeeCount: 50,
      departmentCount: 6,
      branchCount: 3,
      warehouseCount: 4,
      vehicleCount: 15,
      driverCount: 14,
      carrierCount: 3,
      customerCount: 6,
      supplierCount: 5,
      initialOrderCount: 7,
      initialShipmentCount: 7,
      monthlyShipmentVolume: 4100,
      operatingLocations: ["Frankfurt", "Munich", "Rotterdam", "Antwerp"],
      internationalCoverage: true,
      operatingHours: "24/7 Cold-Chain Monitoring",
      transportModes: ["ROAD", "RAIL"],
    },
  },
  {
    id: "multimodal_transport",
    code: "H",
    label: "Multimodal Transportation Company",
    tagline: "Synchronized road, rail, air, and ocean corridors with intermodal terminal transfers.",
    defaults: {
      businessName: "InterLink Multimodal Transport",
      businessCategory: "MULTIMODAL_TRANSPORT",
      businessSize: "ENTERPRISE",
      templateId: "multimodal_transport",
      archetype: "ENTERPRISE_NETWORK",
      employeeCount: 110,
      departmentCount: 8,
      branchCount: 5,
      warehouseCount: 4,
      vehicleCount: 20,
      driverCount: 18,
      carrierCount: 6,
      customerCount: 9,
      supplierCount: 6,
      initialOrderCount: 10,
      initialShipmentCount: 10,
      monthlyShipmentVolume: 9400,
      operatingLocations: ["Los Angeles", "Chicago", "Rotterdam", "Singapore", "Miami"],
      internationalCoverage: true,
      operatingHours: "24/7 Intermodal Dispatch",
      transportModes: ["ROAD", "RAIL", "SEA", "AIR"],
    },
  },
];

const CITY_COORDS: Record<string, { country: string; lat: number; lon: number }> = {
  Austin: { country: "US", lat: 30.2672, lon: -97.7431 },
  Dallas: { country: "US", lat: 32.7767, lon: -96.797 },
  Houston: { country: "US", lat: 29.7604, lon: -95.3698 },
  Chicago: { country: "US", lat: 41.8781, lon: -87.6298 },
  Indianapolis: { country: "US", lat: 39.7684, lon: -86.1581 },
  Atlanta: { country: "US", lat: 33.749, lon: -84.388 },
  Memphis: { country: "US", lat: 35.1495, lon: -90.049 },
  "Los Angeles": { country: "US", lat: 34.0522, lon: -118.2437 },
  "New York": { country: "US", lat: 40.7128, lon: -74.006 },
  Newark: { country: "US", lat: 40.7357, lon: -74.1724 },
  Columbus: { country: "US", lat: 39.9612, lon: -82.9988 },
  Phoenix: { country: "US", lat: 33.4484, lon: -112.074 },
  Miami: { country: "US", lat: 25.7617, lon: -80.1918 },
  Rotterdam: { country: "NL", lat: 51.9244, lon: 4.4777 },
  Hamburg: { country: "DE", lat: 53.5511, lon: 9.9937 },
  Frankfurt: { country: "DE", lat: 50.1109, lon: 8.6821 },
  Munich: { country: "DE", lat: 48.1351, lon: 11.582 },
  Antwerp: { country: "BE", lat: 51.2194, lon: 4.4025 },
  Shanghai: { country: "CN", lat: 31.2304, lon: 121.4737 },
  Singapore: { country: "SG", lat: 1.3521, lon: 103.8198 },
  London: { country: "GB", lat: 51.5072, lon: -0.1276 },
  Lagos: { country: "NG", lat: 6.5244, lon: 3.3792 },
};

function cityMeta(city: string) {
  return CITY_COORDS[city] ?? { country: "US", lat: 40.7128, lon: -74.006 };
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeSimulatedBusinessConfig(
  raw: Partial<SimulatedBusinessConfig>,
): SimulatedBusinessConfig {
  const tpl =
    BUSINESS_TEMPLATES.find((t) => t.id === raw.templateId) ?? BUSINESS_TEMPLATES[1];
  const base = tpl.defaults;
  const cat =
    BUSINESS_CATEGORIES.find((c) => c.id === raw.businessCategory) ??
    BUSINESS_CATEGORIES.find((c) => c.id === base.businessCategory) ??
    BUSINESS_CATEGORIES[0];

  const locations =
    Array.isArray(raw.operatingLocations) && raw.operatingLocations.length > 0
      ? raw.operatingLocations.map((s) => String(s).trim()).filter(Boolean).slice(0, 12)
      : base.operatingLocations;

  const modes: TransportMode[] =
    Array.isArray(raw.transportModes) && raw.transportModes.length > 0
      ? (raw.transportModes.filter((m) =>
          ["ROAD", "AIR", "SEA", "RAIL"].includes(String(m).toUpperCase()),
        ) as TransportMode[])
      : base.transportModes;

  const employeeCount = clamp(Number(raw.employeeCount ?? base.employeeCount), 2, 5000);
  const warehouseCount = clamp(Number(raw.warehouseCount ?? base.warehouseCount), 1, 20);
  const vehicleCount = clamp(Number(raw.vehicleCount ?? base.vehicleCount), 1, 80);
  const driverCount = clamp(Number(raw.driverCount ?? base.driverCount), 1, 80);
  const carrierCount = clamp(Number(raw.carrierCount ?? base.carrierCount), 1, 20);
  const customerCount = clamp(Number(raw.customerCount ?? base.customerCount), 1, 40);
  const supplierCount = clamp(Number(raw.supplierCount ?? base.supplierCount), 1, 30);
  const initialOrderCount = clamp(
    Number(raw.initialOrderCount ?? base.initialOrderCount),
    1,
    25,
  );
  const initialShipmentCount = clamp(
    Number(raw.initialShipmentCount ?? initialOrderCount),
    1,
    25,
  );

  return {
    businessName: String(raw.businessName ?? base.businessName).trim().slice(0, 100) || base.businessName,
    businessCategory: cat.id,
    businessSize:
      raw.businessSize === "SMALL" ||
      raw.businessSize === "MEDIUM" ||
      raw.businessSize === "ENTERPRISE"
        ? raw.businessSize
        : base.businessSize,
    templateId: raw.templateId ?? base.templateId,
    archetype: cat.archetype,
    employeeCount,
    departmentCount: clamp(Number(raw.departmentCount ?? base.departmentCount), 1, 10),
    branchCount: clamp(Number(raw.branchCount ?? base.branchCount), 1, 20),
    warehouseCount,
    vehicleCount,
    driverCount,
    carrierCount,
    customerCount,
    supplierCount,
    initialOrderCount,
    initialShipmentCount,
    monthlyShipmentVolume: clamp(
      Number(raw.monthlyShipmentVolume ?? base.monthlyShipmentVolume),
      10,
      500000,
    ),
    operatingLocations: locations.length > 0 ? locations : ["Chicago", "Atlanta"],
    internationalCoverage: Boolean(
      raw.internationalCoverage ?? base.internationalCoverage,
    ),
    operatingHours:
      String(raw.operatingHours ?? base.operatingHours).trim().slice(0, 80) ||
      base.operatingHours,
    transportModes: modes.length > 0 ? modes : ["ROAD"],
  };
}

export async function getSandboxLiveCounts(orgId: string): Promise<SandboxEntityCounts> {
  const [
    users,
    scopedCounts,
    connectors,
    voiceCalls,
  ] = await Promise.all([
    identityQuery<{ id: string }>(`SELECT id FROM users WHERE org_id = $1`, [orgId]).catch(
      () => [],
    ),
    runWithOrgScope(orgId, async () => {
      const [
        warehouses,
        carriers,
        vehicles,
        drivers,
        customers,
        orders,
        shipments,
        exceptions,
        approvals,
      ] = await Promise.all([
        listWarehouses().catch(() => []),
        listCarriers().catch(() => []),
        listConveyances().catch(() => []),
        listDrivers().catch(() => []),
        listCustomers().catch(() => []),
        listOrders().catch(() => []),
        listShipments().catch(() => []),
        openExceptions().catch(() => []),
        openApprovals().catch(() => []),
      ]);
      return {
        warehouses: warehouses.length,
        carriers: carriers.length,
        vehicles: vehicles.length,
        drivers: drivers.length,
        customers: customers.length,
        orders: orders.length,
        shipments: shipments.length,
        exceptions: exceptions.length,
        approvals: approvals.length,
      };
    }),
    listOrgConnectors(orgId).catch(() => []),
    listVoiceCalls(orgId, 200).catch(() => []),
  ]);

  return {
    users: users.length,
    warehouses: scopedCounts.warehouses,
    carriers: scopedCounts.carriers,
    vehicles: scopedCounts.vehicles,
    drivers: scopedCounts.drivers,
    customers: scopedCounts.customers,
    orders: scopedCounts.orders,
    shipments: scopedCounts.shipments,
    exceptions: scopedCounts.exceptions,
    approvals: scopedCounts.approvals,
    connectors: connectors.length,
    voiceCalls: voiceCalls.length,
  };
}

/**
 * Seeds real LogisOps operational tables inside an isolated sandbox org (`sim-sandbox-qa-*`).
 */
async function populateIsolatedSandboxData(
  orgId: string,
  orgSlug: string,
  config: SimulatedBusinessConfig,
  actorEmail: string,
): Promise<{ tier: SimulatedBusinessRecord["classifiedTier"]; complexityScore: number; counts: SandboxEntityCounts }> {
  assertSandboxSlug(orgSlug, "populateIsolatedSandboxData");

  const nonce = randomBytes(2).toString("hex").toUpperCase();
  const isColdChain =
    config.businessCategory === "COLD_CHAIN_LOGISTICS" ||
    config.businessCategory === "WAREHOUSING_DISTRIBUTION";

  // 1. Run real Business Classification & save workspace configuration
  const profile = normalizeBusinessProfile({
    businessModel: config.archetype,
    employeeCount: config.employeeCount,
    vehicleCount: config.vehicleCount,
    warehouseCount: config.warehouseCount,
    branchCount: config.branchCount,
    monthlyShipments: config.monthlyShipmentVolume,
    customerCount: config.customerCount,
    carrierCount: config.carrierCount,
    transportModes: config.transportModes,
    operatesInternationally: config.internationalCoverage,
    requiresCustomsClearance:
      config.internationalCoverage || config.businessCategory === "FREIGHT_FORWARDING",
    managesThirdPartyClients:
      config.businessCategory === "THIRD_PARTY_3PL" ||
      config.businessCategory === "ECOMMERCE_FULFILLMENT",
  });
  const classification = classifyBusinessProfile(profile);

  await saveWorkspaceConfiguration(orgId, actorEmail, {
    profile,
    approve: true,
    note: `Provisioned via QA & Simulation Centre (${config.templateId})`,
  });

  // 2. Provision simulated sandbox employees across configured departments/branches
  const cappedUsers = Math.min(config.employeeCount, 12);
  const demoHash = await hashPassword(`SimPass!${nonce}2026`);
  const roles = ["ADMIN", "DISPATCHER", "APPROVER", "VIEWER"];
  for (let i = 0; i < cappedUsers; i++) {
    const role = roles[i % roles.length];
    const dept = WORKSPACE_DEPARTMENTS[i % Math.min(config.departmentCount, WORKSPACE_DEPARTMENTS.length)];
    const branchCode = `BR-${String((i % config.branchCount) + 1).padStart(2, "0")}`;
    const email = `sim.emp${i + 1}.${nonce.toLowerCase()}@${orgSlug}.sandbox.local`;
    await identityQuery(
      `INSERT INTO users (org_id, email, password_hash, role, name, active, departments, branch_codes)
       VALUES ($1, $2, $3, $4, $5, true, $6, $7)`,
      [
        orgId,
        email,
        demoHash,
        role,
        `${config.businessName.split(" ")[0]} Operator ${i + 1}`,
        role === "ADMIN" ? [] : [dept],
        role === "ADMIN" ? [] : [branchCode],
      ],
    ).catch(() => null);
  }

  // 3. Provision a real simulated connector in this org
  const createdConnector = await createOrgConnector({
    orgId,
    name: `${config.businessName} Simulated ERP/WMS Bridge`,
    systemType: config.businessCategory === "ECOMMERCE_FULFILLMENT" ? "SHOPIFY" : "SAP",
    autonomyMode: "FULL_AUTONOMOUS",
    autoTakeover: true,
    createdBy: actorEmail,
  });

  const connectorRows = await queryAs<IntegrationConnectorRecord>(
    orgId,
    `SELECT * FROM integration_connectors WHERE id = $1 AND org_id = $2 LIMIT 1`,
    [createdConnector.connector.id, orgId],
  );
  const fullConnector = connectorRows[0];
  if (!fullConnector) {
    throw new Error("Failed to load created sandbox connector.");
  }

  // 4. Build realistic master data records (warehouses, carriers, fleet, drivers, customers + suppliers)
  const locations = config.operatingLocations;
  const masterRecords: Record<string, unknown>[] = [];
  const warehouseCodes: string[] = [];
  const carrierCodes: string[] = [];
  const customerRecords: Array<{ code: string; name: string; email: string }> = [];

  const whLimit = Math.min(config.warehouseCount, 12);
  for (let i = 0; i < whLimit; i++) {
    const city = locations[i % locations.length];
    const meta = cityMeta(city);
    const code = `WH-${city.slice(0, 3).toUpperCase()}-${String(i + 1).padStart(2, "0")}`;
    warehouseCodes.push(code);
    masterRecords.push({
      _tableHint: "warehouses",
      entity_type: "WAREHOUSE",
      warehouse_code: code,
      warehouse_name: `${city} ${isColdChain ? "Cold-Chain Hub" : "Fulfillment Centre"} ${i + 1}`,
      origin_city: city,
      country: meta.country,
      warehouse_country: meta.country,
      latitude: meta.lat,
      longitude: meta.lon,
      lead_time_hours: i === 0 ? 2 : 4,
      hazmat: config.businessCategory === "MULTIMODAL_TRANSPORT" || i === 0,
      reefer: isColdChain || i % 2 === 0,
    });
  }

  const carrierLimit = Math.min(config.carrierCount, 12);
  for (let i = 0; i < carrierLimit; i++) {
    const code = `CAR-${nonce}-${String(i + 1).padStart(2, "0")}`;
    carrierCodes.push(code);
    masterRecords.push({
      _tableHint: "carriers",
      entity_type: "CARRIER",
      carrier_code: code,
      carrier_name: `${config.businessName.split(" ")[0]} Carrier Partner ${i + 1}`,
      carrier_modes: config.transportModes,
      on_time_rate: Number((0.92 + (i % 6) * 0.012).toFixed(3)),
    });
  }

  const vehLimit = Math.min(config.vehicleCount, 24);
  for (let i = 0; i < vehLimit; i++) {
    const mode = config.transportModes[i % config.transportModes.length];
    const cCode = carrierCodes[i % carrierCodes.length];
    masterRecords.push({
      _tableHint: "conveyances",
      entity_type: "FLEET_VEHICLE",
      vehicle_registration: `SIM-${nonce}-${String(i + 101)}`,
      vehicle_mode: mode,
      vehicle_kind:
        mode === "AIR"
          ? "CARGO_AIRCRAFT"
          : mode === "SEA"
            ? "CONTAINER_VESSEL"
            : mode === "RAIL"
              ? "FREIGHT_CAR"
              : config.businessSize === "SMALL"
                ? "CARGO_VAN"
                : "TRACTOR_TRAILER",
      carrier_code: cCode,
      carrier_name: `${config.businessName.split(" ")[0]} Carrier Partner ${(i % carrierCodes.length) + 1}`,
      capacity_kg: mode === "SEA" ? 120000 : mode === "AIR" ? 45000 : config.businessSize === "SMALL" ? 2500 : 18000,
      capacity_cbm: mode === "SEA" ? 320 : mode === "AIR" ? 110 : 68,
      reefer: isColdChain || i % 3 === 0,
      hazmat: i % 4 === 0,
    });
  }

  const drvLimit = Math.min(config.driverCount, 20);
  for (let i = 0; i < drvLimit; i++) {
    const cCode = carrierCodes[i % carrierCodes.length];
    masterRecords.push({
      _tableHint: "drivers",
      entity_type: "DRIVER",
      driver_name: `Driver ${i + 1} (${locations[i % locations.length]})`,
      driver_phone: `+1555010${String(1000 + i).slice(-4)}`,
      licence_number: `LIC-${nonce}-${String(i + 1).padStart(3, "0")}`,
      carrier_code: cCode,
      carrier_name: `${config.businessName.split(" ")[0]} Carrier Partner ${(i % carrierCodes.length) + 1}`,
      hazmat: i % 3 === 0,
    });
  }

  const custLimit = Math.min(config.customerCount, 16);
  for (let i = 0; i < custLimit; i++) {
    const code = `CUST-${nonce}-${String(i + 1).padStart(2, "0")}`;
    const name = `Simulated Client ${i + 1} (${config.businessCategory.replace(/_/g, " ")})`;
    const email = `client${i + 1}.${nonce.toLowerCase()}@sandbox.example`;
    customerRecords.push({ code, name, email });
    masterRecords.push({
      _tableHint: "customers",
      entity_type: "CUSTOMER",
      customer_code: code,
      customer_name: name,
      customer_email: email,
      customer_phone: `+1555020${String(1000 + i).slice(-4)}`,
      sla_hours: config.businessSize === "SMALL" ? 24 : 48,
      payment_terms: i % 2 === 0 ? "NET30" : "NET15",
      currency: config.internationalCoverage ? "EUR" : "USD",
    });
  }

  // Seed inventory rows for each warehouse via INVENTORY_SYNC
  for (let i = 0; i < warehouseCodes.length; i++) {
    masterRecords.push({
      entity_type: "INVENTORY_SYNC",
      warehouse_code: warehouseCodes[i],
      sku: `SKU-CORE-${String(i + 1).padStart(2, "0")}`,
      on_hand: 250 + i * 50,
      reserved: 20,
    });
    masterRecords.push({
      entity_type: "INVENTORY_SYNC",
      warehouse_code: warehouseCodes[i],
      sku: "SKU-LOW-STOCK",
      on_hand: i === 0 ? 5 : 180,
      reserved: i === 0 ? 3 : 10,
    });
  }

  await processUniversalIngestion({
    connector: { ...fullConnector, autonomy_mode: "SYNC_ONLY", auto_takeover: false },
    rawPayload: masterRecords,
    actorEmail,
    syncOrchestrate: false,
  });

  // 5. Ingest initial realistic orders & shipments across multiple lifecycle states
  const orderCount = Math.min(config.initialOrderCount, 10);
  for (let i = 0; i < orderCount; i++) {
    const cust = customerRecords[i % customerRecords.length];
    const origin = locations[i % locations.length];
    const destination = locations[(i + 1) % locations.length] || "Chicago";
    const mode = config.transportModes[i % config.transportModes.length];
    const requiresApproval = i === orderCount - 1 && orderCount >= 3;

    const res = await processUniversalIngestion({
      connector: {
        ...fullConnector,
        autonomy_mode: requiresApproval ? "ASSISTED_APPROVAL" : "FULL_AUTONOMOUS",
        auto_takeover: false,
      },
      rawPayload: {
        entity_type: "ORDER",
        external_ref: `SIM-ORD-${nonce}-${String(i + 1).padStart(3, "0")}`,
        customer_name: cust.name,
        customer_email: cust.email,
        origin_city: origin,
        destination_city: destination === origin ? "Chicago" : destination,
        cargo_description: isColdChain
          ? `Temperature-controlled biologics batch #${i + 1}`
          : `Commercial freight pallet load #${i + 1}`,
        weight_kg: 450 + i * 320,
        quantity: 2 + (i % 6),
        mode,
        reefer: isColdChain,
        hazmat: i === orderCount - 1,
        currency: config.internationalCoverage ? "EUR" : "USD",
        deadline: new Date(Date.now() + (18 + i * 12) * 3600_000).toISOString(),
      },
      idempotencyKey: `qa-seed-${orgId}-ord-${i}-${nonce}`,
      actorEmail,
      syncOrchestrate: false,
    });

    const ref = res.outcomes[0]?.shipmentReference;
    if (ref && !requiresApproval && i < 2) {
      await runWithOrgScope(orgId, async () => {
        const ships = await query<{ id: string; state: string }>(
          `SELECT id, state FROM shipments WHERE upper(reference) = upper($1) LIMIT 1`,
          [ref],
        );
        const ship = ships[0];
        if (!ship) return;
        const targetState = i === 0 ? "IN_TRANSIT" : "DELIVERED";
        await query(`UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`, [
          targetState,
          ship.id,
        ]);
        await query(
          `INSERT INTO shipment_events (shipment_id, seq, type, from_state, to_state, payload, actor)
           VALUES ($1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM shipment_events WHERE shipment_id = $1), $2, $3, $4, $5::jsonb, $6)`,
          [
            ship.id,
            targetState === "DELIVERED" ? "shipment.delivered" : "shipment.in_transit",
            ship.state,
            targetState,
            JSON.stringify({ source: "qa_business_seed", sandbox: orgSlug }),
            actorEmail,
          ],
        );
      });
    }
  }

  const counts = await getSandboxLiveCounts(orgId);
  return {
    tier: classification.tier,
    complexityScore: classification.complexityScore,
    counts,
  };
}

export async function createSimulatedBusiness(input: {
  config: Partial<SimulatedBusinessConfig>;
  actorEmail: string;
  actorRole: string;
  origin?: string | null;
}): Promise<SimulatedBusinessRecord> {
  const config = normalizeSimulatedBusinessConfig(input.config);
  const slugSafe = config.businessName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24) || "company";
  const orgSlug = `${SANDBOX_SLUG_PREFIX}${slugSafe}-${randomBytes(3).toString("hex")}`;

  const rows = await identityQuery<{ id: string; name: string }>(
    `INSERT INTO organisations (name, slug) VALUES ($1, $2) RETURNING id, name`,
    [`[SANDBOX] ${config.businessName}`, orgSlug],
  );
  const orgId = rows[0]?.id;
  if (!orgId) {
    throw new Error("Failed to provision isolated simulation workspace in organisations table.");
  }

  const seeded = await populateIsolatedSandboxData(orgId, orgSlug, config, input.actorEmail);
  const now = new Date().toISOString();
  const record: SimulatedBusinessRecord = {
    id: `simbiz-${randomUUID().slice(0, 8)}`,
    orgId,
    orgSlug,
    status: "ACTIVE",
    config,
    classifiedTier: seeded.tier,
    complexityScore: seeded.complexityScore,
    counts: seeded.counts,
    createdBy: input.actorEmail,
    createdAt: now,
    updatedAt: now,
    lastResetAt: null,
  };

  await saveBusinessRecord(record);
  await recordQaAdminAudit({
    actorEmail: input.actorEmail,
    actorRole: input.actorRole,
    action: "SANDBOX_CREATE",
    targetType: "SIMULATED_BUSINESS",
    targetId: record.id,
    detail: `Created isolated sandbox "${config.businessName}" (${orgSlug}) with ${seeded.counts.warehouses} warehouses, ${seeded.counts.vehicles} vehicles, ${seeded.counts.customers} customers, ${seeded.counts.shipments} shipments.`,
    origin: input.origin,
  });

  return record;
}

export async function resetSimulatedBusiness(input: {
  businessId: string;
  actorEmail: string;
  actorRole: string;
  origin?: string | null;
}): Promise<SimulatedBusinessRecord> {
  const state = await loadQaState();
  const existing = state.businesses.find((b) => b.id === input.businessId);
  if (!existing) throw new Error("Simulated business not found.");
  assertSandboxSlug(existing.orgSlug, "resetSimulatedBusiness");

  // Purge old isolated org and provision a clean replacement with identical config
  await purgeSimulationOrg(existing.orgId);

  const newSlug = `${SANDBOX_SLUG_PREFIX}${existing.config.businessName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 22) || "company"}-${randomBytes(3).toString("hex")}`;

  const rows = await identityQuery<{ id: string }>(
    `INSERT INTO organisations (name, slug) VALUES ($1, $2) RETURNING id`,
    [`[SANDBOX] ${existing.config.businessName}`, newSlug],
  );
  const newOrgId = rows[0]?.id;
  if (!newOrgId) throw new Error("Failed to re-provision sandbox workspace during reset.");

  const seeded = await populateIsolatedSandboxData(
    newOrgId,
    newSlug,
    existing.config,
    input.actorEmail,
  );
  const now = new Date().toISOString();
  const updated: SimulatedBusinessRecord = {
    ...existing,
    orgId: newOrgId,
    orgSlug: newSlug,
    status: "ACTIVE",
    classifiedTier: seeded.tier,
    complexityScore: seeded.complexityScore,
    counts: seeded.counts,
    updatedAt: now,
    lastResetAt: now,
  };

  await saveBusinessRecord(updated);
  await recordQaAdminAudit({
    actorEmail: input.actorEmail,
    actorRole: input.actorRole,
    action: "SANDBOX_RESET",
    targetType: "SIMULATED_BUSINESS",
    targetId: updated.id,
    detail: `Reset sandbox "${updated.config.businessName}" to fresh baseline (${newSlug}).`,
    origin: input.origin,
  });

  return updated;
}

export async function duplicateSimulatedBusiness(input: {
  businessId: string;
  actorEmail: string;
  actorRole: string;
  origin?: string | null;
}): Promise<SimulatedBusinessRecord> {
  const state = await loadQaState();
  const existing = state.businesses.find((b) => b.id === input.businessId);
  if (!existing) throw new Error("Simulated business not found.");

  return createSimulatedBusiness({
    config: {
      ...existing.config,
      businessName: `${existing.config.businessName} (Clone)`,
    },
    actorEmail: input.actorEmail,
    actorRole: input.actorRole,
    origin: input.origin,
  });
}

export async function setSimulatedBusinessStatus(input: {
  businessId: string;
  status: SandboxStatus;
  actorEmail: string;
  actorRole: string;
  origin?: string | null;
}): Promise<SimulatedBusinessRecord> {
  const state = await loadQaState();
  const existing = state.businesses.find((b) => b.id === input.businessId);
  if (!existing) throw new Error("Simulated business not found.");
  assertSandboxSlug(existing.orgSlug, "setSimulatedBusinessStatus");

  const updated: SimulatedBusinessRecord = {
    ...existing,
    status: input.status,
    counts: await getSandboxLiveCounts(existing.orgId),
    updatedAt: new Date().toISOString(),
  };
  await saveBusinessRecord(updated);
  await recordQaAdminAudit({
    actorEmail: input.actorEmail,
    actorRole: input.actorRole,
    action: `SANDBOX_${input.status}`,
    targetType: "SIMULATED_BUSINESS",
    targetId: updated.id,
    detail: `Updated sandbox "${updated.config.businessName}" status to ${input.status}.`,
    origin: input.origin,
  });
  return updated;
}

export async function deleteSimulatedBusiness(input: {
  businessId: string;
  actorEmail: string;
  actorRole: string;
  origin?: string | null;
}): Promise<void> {
  const state = await loadQaState();
  const existing = state.businesses.find((b) => b.id === input.businessId);
  if (!existing) throw new Error("Simulated business not found.");
  assertSandboxSlug(existing.orgSlug, "deleteSimulatedBusiness");

  await purgeSimulationOrg(existing.orgId);
  await deleteBusinessRecord(existing.id);

  await recordQaAdminAudit({
    actorEmail: input.actorEmail,
    actorRole: input.actorRole,
    action: "SANDBOX_DELETE",
    targetType: "SIMULATED_BUSINESS",
    targetId: existing.id,
    detail: `Deleted isolated sandbox "${existing.config.businessName}" (${existing.orgSlug}) and purged tenant data.`,
    origin: input.origin,
  });
}
