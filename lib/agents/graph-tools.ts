import { createHash, randomBytes } from "node:crypto";
import { isUsingLocalStore, query } from "@/lib/db";
import {
  createOrRefreshDispatchTask,
  emitTeamNotification,
} from "@/lib/dispatch/handover";
import {
  calculateShipmentPlan,
  matchBestConveyance,
  type PlanningBusinessContext,
} from "@/lib/planning";
import { getWorkspaceConfiguration } from "@/lib/business-config/store";
import { getStoredTelegramToken, sendTelegramBotMessage } from "@/lib/channels/telegram";
import { getTwilioVoiceConfigPublic, listVoiceAutomationRules } from "@/lib/voice-agent";
import { createClaim, type ClaimKind } from "@/lib/claims/store";
import { estimateCargoLiabilityCap, type LiabilityRegime } from "@/lib/claims/liability";
import { createDriverTripToken } from "@/lib/driver/tokens";
import { checkFmcDdBillingRule } from "@/lib/finance/accessorials";
import {
  createInvoiceFromShipment,
  listCodShipments,
  listInvoices,
  summarizeFinance,
  type InvoiceDirection,
  type InvoiceState,
} from "@/lib/finance/store";
import { findBackhaulOpportunitiesForOrg } from "@/lib/guardrails/backhaul";
import { classifyCutoffUrgency, createShipmentCutoff } from "@/lib/guardrails/cutoffs";
import { runThreeWayMatchForInvoice } from "@/lib/guardrails/fap-match";
import { evaluateCarrierRisk } from "@/lib/guardrails/fraud";
import { checkIncotermWarnings, isCogsaSinglePackageRisk } from "@/lib/guardrails/incoterms";
import { createPickWave, listWarehouseBins } from "@/lib/guardrails/wms-picking";
import {
  getCountryAndPortIntelligence,
  lookupCarrierServiceProfiles,
  lookupGlossaryTerm,
  searchLogisticsKnowledge,
} from "@/lib/knowledge/store";
import { listCarrierRates, matchBestCarrierRate } from "@/lib/rates/store";
import { listProducts } from "@/lib/catalog/store";
import { validateAndEnrichOrderIntake } from "@/lib/orders/validation";
import { planWarehouseAllocation } from "@/lib/warehouse/allocation";
import { evaluateCarrierSelection } from "@/lib/carriers/selection";
import { sanitizeSupportOutboundReply } from "@/lib/support/guardrails";
import { isMailConfigured, sendMailDetail } from "@/lib/mail";
import type { CoreAgentId } from "./catalog";
import type { GraphOrderInput, GraphStage } from "./graph-state";

async function resolveScopedOrgId(): Promise<string | null> {
  if (isUsingLocalStore()) return null;
  try {
    const rows = await query<{ org_id: string | null }>(
      `SELECT nullif(current_setting('app.current_org', true), '') AS org_id`,
    );
    return rows[0]?.org_id ?? null;
  } catch {
    return null;
  }
}

async function loadPlanningBusinessContext(input: {
  originCity?: string | null;
  destinationCity?: string | null;
  reeferRequired?: boolean;
  hazmatRequired?: boolean;
}): Promise<{ orgId: string | null; businessContext: PlanningBusinessContext | null }> {
  const orgId = await resolveScopedOrgId();
  if (!orgId) return { orgId: null, businessContext: null };

  try {
    const [configBundle, orgRows, locRows] = await Promise.all([
      getWorkspaceConfiguration(orgId).catch(() => null),
      query<{ name: string | null; default_currency: string | null }>(
        `SELECT name, default_currency FROM organisations WHERE id = $1 LIMIT 1`,
        [orgId],
      ).catch(() => []),
      query<{
        name: string | null;
        city: string | null;
        country: string | null;
        lat: number | string | null;
        lon: number | string | null;
      }>(
        `SELECT name, city, country, lat, lon FROM locations WHERE lat IS NOT NULL AND lon IS NOT NULL LIMIT 100`,
      ).catch(() => []),
    ]);

    const matchLoc = (city?: string | null) => {
      const needle = city?.trim().toLowerCase();
      if (!needle) return null;
      const hit = locRows.find((loc) => {
        const c = loc.city?.trim().toLowerCase() ?? "";
        const n = loc.name?.trim().toLowerCase() ?? "";
        return c === needle || n === needle || (c && needle.includes(c)) || (n && needle.includes(n));
      });
      if (!hit) return null;
      const lat = Number(hit.lat);
      const lon = Number(hit.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return { lat, lon, country: hit.country ?? null };
    };

    const profile = configBundle?.configuration?.profile ?? null;
    const approved = configBundle?.configuration?.approvedConfig ?? null;

    return {
      orgId,
      businessContext: {
        companyName: orgRows[0]?.name ?? null,
        primarySector: profile?.primarySector ?? null,
        secondarySectors: profile?.secondarySectors ?? [],
        allowedModes: profile?.transportModes ?? [],
        defaultCurrency: orgRows[0]?.default_currency ?? null,
        defaultSlaHours: approved?.defaultSlaHours ?? null,
        originCoords: matchLoc(input.originCity),
        destinationCoords: matchLoc(input.destinationCity),
        reeferRequired: Boolean(input.reeferRequired),
        hazmatRequired: Boolean(input.hazmatRequired),
      },
    };
  } catch {
    return { orgId, businessContext: null };
  }
}

function logToolWarning(context: string, err: unknown): void {
  console.warn(
    `[LangGraphTool] ${context}:`,
    err instanceof Error ? err.message : String(err),
  );
}

/**
 * Records a first-class inter-agent handoff event onto `shipment_events` so
 * operators can inspect the exact Orchestrator -> Specialist communication chain
 * and live SSE clients auto-refresh immediately.
 */
export async function toolRecordAgentHandoff(input: {
  shipmentId: string | null;
  fromAgent: CoreAgentId;
  toAgent: string;
  model: string;
  directive: string;
  mutations: string[];
}): Promise<void> {
  if (!input.shipmentId) return;
  await appendShipmentEvent({
    shipmentId: input.shipmentId,
    type: "agent.handoff",
    fromState: null,
    toState: null,
    payload: {
      fromAgent: input.fromAgent,
      toAgent: input.toAgent,
      model: input.model,
      directive: input.directive.slice(0, 260),
      mutations: input.mutations.slice(0, 10),
    },
    actor: `agent:${input.fromAgent}`,
  });
}

/**
 * Best-effort idempotency claim against `tool_calls` (matches Python ToolExecutor)
 * so retrying a LangGraph tool never double-books or duplicates external mutations.
 */
export async function claimToolIdempotency(input: {
  keyParts: Array<string | number | null | undefined>;
  toolName: string;
  shipmentId: string | null;
  requestPayload: Record<string, unknown>;
}): Promise<{ alreadyExecuted: boolean; idempotencyKey: string }> {
  const hash = createHash("sha256")
    .update(input.keyParts.map((p) => String(p ?? "")).join("|"))
    .digest("hex");
  try {
    const existing = await query<{ state: string }>(
      `SELECT state FROM tool_calls WHERE idempotency_key = $1 LIMIT 1`,
      [hash],
    );
    if (existing[0]?.state === "COMPLETED") {
      return { alreadyExecuted: true, idempotencyKey: hash };
    }
    if (!existing[0]) {
      await query(
        `INSERT INTO tool_calls (idempotency_key, shipment_id, tool, tier, state, request)
         VALUES ($1, $2, $3, 2, 'COMPLETED', $4::jsonb)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [hash, input.shipmentId, input.toolName, JSON.stringify(input.requestPayload)],
      );
    }
  } catch {
    // Local-store fallback does not enforce tool_calls table
  }
  return { alreadyExecuted: false, idempotencyKey: hash };
}

function generateOrderRef(): string {
  const year = new Date().getFullYear();
  const suffix = Math.floor(1000 + Math.random() * 8999);
  return `PO-${year}-${suffix}`;
}

function generateShipmentRef(): string {
  return `LG-${Math.floor(10000 + Math.random() * 89999)}`;
}

async function appendShipmentEvent(input: {
  shipmentId: string;
  type: string;
  fromState: string | null;
  toState: string | null;
  payload: Record<string, unknown>;
  actor: string;
}): Promise<void> {
  const seqRows = await query<{ next_seq: number }>(
    `SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM shipment_events WHERE shipment_id = $1`,
    [input.shipmentId],
  ).catch(() => [{ next_seq: 1 }]);
  const seq = Number(seqRows[0]?.next_seq ?? 1) || 1;

  await query(
    `INSERT INTO shipment_events (shipment_id, seq, type, from_state, to_state, payload, actor)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [
      input.shipmentId,
      seq,
      input.type,
      input.fromState,
      input.toState,
      JSON.stringify(input.payload),
      input.actor,
    ],
  ).catch(() => {});
}

async function syncOrderState(
  orderId: string | null,
  orderRef: string | null,
  state: GraphStage,
): Promise<void> {
  if (orderId) {
    await query(`UPDATE orders SET state = $1 WHERE id = $2`, [
      state,
      orderId,
    ]).catch(() => {});
    return;
  }
  if (orderRef) {
    await query(
      `UPDATE orders SET state = $1 WHERE reference = $2`,
      [state, orderRef],
    ).catch(() => {});
  }
}

function mapChannelToOrderSource(sourceChannel: string): {
  orderSource: string;
  createdVia: string;
} {
  const ch = sourceChannel.trim().toUpperCase();
  if (ch === "TELEGRAM" || ch === "WHATSAPP" || ch === "WIDGET" || ch === "WEB_CHAT_SUPPORT") {
    return { orderSource: ch === "WHATSAPP" ? "WHATSAPP" : "PORTAL", createdVia: "CHAT" };
  }
  if (ch === "EMAIL") return { orderSource: "EMAIL", createdVia: "EMAIL" };
  if (ch === "CSV") return { orderSource: "CSV", createdVia: "API" };
  if (ch === "API" || ch === "WEBHOOK") return { orderSource: "API", createdVia: "API" };
  return { orderSource: "MANUAL", createdVia: "MANUAL" };
}

/**
 * Tool 1 (Order Management Agent):
 * Upserts the real customer record, creates the Order + Order Item + Shipment (linked via order_id),
 * and validates deadline/fields (DRAFT -> VALIDATED or NEEDS_INFO).
 */
export async function toolOrderCreateAndValidate(input: {
  orderInput: GraphOrderInput;
  sourceChannel: string;
  contactId: string | null;
  rawMessage: string;
}): Promise<{
  customerId: string | null;
  orderId: string | null;
  orderReference: string;
  shipmentId: string | null;
  shipmentReference: string;
  stage: GraphStage;
  summary: string;
  mutations: string[];
}> {
  const { orderInput } = input;
  const { orgId: scopedOrgId, businessContext } = await loadPlanningBusinessContext({
    originCity: orderInput.originCity,
    destinationCity: orderInput.destinationCity,
    reeferRequired: orderInput.reefer,
    hazmatRequired: orderInput.hazmat,
  });
  const catalog = scopedOrgId ? await listProducts(scopedOrgId).catch(() => []) : [];
  const planEstimate = calculateShipmentPlan({
    originCity: orderInput.originCity,
    destinationCity: orderInput.destinationCity,
    weightKg: orderInput.weightKg,
    preferredMode: orderInput.preferredMode,
    deadlineIso: orderInput.deadlineIso,
    currency: orderInput.currency,
    businessContext,
  });
  const validation = validateAndEnrichOrderIntake({
    orderInput,
    planEstimate,
    businessContext,
    catalog,
  });

  const { orderSource, createdVia } = mapChannelToOrderSource(input.sourceChannel);
  const mutations: string[] = [];

  // 0. Duplicate order protection (last 5 minutes matching fingerprint — Postgres only)
  if (!isUsingLocalStore()) {
    try {
      const dupRows = await query<{
        order_id: string;
        order_ref: string;
        customer_id: string | null;
        shipment_id: string | null;
        shipment_ref: string | null;
        state: string;
      }>(
        `SELECT o.id AS order_id, o.reference AS order_ref, o.customer_id,
                s.id AS shipment_id, s.reference AS shipment_ref, COALESCE(s.state, o.state) AS state
           FROM orders o
           LEFT JOIN shipments s ON s.order_id = o.id
          WHERE o.raw->>'dedupFingerprint' = $1
            AND o.created_at >= now() - interval '5 minutes'
          ORDER BY o.created_at DESC
          LIMIT 1`,
        [validation.dedupFingerprint],
      );
      if (dupRows[0]?.order_id && dupRows[0]?.order_ref) {
        const existing = dupRows[0];
        mutations.push(`orders.deduplicated(${existing.order_ref})`);
        return {
          customerId: existing.customer_id,
          orderId: existing.order_id,
          orderReference: existing.order_ref,
          shipmentId: existing.shipment_id,
          shipmentReference: existing.shipment_ref ?? existing.order_ref,
          stage: (existing.state as GraphStage) || "VALIDATED",
          summary: `Deduplicated repeat submission — reused existing order ${existing.order_ref}${existing.shipment_ref ? ` / shipment ${existing.shipment_ref}` : ""}.`,
          mutations,
        };
      }
    } catch {
      // Non-fatal
    }
  }

  // 1. Upsert Customer
  let customerId: string | null = null;
  const custName = orderInput.customerName.trim() || "Direct Customer";
  if (!/^(direct customer|customer|telegram\s+\d+|whatsapp\s+\d+|widget\s+)/i.test(custName)) {
    try {
      const code =
        custName
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 18) || `CUST-${Math.floor(1000 + Math.random() * 8999)}`;
      const existing = await query<{ id: string }>(
        `SELECT id FROM customers WHERE lower(name) = lower($1) OR upper(code) = upper($2) LIMIT 1`,
        [custName, code],
      );
      if (existing[0]) {
        customerId = existing[0].id;
      } else {
        const inserted = await query<{ id: string }>(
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
                email: orderInput.customerEmail ?? undefined,
                phone: orderInput.customerPhone ?? undefined,
                role: "primary",
              },
            ]),
          ],
        );
        customerId = inserted[0]?.id ?? null;
        if (customerId) mutations.push(`customers.upsert(${custName})`);
      }
    } catch {
      customerId = null;
    }
  }

  // 2. Create Order + Order Item
  let orderReference = generateOrderRef();
  const quantity = Math.max(1, Math.round(orderInput.quantity || 1));
  const rawOrder = {
    channel: input.sourceChannel,
    customerName: custName,
    customerEmail: orderInput.customerEmail ?? null,
    customerPhone: orderInput.customerPhone ?? null,
    originCity: orderInput.originCity,
    destinationCity: orderInput.destinationCity,
    cargoDescription: orderInput.cargoDescription,
    sku: validation.matchedSku,
    weightKg: validation.resolvedWeightKg,
    weightEstimated: validation.weightEstimated,
    volumeCbm: validation.resolvedVolumeCbm,
    hazmat: validation.resolvedHazmat,
    reefer: validation.resolvedReefer,
    quantity,
    itemsCount: quantity,
    hsCode: orderInput.hsCode ?? null,
    incoterm: orderInput.incoterm ?? null,
    complianceWarnings: validation.complianceWarnings,
    dedupFingerprint: validation.dedupFingerprint,
    notes: orderInput.notes || input.rawMessage.slice(0, 400),
  };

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
  if (orderRows[0]?.reference) orderReference = orderRows[0].reference;
  mutations.push(`orders.insert(${orderReference})`);
  if (validation.matchedProduct) {
    mutations.push(`catalog.sku_matched(${validation.matchedSku})`);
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
       VALUES ($1, 1, $2, $3, $4)
       ON CONFLICT (order_id, line_no) DO NOTHING`,
      [orderId, validation.matchedSku, orderInput.cargoDescription, quantity],
    ).catch(() => {});
  }

  // 3. Create Shipment linked to Order
  const candidateShipRef = generateShipmentRef();
  const originObj = {
    city: orderInput.originCity,
    ...(orderInput.originAddress ? { address: orderInput.originAddress } : {}),
    ...(orderInput.originCountry ? { country: orderInput.originCountry } : {}),
    contact_name: custName,
    ...(orderInput.customerPhone ? { contact_phone: orderInput.customerPhone } : {}),
    ...(orderInput.customerEmail ? { contact_email: orderInput.customerEmail } : {}),
  };
  const destObj = {
    city: orderInput.destinationCity,
    ...(orderInput.destinationAddress ? { address: orderInput.destinationAddress } : {}),
    ...(orderInput.destinationCountry ? { country: orderInput.destinationCountry } : {}),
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
        description: orderInput.cargoDescription,
        sku: validation.matchedSku,
        weight_kg: validation.resolvedWeightKg,
        weight_estimated: validation.weightEstimated,
        ...(validation.resolvedVolumeCbm ? { volume_cbm: validation.resolvedVolumeCbm } : {}),
        quantity,
        preferred_mode: planEstimate.mode,
        ...(orderInput.hsCode ? { hs_code: orderInput.hsCode } : {}),
        ...(orderInput.incoterm ? { incoterm: orderInput.incoterm } : {}),
        hazmat: validation.resolvedHazmat,
        reefer: validation.resolvedReefer,
      }),
      planEstimate.deadlineIso,
      JSON.stringify({
        lane_label: `${orderInput.originCity} -> ${orderInput.destinationCity}`,
        modes: [planEstimate.mode],
        preferred_mode: planEstimate.mode,
      }),
      createdVia,
      input.contactId ?? null,
    ],
  );
  const shipmentId = shipRows[0]?.id ?? null;
  const shipmentReference = shipRows[0]?.reference ?? candidateShipRef;
  mutations.push(`shipments.insert(${shipmentReference})`);

  if (shipmentId && orderId) {
    await query(`UPDATE shipments SET order_id = $1 WHERE id = $2`, [
      orderId,
      shipmentId,
    ]).catch(() => {});
  }
  if (shipmentId && customerId) {
    await query(`UPDATE shipments SET customer_id = $1 WHERE id = $2`, [
      customerId,
      shipmentId,
    ]).catch(() => {});
  }
  if (input.contactId && shipmentId) {
    await query(
      `UPDATE channel_contacts SET last_shipment_id = $1, draft = NULL, last_seen_at = now() WHERE id = $2`,
      [shipmentId, input.contactId],
    ).catch(() => {});
  }

  // 4. Validate Order (DRAFT -> VALIDATED | NEEDS_INFO)
  if (shipmentId) {
    await appendShipmentEvent({
      shipmentId,
      type: "order.received",
      fromState: null,
      toState: "DRAFT",
      payload: {
        orderReference,
        customerName: custName,
        sku: validation.matchedSku,
        sourceChannel: input.sourceChannel,
      },
      actor: "agent:order-management",
    });
  }

  if (!validation.valid) {
    const reasonText = validation.blockingReasons.join(" ");
    await syncOrderState(orderId, orderReference, "NEEDS_INFO");
    if (shipmentId) {
      await query(`UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`, [
        "NEEDS_INFO",
        shipmentId,
      ]);
      await appendShipmentEvent({
        shipmentId,
        type: "order.info_requested",
        fromState: "DRAFT",
        toState: "NEEDS_INFO",
        payload: {
          reasons: validation.blockingReasons,
          reason: reasonText,
          orderReference,
        },
        actor: "agent:order-management",
      });
    }
    mutations.push("orders.state=NEEDS_INFO", "shipments.state=NEEDS_INFO");
    return {
      customerId,
      orderId,
      orderReference,
      shipmentId,
      shipmentReference,
      stage: "NEEDS_INFO",
      summary: `Order ${orderReference} for ${custName} held in NEEDS_INFO: ${reasonText}`,
      mutations,
    };
  }

  const complianceNotes = validation.complianceWarnings;
  if (complianceNotes.length > 0) {
    mutations.push(`compliance.warnings(${complianceNotes.length})`);
  }

  // Auto-create port/documentation cutoff clocks for ocean (SEA) or cross-border shipments
  if (scopedOrgId && shipmentId && validation.shouldScheduleDocCutoff) {
    const baseMs = orderInput.deadlineIso ? new Date(orderInput.deadlineIso).getTime() : Date.now() + 72 * 3600_000;
    const docDue = new Date(Math.max(Date.now() + 12 * 3600_000, baseMs - 48 * 3600_000)).toISOString();
    await createShipmentCutoff(scopedOrgId, {
      shipmentId,
      kind: "DOC_CUTOFF",
      dueAt: docDue,
      notes: "Auto-scheduled by Order Management Agent.",
    }).catch(() => {});
    mutations.push("cutoffs.create(DOC_CUTOFF)");
    if (validation.shouldScheduleIsfCutoff) {
      await createShipmentCutoff(scopedOrgId, {
        shipmentId,
        kind: "ISF_10_2",
        dueAt: new Date(Math.max(Date.now() + 8 * 3600_000, baseMs - 72 * 3600_000)).toISOString(),
        notes: "24h pre-lading ISF 10+2 auto-scheduled by Order Management Agent.",
      }).catch(() => {});
      mutations.push("cutoffs.create(ISF_10_2)");
    }
  }

  await syncOrderState(orderId, orderReference, "VALIDATED");
  if (shipmentId) {
    await query(`UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`, [
      "VALIDATED",
      shipmentId,
    ]);
    await appendShipmentEvent({
      shipmentId,
      type: "order.validated",
      fromState: "DRAFT",
      toState: "VALIDATED",
      payload: {
        orderReference,
        customerName: custName,
        sku: validation.matchedSku,
        weightKg: validation.resolvedWeightKg,
        quantity,
        complianceNotes,
      },
      actor: "agent:order-management",
    });
  }
  mutations.push("orders.state=VALIDATED", "shipments.state=VALIDATED");

  return {
    customerId,
    orderId,
    orderReference,
    shipmentId,
    shipmentReference,
    stage: "VALIDATED",
    summary: `Validated order ${orderReference} / shipment ${shipmentReference} for ${custName} (${quantity} unit(s), ${validation.resolvedWeightKg}kg${validation.matchedProduct ? `, SKU ${validation.matchedSku}` : ""}, ${orderInput.originCity} -> ${orderInput.destinationCity}).${
      complianceNotes.length > 0 ? ` Compliance notes: ${complianceNotes.join(" ")}` : ""
    }`,
    mutations,
  };
}

/**
 * Tool 2 (Warehouse Coordination Agent):
 * Checks warehouse inventory & special handling compliance, reserves stock in `inventory_reservations`,
 * and transitions VALIDATED -> ALLOCATED (or EXCEPTION on shortfall).
 */
export async function toolWarehouseAllocate(input: {
  orderId: string | null;
  orderReference: string | null;
  shipmentId: string;
  orderInput: GraphOrderInput;
}): Promise<{
  stage: GraphStage;
  allocationSummary: string;
  exceptionSummary: string | null;
  mutations: string[];
}> {
  const { shipmentId, orderInput } = input;
  const neededQty = Math.max(1, Math.round(orderInput.quantity || 1));
  const mutations: string[] = [];

  // Resolve real SKU & handling flags saved by Order Management Agent + workspace sector
  const [{ orgId: whOrgId, businessContext }, shipMetaRows] = await Promise.all([
    loadPlanningBusinessContext({
      originCity: orderInput.originCity,
      destinationCity: orderInput.destinationCity,
      reeferRequired: orderInput.reefer,
      hazmatRequired: orderInput.hazmat,
    }),
    query<{ cargo: Record<string, unknown> | null }>(
      `SELECT cargo FROM shipments WHERE id = $1 LIMIT 1`,
      [shipmentId],
    ).catch(() => []),
  ]);

  const shipCargo = shipMetaRows[0]?.cargo ?? {};
  const resolvedOrderSku =
    (typeof shipCargo.sku === "string" && shipCargo.sku.trim()) || "DEFAULT";
  const resolvedHazmat = Boolean(orderInput.hazmat || shipCargo.hazmat);
  const resolvedReefer = Boolean(orderInput.reefer || shipCargo.reefer);

  const stockRows = await query<{
    warehouse_id?: string | null;
    warehouse: string;
    city?: string | null;
    dispatch_lead_hours?: number | string | null;
    handles_hazmat?: boolean;
    handles_reefer?: boolean;
    sku: string;
    on_hand: number | string;
    reserved: number | string;
    available?: number | string;
  }>(
    `SELECT w.id AS warehouse_id,
            w.code AS warehouse,
            l.city AS city,
            w.dispatch_lead_hours,
            w.handles_hazmat,
            w.handles_reefer,
            i.sku,
            i.on_hand,
            i.reserved,
            (i.on_hand - i.reserved) AS available
       FROM inventory i
       JOIN warehouses w ON w.id = i.warehouse_id
       LEFT JOIN locations l ON l.id = w.location_id
      WHERE w.active
        AND (upper(i.sku) = upper($1) OR upper(i.sku) = 'DEFAULT')
        AND (i.on_hand - i.reserved) > 0
      ORDER BY (upper(i.sku) = upper($1)) DESC,
               (lower(COALESCE(l.city, '')) = lower($2)) DESC,
               (i.on_hand - i.reserved) DESC,
               w.dispatch_lead_hours ASC`,
    [resolvedOrderSku, orderInput.originCity ?? ""],
  ).catch(() => []);

  const allocPlan = planWarehouseAllocation({
    sku: resolvedOrderSku,
    neededQty,
    originCity: orderInput.originCity,
    deadlineIso: orderInput.deadlineIso,
    hazmat: resolvedHazmat,
    reefer: resolvedReefer,
    primarySector: businessContext?.primarySector ?? null,
    stockRows,
  });

  if (allocPlan.blocked && allocPlan.blockReason) {
    const kind = allocPlan.blockKind ?? "ALLOCATION_SHORT";
    const msg = allocPlan.blockReason;
    await syncOrderState(input.orderId, input.orderReference, "EXCEPTION");
    await query(`UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`, [
      "EXCEPTION",
      shipmentId,
    ]);
    await appendShipmentEvent({
      shipmentId,
      type: kind === "HANDLING_COMPLIANCE_BLOCK" ? "warehouse.compliance_blocked" : "warehouse.allocation_short",
      fromState: "VALIDATED",
      toState: "EXCEPTION",
      payload: {
        sku: allocPlan.resolvedSku,
        needed: neededQty,
        available: allocPlan.totalAvailableCompliant,
        kind,
        reason: msg,
      },
      actor: "agent:warehouse-coordination",
    });
    await query(
      `INSERT INTO exceptions (shipment_id, kind, severity, state, detected_by, summary, detail)
       VALUES ($1, $2, 'HIGH', 'OPEN', 'agent:warehouse-coordination', $3, $4::jsonb)
       ON CONFLICT DO NOTHING`,
      [
        shipmentId,
        kind,
        msg,
        JSON.stringify({
          sku: allocPlan.resolvedSku,
          needed: neededQty,
          available: allocPlan.totalAvailableCompliant,
        }),
      ],
    ).catch(() => {});
    await emitTeamNotification({
      kind: "EXCEPTION_RAISED",
      severity: "HIGH",
      targetRoles: ["ADMIN", "DISPATCHER"],
      shipmentId,
      orderRef: input.orderReference,
      title:
        kind === "HANDLING_COMPLIANCE_BLOCK"
          ? `Warehouse Compliance Block on ${input.orderReference ?? "Order"}`
          : `Inventory Shortfall on ${input.orderReference ?? "Order"}`,
      body: msg,
      actionUrl: "/exceptions",
      dedupeKey: `${kind.toLowerCase()}:${shipmentId}`,
      skipExternalFanout: isUsingLocalStore(),
    }).catch(() => {});
    mutations.push("shipments.state=EXCEPTION", `exceptions.insert(${kind})`);
    return {
      stage: "EXCEPTION",
      allocationSummary: msg,
      exceptionSummary: msg,
      mutations,
    };
  }

  const reservedLines: Array<{ warehouse: string; sku: string; quantity: number }> = [];
  let remaining = allocPlan.allocationMode === "WAREHOUSE_STOCK" ? neededQty : 0;

  for (const line of allocPlan.reservations) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, line.quantity);
    if (take <= 0) continue;

    if (line.warehouse_id) {
      const held = await query<{ warehouse_id: string }>(
        `UPDATE inventory
            SET reserved = reserved + $1, updated_at = now()
          WHERE warehouse_id = $2
            AND upper(sku) = upper($3)
            AND (on_hand - reserved) >= $1
         RETURNING warehouse_id`,
        [take, line.warehouse_id, line.sku],
      ).catch(() => []);
      if (held.length > 0) {
        await query(
          `INSERT INTO inventory_reservations (shipment_id, warehouse_id, sku, quantity, state)
           VALUES ($1, $2, $3, $4, 'HELD')
           ON CONFLICT (shipment_id, warehouse_id, sku) WHERE state = 'HELD' DO NOTHING`,
          [shipmentId, line.warehouse_id, line.sku, take],
        ).catch(() => {});
        reservedLines.push({ warehouse: line.warehouse, sku: line.sku, quantity: take });
        remaining -= take;
        mutations.push(`inventory.reserve(${line.warehouse}:${line.sku}:${take})`);
      }
    }
  }

  // Concurrent reservation race guard: if warehouse stock was expected and couldn't be fully reserved, raise exception
  if (
    allocPlan.allocationMode === "WAREHOUSE_STOCK" &&
    allocPlan.reservations.some((r) => Boolean(r.warehouse_id)) &&
    remaining > 0
  ) {
    const msg = `Concurrent reservation shortfall for SKU ${allocPlan.resolvedSku}: reserved ${neededQty - remaining} of ${neededQty} unit(s).`;
    await syncOrderState(input.orderId, input.orderReference, "EXCEPTION");
    await query(`UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`, [
      "EXCEPTION",
      shipmentId,
    ]);
    await query(
      `INSERT INTO exceptions (shipment_id, kind, severity, state, detected_by, summary, detail)
       VALUES ($1, 'ALLOCATION_SHORT', 'HIGH', 'OPEN', 'agent:warehouse-coordination', $2, $3::jsonb)
       ON CONFLICT DO NOTHING`,
      [shipmentId, msg, JSON.stringify({ sku: allocPlan.resolvedSku, needed: neededQty, reserved: neededQty - remaining })],
    ).catch(() => {});
    mutations.push("shipments.state=EXCEPTION", "exceptions.insert(ALLOCATION_SHORT)");
    return {
      stage: "EXCEPTION",
      allocationSummary: msg,
      exceptionSummary: msg,
      mutations,
    };
  }

  const allocPayload = {
    sku: allocPlan.resolvedSku,
    quantity: neededQty,
    allocation_mode: allocPlan.allocationMode,
    lead_time_warning: allocPlan.leadTimeWarning,
    lines: reservedLines,
    rationale:
      reservedLines.length > 0
        ? `Reserved ${neededQty} unit(s) of ${allocPlan.resolvedSku} across ${reservedLines.map((l) => `${l.warehouse} (${l.quantity})`).join(", ")}.`
        : `Direct shipper pickup staged in ${orderInput.originCity} for ${neededQty} unit(s) (${allocPlan.resolvedSku}).`,
    reserved_at: new Date().toISOString(),
  };

  await syncOrderState(input.orderId, input.orderReference, "ALLOCATED");
  await query(
    `UPDATE shipments SET state = $1, allocation = $2::jsonb, updated_at = now() WHERE id = $3`,
    ["ALLOCATED", JSON.stringify(allocPayload), shipmentId],
  );
  await appendShipmentEvent({
    shipmentId,
    type: "warehouse.allocation_reserved",
    fromState: "VALIDATED",
    toState: "ALLOCATED",
    payload: allocPayload,
    actor: "agent:warehouse-coordination",
  });
  mutations.push("orders.state=ALLOCATED", "shipments.state=ALLOCATED");
  if (allocPlan.leadTimeWarning) {
    mutations.push("warehouse.lead_time_warning");
  }

  // Guardrail: auto-build serpentine pick wave if warehouse has stocked bins
  let waveNote = "";
  if (whOrgId && reservedLines.length > 0) {
    try {
      const bins = await listWarehouseBins(whOrgId);
      const stocked = bins.filter((b) => b.qty_on_hand > 0);
      if (stocked.length > 0) {
        const wave = await createPickWave(whOrgId, {
          warehouseId: stocked[0].warehouse_id,
          shipmentRefs: [input.orderReference ?? input.shipmentId.slice(0, 8)],
          binIds: [],
        });
        mutations.push(`wms.pick_wave(${wave.wave_number}:${wave.saved_pct}%_saved)`);
        waveNote = ` Generated serpentine pick wave ${wave.wave_number} (${wave.optimized_walk_m}m, ${wave.saved_pct}% walk saved).`;
      }
    } catch {
      // Non-fatal
    }
  }

  const leadNote = allocPlan.leadTimeWarning ? ` Warning: ${allocPlan.leadTimeWarning}` : "";
  return {
    stage: "ALLOCATED",
    allocationSummary: `${allocPayload.rationale}${waveNote}${leadNote}`,
    exceptionSummary: null,
    mutations,
  };
}

/**
 * Tool 3 (Route Optimization + Fleet Management Agent):
 * Computes corridor distance/transit/CO2/cost, writes a real `shipment_legs` row,
 * assigns an available compliant vehicle + driver when applicable, and transitions ALLOCATED -> PLANNED.
 */
export async function toolRoutePlanAndFleetAssign(input: {
  orderId: string | null;
  orderReference: string | null;
  shipmentId: string;
  orderInput: GraphOrderInput;
}): Promise<{
  stage: GraphStage;
  legId: string | null;
  planSummary: string;
  assignedDriverName: string | null;
  assignedVehicleReg: string | null;
  estimatedCostMinor: number;
  currency: string;
  mode: string;
  transitHours: number;
  mutations: string[];
}> {
  const { shipmentId, orderInput } = input;
  const mutations: string[] = [];

  const { orgId: routeOrgId, businessContext } = await loadPlanningBusinessContext({
    originCity: orderInput.originCity,
    destinationCity: orderInput.destinationCity,
    reeferRequired: orderInput.reefer,
    hazmatRequired: orderInput.hazmat,
  });

  const plan = calculateShipmentPlan({
    originCity: orderInput.originCity,
    destinationCity: orderInput.destinationCity,
    weightKg: orderInput.weightKg,
    preferredMode: orderInput.preferredMode,
    deadlineIso: orderInput.deadlineIso,
    currency: orderInput.currency,
    businessContext,
  });

  // Strict business-scope gate: never silently fabricate a plan outside what this business operates
  if (plan.scopeViolation && plan.scopeViolationReason) {
    const scopePayload = {
      lane_label: `${orderInput.originCity} -> ${orderInput.destinationCity}`,
      requested_mode: orderInput.preferredMode ?? plan.mode,
      allowed_modes: businessContext?.allowedModes ?? [],
      primary_sector: businessContext?.primarySector ?? null,
      reason: plan.scopeViolationReason,
      routing_solver: "langgraph-route-fleet-agent",
    };
    await syncOrderState(input.orderId, input.orderReference, "EXCEPTION");
    await query(
      `UPDATE shipments SET state = 'EXCEPTION', plan = $1::jsonb, updated_at = now() WHERE id = $2`,
      [JSON.stringify(scopePayload), shipmentId],
    ).catch(() => {});
    await query(
      `INSERT INTO exceptions (shipment_id, kind, severity, state, summary, payload)
       VALUES ($1, 'SCOPE_MISMATCH', 'HIGH', 'OPEN', $2, $3::jsonb)`,
      [shipmentId, plan.scopeViolationReason, JSON.stringify(scopePayload)],
    ).catch(() => {});
    await appendShipmentEvent({
      shipmentId,
      type: "planning.scope_mismatch",
      fromState: "ALLOCATED",
      toState: "EXCEPTION",
      payload: scopePayload,
      actor: "agent:route-optimization",
    });
    mutations.push("planning.scope_blocked", "shipments.state=EXCEPTION");
    return {
      stage: "EXCEPTION",
      legId: null,
      planSummary: `Blocked planning: ${plan.scopeViolationReason}`,
      assignedDriverName: null,
      assignedVehicleReg: null,
      estimatedCostMinor: plan.estimatedCostMinor,
      currency: plan.currency,
      mode: plan.mode,
      transitHours: plan.transitHours,
      mutations,
    };
  }

  // Guardrail 1: Match contracted carrier rate card BEFORE writing shipment_legs so leg & plan costs stay 100% in sync
  let resolvedEstimatedCostMinor = plan.estimatedCostMinor;
  let resolvedCurrency = plan.currency;
  let backhaulNote = "";
  let rateNote = "";
  let topBackhaul: Record<string, unknown> | null = null;
  let tradeAdvisory: Record<string, unknown> | null = null;

  if (routeOrgId) {
    try {
      const rates = await listCarrierRates(routeOrgId);
      const matched = matchBestCarrierRate(rates, {
        mode: plan.mode,
        origin: orderInput.originCity,
        destination: orderInput.destinationCity,
        weightKg: plan.chargeableWeightKg,
        distanceKm: plan.distanceKm,
      });
      if (matched && matched.estimatedMinor > 0 && matched.rate.currency === plan.currency) {
        resolvedEstimatedCostMinor = matched.estimatedMinor;
        resolvedCurrency = matched.rate.currency;
        rateNote = ` Matched contracted rate (${matched.rate.carrier_name ?? matched.rate.mode}: ${(matched.estimatedMinor / 100).toFixed(2)} ${matched.rate.currency}).`;
        mutations.push(`rates.contract_matched(${matched.rate.id.slice(0, 8)})`);
      }
    } catch {
      // Non-fatal
    }
    try {
      const opportunities = await findBackhaulOpportunitiesForOrg(routeOrgId);
      const hit =
        opportunities.find((o) => o.inboundId === shipmentId || o.outboundId === shipmentId) ??
        opportunities[0];
      if (hit) {
        topBackhaul = { ...hit };
        backhaulNote = ` Backhaul pair detected: ${hit.inboundRef} + ${hit.outboundRef} (saves ~${hit.savedEmptyKm} empty km).`;
        mutations.push(`backhaul.suggested(+${hit.savedEmptyKm}km)`);
      }
    } catch {
      // Non-fatal
    }
  }

  // Cross-border customs / port intelligence advisory (IMF PortWatch & World Bank LPI/Tariffs)
  if (plan.customsRequired && orderInput.destinationCity) {
    try {
      const intel = await getCountryAndPortIntelligence(orderInput.destinationCity);
      if (intel) {
        tradeAdvisory = { ...intel };
        mutations.push("trade_intel.attached");
      }
    } catch {
      // Non-fatal
    }
  }

  // Match available compliant conveyance & driver ONLY when the business runs owned/hybrid fleet
  let conveyanceId: string | null = null;
  let vehicleReg: string | null = null;
  let driverId: string | null = null;
  let driverName: string | null = null;
  let equipmentWarning: string | null = null;

  if (plan.executionModel !== "BROKERED_CARRIER") {
    const [vehicles, oosRows] = await Promise.all([
      query<{
        id: string;
        mode: string;
        identifiers: Record<string, unknown> | null;
        capacity_kg: number | string | null;
        reefer?: boolean | null;
        hazmat_certified?: boolean | null;
        assigned_to?: string | null;
      }>(
        `SELECT c.id, c.mode, c.identifiers, c.capacity_kg, c.reefer, c.hazmat_certified,
                (SELECT s.reference FROM shipment_legs sl
                   JOIN shipments s ON s.id = sl.shipment_id
                  WHERE sl.conveyance_id = c.id
                    AND sl.state IN ('PLANNED', 'BOOKED', 'IN_TRANSIT')
                    AND sl.shipment_id <> $2
                  LIMIT 1) AS assigned_to
           FROM conveyances c
          WHERE c.active = true
            AND upper(c.mode) = upper($1)
          LIMIT 30`,
        [plan.mode, shipmentId],
      ).catch(() => []),
      isUsingLocalStore()
        ? Promise.resolve([])
        : query<{ conveyance_id: string | null; unit_label: string | null }>(
            `SELECT DISTINCT conveyance_id, unit_label
               FROM fleet_maintenance_logs
              WHERE out_of_service = true`,
          ).catch(() => []),
    ]);

    const oosIds = new Set(
      oosRows.map((r) => r.conveyance_id).filter((id): id is string => Boolean(id)),
    );
    const oosLabels = new Set(
      oosRows
        .map((r) => r.unit_label?.trim().toUpperCase())
        .filter((l): l is string => Boolean(l)),
    );

    const vehicleByReg = new Map<string, (typeof vehicles)[number]>();
    const candidates = vehicles
      .filter((v) => {
        if (oosIds.has(v.id)) return false;
        const ids = v.identifiers ?? {};
        const reg = String(ids.registration ?? ids.name ?? ids.code ?? "").trim().toUpperCase();
        if (reg && oosLabels.has(reg)) return false;
        return true;
      })
      .map((v) => {
        const ids = v.identifiers ?? {};
        const reg = String(ids.registration ?? ids.name ?? ids.code ?? v.id.slice(0, 8));
        vehicleByReg.set(reg.toUpperCase(), v);
        return {
          registration: reg,
          active: true,
          assigned_to: v.assigned_to ?? null,
          capacity_kg: v.capacity_kg,
          reefer: Boolean(v.reefer),
          hazmat_certified: Boolean(v.hazmat_certified),
          mode: v.mode,
        };
      });

    const bestFit = matchBestConveyance(
      {
        weightKg: plan.weightKg,
        reefer: Boolean(orderInput.reefer || businessContext?.primarySector === "COLD_CHAIN_WMS"),
        hazmat: Boolean(orderInput.hazmat),
        preferredMode: plan.mode,
      },
      candidates,
    );

    if (bestFit && bestFit.registration) {
      const matched = vehicleByReg.get(bestFit.registration.toUpperCase());
      conveyanceId = matched?.id ?? null;
      vehicleReg = bestFit.registration;
    } else if (vehicles.length > 0 && (orderInput.reefer || orderInput.hazmat)) {
      equipmentWarning = `No idle ${[
        orderInput.reefer ? "reefer" : null,
        orderInput.hazmat ? "hazmat-certified" : null,
      ]
        .filter(Boolean)
        .join("+")} ${plan.mode} conveyance available for ${plan.weightKg} kg load; requires dispatch review or brokered backup.`;
      mutations.push("fleet.equipment_gap_flagged");
    }

    const drivers = await query<{
      id: string;
      name: string;
      duty_status?: string | null;
      hos_drive_remaining_hours?: number | string | null;
      licence_expiry?: string | Date | null;
      hazmat_certified?: boolean | null;
      reefer_capable?: boolean | null;
    }>(
      `SELECT id, name, duty_status, hos_drive_remaining_hours, licence_expiry, hazmat_certified, reefer_capable
         FROM drivers
        WHERE active = true
        ORDER BY COALESCE(hos_drive_remaining_hours, 11) DESC
        LIMIT 20`,
    ).catch(() => []);

    const minRequiredHos = Math.min(Math.max(2, plan.transitHours), 11);
    const nowMs = Date.now();
    const matchedDriver = drivers.find((d) => {
      const status = String(d.duty_status ?? "AVAILABLE").toUpperCase();
      if (status === "OFF_DUTY" || status === "SUSPENDED" || status === "ON_ROUTE") return false;
      if (d.licence_expiry) {
        const expMs = new Date(d.licence_expiry).getTime();
        if (!Number.isNaN(expMs) && expMs <= nowMs) return false;
      }
      const hosRemaining = Number(d.hos_drive_remaining_hours ?? 11);
      if (hosRemaining < Math.min(minRequiredHos, 4)) return false;
      if (orderInput.hazmat && d.hazmat_certified === false) return false;
      if (orderInput.reefer && d.reefer_capable === false) return false;
      return true;
    });
    if (matchedDriver) {
      driverId = matchedDriver.id;
      driverName = matchedDriver.name;
    }
  } else {
    mutations.push("execution_model.brokered_carrier");
  }

  // Write real shipment_legs row (upsert sequence 1) using resolved contracted cost
  const departureAt = new Date(Date.now() + 2 * 3_600_000).toISOString();
  const arrivalAt = new Date(Date.now() + (2 + plan.transitHours) * 3_600_000).toISOString();
  const legMetadata = {
    origin_name: orderInput.originCity,
    destination_name: orderInput.destinationCity,
    assigned_vehicle: vehicleReg,
    assigned_driver: driverName,
    execution_model: plan.executionModel,
    customs_required: plan.customsRequired,
    mode_adjustment: plan.modeAdjustmentReason,
    planned_by: "langgraph:route-optimization",
  };

  let legId: string | null = null;
  try {
    await query(`DELETE FROM shipment_legs WHERE shipment_id = $1 AND state = 'PLANNED'`, [
      shipmentId,
    ]).catch(() => {});
    const legRows = await query<{ id: string }>(
      `INSERT INTO shipment_legs
         (shipment_id, sequence, mode, state, conveyance_id, driver_id, load_type,
          planned_departure, planned_arrival, eta, cost_minor, currency, distance_km, co2e_kg, metadata)
       VALUES ($1, 1, $2, 'PLANNED', $3, $4, $5, $6, $7, $7, $8, $9, $10, $11, $12::jsonb)
       ON CONFLICT (shipment_id, sequence) DO UPDATE
         SET mode = EXCLUDED.mode,
             conveyance_id = EXCLUDED.conveyance_id,
             driver_id = EXCLUDED.driver_id,
             load_type = EXCLUDED.load_type,
             planned_departure = EXCLUDED.planned_departure,
             planned_arrival = EXCLUDED.planned_arrival,
             eta = EXCLUDED.eta,
             cost_minor = EXCLUDED.cost_minor,
             currency = EXCLUDED.currency,
             distance_km = EXCLUDED.distance_km,
             co2e_kg = EXCLUDED.co2e_kg,
             metadata = EXCLUDED.metadata,
             updated_at = now()
       RETURNING id`,
      [
        shipmentId,
        plan.mode,
        conveyanceId,
        driverId,
        plan.loadType,
        departureAt,
        arrivalAt,
        resolvedEstimatedCostMinor,
        resolvedCurrency,
        plan.distanceKm,
        plan.co2eKg,
        JSON.stringify(legMetadata),
      ],
    );
    legId = legRows[0]?.id ?? null;
    mutations.push(`shipment_legs.upsert(seq=1,mode=${plan.mode},load=${plan.loadType})`);
  } catch {
    // Local-store fallback compatibility
    mutations.push(`plan.computed(mode=${plan.mode})`);
  }

  const planPayload = {
    lane_label: `${orderInput.originCity} -> ${orderInput.destinationCity}`,
    modes: [plan.mode],
    preferred_mode: plan.mode,
    load_type: plan.loadType,
    execution_model: plan.executionModel,
    distance_km: plan.distanceKm,
    transit_hours: plan.transitHours,
    chargeable_weight_kg: plan.chargeableWeightKg,
    estimated_cost_minor: resolvedEstimatedCostMinor,
    currency: resolvedCurrency,
    co2e_kg: plan.co2eKg,
    meets_deadline: plan.meetsDeadline,
    customs_required: plan.customsRequired,
    mode_adjustment_reason: plan.modeAdjustmentReason,
    equipment_warning: equipmentWarning,
    routing_solver: "langgraph-route-fleet-agent",
    assigned_vehicle: vehicleReg,
    assigned_driver: driverName,
    projected_delivery: arrivalAt,
    backhaul_opportunity: topBackhaul,
    trade_advisory: tradeAdvisory,
  };

  await syncOrderState(input.orderId, input.orderReference, "PLANNED");
  await query(
    `UPDATE shipments SET state = $1, plan = $2::jsonb, updated_at = now() WHERE id = $3`,
    ["PLANNED", JSON.stringify(planPayload), shipmentId],
  );
  await appendShipmentEvent({
    shipmentId,
    type: "planning.estimated",
    fromState: "ALLOCATED",
    toState: "PLANNED",
    payload: planPayload,
    actor: "agent:route-optimization",
  });
  mutations.push("orders.state=PLANNED", "shipments.state=PLANNED");
  if (vehicleReg) mutations.push(`fleet.assign_vehicle(${vehicleReg})`);
  if (driverName) mutations.push(`fleet.assign_driver(${driverName})`);

  // Flag proactive DEADLINE_RISK exception when no allowed mode can meet SLA
  if (!plan.meetsDeadline) {
    await query(
      `INSERT INTO exceptions (shipment_id, kind, severity, state, summary, payload)
       VALUES ($1, 'DEADLINE_RISK', 'MEDIUM', 'OPEN', $2, $3::jsonb)`,
      [
        shipmentId,
        `Planned ${plan.mode} transit (${plan.transitHours}h) exceeds promised deadline (${plan.deadlineIso}).`,
        JSON.stringify({ mode: plan.mode, transitHours: plan.transitHours, deadlineIso: plan.deadlineIso }),
      ],
    ).catch(() => {});
    mutations.push("exceptions.deadline_risk_flagged");
  }

  const adjustNote = plan.modeAdjustmentReason ? ` ${plan.modeAdjustmentReason}` : "";
  const equipNote = equipmentWarning ? ` Warning: ${equipmentWarning}` : "";
  const planSummary = `Planned ${plan.mode} (${plan.loadType}) corridor ${orderInput.originCity} -> ${orderInput.destinationCity} (${plan.distanceKm} km, ~${plan.transitHours}h, ${plan.co2eKg} kg CO2e)${
    vehicleReg || driverName
      ? ` with ${[vehicleReg, driverName].filter(Boolean).join(" / ")}`
      : plan.executionModel === "BROKERED_CARRIER"
        ? " for brokered carrier tendering"
        : ""
  }.${adjustNote}${rateNote}${backhaulNote}${equipNote}`;

  return {
    stage: "PLANNED",
    legId,
    planSummary,
    assignedDriverName: driverName,
    assignedVehicleReg: vehicleReg,
    estimatedCostMinor: resolvedEstimatedCostMinor,
    currency: resolvedCurrency,
    mode: plan.mode,
    transitHours: plan.transitHours,
    mutations,
  };
}

/**
 * Tool 4 (Carrier Management & Policy Gate Agent):
 * Evaluates active carriers using 6-factor weighted scoring, writes `quotes` rows,
 * checks workspace `policies.max_auto_spend_minor`, and either auto-books (`BOOKED`)
 * or opens a policy approval (`AWAITING_APPROVAL`).
 */
export async function toolCarrierSourceAndBook(input: {
  orderId: string | null;
  orderReference: string | null;
  shipmentId: string;
  shipmentReference: string;
  legId: string | null;
  mode: string;
  estimatedCostMinor: number;
  currency: string;
  transitHours: number;
  originCity?: string | null;
  destinationCity?: string | null;
  cargoDescription?: string | null;
  quantity?: number | null;
  weightKg?: number | null;
}): Promise<{
  stage: GraphStage;
  bookedCarrierName: string | null;
  bookedCarrierCode: string | null;
  bookingRef: string | null;
  bookedAmountMinor: number;
  bookedCurrency: string;
  approvalId: string | null;
  approvalSummary: string | null;
  summary: string;
  mutations: string[];
}> {
  const { shipmentId, shipmentReference, mode, estimatedCostMinor, currency, transitHours } = input;
  const mutations: string[] = [];

  // 1. Load workspace business context, contracted rate cards, active carriers + performance, and spend policy
  const [{ orgId: bookOrgId, businessContext }, carriers, policies] = await Promise.all([
    loadPlanningBusinessContext({
      originCity: input.originCity,
      destinationCity: input.destinationCity,
    }),
    query<{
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
    }>(
      `SELECT c.id, c.code, c.name, c.modes, c.approved,
              c.authority_type, c.authority_status, c.coi_expires_at,
              c.verified_email_domain, c.bank_change_locked_until,
              (SELECT avg(cp.on_time_rate) FROM carrier_performance cp WHERE cp.carrier_id = c.id) AS on_time_rate,
              (SELECT avg(cp.damage_rate) FROM carrier_performance cp WHERE cp.carrier_id = c.id) AS damage_rate,
              (SELECT avg(cp.availability_rate) FROM carrier_performance cp WHERE cp.carrier_id = c.id) AS availability_rate,
              (SELECT avg(cp.service_score) FROM carrier_performance cp WHERE cp.carrier_id = c.id) AS service_score,
              (SELECT sum(COALESCE(cp.shipments_count, 0)) FROM carrier_performance cp WHERE cp.carrier_id = c.id) AS shipments_count,
              COALESCE(
                (SELECT avg(COALESCE(cp.on_time_rate, cp.service_score))
                   FROM carrier_performance cp
                  WHERE cp.carrier_id = c.id),
                0.90
              ) AS reliability_score
         FROM carriers c
        WHERE c.active = true
        ORDER BY c.approved DESC, reliability_score DESC, c.name ASC
        LIMIT 15`,
    ).catch(() => []),
    query<{
      version?: number;
      rules?: Record<string, unknown> | null;
      max_auto_spend_minor?: number | string | null;
    }>(
      `SELECT version, rules FROM policies WHERE active = true ORDER BY version DESC LIMIT 1`,
    ).catch(() => []),
  ]);

  const carrierRates = bookOrgId ? await listCarrierRates(bookOrgId).catch(() => []) : [];
  const policyVersion = Number(policies[0]?.version ?? 1);
  const rules = (policies[0]?.rules ?? {}) as Record<string, unknown>;
  const autoSpendCapMinor = Number(
    rules.max_auto_spend_minor ??
      rules.auto_approve_spend_minor ??
      (currency === "NGN" ? 50_000_000 : 500_000),
  );

  // 2. Deterministic 6-factor carrier scoring, rate-card pricing, and anti-fraud cascade
  const selection = evaluateCarrierSelection({
    carriers,
    rates: carrierRates,
    mode,
    originCity: input.originCity,
    destinationCity: input.destinationCity,
    weightKg: input.weightKg,
    estimatedCostMinor,
    currency,
    autoSpendCapMinor,
    companyName: businessContext?.companyName ?? null,
    primarySector: businessContext?.primarySector ?? null,
  });

  const winner = selection.winner;
  const finalAmountMinor = selection.finalAmountMinor;
  if (selection.disqualifiedFraudCount > 0) {
    mutations.push(`fraud.cascade_disqualified(${selection.disqualifiedFraudCount})`);
  }
  if (winner?.rateSource === "CONTRACTED" && winner.rateCardId) {
    mutations.push(`rates.carrier_card(${winner.rateCardId.slice(0, 8)})`);
  }

  // 3. Persist evaluated quotes for auditability
  for (const q of selection.quotes) {
    await query(
      `INSERT INTO quotes (shipment_id, leg_id, carrier_id, round, source, state, amount_minor, currency, transit_hours, score, responded_at)
       VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, now())`,
      [
        shipmentId,
        input.legId,
        q.carrier.id,
        q.rateSource === "CONTRACTED" ? "CONTRACT" : "API",
        q.selected ? "SELECTED" : "REJECTED",
        q.amountMinor,
        currency,
        transitHours,
        q.totalScore,
      ],
    ).catch(() => {});
  }
  if (selection.quotes.length > 0) {
    mutations.push(`quotes.scored(${selection.quotes.length} carriers)`);
  }

  // 4. Policy Gate: AUTO-BOOK vs AWAITING_APPROVAL
  if (selection.decision === "BOOKED") {
    const bookingRef = `BK-${Math.floor(100000 + Math.random() * 899999)}`;
    const carrierName = selection.carrierName;
    const carrierCode = selection.carrierCode;
    const bookingPayload = {
      carrier_id: selection.carrierId,
      carrier_code: carrierCode,
      carrier_name: carrierName,
      booking_ref: bookingRef,
      amount_minor: finalAmountMinor,
      currency,
      rate_source: winner?.rateSource ?? (selection.usedOwnedFleetFallback ? "OWNED_FLEET" : "ESTIMATED"),
      fraud_disqualified_count: selection.disqualifiedFraudCount,
      booked_at: new Date().toISOString(),
      booked_by: "langgraph:carrier-management",
    };

    await syncOrderState(input.orderId, input.orderReference, "BOOKED");
    if (isUsingLocalStore()) {
      await query(
        `UPDATE shipments SET state = $1, booking = $2::jsonb, updated_at = now() WHERE id = $3`,
        ["BOOKED", JSON.stringify(bookingPayload), shipmentId],
      );
    } else {
      await query(
        `UPDATE shipments SET state = $1, booking = $2::jsonb, version = COALESCE(version, 1) + 1, updated_at = now() WHERE id = $3`,
        ["BOOKED", JSON.stringify(bookingPayload), shipmentId],
      );
    }
    if (input.legId) {
      await query(
        `UPDATE shipment_legs
            SET carrier_id = COALESCE($1, carrier_id),
                booking_ref = $2,
                cost_minor = $3,
                currency = $4,
                state = 'BOOKED',
                updated_at = now()
          WHERE id = $5`,
        [selection.carrierId, bookingRef, finalAmountMinor, currency, input.legId],
      ).catch(() => {});
    }
    await appendShipmentEvent({
      shipmentId,
      type: "carrier.booked",
      fromState: "PLANNED",
      toState: "BOOKED",
      payload: bookingPayload,
      actor: "agent:carrier-management",
    });
    await createOrRefreshDispatchTask({
      shipmentId,
      shipmentRef: shipmentReference,
      orderRef: input.orderReference,
      originCity: input.originCity ?? null,
      destinationCity: input.destinationCity ?? null,
      cargoDescription: input.cargoDescription ?? null,
      quantity: input.quantity ?? null,
      declaredWeightKg: input.weightKg ?? null,
      carrierName,
      skipExternalFanout: isUsingLocalStore(),
    }).catch(() => {});

    // Auto-generate zero-login Driver ePOD + Pickup OTP link (internal only; never exposed to customer)
    let driverLinkNote = "";
    if (bookOrgId) {
      try {
        const tokenRes = await createDriverTripToken(bookOrgId, {
          shipmentId,
          requirePickupOtp: true,
        });
        mutations.push("driver.magic_link_created(pickup_otp)");
        driverLinkNote = " Driver ePOD link generated with warehouse Pickup OTP.";
        if (tokenRes.pickupOtp) {
          await emitTeamNotification({
            kind: "DISPATCH_READY",
            severity: "INFO",
            targetRoles: ["ADMIN", "DISPATCHER"],
            shipmentId,
            shipmentRef: shipmentReference,
            orderRef: input.orderReference,
            title: `Driver Link & Pickup OTP Ready: ${shipmentReference}`,
            body: `Give Pickup OTP ${tokenRes.pickupOtp} only to the verified driver for ${carrierName}. Share /driver/${tokenRes.rawToken} with the driver for live GPS & ePOD.`,
            actionUrl: `/shipments/${encodeURIComponent(shipmentReference)}`,
            dedupeKey: `driver_otp:${shipmentId}:${tokenRes.record.id}`,
            skipExternalFanout: true,
          }).catch(() => {});
        }
      } catch {
        // Non-fatal
      }
    }

    mutations.push("orders.state=BOOKED", "shipments.state=BOOKED", `carrier.book(${carrierCode}:${bookingRef})`);

    const cascadeNote =
      selection.disqualifiedFraudCount > 0
        ? ` Cascaded past ${selection.disqualifiedFraudCount} fraud-blocked carrier(s).`
        : "";
    return {
      stage: "BOOKED",
      bookedCarrierName: carrierName,
      bookedCarrierCode: carrierCode,
      bookingRef,
      bookedAmountMinor: finalAmountMinor,
      bookedCurrency: currency,
      approvalId: null,
      approvalSummary: null,
      summary: `Scored ${selection.quotes.length || 1} carrier(s) and auto-booked ${carrierName} (${bookingRef}) within policy spend cap.${cascadeNote}${driverLinkNote}`,
      mutations,
    };
  }

  // Over spend cap, unapproved carrier, missing mode carrier, or all-fraud block -> create proposed_action + approval
  const reason =
    selection.approvalReason ??
    `Estimated freight cost (${(finalAmountMinor / 100).toLocaleString("en-US")} ${currency}) requires supervisor approval.`;

  let approvalId: string | null = null;
  try {
    const paRows = await query<{ id: string }>(
      `INSERT INTO proposed_actions
         (shipment_id, action, params, rationale, tier, policy_decision, policy_reason, policy_version, state)
       VALUES ($1, 'book_shipment', $2::jsonb, $3, 3, 'REQUIRE_APPROVAL', $3, $4, 'PROPOSED')
       RETURNING id`,
      [
        shipmentId,
        JSON.stringify({
          carrier_id: selection.carrierId,
          carrier_code: selection.carrierCode,
          amount_minor: finalAmountMinor,
          currency,
        }),
        reason,
        policyVersion,
      ],
    );
    const paId = paRows[0]?.id;
    if (paId) {
      const token = randomBytes(18).toString("hex");
      const expiresAt = new Date(Date.now() + 24 * 3_600_000).toISOString();
      const escalateAt = new Date(Date.now() + 4 * 3_600_000).toISOString();
      const apRows = await query<{ id: string }>(
        `INSERT INTO approvals
           (proposed_action_id, shipment_id, token, summary, amount_minor, currency, state, escalate_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7, $8)
         RETURNING id`,
        [
          paId,
          shipmentId,
          token,
          `Approve carrier booking for ${shipmentReference}: ${reason}`,
          finalAmountMinor,
          currency,
          escalateAt,
          expiresAt,
        ],
      );
      approvalId = apRows[0]?.id ?? null;
      if (approvalId) mutations.push(`approvals.insert(${approvalId.slice(0, 8)})`);
    }
  } catch {
    // Non-fatal in local-store mode
  }

  await syncOrderState(input.orderId, input.orderReference, "AWAITING_APPROVAL");
  if (isUsingLocalStore()) {
    await query(`UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`, [
      "AWAITING_APPROVAL",
      shipmentId,
    ]);
  } else {
    await query(
      `UPDATE shipments SET state = $1, version = COALESCE(version, 1) + 1, updated_at = now() WHERE id = $2`,
      ["AWAITING_APPROVAL", shipmentId],
    );
  }
  await appendShipmentEvent({
    shipmentId,
    type: "policy.approval_requested",
    fromState: "PLANNED",
    toState: "AWAITING_APPROVAL",
    payload: { reason, amount_minor: finalAmountMinor, currency, approvalId },
    actor: "agent:carrier-management",
  });
  await emitTeamNotification({
    kind: "APPROVAL_REQUIRED",
    severity: "WARN",
    targetRoles: ["ADMIN", "APPROVER"],
    shipmentId,
    shipmentRef: shipmentReference,
    orderRef: input.orderReference,
    title: `Approval Required: ${shipmentReference}`,
    body: reason,
    actionUrl: "/approvals",
    dedupeKey: `approval_req:${approvalId ?? shipmentId}`,
    skipExternalFanout: isUsingLocalStore(),
  }).catch(() => {});
  mutations.push("orders.state=AWAITING_APPROVAL", "shipments.state=AWAITING_APPROVAL");

  return {
    stage: "AWAITING_APPROVAL",
    bookedCarrierName: winner?.carrier.name ?? null,
    bookedCarrierCode: winner?.carrier.code ?? null,
    bookingRef: null,
    bookedAmountMinor: finalAmountMinor,
    bookedCurrency: currency,
    approvalId,
    approvalSummary: reason,
    summary: `Held ${shipmentReference} in AWAITING_APPROVAL for operator sign-off: ${reason}`,
    mutations,
  };
}

/**
 * Tool 5 (Exception Resolution Agent):
 * Persists or updates a triaged exception with concrete recovery recommendation
 * and queues a human approval/escalation work item when needed.
 */
export async function toolExceptionInvestigateAndRecover(input: {
  shipmentId: string | null;
  shipmentReference: string | null;
  exceptionSummary: string;
}): Promise<{ summary: string; mutations: string[] }> {
  const mutations: string[] = [];
  if (input.shipmentId) {
    try {
      const existing = await query<{ id: string; kind: string }>(
        `SELECT id, kind
           FROM exceptions
          WHERE shipment_id = $1
            AND state <> 'RESOLVED'
          ORDER BY created_at DESC
          LIMIT 1`,
        [input.shipmentId],
      );
      if (existing[0]?.id) {
        await query(
          `UPDATE exceptions
              SET detail = COALESCE(detail, '{}'::jsonb) || $1::jsonb,
                  updated_at = now()
            WHERE id = $2`,
          [
            JSON.stringify({
              triagedBy: "langgraph:exception-resolution",
              triagedAt: new Date().toISOString(),
              triageSummary: input.exceptionSummary,
            }),
            existing[0].id,
          ],
        );
        mutations.push(`exceptions.triaged(${existing[0].kind})`);
      } else {
        await query(
          `INSERT INTO exceptions (shipment_id, kind, severity, state, detected_by, summary, detail)
           VALUES ($1, 'OPERATIONAL_EXCEPTION', 'HIGH', 'OPEN', 'agent:exception-resolution', $2, $3::jsonb)
           ON CONFLICT DO NOTHING`,
          [
            input.shipmentId,
            input.exceptionSummary,
            JSON.stringify({ triagedBy: "langgraph:exception-resolution" }),
          ],
        );
        mutations.push("exceptions.upsert(OPEN)");
      }
    } catch (err) {
      logToolWarning("exception upsert", err);
    }
    await appendShipmentEvent({
      shipmentId: input.shipmentId,
      type: "exception.triaged",
      fromState: null,
      toState: "EXCEPTION",
      payload: { summary: input.exceptionSummary },
      actor: "agent:exception-resolution",
    });
    await emitTeamNotification({
      kind: "EXCEPTION_RAISED",
      severity: "HIGH",
      targetRoles: ["ADMIN", "DISPATCHER"],
      shipmentId: input.shipmentId,
      shipmentRef: input.shipmentReference,
      title: `Operational Exception: ${input.shipmentReference ?? "Shipment"}`,
      body: input.exceptionSummary,
      actionUrl: "/exceptions",
      dedupeKey: `exc_triaged:${input.shipmentId}`,
      skipExternalFanout: isUsingLocalStore(),
    }).catch(() => {});
    mutations.push("shipment_events.insert(exception.triaged)");
  }
  return {
    summary: `Exception triaged for ${input.shipmentReference ?? "shipment"}: ${input.exceptionSummary}`,
    mutations,
  };
}

/**
 * Tool 6 (Voice Agent):
 * Checks workspace Twilio Voice & automation rules after BOOKED; logs dock
 * confirmation readiness or queues an outbound pre-arrival confirmation call.
 */
export async function toolVoiceConfirmBooking(input: {
  orgId: string;
  shipmentId: string | null;
  shipmentReference: string | null;
  destinationCity: string;
}): Promise<{ summary: string; mutations: string[] }> {
  const mutations: string[] = [];
  try {
    const [twilio, rules] = await Promise.all([
      getTwilioVoiceConfigPublic(input.orgId).catch(() => null),
      listVoiceAutomationRules(input.orgId).catch(() => []),
    ]);
    const preArrivalRule = rules.find((r) => r.ruleKey === "warehouse_pre_arrival" && r.enabled);
    if (twilio?.configured && twilio.enabled && preArrivalRule) {
      mutations.push("voice.pre_arrival_rule_matched");
      if (input.shipmentId) {
        await appendShipmentEvent({
          shipmentId: input.shipmentId,
          type: "voice.confirmation_scheduled",
          fromState: null,
          toState: null,
          payload: {
            ruleKey: preArrivalRule.ruleKey,
            destinationCity: input.destinationCity,
          },
          actor: "agent:voice-agent",
        });
      }
      return {
        summary: `Voice Agent scheduled pre-arrival dock confirmation for ${input.shipmentReference} (${input.destinationCity}).`,
        mutations,
      };
    }
  } catch (err) {
    logToolWarning("voice rule check", err);
  }
  return {
    summary: `Voice Agent checked rules for ${input.shipmentReference ?? "shipment"}; outbound calling not enabled for this workspace.`,
    mutations,
  };
}

/**
 * Tool 5 (Customer Communication Agent):
 * Records the milestone update in `communications` and sends a live Telegram update
 * when the order originated from Telegram.
 */
export async function toolCustomerNotify(input: {
  orgId: string;
  shipmentId: string | null;
  orderReference: string | null;
  shipmentReference: string | null;
  sourceChannel: string;
  contactId: string | null;
  externalId: string | null;
  message: string;
}): Promise<{ delivered: boolean; mutations: string[] }> {
  const mutations: string[] = [];
  let delivered = false;
  const ch = input.sourceChannel.trim().toUpperCase();
  const baseUrl = (process.env.APP_URL?.trim() || "https://logisops.onrender.com").replace(/\/+$/, "");
  const trackUrl = input.shipmentReference ? `${baseUrl}/track/${encodeURIComponent(input.shipmentReference)}` : null;

  const orgRows = await query<{ name: string | null }>(
    `SELECT name FROM organisations WHERE id = $1 LIMIT 1`,
    [input.orgId],
  ).catch(() => []);
  const companyName = orgRows[0]?.name?.trim() || null;

  const safeBaseMessage = sanitizeSupportOutboundReply(input.message, companyName);
  const outboundBody =
    trackUrl && !safeBaseMessage.includes("/track/")
      ? `${safeBaseMessage}\n\nTrack live: ${trackUrl}`
      : safeBaseMessage;

  if (ch === "TELEGRAM" && input.externalId) {
    const token = await getStoredTelegramToken(input.orgId);
    if (token) {
      const sent = await sendTelegramBotMessage(token, input.externalId, outboundBody);
      delivered = sent.ok;
      if (sent.ok) mutations.push(`telegram.send(${input.externalId})`);
    }
  } else if (ch === "EMAIL" && input.externalId && input.externalId.includes("@") && isMailConfigured()) {
    const subject = `${companyName || "Logistics"} Update: Shipment ${input.shipmentReference ?? input.orderReference ?? ""}`.trim();
    const sent = await sendMailDetail({
      to: input.externalId,
      subject,
      text: outboundBody,
      html: `<p>${outboundBody.replace(/\n/g, "<br/>")}</p>`,
    }).catch(() => ({ ok: false }));
    delivered = Boolean(sent.ok);
    if (delivered) mutations.push(`email.send(${input.externalId})`);
  }

  if (input.contactId) {
    await query(
      `INSERT INTO communications (contact_id, shipment_id, channel, direction, body, delivered_at)
       VALUES ($1, $2, $3, 'OUTBOUND', $4, $5)`,
      [
        input.contactId,
        input.shipmentId,
        ch === "TELEGRAM" || ch === "WHATSAPP" || ch === "EMAIL" ? ch : "WIDGET",
        outboundBody,
        delivered ? new Date().toISOString() : null,
      ],
    ).catch(() => {});
    mutations.push("communications.insert(OUTBOUND)");
  }

  if (input.shipmentId) {
    await appendShipmentEvent({
      shipmentId: input.shipmentId,
      type: "customer.notified",
      fromState: null,
      toState: null,
      payload: {
        orderReference: input.orderReference,
        shipmentReference: input.shipmentReference,
        channel: ch,
        delivered,
      },
      actor: "agent:customer-communication",
    });
  }

  return { delivered, mutations };
}


/**
 * Tool 8 (Finance / FAP Audit Agent):
 * Runs a true 3-way FAP match (rate vs BOL vs POD + duplicate detection) on a carrier bill,
 * optionally applying the FMC 30-day Demurrage & Detention billing rule (46 CFR Part 541).
 */
export async function toolAuditCarrierInvoice(input: {
  orgId: string;
  invoiceId: string;
  lastDdChargeDateIso?: string;
  invoiceIssuedIso?: string;
}) {
  const audit = await runThreeWayMatchForInvoice(input.orgId, input.invoiceId);
  const fmc =
    input.lastDdChargeDateIso && input.invoiceIssuedIso
      ? checkFmcDdBillingRule({
          lastChargeDateIso: input.lastDdChargeDateIso,
          invoiceIssuedIso: input.invoiceIssuedIso,
        })
      : null;
  return {
    audit,
    fmc,
    summary: `FAP 3-way audit for invoice ${input.invoiceId}: ${audit.matchStatus}${audit.holdReason ? ` (${audit.holdReason})` : ""}${fmc ? ` · FMC: ${fmc.note}` : ""}`,
  };
}

/**
 * Tool 9 (Finance / Invoicing Agent):
 * Generates a customer AR or carrier AP invoice directly from a shipment record.
 */
export async function toolGenerateInvoice(input: {
  orgId: string;
  shipmentRef: string;
  direction?: InvoiceDirection;
  state?: InvoiceState;
}) {
  const invoice = await createInvoiceFromShipment(input.orgId, input.shipmentRef, {
    direction: input.direction ?? "RECEIVABLE",
    state: input.state ?? "DRAFT",
  });
  return {
    invoice,
    summary: `Created ${invoice.direction} invoice ${invoice.number} (${invoice.state}) for ${input.shipmentRef}: ${(invoice.amount_minor / 100).toFixed(2)} ${invoice.currency}.`,
  };
}

/**
 * Tool 10 (Finance / Working Capital Agent):
 * Returns live AR, AP, gross margin, COD ledger, DSO, DPO, and Cash Conversion Cycle (CCC).
 */
export async function toolGetFinanceSummary(input: { orgId: string }) {
  const [invoices, cod] = await Promise.all([
    listInvoices(input.orgId),
    listCodShipments(input.orgId),
  ]);
  const summary = summarizeFinance(invoices, cod);
  return {
    summary,
    text: `AR: ${(summary.totalReceivableMinor / 100).toFixed(2)} ${summary.currency}, AP: ${(summary.totalPayableMinor / 100).toFixed(2)}, Margin: ${summary.grossMarginPct}%, CCC: ${summary.cccDays}d (DSO ${summary.dsoDays}d − DPO ${summary.dpoDays}d), Disputed AP: ${summary.disputedCount}, COD held by drivers: ${(summary.codCollectedMinor / 100).toFixed(2)}.`,
  };
}

/**
 * Tool 11 (Claims & Liability Agent):
 * Estimates the statutory cargo liability cap (Carmack/COGSA/Hague-Visby/CMR/Montreal MC99)
 * and files a cargo claim linked to the shipment.
 */
export async function toolFileClaimWithLiability(input: {
  orgId: string;
  shipmentRef: string;
  kind: ClaimKind;
  regime: LiabilityRegime;
  weightKg?: number;
  packages?: number;
  claimedUsd?: number;
  description?: string;
}) {
  const liability = estimateCargoLiabilityCap({
    regime: input.regime,
    weightKg: input.weightKg,
    packages: input.packages,
    claimedUsd: input.claimedUsd,
  });
  const claim = await createClaim(input.orgId, {
    shipmentIdOrRef: input.shipmentRef,
    kind: input.kind,
    amountMinor: input.claimedUsd !== undefined ? Math.round(input.claimedUsd * 100) : null,
    currency: "USD",
    description: `${input.description || input.kind} | Regime: ${liability.regimeName} · Est. statutory cap: $${liability.statutoryCapUsd.toLocaleString()} · Notice deadline: ${liability.noticeDeadline}`,
  });
  return {
    claim,
    liability,
    summary: `Filed ${claim.kind} claim on ${input.shipmentRef}. Statutory cap (${liability.regimeName}): $${liability.statutoryCapUsd.toLocaleString()} (shortfall $${liability.shortfallUsd.toLocaleString()}). Notice deadline: ${liability.noticeDeadline}.`,
  };
}

/**
 * Tool 12 (Autonomous Guardrail Sweep):
 * Deterministically audits pending AP carrier bills (3-way FAP match) and alerts the team
 * on any port/documentation cutoffs within the 4-hour critical window or breached.
 */
export async function toolRunDeterministicGuardrailSweep(input: {
  orgId: string;
  scope?: string;
}): Promise<{ auditedInvoices: number; flaggedInvoices: number; criticalCutoffs: number }> {
  if (isUsingLocalStore()) return { auditedInvoices: 0, flaggedInvoices: 0, criticalCutoffs: 0 };
  const scope = input.scope ?? "full";
  let auditedInvoices = 0;
  let flaggedInvoices = 0;
  let criticalCutoffs = 0;

  if (scope === "full" || scope === "finance") {
    try {
      const pending = await query<{ id: string }>(
        `SELECT id FROM public.invoices WHERE direction = 'PAYABLE' AND match_status = 'PENDING' AND state NOT IN ('PAID','VOID') LIMIT 25`,
      );
      for (const row of pending) {
        const res = await runThreeWayMatchForInvoice(input.orgId, row.id).catch(() => null);
        if (res) {
          auditedInvoices++;
          if (res.matchStatus !== "MATCHED") flaggedInvoices++;
        }
      }
    } catch (err) {
      logToolWarning("sweep.fap_audit", err);
    }
  }

  if (scope === "full" || scope === "exceptions") {
    try {
      const openCutoffs = await query<{ id: string; shipment_id: string; kind: string; due_at: string; reference: string }>(
        `SELECT sc.id, sc.shipment_id, sc.kind, sc.due_at, s.reference
           FROM public.shipment_cutoffs sc
           JOIN public.shipments s ON s.id = sc.shipment_id
          WHERE sc.completed_at IS NULL
            AND sc.due_at <= now() + interval '4 hours'
          LIMIT 25`,
      );
      for (const c of openCutoffs) {
        const { urgency, hoursRemaining } = classifyCutoffUrgency(new Date(c.due_at).toISOString(), null);
        if (urgency === "CRITICAL_4H" || urgency === "BREACHED") {
          criticalCutoffs++;
          await emitTeamNotification({
            kind: "EXCEPTION_RAISED",
            severity: urgency === "BREACHED" ? "CRITICAL" : "HIGH",
            targetRoles: ["ADMIN", "DISPATCHER"],
            shipmentId: c.shipment_id,
            shipmentRef: c.reference,
            title: `${urgency === "BREACHED" ? "Cutoff Breached" : "4h Cutoff Alert"}: ${c.reference} (${c.kind})`,
            body:
              urgency === "BREACHED"
                ? `${c.kind} cutoff for ${c.reference} breached ${Math.abs(hoursRemaining)}h ago.`
                : `${c.kind} cutoff for ${c.reference} is due in ${hoursRemaining}h.`,
            actionUrl: `/shipments/${encodeURIComponent(c.reference)}`,
            dedupeKey: `cutoff:${c.id}:${urgency}`,
          }).catch(() => {});
        }
      }
    } catch (err) {
      logToolWarning("sweep.cutoffs", err);
    }
  }

  return { auditedInvoices, flaggedInvoices, criticalCutoffs };
}

/**
 * Knowledge Base & Global Trade Intelligence tools for LangGraph agents & Support Bot.
 */
export async function toolSearchLogisticsKnowledge(
  queryText: string,
  options?: { subdomain?: string; provider?: string; limit?: number },
) {
  return searchLogisticsKnowledge(queryText, options);
}

export async function toolLookupGlossaryOrHs(term: string, limit = 5) {
  return lookupGlossaryTerm(term, limit);
}

export async function toolGetTradePortIntelligence(countryOrPort: string) {
  return getCountryAndPortIntelligence(countryOrPort);
}

export async function toolLookupCarrierServiceProfiles(filter?: string) {
  return lookupCarrierServiceProfiles(filter);
}
