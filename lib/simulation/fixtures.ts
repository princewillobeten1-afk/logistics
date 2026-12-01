export type FictionalCompanyPresetId =
  | "meridian-coldchain"
  | "atlas-industrial"
  | "pacifica-3pl";

export type SimulationSuiteId =
  | "seed_world"
  | "shipment_lifecycle"
  | "integrations_api"
  | "voice_calls"
  | "security_controls"
  | "tenant_isolation"
  | "customer_support_channels"
  | "platform_modules"
  | "live_site_health";

export type ReplayScenarioId =
  | "storefront_order_json"
  | "sap_erp_hazmat_json"
  | "wms_inventory_csv"
  | "carrier_edi_x12_214"
  | "gps_telematics_ping"
  | "twilio_inbound_voice";

export interface FictionalWarehouseSpec {
  code: string;
  name: string;
  city: string;
  country: string;
  latitude: number;
  longitude: number;
  dispatchLeadHours: number;
  handlesHazmat: boolean;
  handlesReefer: boolean;
  contactName: string;
  contactPhone: string;
}

export interface FictionalCarrierSpec {
  code: string;
  name: string;
  modes: string[];
  integration: string;
  onTimeRate: number;
  damageRate: number;
  availabilityRate: number;
  serviceScore: number;
}

export interface FictionalVehicleSpec {
  registration: string;
  mode: "ROAD" | "AIR" | "SEA" | "RAIL";
  kind: string;
  carrierCode: string;
  capacityKg: number;
  capacityCbm: number;
  reefer: boolean;
  hazmatCertified: boolean;
  lat: number;
  lon: number;
}

export interface FictionalDriverSpec {
  name: string;
  phone: string;
  licenceNumber: string;
  carrierCode: string;
  hazmatEndorsed: boolean;
}

export interface FictionalCustomerSpec {
  code: string;
  name: string;
  email: string;
  phone: string;
  contactName: string;
  slaHours: number;
  paymentTerms: string;
  currency: string;
}

export interface FictionalOrderSpec {
  externalRef: string;
  customerCode: string;
  originCity: string;
  originCountry: string;
  originWarehouseCode: string;
  destinationCity: string;
  destinationCountry: string;
  cargoDescription: string;
  weightKg: number;
  quantity: number;
  mode: "ROAD" | "AIR" | "SEA" | "RAIL";
  hazmat: boolean;
  reefer: boolean;
  currency: string;
  deadlineHoursFromNow: number;
  targetLifecycle:
    | "BOOKED"
    | "IN_TRANSIT"
    | "DELIVERED"
    | "AWAITING_APPROVAL"
    | "EXCEPTION";
}

export interface FictionalCompanyPreset {
  id: FictionalCompanyPresetId;
  name: string;
  industry: string;
  corridorSummary: string;
  description: string;
  defaultCurrency: string;
  warehouses: FictionalWarehouseSpec[];
  carriers: FictionalCarrierSpec[];
  vehicles: FictionalVehicleSpec[];
  drivers: FictionalDriverSpec[];
  customers: FictionalCustomerSpec[];
  orders: FictionalOrderSpec[];
  defaultConnector: {
    name: string;
    systemType: string;
    autonomyMode: "FULL_AUTONOMOUS" | "ASSISTED_APPROVAL";
  };
}

export const FICTIONAL_COMPANY_PRESETS: Record<
  FictionalCompanyPresetId,
  FictionalCompanyPreset
> = {
  "meridian-coldchain": {
    id: "meridian-coldchain",
    name: "Meridian ColdChain Logistics",
    industry: "Biopharma & Temperature-Controlled Freight",
    corridorSummary: "Chicago · Newark · Rotterdam",
    description:
      "Cold-chain pharma logistics operator managing validated 2–8°C biologics corridors across North America and Northern Europe.",
    defaultCurrency: "USD",
    warehouses: [
      {
        code: "WH-CHI-COLD",
        name: "Chicago ColdChain Hub",
        city: "Chicago",
        country: "US",
        latitude: 41.8781,
        longitude: -87.6298,
        dispatchLeadHours: 3,
        handlesHazmat: false,
        handlesReefer: true,
        contactName: "Hannah Lindholm",
        contactPhone: "+13125550142",
      },
      {
        code: "WH-EWR-BIO",
        name: "Newark Biopharma Gateway",
        city: "Newark",
        country: "US",
        latitude: 40.7357,
        longitude: -74.1724,
        dispatchLeadHours: 4,
        handlesHazmat: true,
        handlesReefer: true,
        contactName: "David Morales",
        contactPhone: "+19735550188",
      },
      {
        code: "WH-RTM-CRYO",
        name: "Rotterdam Cryo Terminal",
        city: "Rotterdam",
        country: "NL",
        latitude: 51.9244,
        longitude: 4.4777,
        dispatchLeadHours: 5,
        handlesHazmat: false,
        handlesReefer: true,
        contactName: "Sanne van Dijk",
        contactPhone: "+31105550177",
      },
    ],
    carriers: [
      {
        code: "PLR-RF",
        name: "PolarLine Reefer Transport",
        modes: ["ROAD"],
        integration: "EDI",
        onTimeRate: 0.96,
        damageRate: 0.004,
        availabilityRate: 0.94,
        serviceScore: 95,
      },
      {
        code: "TAC-AIR",
        name: "TransAtlantic AirCargo",
        modes: ["AIR"],
        integration: "API",
        onTimeRate: 0.94,
        damageRate: 0.003,
        availabilityRate: 0.91,
        serviceScore: 93,
      },
      {
        code: "NORD-SEA",
        name: "Nordic Reefer Maritime",
        modes: ["SEA"],
        integration: "WEBHOOK",
        onTimeRate: 0.89,
        damageRate: 0.006,
        availabilityRate: 0.92,
        serviceScore: 88,
      },
    ],
    vehicles: [
      {
        registration: "TRK-401-RF",
        mode: "ROAD",
        kind: "53ft Dual-Temp Reefer",
        carrierCode: "PLR-RF",
        capacityKg: 18000,
        capacityCbm: 86,
        reefer: true,
        hazmatCertified: false,
        lat: 41.4993,
        lon: -81.6944,
      },
      {
        registration: "TRK-402-RF",
        mode: "ROAD",
        kind: "53ft Pharma Reefer",
        carrierCode: "PLR-RF",
        capacityKg: 16500,
        capacityCbm: 82,
        reefer: true,
        hazmatCertified: true,
        lat: 40.7357,
        lon: -74.1724,
      },
      {
        registration: "VAN-109-BIO",
        mode: "ROAD",
        kind: "Cryo Sprinter Van",
        carrierCode: "PLR-RF",
        capacityKg: 3500,
        capacityCbm: 16,
        reefer: true,
        hazmatCertified: false,
        lat: 41.8781,
        lon: -87.6298,
      },
    ],
    drivers: [
      {
        name: "Elena Rostova",
        phone: "+13125550191",
        licenceNumber: "CDL-IL-88412",
        carrierCode: "PLR-RF",
        hazmatEndorsed: false,
      },
      {
        name: "Marcus Vance",
        phone: "+19735550164",
        licenceNumber: "CDL-NJ-55190",
        carrierCode: "PLR-RF",
        hazmatEndorsed: true,
      },
    ],
    customers: [
      {
        code: "CUST-HELIOS",
        name: "Helios BioPharma Inc.",
        email: "supplychain@helios-biopharma.example",
        phone: "+16175550129",
        contactName: "Dr. Claire Bennett",
        slaHours: 24,
        paymentTerms: "NET30",
        currency: "USD",
      },
      {
        code: "CUST-NORDIC",
        name: "Nordic MedSupply AB",
        email: "logistics@nordic-medsupply.example",
        phone: "+4685550194",
        contactName: "Henrik Lind",
        slaHours: 36,
        paymentTerms: "NET45",
        currency: "EUR",
      },
      {
        code: "CUST-VERIDIAN",
        name: "Veridian Diagnostics",
        email: "receiving@veridian-dx.example",
        phone: "+13125550175",
        contactName: "Priya Nair",
        slaHours: 48,
        paymentTerms: "NET30",
        currency: "USD",
      },
    ],
    orders: [
      {
        externalRef: "MRC-BIO-1001",
        customerCode: "CUST-HELIOS",
        originCity: "Chicago",
        originCountry: "US",
        originWarehouseCode: "WH-CHI-COLD",
        destinationCity: "Newark",
        destinationCountry: "US",
        cargoDescription: "Validated 2-8C biologic vaccine kits (12 thermal pallets)",
        weightKg: 4200,
        quantity: 12,
        mode: "ROAD",
        hazmat: false,
        reefer: true,
        currency: "USD",
        deadlineHoursFromNow: 32,
        targetLifecycle: "IN_TRANSIT",
      },
      {
        externalRef: "MRC-BIO-1002",
        customerCode: "CUST-NORDIC",
        originCity: "Newark",
        originCountry: "US",
        originWarehouseCode: "WH-EWR-BIO",
        destinationCity: "Rotterdam",
        destinationCountry: "NL",
        cargoDescription: "Clinical oncology reagents — dry-ice active containers",
        weightKg: 1850,
        quantity: 6,
        mode: "AIR",
        hazmat: true,
        reefer: true,
        currency: "USD",
        deadlineHoursFromNow: 44,
        targetLifecycle: "AWAITING_APPROVAL",
      },
      {
        externalRef: "MRC-BIO-1003",
        customerCode: "CUST-VERIDIAN",
        originCity: "Chicago",
        originCountry: "US",
        originWarehouseCode: "WH-CHI-COLD",
        destinationCity: "Detroit",
        destinationCountry: "US",
        cargoDescription: "Diagnostic assay cartridges (temperature-monitored)",
        weightKg: 980,
        quantity: 4,
        mode: "ROAD",
        hazmat: false,
        reefer: true,
        currency: "USD",
        deadlineHoursFromNow: 18,
        targetLifecycle: "DELIVERED",
      },
      {
        externalRef: "MRC-BIO-1004",
        customerCode: "CUST-HELIOS",
        originCity: "Newark",
        originCountry: "US",
        originWarehouseCode: "WH-EWR-BIO",
        destinationCity: "Boston",
        destinationCountry: "US",
        cargoDescription: "Insulin cold-chain replenishment lot #44B",
        weightKg: 2400,
        quantity: 8,
        mode: "ROAD",
        hazmat: false,
        reefer: true,
        currency: "USD",
        deadlineHoursFromNow: 22,
        targetLifecycle: "EXCEPTION",
      },
    ],
    defaultConnector: {
      name: "Meridian SAP S/4HANA Cold-Chain ERP",
      systemType: "sap_erp",
      autonomyMode: "FULL_AUTONOMOUS",
    },
  },

  "atlas-industrial": {
    id: "atlas-industrial",
    name: "Atlas Heavy Industrial Freight",
    industry: "Heavy Manufacturing, Hazmat & Intermodal Corridors",
    corridorSummary: "Lagos · Kano · Antwerp",
    description:
      "Heavy haulage and port-to-inland industrial freight operator running hazmat steel, turbine, and agro-machinery lanes.",
    defaultCurrency: "USD",
    warehouses: [
      {
        code: "WH-LOS-APAPA",
        name: "Lagos Apapa Heavy Depot",
        city: "Lagos",
        country: "NG",
        latitude: 6.4488,
        longitude: 3.359,
        dispatchLeadHours: 4,
        handlesHazmat: true,
        handlesReefer: false,
        contactName: "Tunde Adeyemi",
        contactPhone: "+2348035550144",
      },
      {
        code: "WH-KAN-DRY",
        name: "Kano Northern Dry Port",
        city: "Kano",
        country: "NG",
        latitude: 12.0022,
        longitude: 8.5919,
        dispatchLeadHours: 6,
        handlesHazmat: false,
        handlesReefer: false,
        contactName: "Amina Yusuf",
        contactPhone: "+2348095550192",
      },
      {
        code: "WH-ANT-IND",
        name: "Antwerp Industrial Terminal",
        city: "Antwerp",
        country: "BE",
        latitude: 51.2194,
        longitude: 4.4025,
        dispatchLeadHours: 5,
        handlesHazmat: true,
        handlesReefer: false,
        contactName: "Pieter Vermeulen",
        contactPhone: "+3235550181",
      },
    ],
    carriers: [
      {
        code: "SHX-RD",
        name: "Sahara Haulage Express",
        modes: ["ROAD"],
        integration: "WEBHOOK",
        onTimeRate: 0.92,
        damageRate: 0.009,
        availabilityRate: 0.95,
        serviceScore: 91,
      },
      {
        code: "EUR-RL",
        name: "EuroRail Heavy Intermodal",
        modes: ["RAIL"],
        integration: "EDI",
        onTimeRate: 0.95,
        damageRate: 0.005,
        availabilityRate: 0.9,
        serviceScore: 94,
      },
      {
        code: "WA-MAR",
        name: "WestAtlantic Maritime Line",
        modes: ["SEA"],
        integration: "API",
        onTimeRate: 0.87,
        damageRate: 0.007,
        availabilityRate: 0.91,
        serviceScore: 87,
      },
    ],
    vehicles: [
      {
        registration: "FLT-880-HZ",
        mode: "ROAD",
        kind: "40ft Hazmat Flatbed Rig",
        carrierCode: "SHX-RD",
        capacityKg: 28000,
        capacityCbm: 78,
        reefer: false,
        hazmatCertified: true,
        lat: 7.3775,
        lon: 3.947,
      },
      {
        registration: "FLT-881-STD",
        mode: "ROAD",
        kind: "Heavy Curtain-Sider",
        carrierCode: "SHX-RD",
        capacityKg: 24000,
        capacityCbm: 90,
        reefer: false,
        hazmatCertified: false,
        lat: 9.0765,
        lon: 7.3986,
      },
    ],
    drivers: [
      {
        name: "Chidi Okonkwo",
        phone: "+2348035550171",
        licenceNumber: "FRSC-LA-49201",
        carrierCode: "SHX-RD",
        hazmatEndorsed: true,
      },
      {
        name: "Ibrahim Danjuma",
        phone: "+2348095550133",
        licenceNumber: "FRSC-KN-77812",
        carrierCode: "SHX-RD",
        hazmatEndorsed: false,
      },
    ],
    customers: [
      {
        code: "CUST-VANGUARD",
        name: "Vanguard Steelworks Ltd",
        email: "dispatch@vanguard-steel.example",
        phone: "+2348035550111",
        contactName: "Ngozi Eze",
        slaHours: 48,
        paymentTerms: "NET30",
        currency: "USD",
      },
      {
        code: "CUST-KANO-AGRO",
        name: "Kano AgroMachinery Plc",
        email: "procurement@kano-agro.example",
        phone: "+2348095550122",
        contactName: "Musa Bello",
        slaHours: 72,
        paymentTerms: "NET45",
        currency: "USD",
      },
      {
        code: "CUST-DELTA-CHEM",
        name: "Delta PetroChem Corp",
        email: "ops@delta-petrochem.example",
        phone: "+2348055550199",
        contactName: "Femi Balogun",
        slaHours: 36,
        paymentTerms: "NET15",
        currency: "USD",
      },
    ],
    orders: [
      {
        externalRef: "ATL-IND-2001",
        customerCode: "CUST-VANGUARD",
        originCity: "Lagos",
        originCountry: "NG",
        originWarehouseCode: "WH-LOS-APAPA",
        destinationCity: "Kano",
        destinationCountry: "NG",
        cargoDescription: "CNC turbine gearbox assemblies (4 heavy skids)",
        weightKg: 11400,
        quantity: 4,
        mode: "ROAD",
        hazmat: false,
        reefer: false,
        currency: "USD",
        deadlineHoursFromNow: 48,
        targetLifecycle: "IN_TRANSIT",
      },
      {
        externalRef: "ATL-IND-2002",
        customerCode: "CUST-DELTA-CHEM",
        originCity: "Antwerp",
        originCountry: "BE",
        originWarehouseCode: "WH-ANT-IND",
        destinationCity: "Lagos",
        destinationCountry: "NG",
        cargoDescription: "Class 3 industrial catalyst drums (UN 1993 hazmat)",
        weightKg: 16200,
        quantity: 20,
        mode: "SEA",
        hazmat: true,
        reefer: false,
        currency: "USD",
        deadlineHoursFromNow: 96,
        targetLifecycle: "AWAITING_APPROVAL",
      },
      {
        externalRef: "ATL-IND-2003",
        customerCode: "CUST-KANO-AGRO",
        originCity: "Lagos",
        originCountry: "NG",
        originWarehouseCode: "WH-LOS-APAPA",
        destinationCity: "Abuja",
        destinationCountry: "NG",
        cargoDescription: "Irrigation pump manifolds and hydraulic valves",
        weightKg: 6800,
        quantity: 10,
        mode: "ROAD",
        hazmat: false,
        reefer: false,
        currency: "USD",
        deadlineHoursFromNow: 30,
        targetLifecycle: "EXCEPTION",
      },
      {
        externalRef: "ATL-IND-2004",
        customerCode: "CUST-VANGUARD",
        originCity: "Lagos",
        originCountry: "NG",
        originWarehouseCode: "WH-LOS-APAPA",
        destinationCity: "Ibadan",
        destinationCountry: "NG",
        cargoDescription: "Reinforced steel beam bundle #18",
        weightKg: 9500,
        quantity: 6,
        mode: "ROAD",
        hazmat: false,
        reefer: false,
        currency: "USD",
        deadlineHoursFromNow: 16,
        targetLifecycle: "DELIVERED",
      },
    ],
    defaultConnector: {
      name: "Atlas EDI X12 & Port Customs Gateway",
      systemType: "edi_x12",
      autonomyMode: "ASSISTED_APPROVAL",
    },
  },

  "pacifica-3pl": {
    id: "pacifica-3pl",
    name: "Pacifica 3PL & E-Commerce Fulfillment",
    industry: "Multi-Client 3PL & High-Velocity Retail Distribution",
    corridorSummary: "Los Angeles · Dallas · Seattle",
    description:
      "Multi-client 3PL fulfillment operator syncing storefront orders, cross-dock transfers, and SLA-guaranteed retail deliveries.",
    defaultCurrency: "USD",
    warehouses: [
      {
        code: "WH-LAX-3PL",
        name: "Los Angeles Fulfillment Center",
        city: "Los Angeles",
        country: "US",
        latitude: 34.0522,
        longitude: -118.2437,
        dispatchLeadHours: 2,
        handlesHazmat: false,
        handlesReefer: false,
        contactName: "Maya Chen",
        contactPhone: "+12135550151",
      },
      {
        code: "WH-DFW-3PL",
        name: "Dallas Central Cross-Dock",
        city: "Dallas",
        country: "US",
        latitude: 32.7767,
        longitude: -96.797,
        dispatchLeadHours: 2,
        handlesHazmat: false,
        handlesReefer: false,
        contactName: "Caleb Brooks",
        contactPhone: "+12145550167",
      },
      {
        code: "WH-SEA-3PL",
        name: "Seattle Pacific Hub",
        city: "Seattle",
        country: "US",
        latitude: 47.6062,
        longitude: -122.3321,
        dispatchLeadHours: 3,
        handlesHazmat: false,
        handlesReefer: true,
        contactName: "Nora Patel",
        contactPhone: "+12065550193",
      },
    ],
    carriers: [
      {
        code: "SWP-EXP",
        name: "SwiftParcel Express",
        modes: ["ROAD", "AIR"],
        integration: "API",
        onTimeRate: 0.97,
        damageRate: 0.005,
        availabilityRate: 0.96,
        serviceScore: 96,
      },
      {
        code: "PAC-LH",
        name: "Pacific Linehaul Freight",
        modes: ["ROAD"],
        integration: "WEBHOOK",
        onTimeRate: 0.93,
        damageRate: 0.006,
        availabilityRate: 0.94,
        serviceScore: 92,
      },
    ],
    vehicles: [
      {
        registration: "BOX-210-3PL",
        mode: "ROAD",
        kind: "26ft Box Truck",
        carrierCode: "SWP-EXP",
        capacityKg: 9000,
        capacityCbm: 48,
        reefer: false,
        hazmatCertified: false,
        lat: 33.4484,
        lon: -112.074,
      },
      {
        registration: "TRK-215-LH",
        mode: "ROAD",
        kind: "53ft Dry Van Linehaul",
        carrierCode: "PAC-LH",
        capacityKg: 20000,
        capacityCbm: 98,
        reefer: false,
        hazmatCertified: false,
        lat: 36.1699,
        lon: -115.1398,
      },
    ],
    drivers: [
      {
        name: "Sofia Alvarez",
        phone: "+12135550182",
        licenceNumber: "CDL-CA-31094",
        carrierCode: "SWP-EXP",
        hazmatEndorsed: false,
      },
      {
        name: "Devon Brooks",
        phone: "+12145550148",
        licenceNumber: "CDL-TX-64022",
        carrierCode: "PAC-LH",
        hazmatEndorsed: false,
      },
    ],
    customers: [
      {
        code: "CUST-AETHER",
        name: "Aether Consumer Goods",
        email: "fulfillment@aether-goods.example",
        phone: "+13105550134",
        contactName: "Jordan Lee",
        slaHours: 24,
        paymentTerms: "NET30",
        currency: "USD",
      },
      {
        code: "CUST-SOLSTICE",
        name: "Solstice Apparel Co.",
        email: "ops@solstice-apparel.example",
        phone: "+12145550190",
        contactName: "Chloe Park",
        slaHours: 48,
        paymentTerms: "NET30",
        currency: "USD",
      },
      {
        code: "CUST-KESTREL",
        name: "Kestrel Outdoor Gear",
        email: "supply@kestrel-outdoor.example",
        phone: "+12065550125",
        contactName: "Owen Carter",
        slaHours: 36,
        paymentTerms: "NET15",
        currency: "USD",
      },
    ],
    orders: [
      {
        externalRef: "PAC-3PL-3001",
        customerCode: "CUST-AETHER",
        originCity: "Los Angeles",
        originCountry: "US",
        originWarehouseCode: "WH-LAX-3PL",
        destinationCity: "Dallas",
        destinationCountry: "US",
        cargoDescription: "Smart home audio batch (18 palletized retail cartons)",
        weightKg: 3400,
        quantity: 18,
        mode: "ROAD",
        hazmat: false,
        reefer: false,
        currency: "USD",
        deadlineHoursFromNow: 30,
        targetLifecycle: "IN_TRANSIT",
      },
      {
        externalRef: "PAC-3PL-3002",
        customerCode: "CUST-SOLSTICE",
        originCity: "Dallas",
        originCountry: "US",
        originWarehouseCode: "WH-DFW-3PL",
        destinationCity: "Austin",
        destinationCountry: "US",
        cargoDescription: "Autumn retail replenishment apparel cartons",
        weightKg: 1450,
        quantity: 24,
        mode: "ROAD",
        hazmat: false,
        reefer: false,
        currency: "USD",
        deadlineHoursFromNow: 14,
        targetLifecycle: "DELIVERED",
      },
      {
        externalRef: "PAC-3PL-3003",
        customerCode: "CUST-KESTREL",
        originCity: "Seattle",
        originCountry: "US",
        originWarehouseCode: "WH-SEA-3PL",
        destinationCity: "Denver",
        destinationCountry: "US",
        cargoDescription: "Insulated expedition packs & camp gear",
        weightKg: 2750,
        quantity: 12,
        mode: "ROAD",
        hazmat: false,
        reefer: false,
        currency: "USD",
        deadlineHoursFromNow: 42,
        targetLifecycle: "BOOKED",
      },
    ],
    defaultConnector: {
      name: "Pacifica Storefront & 3PL Order Bridge",
      systemType: "website_storefront",
      autonomyMode: "FULL_AUTONOMOUS",
    },
  },
};

export interface ReplayScenarioDefinition {
  id: ReplayScenarioId;
  title: string;
  systemLabel: string;
  format: "JSON" | "CSV" | "EDI_X12" | "TWIML_VOICE";
  autonomyMode: "FULL_AUTONOMOUS" | "ASSISTED_APPROVAL" | "SYNC_ONLY";
  description: string;
  buildPayload: (nonce: string) => {
    contentType: string;
    body: string;
    idempotencyKey: string;
  };
}

export const REPLAY_SCENARIOS: Record<ReplayScenarioId, ReplayScenarioDefinition> = {
  storefront_order_json: {
    id: "storefront_order_json",
    title: "Storefront / E-Commerce Order Webhook",
    systemLabel: "Simulated Shopify / Portal JSON",
    format: "JSON",
    autonomyMode: "FULL_AUTONOMOUS",
    description:
      "Ingests a fictional customer + order JSON webhook and triggers autonomous route planning, carrier quote scoring, fleet assignment, and booking.",
    buildPayload: (nonce) => ({
      contentType: "application/json",
      idempotencyKey: `sim-web-${nonce}`,
      body: JSON.stringify(
        {
          external_ref: `SIM-WEB-${nonce}`,
          customer_name: "Helios BioPharma Inc.",
          customer_email: "supplychain@helios-biopharma.example",
          origin_city: "Chicago",
          destination_city: "Newark",
          cargo_description: "Simulated thermal biopharma diagnostics lot",
          weight_kg: 2150,
          quantity: 8,
          mode: "ROAD",
          reefer: true,
          currency: "USD",
        },
        null,
        2,
      ),
    }),
  },
  sap_erp_hazmat_json: {
    id: "sap_erp_hazmat_json",
    title: "SAP ERP High-Value Hazmat Order (Approval Gate)",
    systemLabel: "Simulated SAP S/4HANA ERP",
    format: "JSON",
    autonomyMode: "ASSISTED_APPROVAL",
    description:
      "Ingests a hazmat order through an Assisted Approval connector so LogisOps plans the corridor and pauses booking in Approvals for human sign-off.",
    buildPayload: (nonce) => ({
      contentType: "application/json",
      idempotencyKey: `sim-sap-${nonce}`,
      body: JSON.stringify(
        {
          external_ref: `SIM-SAP-${nonce}`,
          customer_name: "Delta PetroChem Corp",
          customer_email: "ops@delta-petrochem.example",
          origin_city: "Lagos",
          destination_city: "Kano",
          cargo_description: "Class 3 industrial catalyst drums (UN 1993)",
          weight_kg: 14500,
          quantity: 16,
          mode: "ROAD",
          hazmat: true,
          currency: "USD",
        },
        null,
        2,
      ),
    }),
  },
  wms_inventory_csv: {
    id: "wms_inventory_csv",
    title: "WMS Warehouse & Stock CSV Batch",
    systemLabel: "Simulated Manhattan WMS CSV",
    format: "CSV",
    autonomyMode: "SYNC_ONLY",
    description:
      "Streams a multi-row CSV batch synchronizing a fictional fulfillment depot and live SKU on-hand/reserved stock balances.",
    buildPayload: (nonce) => ({
      contentType: "text/csv",
      idempotencyKey: `sim-wms-${nonce}`,
      body: [
        "entity_type,warehouse_code,warehouse_name,origin_city,warehouse_country,sku,on_hand,reserved,reefer",
        `WAREHOUSE,WH-SIM-${nonce.slice(0, 4)},Simulated Midwest Cold Dock,Chicago,US,,0,0,true`,
        `INVENTORY_SYNC,WH-SIM-${nonce.slice(0, 4)},Simulated Midwest Cold Dock,Chicago,US,SKU-BIO-${nonce.slice(0, 4)},420,65,true`,
      ].join("\n"),
    }),
  },
  carrier_edi_x12_214: {
    id: "carrier_edi_x12_214",
    title: "Carrier EDI X12 214 Transit Update",
    systemLabel: "Simulated Carrier EDI X12",
    format: "EDI_X12",
    autonomyMode: "FULL_AUTONOMOUS",
    description:
      "Parses raw ANSI EDI X12 214 carrier shipment status segments and records a real normalized transit milestone inside LogisOps.",
    buildPayload: (nonce) => ({
      contentType: "application/edi-x12",
      idempotencyKey: `sim-edi-${nonce}`,
      body: [
        `ISA*00*          *00*          *ZZ*POLARLINE      *ZZ*LOGISOPS       *261129*1200*U*00401*000001001*0*P*>~`,
        `GS*QM*POLARLINE*LOGISOPS*20261129*1200*1001*X*004010~`,
        `ST*214*0001~`,
        `B10*SIM-EDI-${nonce}*MRC-BIO-1001*PLR~`,
        `AT7*X6*NS***20261129*1215*ET~`,
        `MS1*CLEVELAND*OH*US~`,
        `SE*5*0001~`,
        `GE*1*1001~`,
        `IEA*1*000001001~`,
      ].join("\n"),
    }),
  },
  gps_telematics_ping: {
    id: "gps_telematics_ping",
    title: "Fleet GPS & Reefer Telematics Ping",
    systemLabel: "Simulated Samsara Telematics",
    format: "JSON",
    autonomyMode: "SYNC_ONLY",
    description:
      "Sends a live vehicle coordinates, speed, and temperature telemetry event to update fleet visibility and corridor tracking.",
    buildPayload: (nonce) => ({
      contentType: "application/json",
      idempotencyKey: `sim-gps-${nonce}`,
      body: JSON.stringify(
        {
          entity_type: "TELEMETRY",
          external_ref: `GPS-${nonce}`,
          vehicle_registration: "TRK-401-RF",
          latitude: 41.3125,
          longitude: -81.6944,
          speed_kph: 84,
          temperature_c: 4.1,
          status: "IN_TRANSIT",
          notes: "Reefer compressor nominal at 4.1C along I-80 Eastbound",
        },
        null,
        2,
      ),
    }),
  },
  twilio_inbound_voice: {
    id: "twilio_inbound_voice",
    title: "Signed Twilio Warehouse Voice Call + Post-Call Sync",
    systemLabel: "Simulated Twilio Voice Bridge",
    format: "TWIML_VOICE",
    autonomyMode: "FULL_AUTONOMOUS",
    description:
      "Simulates an autonomous Voice Agent warehouse dock call with HMAC-SHA1 Twilio signature verification, TwiML XML generation, and automatic milestone + follow-up agent dispatch.",
    buildPayload: (nonce) => ({
      contentType: "application/x-www-form-urlencoded",
      idempotencyKey: `sim-voice-${nonce}`,
      body: JSON.stringify(
        {
          partyRole: "WAREHOUSE",
          counterpartyName: "Chicago ColdChain Hub",
          phoneNumber: "+13125550142",
          warehouseCode: "WH-CHI-COLD",
          objective: `Confirm receiving Dock Bay B4 and 2-8C cold staging readiness for simulated arrival SIM-${nonce}.`,
          simulatedCounterpartyReply:
            "Confirmed, pull straight into Dock B4 at 14:30. Cold staging crew and forklift are ready.",
        },
        null,
        2,
      ),
    }),
  },
};
