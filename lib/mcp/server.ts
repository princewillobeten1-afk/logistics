import { getWorkspaceConfiguration } from "@/lib/business-config/store";
import { SECTOR_CATALOG } from "@/lib/business-config/types";
import { queryAs } from "@/lib/db";
import {
  getCountryAndPortIntelligence,
  lookupGlossaryTerm,
  searchLogisticsKnowledge,
} from "@/lib/knowledge/store";
import { listColdStorageLots, listTemperatureReadings } from "@/lib/sectors/cold-chain";
import { listDrayageContainers } from "@/lib/sectors/drayage";
import { listFleetMaintenanceLogs } from "@/lib/sectors/fleet-compliance";
import { listCrossDockManifests } from "@/lib/sectors/forwarding-consolidation";
import { listInboundAsns } from "@/lib/sectors/inbound-rma";
import { listDeliveryRoutes } from "@/lib/sectors/last-mile-routes";
import { listLoadTenders } from "@/lib/sectors/tendering";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export interface McpJsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const LOGISOPS_MCP_TOOLS: McpToolSpec[] = [
  {
    name: "get_operating_sector",
    description:
      "Return the workspace's configured 9-sector logistics operating model, hybrid sectors, primary identifier convention, and benchmark KPIs.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_shipments",
    description: "List recent shipments for the authenticated workspace, optionally filtered by state.",
    inputSchema: {
      type: "object",
      properties: {
        state: { type: "string", description: "Optional shipment state filter (e.g., BOOKED, IN_TRANSIT, EXCEPTION, DELIVERED)." },
        limit: { type: "number", description: "Max rows to return (default 20, max 50)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_shipment_status",
    description: "Look up full details, route, cargo, and current state for a single shipment by reference.",
    inputSchema: {
      type: "object",
      properties: {
        reference: { type: "string", description: "Shipment reference (e.g., LG-49259)." },
      },
      required: ["reference"],
      additionalProperties: false,
    },
  },
  {
    name: "list_exceptions",
    description: "List open operational exceptions (delays, customs holds, demurrage, weight variance, fraud blocks).",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max open exceptions to return (default 20)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_load_tenders",
    description: "List freight brokerage waterfall/broadcast carrier tenders and accepted Rate Confirmations.",
    inputSchema: {
      type: "object",
      properties: {
        shipmentRef: { type: "string", description: "Optional shipment reference filter." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_drayage_lfd_alerts",
    description: "List port/rail intermodal containers with live Last Free Day (LFD) countdowns and demurrage exposure.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_inbound_asns",
    description: "List E-Commerce 3PL inbound ASNs / Warehouse Receiving Orders and any OS&D quarantine holds.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_delivery_routes",
    description: "List regional last-mile multi-stop driver routes and completion progress.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_cold_storage_lots",
    description: "List temperature-controlled cold-chain lots ordered by FEFO expiration with accrued pallet-day charges.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_temperature_readings",
    description: "List recent IoT temperature and humidity sensor readings including any thermal excursions.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max readings to return (default 25)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_cross_dock_manifests",
    description: "List LTL hub-and-spoke cross-dock terminal manifests and consolidated PRO numbers.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_fleet_maintenance_logs",
    description: "List FTL/Tank/Flatbed Daily DVIR, PM Service A/B/C/D, DOT inspection, and Tank Wash logs.",
    inputSchema: {
      type: "object",
      properties: {
        unitLabel: { type: "string", description: "Optional tractor/trailer unit filter." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_logistics_knowledge",
    description:
      "Search the verified logistics operational knowledge base (ShipBob, Flexport, Maersk, DHL, DSV, EasyPost, Manhattan Associates) using full-text search.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (e.g., 'demurrage free time', 'ISF 10+2', 'cross-docking')." },
        subdomain: { type: "string", description: "Optional subdomain filter (trade_customs, warehousing, last_mile_delivery, freight_shipping, supply_chain, routing_fleet)." },
        limit: { type: "number", description: "Max hits (default 5, max 10)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "lookup_glossary_term",
    description:
      "Look up exact logistics terminology or UN Comtrade HS commodity definitions from 705 verified glossary entries.",
    inputSchema: {
      type: "object",
      properties: {
        term: { type: "string", description: "Term or HS commodity keyword (e.g., 'Bill of Lading', 'Incoterms', 'coffee')." },
        limit: { type: "number", description: "Max entries (default 5)." },
      },
      required: ["term"],
      additionalProperties: false,
    },
  },
  {
    name: "get_trade_port_metrics",
    description:
      "Retrieve real World Bank LPI (customs, timeliness, infrastructure), applied mean tariff %, container port TEU traffic, and IMF PortWatch vessel/chokepoint metrics for a country, port, or chokepoint.",
    inputSchema: {
      type: "object",
      properties: {
        entity: { type: "string", description: "Country name, ISO3 code, port, or chokepoint (e.g., 'Nigeria', 'USA', 'Suez', 'Singapore')." },
      },
      required: ["entity"],
      additionalProperties: false,
    },
  },
];

async function executeMcpTool(
  orgId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, `mcp:${name}`);

  switch (name) {
    case "get_operating_sector": {
      const bundle = await getWorkspaceConfiguration(verifiedOrgId);
      const primary = bundle.configuration.classification.primarySector;
      const secondary = bundle.configuration.classification.secondarySectors;
      const def = SECTOR_CATALOG[primary];
      return {
        tier: bundle.configuration.classification.tier,
        primarySector: primary,
        label: def.label,
        primaryIdentifierLabel: def.primaryIdentifierLabel,
        secondarySectors: secondary,
        benchmarkKpis: def.benchmarkKpis,
        agentDirectives: def.agentDirectives,
      };
    }

    case "list_shipments": {
      const limit = Math.min(50, Math.max(1, Number(args.limit ?? 20) || 20));
      const state = typeof args.state === "string" && args.state.trim() ? args.state.trim().toUpperCase() : null;
      const rows = state
        ? await queryAs(
            verifiedOrgId,
            `SELECT id, reference, state, customer_ref, origin, destination, cargo, deadline, updated_at
               FROM shipments
              WHERE upper(state) = $1
              ORDER BY updated_at DESC
              LIMIT $2`,
            [state, limit],
          )
        : await queryAs(
            verifiedOrgId,
            `SELECT id, reference, state, customer_ref, origin, destination, cargo, deadline, updated_at
               FROM shipments
              ORDER BY updated_at DESC
              LIMIT $1`,
            [limit],
          );
      return { count: rows.length, shipments: rows };
    }

    case "get_shipment_status": {
      const ref = typeof args.reference === "string" ? args.reference.trim() : "";
      if (!ref) throw new Error("reference is required.");
      const rows = await queryAs(
        verifiedOrgId,
        `SELECT id, reference, state, customer_ref, origin, destination, cargo, deadline, plan, booking, updated_at
           FROM shipments
          WHERE upper(reference) = upper($1)
          LIMIT 1`,
        [ref],
      );
      if (!rows[0]) return { found: false, reference: ref };
      return { found: true, shipment: rows[0] };
    }

    case "list_exceptions": {
      const limit = Math.min(50, Math.max(1, Number(args.limit ?? 20) || 20));
      const rows = await queryAs(
        verifiedOrgId,
        `SELECT id, shipment_id, kind, severity, state, summary, created_at
           FROM exceptions
          WHERE state <> 'RESOLVED'
          ORDER BY created_at DESC
          LIMIT $1`,
        [limit],
      );
      return { count: rows.length, exceptions: rows };
    }

    case "list_load_tenders": {
      const ref = typeof args.shipmentRef === "string" ? args.shipmentRef : undefined;
      const tenders = await listLoadTenders(verifiedOrgId, ref);
      return { count: tenders.length, tenders };
    }

    case "list_drayage_lfd_alerts": {
      const containers = await listDrayageContainers(verifiedOrgId);
      return { count: containers.length, containers };
    }

    case "list_inbound_asns": {
      const asns = await listInboundAsns(verifiedOrgId);
      return { count: asns.length, asns };
    }

    case "list_delivery_routes": {
      const routes = await listDeliveryRoutes(verifiedOrgId);
      return { count: routes.length, routes };
    }

    case "list_cold_storage_lots": {
      const lots = await listColdStorageLots(verifiedOrgId);
      return { count: lots.length, lots };
    }

    case "list_temperature_readings": {
      const limit = Math.min(100, Math.max(1, Number(args.limit ?? 25) || 25));
      const readings = await listTemperatureReadings(verifiedOrgId, limit);
      return { count: readings.length, readings };
    }

    case "list_cross_dock_manifests": {
      const manifests = await listCrossDockManifests(verifiedOrgId);
      return { count: manifests.length, manifests };
    }

    case "list_fleet_maintenance_logs": {
      const unitLabel = typeof args.unitLabel === "string" ? args.unitLabel : undefined;
      const logs = await listFleetMaintenanceLogs(verifiedOrgId, unitLabel);
      return { count: logs.length, logs };
    }

    case "search_logistics_knowledge": {
      const q = String(args.query ?? "").trim();
      if (!q) throw new Error("query is required.");
      const hits = await searchLogisticsKnowledge(q, {
        subdomain: typeof args.subdomain === "string" ? args.subdomain : undefined,
        limit: typeof args.limit === "number" ? args.limit : 5,
      });
      return { count: hits.length, hits };
    }

    case "lookup_glossary_term": {
      const term = String(args.term ?? "").trim();
      if (!term) throw new Error("term is required.");
      const hits = await lookupGlossaryTerm(term, typeof args.limit === "number" ? args.limit : 5);
      return { count: hits.length, hits };
    }

    case "get_trade_port_metrics": {
      const entity = String(args.entity ?? "").trim();
      if (!entity) throw new Error("entity is required.");
      return getCountryAndPortIntelligence(entity);
    }

    default:
      throw new Error(`Unknown MCP tool: ${name}`);
  }
}

export async function handleMcpJsonRpc(
  orgId: string,
  req: McpJsonRpcRequest,
): Promise<Record<string, unknown>> {
  const id = req.id ?? null;
  const method = req.method ?? "";

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: {
          name: "logisops-mcp",
          version: "1.0.0",
        },
      },
    };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: LOGISOPS_MCP_TOOLS,
      },
    };
  }

  if (method === "tools/call") {
    const toolName = String(req.params?.name ?? "");
    const toolArgs =
      req.params?.arguments && typeof req.params.arguments === "object"
        ? (req.params.arguments as Record<string, unknown>)
        : {};
    try {
      const data = await executeMcpTool(orgId, toolName, toolArgs);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(data, null, 2),
            },
          ],
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32602,
          message: err instanceof Error ? err.message : "Tool execution failed.",
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: {
      code: -32601,
      message: `Unsupported MCP method: ${method}`,
    },
  };
}
