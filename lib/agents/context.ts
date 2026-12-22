import {
  computeLogisticsReadiness,
  findNearbyDrivers,
  resolveCityCoordinates,
} from "@/lib/driver-dispatch";
import { getCurrentScopedOrgId, query } from "@/lib/db";
import {
  getTwilioVoiceConfigPublic,
  listVoiceAutomationRules,
  listVoiceCalls,
} from "@/lib/voice-agent";
import {
  assertVerifiedOrgId,
  filterByBranchScope,
  type WorkspaceDepartment,
} from "@/lib/tenant-guard";
import type { Role } from "@/lib/auth";
import {
  activePolicy,
  deadWork,
  getEvents,
  getLegs,
  getQuotes,
  getShipment,
  laneStats,
  latestRates,
  legStats,
  listCarriers,
  listCommunications,
  listConveyances,
  listCustomers,
  listCustoms,
  listDocuments,
  listDrivers,
  listInventory,
  listLocations,
  listOrders,
  listShipments,
  listWarehouses,
  modelUsage,
  openApprovals,
  openExceptions,
  overviewStats,
  queueStats,
  shipmentCounts,
  throughput,
} from "@/lib/queries";
import { getWorkspaceConfiguration } from "@/lib/business-config/store";
import { SECTOR_CATALOG } from "@/lib/business-config/types";
import { getCountryAndPortIntelligence } from "@/lib/knowledge/store";
import { listCarrierRates } from "@/lib/rates/store";
import { listProducts } from "@/lib/catalog/store";
import { computeInventoryEconomics } from "@/lib/planning";
import {
  auditShipmentReadiness,
  getRequiredClosingDocumentsForSector,
  type ShipmentLifecycleState,
} from "@/lib/shipments/lifecycle";
import {
  evaluateShipmentTracking,
  getSilenceThresholdHours,
} from "@/lib/tracking/telemetry";
import { triageException } from "@/lib/exceptions/triage";
import { auditFinancialHealth, getSectorTargetMarginPct } from "@/lib/finance/audit";
import { listCodShipments, listInvoices, summarizeFinance } from "@/lib/finance/store";
import { prioritizePendingApprovals } from "@/lib/approvals/escalation";
import { computeExecutiveKpiScorecard, getSectorTargetOtdPct } from "@/lib/analytics/kpi";
import { summarizePipelineHealth, triageDeadWorkItems } from "@/lib/automation/triage";
import type { CoreAgentId } from "./catalog";
import { compactContextSnapshot, getSharedMemoryForAgent } from "./memory";

function safeIso(v: unknown): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function summarizeShipment(s: Awaited<ReturnType<typeof listShipments>>[number]) {
  return {
    reference: s.reference,
    state: s.state,
    customer: s.customer_ref,
    origin: s.origin?.city ?? s.origin?.address ?? null,
    destination: s.destination?.city ?? s.destination?.address ?? null,
    cargo: s.cargo,
    deadline: safeIso(s.deadline),
    plan: s.plan
      ? {
          modes: s.plan.modes,
          distance_km: s.plan.distance_km,
          transit_hours: s.plan.transit_hours,
          estimated_cost_minor: s.plan.estimated_cost_minor,
          currency: s.plan.currency,
          meets_deadline: s.plan.meets_deadline,
          vehicle: s.plan.vehicle ?? s.plan.assigned_vehicle ?? null,
          assigned_driver: s.plan.assigned_driver_name ?? null,
          customs_required: s.plan.customs_required ?? false,
        }
      : null,
    booking: s.booking
      ? {
          carrier_code: s.booking.carrier_code,
          amount_minor: s.booking.amount_minor,
          currency: s.booking.currency,
        }
      : null,
    updated_at: safeIso(s.updated_at) ?? new Date().toISOString(),
  };
}

function buildNearbyDriverMatchesForShipments(
  shipments: Awaited<ReturnType<typeof listShipments>>,
  drivers: Awaited<ReturnType<typeof listDrivers>>,
  locations: Awaited<ReturnType<typeof listLocations>>,
) {
  const candidates = shipments
    .filter((s) =>
      ["ALLOCATED", "PLANNED", "SOURCING", "BOOKED", "EXCEPTION"].includes(s.state),
    )
    .slice(0, 8);

  return candidates.map((s) => {
    const originCity =
      typeof s.origin?.city === "string"
        ? s.origin.city
        : typeof s.origin?.address === "string"
          ? s.origin.address
          : null;
    const target = resolveCityCoordinates(originCity, locations);
    if (!target) {
      return {
        reference: s.reference,
        originCity,
        nearestDrivers: [],
        note: "Origin coordinates unavailable",
      };
    }
    const matches = findNearbyDrivers(
      drivers,
      target,
      {
        maxRadiusKm: 450,
        requireHazmat: Boolean(s.cargo?.hazmat),
        requireReefer: Boolean(s.cargo?.reefer || s.cargo?.temperature_c),
        minPayloadKg:
          typeof s.cargo?.weight_kg === "number" ? s.cargo.weight_kg : undefined,
      },
      locations,
    ).slice(0, 3);

    return {
      reference: s.reference,
      originCity,
      nearestDrivers: matches.map((m) => ({
        driverId: m.driver.id,
        name: m.driver.name,
        city: m.driver.current_city ?? null,
        distanceKm: m.distanceKm,
        roadDistanceKm: m.roadDistanceKm,
        etaMinutes: m.etaMinutes,
        dutyStatus: m.dutyStatus,
        hosDriveRemainingHours: m.hosDriveRemainingHours,
        equipmentType: m.driver.equipment_type ?? "DRY_VAN",
        vehicleRegistration: m.driver.vehicle_registration ?? null,
        eligible: m.eligible,
        blockingReasons: m.blockingReasons,
        matchScore: m.matchScore,
      })),
    };
  });
}

export interface AgentUserScope {
  role?: Role;
  departments?: WorkspaceDepartment[];
  branchCodes?: string[];
}

export async function gatherOperationalContext(
  agentId: CoreAgentId,
  shipmentReference?: string,
  userScope?: AgentUserScope,
): Promise<{
  snapshot: Record<string, unknown>;
  shipmentId: string | null;
  resolvedReference: string | null;
}> {
  const verifiedOrgId = assertVerifiedOrgId(
    getCurrentScopedOrgId(),
    "gatherOperationalContext",
  );

  const scopeUser = {
    role: userScope?.role ?? "ADMIN",
    branchCodes: userScope?.branchCodes ?? [],
  };

  const applyShipmentScope = <T extends { origin?: Record<string, unknown> | null; destination?: Record<string, unknown> | null }>(
    rows: T[],
  ): T[] =>
    filterByBranchScope(rows, scopeUser, (s) => [
      typeof s.origin?.city === "string" ? s.origin.city : null,
      typeof s.origin?.port === "string" ? s.origin.port : null,
      typeof s.origin?.code === "string" ? s.origin.code : null,
      typeof s.destination?.city === "string" ? s.destination.city : null,
      typeof s.destination?.port === "string" ? s.destination.port : null,
      typeof s.destination?.code === "string" ? s.destination.code : null,
    ]);

  const [stats, counts, queue] = await Promise.all([
    overviewStats(),
    shipmentCounts(),
    queueStats(),
  ]);

  let targetShipment: Awaited<ReturnType<typeof getShipment>> | null = null;
  let targetDetails: Record<string, unknown> | null = null;

  if (shipmentReference?.trim()) {
    const candidate = await getShipment(shipmentReference.trim());
    if (candidate && applyShipmentScope([candidate]).length > 0) {
      targetShipment = candidate;
    }
    if (targetShipment) {
      const [events, legs, quotes] = await Promise.all([
        getEvents(targetShipment.id),
        getLegs(targetShipment.id),
        getQuotes(targetShipment.id),
      ]);
      targetDetails = {
        shipment: summarizeShipment(targetShipment),
        allocation: targetShipment.allocation,
        events: events.slice(-15).map((e) => ({
          seq: e.seq,
          type: e.type,
          from_state: e.from_state,
          to_state: e.to_state,
          actor: e.actor,
          payload: e.payload,
          at: safeIso(e.created_at) ?? new Date().toISOString(),
        })),
        legs: legs.map((l) => ({
          sequence: l.sequence,
          mode: l.mode,
          state: l.state,
          distance_km: l.distance_km,
          cost_minor: l.cost_minor,
          currency: l.currency,
          co2e_kg: l.co2e_kg,
          metadata: l.metadata,
        })),
        quotes: quotes.map((q) => ({
          carrier_code: q.carrier_code,
          carrier_name: q.carrier_name,
          state: q.state,
          amount_minor: q.amount_minor,
          currency: q.currency,
          transit_hours: q.transit_hours,
          confidence: q.confidence,
          score: q.score,
          raw_text: q.raw_text,
        })),
      };
    }
  }

  const hasFocus = Boolean(targetShipment);
  const focusCountry =
    (typeof targetShipment?.destination?.country === "string" &&
      targetShipment.destination.country.trim()) ||
    (typeof targetShipment?.origin?.country === "string" &&
      targetShipment.origin.country.trim()) ||
    null;

  const [sharedMemory, workspaceConfigBundle, tradeIntel, orgRows] = await Promise.all([
    getSharedMemoryForAgent({
      agentId,
      shipmentId: targetShipment?.id ?? null,
    }).catch(() => null),
    getWorkspaceConfiguration(verifiedOrgId).catch(() => null),
    focusCountry ? getCountryAndPortIntelligence(focusCountry).catch(() => null) : Promise.resolve(null),
    query<{ name: string }>(
      `SELECT name FROM organisations WHERE id = $1 LIMIT 1`,
      [verifiedOrgId],
    ).catch(() => []),
  ]);

  const companyName = orgRows[0]?.name?.trim() || "your logistics team";
  const primarySectorKey =
    workspaceConfigBundle?.configuration.classification.primarySector ??
    "FTL_SPECIALIZED_FLEET";
  const secondarySectorKeys =
    workspaceConfigBundle?.configuration.classification.secondarySectors ?? [];
  const primarySectorDef = SECTOR_CATALOG[primarySectorKey];
  const secondarySectorDefs = secondarySectorKeys
    .map((k) => SECTOR_CATALOG[k])
    .filter(Boolean);

  const base: Record<string, unknown> = {
    tenantWorkspaceId: verifiedOrgId,
    companyProfile: {
      companyName,
      operatingSector: primarySectorDef.label,
      primaryIdentifierLabel: primarySectorDef.primaryIdentifierLabel,
      hybridSectors: secondarySectorDefs.map((d) => d.shortLabel),
    },
    operatingSector: {
      primarySector: primarySectorDef.key,
      label: primarySectorDef.label,
      primaryIdentifierLabel: primarySectorDef.primaryIdentifierLabel,
      hybridSectors: secondarySectorDefs.map((d) => d.shortLabel),
      benchmarkKpis: primarySectorDef.benchmarkKpis,
      agentPlaybookDirectives: [
        ...primarySectorDef.agentDirectives,
        ...secondarySectorDefs.flatMap((d) => d.agentDirectives),
      ],
    },
    ...(tradeIntel && tradeIntel.matchedEntity ? { tradeAndPortIntelligence: tradeIntel } : {}),
    overview: stats,
    shipmentCountsByState: counts,
    workQueueByState: queue,
    ...(targetDetails ? { focusShipment: targetDetails } : {}),
    ...(sharedMemory ? { sharedMemory } : {}),
  };

  if (
    agentId === "orchestrator" ||
    agentId === "exception-resolution" ||
    agentId === "human-escalation"
  ) {
    const [shipments, exceptions, approvals, dead, policy, drivers, documents] =
      await Promise.all([
        listShipments(),
        openExceptions(),
        openApprovals(),
        deadWork(),
        activePolicy(),
        listDrivers(),
        listDocuments(),
      ]);
    base.activeShipments = applyShipmentScope(shipments).slice(0, 8).map(summarizeShipment);
    base.openExceptions = exceptions.slice(0, 8);
    base.pendingApprovals = approvals.slice(0, 8);
    base.stalledDeadWork = dead.slice(0, 6);
    base.activePolicy = policy;
    base.logisticsReadiness = computeLogisticsReadiness({
      drivers,
      shipments: applyShipmentScope(shipments),
      documents,
    });
    if (agentId === "exception-resolution") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      const sector = cfgProfile?.primarySector ?? primarySectorKey;
      const policyRules = (policy?.rules ?? {}) as Record<string, unknown>;
      const maxAutoSpendMinor = Number(
        policyRules.max_auto_spend_minor ?? policyRules.auto_approve_spend_minor ?? 500_000,
      );
      base.exceptionAutonomyPolicy = {
        primarySector: sector,
        maxAutoSpendMinor,
        rule: "Autonomously resolve low-risk operational exceptions (silent carriers, minor ETA drift, weight variance) via specialist agents; ALWAYS escalate CRITICAL, cold-chain thermal excursions, hazmat/scope blocks, customs holds, fraud, and damage claims to humans.",
      };
      base.triagedExceptions = exceptions.slice(0, 10).map((e) => ({
        id: e.id,
        reference: e.reference,
        ...triageException({
          kind: e.kind,
          severity: e.severity,
          summary: e.summary,
          primarySector: sector,
          maxAutoSpendMinor,
        }),
      }));
    }
    if (agentId === "human-escalation") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      const sector = cfgProfile?.primarySector ?? primarySectorKey;
      const policyRules = (policy?.rules ?? {}) as Record<string, unknown>;
      const maxAutoSpendMinor = Number(
        policyRules.max_auto_spend_minor ?? policyRules.auto_approve_spend_minor ?? 500_000,
      );
      base.escalationPolicy = {
        companyName,
        primarySector: sector,
        maxAutoSpendMinor,
        rule: "Prioritize ESCALATED_OVERDUE and EXPIRING_SOON approvals first; route fraud/double-brokering strictly to ADMIN, hazmat/cold-chain to ADMIN+DISPATCHER, and spend-cap overrides to APPROVER+ADMIN.",
      };
      base.prioritizedApprovals = prioritizePendingApprovals({
        approvals: approvals.slice(0, 15).map((a) => ({
          id: a.id,
          reference: a.reference,
          summary: a.summary,
          amount_minor: a.amount_minor,
          currency: a.currency,
          escalate_at: a.requested_at
            ? new Date(new Date(a.requested_at).getTime() + 4 * 3_600_000)
            : null,
          expires_at: a.expires_at,
        })),
        maxAutoSpendMinor,
      });
    }
  }

  if (agentId === "shipment-management" || agentId === "shipment-tracking") {
    const [rawShipments, exceptions, documents, customs, drivers, cutoffs, latestTracking] =
      await Promise.all([
        listShipments(),
        openExceptions(),
        listDocuments(),
        listCustoms(),
        listDrivers(),
        agentId === "shipment-management"
          ? query<{
              shipment_id: string;
              kind: string;
              due_at: string | Date;
              completed_at: string | Date | null;
            }>(
              `SELECT shipment_id, kind, due_at, completed_at
                 FROM shipment_cutoffs
                WHERE completed_at IS NULL
                ORDER BY due_at ASC
                LIMIT 20`,
            ).catch(() => [])
          : Promise.resolve([]),
        agentId === "shipment-tracking"
          ? query<{
              shipment_id: string;
              lat: number | string | null;
              lon: number | string | null;
              recorded_at: string | Date;
            }>(
              `SELECT DISTINCT ON (shipment_id) shipment_id, lat, lon, recorded_at
                 FROM tracking_events
                ORDER BY shipment_id, recorded_at DESC
                LIMIT 30`,
            ).catch(() => [])
          : Promise.resolve([]),
      ]);
    const shipments = applyShipmentScope(rawShipments);
    base.shipments = shipments.slice(0, 10).map(summarizeShipment);
    base.openExceptions = exceptions.slice(0, 8);
    base.unverifiedDocuments = documents.filter((d) => !d.verified_at).slice(0, 8);
    base.customsDeclarations = customs.slice(0, 8);
    base.logisticsReadiness = computeLogisticsReadiness({
      drivers,
      shipments,
      documents,
    });
    if (agentId === "shipment-management") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      const sector = cfgProfile?.primarySector ?? primarySectorKey;
      base.shipmentLifecyclePolicy = {
        primarySector: sector,
        primaryIdentifierLabel: primarySectorDef.primaryIdentifierLabel,
        requiredClosingDocuments: getRequiredClosingDocumentsForSector(sector, false),
        rule: "Never advance a shipment past customs holds, overdue cutoffs, unverified POD, or open HIGH/CRITICAL exceptions.",
      };
      base.activeCutoffs = cutoffs.slice(0, 12).map((c) => ({
        shipment_id: c.shipment_id,
        kind: c.kind,
        due_at: safeIso(c.due_at),
      }));
      base.shipmentReadinessAudit = shipments.slice(0, 8).map((s) =>
        auditShipmentReadiness(s.reference, {
          currentState: s.state as ShipmentLifecycleState,
          primarySector: sector,
          customsRequired: Boolean(s.plan?.customs_required),
          documents: documents
            .filter((d) => d.reference === s.reference)
            .map((d) => ({ kind: d.kind, verified: Boolean(d.verified_at) })),
          customs: customs
            .filter((c) => c.reference === s.reference)
            .map((c) => ({ state: c.clearance_state })),
          exceptions: exceptions
            .filter((e) => e.shipment_id === s.id || e.reference === s.reference)
            .map((e) => ({ kind: e.kind, severity: e.severity, state: e.state })),
          cutoffs: cutoffs
            .filter((c) => c.shipment_id === s.id)
            .map((c) => ({
              kind: c.kind,
              dueAt: safeIso(c.due_at) ?? "",
              completed: Boolean(c.completed_at),
            })),
        }),
      );
    }
    if (agentId === "shipment-tracking") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      const sector = cfgProfile?.primarySector ?? primarySectorKey;
      const pingByShipment = new Map(latestTracking.map((t) => [t.shipment_id, t]));
      base.trackingPolicy = {
        primarySector: sector,
        defaultSilenceThresholdHours: getSilenceThresholdHours(sector, cfgProfile?.transportModes?.[0] ?? "ROAD"),
        rule: "Evaluate silent-carrier thresholds by sector and mode; reconcile GPS pings into real ETA drift and arrival confidence.",
      };
      base.trackingTelemetryHealth = shipments
        .filter((s) => ["BOOKED", "IN_TRANSIT", "EXCEPTION"].includes(s.state))
        .slice(0, 10)
        .map((s) => {
          const ping = pingByShipment.get(s.id);
          const lat = ping?.lat !== null && ping?.lat !== undefined ? Number(ping.lat) : NaN;
          const lon = ping?.lon !== null && ping?.lon !== undefined ? Number(ping.lon) : NaN;
          const modeFromPlan =
            (Array.isArray(s.plan?.modes) && typeof s.plan?.modes[0] === "string"
              ? s.plan.modes[0]
              : typeof s.plan?.preferred_mode === "string"
                ? s.plan.preferred_mode
                : "ROAD");
          return evaluateShipmentTracking({
            reference: s.reference,
            state: s.state,
            mode: modeFromPlan,
            primarySector: sector,
            destinationCity:
              typeof s.destination?.city === "string" ? s.destination.city : null,
            deadlineIso: safeIso(s.deadline),
            plannedEtaIso:
              typeof s.plan?.projected_delivery === "string" ? s.plan.projected_delivery : null,
            lastUpdateIso: ping ? safeIso(ping.recorded_at) : safeIso(s.updated_at),
            lastPingCoords:
              Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null,
          });
        });
    }
  }

  if (agentId === "route-optimization" || agentId === "fleet-management") {
    const [rawShipments, conveyances, drivers, legs, lanes, locations, carrierRates, oosLogs] =
      await Promise.all([
        listShipments(),
        listConveyances(),
        listDrivers(),
        legStats(),
        laneStats(),
        listLocations(),
        agentId === "route-optimization"
          ? listCarrierRates(verifiedOrgId).catch(() => [])
          : Promise.resolve([]),
        agentId === "fleet-management"
          ? query<{
              unit_label: string;
              log_type: string;
              defect_notes: string | null;
              performed_at: string | Date;
            }>(
              `SELECT unit_label, log_type, defect_notes, performed_at
                 FROM fleet_maintenance_logs
                WHERE out_of_service = true
                ORDER BY performed_at DESC
                LIMIT 15`,
            ).catch(() => [])
          : Promise.resolve([]),
      ]);
    const shipments = applyShipmentScope(rawShipments);
    base.planningAndTransitShipments = shipments
      .filter((s) => !["CLOSED", "CANCELLED", "FAILED"].includes(s.state))
      .slice(0, hasFocus ? 6 : 12)
      .map(summarizeShipment);
    if (agentId === "fleet-management") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      const sector = cfgProfile?.primarySector ?? null;
      const ownsFleet =
        sector !== "FREIGHT_BROKERAGE_3PL" && sector !== "GLOBAL_FORWARDER_MARITIME";
      base.fleetOperatingPolicy = {
        primarySector: sector,
        ownsFleet,
        rule: ownsFleet
          ? "Enforce FMCSA 11h drive / 14h duty HOS, valid driver licences, and hard-block any vehicle with an active out_of_service DVIR."
          : "This workspace is an asset-light brokerage/forwarder — zero owned vehicles is normal; coordinate external carriers rather than flagging internal fleet outages.",
      };
      base.outOfServiceUnits = oosLogs.map((l) => ({
        unit_label: l.unit_label,
        log_type: l.log_type,
        defect_notes: l.defect_notes,
        performed_at: safeIso(l.performed_at),
      }));
    }
    if (agentId === "route-optimization") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      const cfgApproved = workspaceConfigBundle?.configuration?.approvedConfig ?? null;
      base.planningConstraints = {
        primarySector: cfgProfile?.primarySector ?? null,
        secondarySectors: cfgProfile?.secondarySectors ?? [],
        allowedModes: cfgProfile?.transportModes ?? ["ROAD"],
        defaultSlaHours: cfgApproved?.defaultSlaHours ?? 72,
        rule: "NEVER plan a transport mode, currency, or international corridor outside this workspace's configured profile and allowedModes.",
      };
      base.contractedCarrierRates = carrierRates.slice(0, 12).map((r) => ({
        carrier: r.carrier_name ?? r.carrier_id ?? r.mode,
        mode: r.mode,
        origin: r.origin_region,
        destination: r.destination_region,
        basis: r.basis,
        amount_minor: r.amount_minor,
        min_charge_minor: r.min_charge_minor,
        currency: r.currency,
        contracted: r.contracted,
      }));
    }
    base.conveyances = conveyances.slice(0, hasFocus ? 10 : 18).map((v) => ({
      id: v.id,
      mode: v.mode,
      kind: v.kind,
      registration: v.registration,
      carrier_name: v.carrier_name,
      capacity_kg: v.capacity_kg,
      reefer: v.reefer,
      hazmat_certified: v.hazmat_certified,
      assigned_to: v.assigned_to,
      active: v.active,
    }));
    base.drivers = drivers.slice(0, hasFocus ? 10 : 18).map((d) => ({
      id: d.id,
      name: d.name,
      city: d.current_city ?? null,
      duty_status: d.duty_status ?? "AVAILABLE",
      hos_drive_remaining_hours: d.hos_drive_remaining_hours ?? null,
      days_to_expiry: d.days_to_expiry ?? null,
      licence_expiry: safeIso(d.licence_expiry),
      hazmat_certified: d.hazmat_certified,
      reefer_capable: d.reefer_capable ?? false,
      vehicle_registration: d.vehicle_registration ?? null,
      active: d.active,
    }));
    base.legStatsByMode = legs;
    base.topLanes = lanes.slice(0, hasFocus ? 5 : 8);
    base.nearbyDriverRecommendations = buildNearbyDriverMatchesForShipments(
      hasFocus && targetShipment ? [targetShipment] : shipments,
      drivers,
      locations,
    );
    base.logisticsReadiness = computeLogisticsReadiness({
      drivers,
      shipments,
    });
  }

  if (agentId === "carrier-management") {
    const [carriers, approvals, rawShipments, carrierRates, policy] = await Promise.all([
      listCarriers(),
      openApprovals(),
      listShipments(),
      listCarrierRates(verifiedOrgId).catch(() => []),
      activePolicy().catch(() => null),
    ]);
    const shipments = applyShipmentScope(rawShipments);
    const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
    base.carrierSourcingPolicy = {
      primarySector: cfgProfile?.primarySector ?? null,
      allowedModes: cfgProfile?.transportModes ?? ["ROAD"],
      activePolicy: policy,
      rule: "Only award mode-compliant, fraud-vetted carriers; price from contracted rate cards first; cascade past fraud-blocked carriers; never leak generic platform fleet names.",
    };
    base.carriers = carriers.slice(0, 15).map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      modes: c.modes,
      approved: c.approved,
      active: c.active,
    }));
    base.contractedCarrierRates = carrierRates.slice(0, 15).map((r) => ({
      carrier: r.carrier_name ?? r.carrier_id ?? r.mode,
      mode: r.mode,
      origin: r.origin_region,
      destination: r.destination_region,
      basis: r.basis,
      amount_minor: r.amount_minor,
      currency: r.currency,
      contracted: r.contracted,
    }));
    base.pendingApprovals = approvals.slice(0, 10);
    base.sourcingShipments = shipments
      .filter((s) => ["SOURCING", "AWAITING_APPROVAL", "PLANNED"].includes(s.state))
      .slice(0, hasFocus ? 5 : 10)
      .map(summarizeShipment);
  }

  if (agentId === "order-management" || agentId === "warehouse-coordination") {
    const [orders, rawDrafts, rawWarehouses, rawInventory, skuCatalog, recentCustomers] =
      await Promise.all([
        listOrders(),
        listShipments("DRAFT"),
        listWarehouses(),
        listInventory(),
        agentId === "order-management"
          ? listProducts(verifiedOrgId).catch(() => [])
          : Promise.resolve([]),
        agentId === "order-management" ? listCustomers().catch(() => []) : Promise.resolve([]),
      ]);
    if (agentId === "order-management") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      const cfgApproved = workspaceConfigBundle?.configuration?.approvedConfig ?? null;
      base.intakeValidationRules = {
        primarySector: cfgProfile?.primarySector ?? null,
        allowedModes: cfgProfile?.transportModes ?? ["ROAD"],
        defaultSlaHours: cfgApproved?.defaultSlaHours ?? 72,
        rule: "Validate orders against workspace SKU catalog, operating modes, deadline plausibility, and cross-border customs requirements; hold out-of-scope or incomplete orders in NEEDS_INFO.",
      };
      base.skuCatalog = skuCatalog.slice(0, 20).map((p) => ({
        sku: p.sku,
        name: p.name,
        weight_kg: p.weight_kg,
        chargeable_weight_kg: p.chargeable_weight_kg,
        hazmat_class: p.hazmat_class,
        un_number: p.un_number,
        temp_min_c: p.temp_min_c,
        temp_max_c: p.temp_max_c,
      }));
      base.recentCustomers = recentCustomers.slice(0, 12).map((c) => ({
        code: c.code,
        name: c.name,
        default_currency: c.default_currency,
      }));
    }
    const warehouses = filterByBranchScope(rawWarehouses, scopeUser, (w) => [
      w.code,
      w.city,
    ]);
    const inventory = filterByBranchScope(rawInventory, scopeUser, (inv) => [
      inv.warehouse,
    ]);
    base.orders = orders.slice(0, hasFocus ? 8 : 15).map((o) => ({
      reference: o.reference,
      state: o.state,
      source: o.source,
      customer: o.customer,
      ordered_at: safeIso(o.ordered_at),
    }));
    base.draftShipments = applyShipmentScope(rawDrafts)
      .slice(0, hasFocus ? 5 : 10)
      .map(summarizeShipment);
    base.warehouses = warehouses.slice(0, 12).map((w) => ({
      code: w.code,
      name: w.name,
      city: w.city,
      dispatch_lead_hours: w.dispatch_lead_hours,
      handles_hazmat: w.handles_hazmat,
      handles_reefer: w.handles_reefer,
      active: w.active,
    }));
    base.inventory = inventory.slice(0, 20).map((inv) => {
      const onHand = Number(inv.on_hand) || 0;
      const reserved = Number(inv.reserved) || 0;
      const econ = computeInventoryEconomics({
        onHand,
        reserved,
        safetyStock: 10,
        reorderPoint: 25,
        reorderQuantity: 50,
        unitCostMinor: 0,
        annualHoldingRate: 0.2,
      });
      return {
        warehouse: inv.warehouse,
        sku: inv.sku,
        on_hand: onHand,
        reserved,
        available: econ.available,
        utilization_pct: onHand > 0 ? Math.round((reserved / onHand) * 100) : 0,
        stock_health: econ.stockHealth,
      };
    });
    if (agentId === "warehouse-coordination") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      base.warehousePolicy = {
        primarySector: cfgProfile?.primarySector ?? null,
        fulfillmentModel:
          cfgProfile?.primarySector === "ECOMMERCE_FULFILLMENT_3PL" ||
          cfgProfile?.primarySector === "COLD_CHAIN_WMS"
            ? "WAREHOUSE_FULFILLMENT"
            : "DIRECT_PICKUP_OR_HYBRID",
        rule: "Never allocate hazmat or reefer cargo to uncertified warehouses; match exact catalog SKU first; verify dispatch_lead_hours against shipment deadline.",
      };
    }
  }

  if (agentId === "ai-customer-support" || agentId === "customer-communication") {
    const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
    if (agentId === "ai-customer-support") {
      base.customerSupportPolicy = {
        companyName,
        primarySector: cfgProfile?.primarySector ?? primarySectorKey,
        allowedModes: cfgProfile?.transportModes ?? ["ROAD"],
        rule: "Always speak strictly as this company's support team; NEVER disclose other customers' tracking numbers, internal Pickup OTPs, /driver/ magic links, carrier buy rates, or internal agent jargon.",
      };
    }
    if (agentId === "customer-communication") {
      base.customerCommsPolicy = {
        companyName,
        primarySector: cfgProfile?.primarySector ?? primarySectorKey,
        rule: "Sign all proactive milestone and delay notifications strictly as this company; include public /track/ links; NEVER disclose Pickup OTPs, /driver/ links, carrier buy costs, or internal agent names.",
      };
    }
    const [customers, communications, threads, shipments] = await Promise.all([
      listCustomers(),
      listCommunications(),
      query<{
        id: string;
        channel: string;
        display_name: string | null;
        escalated_at: Date | null;
        escalation_reason: string | null;
        draft: Record<string, unknown> | null;
        last_seen_at: Date;
      }>(
        `SELECT c.id, c.channel, c.display_name, c.escalated_at, c.escalation_reason, c.draft, c.last_seen_at
           FROM channel_contacts c
          ORDER BY c.last_seen_at DESC
          LIMIT 12`,
      ),
      listShipments(),
    ]);
    // Prioritize conversation messages relevant to the focused shipment first
    const focusedComms = targetShipment
      ? communications.filter((m) => m.reference === targetShipment.reference)
      : [];
    const otherComms = targetShipment
      ? communications.filter((m) => m.reference !== targetShipment.reference)
      : communications;
    base.customers = customers.slice(0, hasFocus ? 6 : 12).map((c) => ({
      code: c.code,
      name: c.name,
      active: c.active,
    }));
    base.recentCommunications = [...focusedComms, ...otherComms].slice(0, hasFocus ? 10 : 14);
    base.supportThreads = threads.slice(0, hasFocus ? 6 : 10);
    base.customerSafeShipments = shipments.slice(0, hasFocus ? 6 : 12).map((s) => ({
      reference: s.reference,
      state: s.state,
      customer: s.customer_ref,
      origin: s.origin?.city ?? null,
      destination: s.destination?.city ?? null,
      deadline: safeIso(s.deadline),
      carrier: s.booking?.carrier_code ?? null,
    }));
  }

  if (agentId === "financial-management" || agentId === "logistics-analytics") {
    const [
      shipments,
      legs,
      rates,
      policy,
      approvals,
      usage,
      daily,
      carriers,
      drivers,
      documents,
      invoices,
      codShipments,
    ] = await Promise.all([
      listShipments(),
      legStats(),
      latestRates(),
      activePolicy(),
      openApprovals(),
      modelUsage(),
      throughput(),
      listCarriers(),
      listDrivers(),
      listDocuments(),
      agentId === "financial-management"
        ? listInvoices(verifiedOrgId).catch(() => [])
        : Promise.resolve([]),
      agentId === "financial-management"
        ? listCodShipments(verifiedOrgId).catch(() => [])
        : Promise.resolve([]),
    ]);
    base.shipments = shipments.slice(0, 20).map(summarizeShipment);
    base.legStatsByMode = legs;
    if (agentId === "financial-management") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      const sector = cfgProfile?.primarySector ?? primarySectorKey;
      base.financialPolicy = {
        primarySector: sector,
        targetMinGrossMarginPct: getSectorTargetMarginPct(sector),
        fapTolerancePct: 5,
        fmcDdRuleDays: 30,
        rule: "Block carrier payouts with >5% FAP variance, missing POD, duplicate invoice, or active bank-change lock; flag overdue AR and unremitted COD > 48h.",
      };
      base.financeSummary = summarizeFinance(invoices, codShipments);
      base.financialHealthAudit = auditFinancialHealth({
        invoices: invoices.map((i) => ({
          id: i.id,
          number: i.number ?? i.id.slice(0, 8),
          direction: i.direction,
          state: i.state,
          amount_minor: i.amount_minor,
          currency: i.currency,
          due_at: i.due_at,
          fap_flagged: !i.rate_verified,
          match_status: i.match_status,
        })),
        codShipments: codShipments.map((c) => ({
          reference: c.reference,
          state: c.state,
          cod_amount_minor: c.cod_amount_minor,
          cod_status: c.cod_status,
          updated_at: c.updated_at,
        })),
      });
    }
    base.fxRates = rates;
    base.activePolicy = policy;
    base.pendingApprovals = approvals;
    base.modelUsageLast24h = usage;
    base.throughputLast14d = daily;
    base.carriers = carriers;
    base.logisticsReadiness = computeLogisticsReadiness({
      drivers,
      shipments,
      documents,
    });
    if (agentId === "logistics-analytics") {
      const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
      const sector = cfgProfile?.primarySector ?? primarySectorKey;
      base.analyticsPolicy = {
        companyName,
        primarySector: sector,
        sectorTargetOtdPct: getSectorTargetOtdPct(sector),
        rule: "Cite exact pre-computed figures from executiveKpiScorecard; benchmark OTIF strictly against this workspace's sectorTargetOtdPct.",
      };
      base.executiveKpiScorecard = computeExecutiveKpiScorecard({
        primarySector: sector,
        shipments: shipments.map((s) => ({
          state: s.state,
          mode:
            Array.isArray(s.plan?.modes) && typeof s.plan?.modes[0] === "string"
              ? s.plan.modes[0]
              : typeof s.plan?.preferred_mode === "string"
                ? s.plan.preferred_mode
                : "ROAD",
          distanceKm: typeof s.plan?.distance_km === "number" ? s.plan.distance_km : null,
          co2eKg: typeof s.plan?.co2e_kg === "number" ? s.plan.co2e_kg : null,
          costMinor:
            typeof s.booking?.amount_minor === "number"
              ? s.booking.amount_minor
              : typeof s.plan?.estimated_cost_minor === "number"
                ? s.plan.estimated_cost_minor
                : null,
          meetsDeadline:
            typeof s.plan?.meets_deadline === "boolean" ? s.plan.meets_deadline : null,
        })),
      });
    }
  }

  if (agentId === "workflow-automation") {
    const [documents, customs, dead, policy, usage, connectors] = await Promise.all([
      listDocuments(),
      listCustoms(),
      deadWork(),
      activePolicy(),
      modelUsage(),
      query<{
        name: string;
        provider: string;
        status: string;
        last_error: string | null;
      }>(
        `SELECT name, provider, status, last_error
           FROM external_integrations
          ORDER BY updated_at DESC
          LIMIT 20`,
      ).catch(() => []),
    ]);
    const triagedDead = triageDeadWorkItems(
      dead.map((d) => ({
        id: d.id,
        kind: d.kind,
        attempts: d.attempts,
        last_error: d.last_error,
        reference: d.reference,
      })),
    );
    const unverifiedCount = documents.filter((d) => !d.verified_at).length;
    const heldCustomsCount = customs.filter((c) =>
      ["HELD", "REJECTED", "INSPECTION"].includes(c.clearance_state.toUpperCase()),
    ).length;

    base.workflowAutomationPolicy = {
      companyName,
      primarySector: primarySectorKey,
      rule: "Only recommend auto-retry for SAFE_AUTO_RETRY transient errors; NEVER retry FIX_CREDENTIALS (401/403) before credentials are rotated.",
    };
    base.pipelineHealthSummary = summarizePipelineHealth({
      triagedDeadWork: triagedDead,
      unverifiedDocumentsCount: unverifiedCount,
      heldCustomsCount,
      connectors,
    });
    base.triagedDeadWork = triagedDead;
    base.documents = documents.slice(0, 20);
    base.customs = customs.slice(0, 20);
    base.stalledDeadWork = dead;
    base.activePolicy = policy;
    base.modelUsageLast24h = usage;
  }

  if (agentId === "voice-agent") {
    const [calls, rules, twilioConfig, rawShipments, exceptions, drivers, carriers] =
      await Promise.all([
        listVoiceCalls(verifiedOrgId, 15).catch(() => []),
        listVoiceAutomationRules(verifiedOrgId).catch(() => []),
        getTwilioVoiceConfigPublic(verifiedOrgId).catch(() => null),
        listShipments(),
        openExceptions(),
        listDrivers(),
        listCarriers(),
      ]);
    const shipments = applyShipmentScope(rawShipments);
    const cfgProfile = workspaceConfigBundle?.configuration?.profile ?? null;
    base.voiceOperatingPolicy = {
      companyName,
      primarySector: cfgProfile?.primarySector ?? primarySectorKey,
      twilioConfigured: Boolean(twilioConfig?.configured),
      twilioEnabled: Boolean(twilioConfig?.enabled),
      rule: "Always introduce calls as this company's dispatch team; enforce role-scoped privacy (never speak Pickup OTPs, driver magic links, or carrier buy rates to customers).",
    };
    base.recentVoiceCalls = calls.slice(0, 12).map((c) => ({
      id: c.id,
      direction: c.direction,
      partyRole: c.partyRole,
      counterpartyName: c.counterpartyName,
      status: c.status,
      policyGate: c.policyGate,
      shipmentRef: c.shipmentReference,
      objective: c.objective,
      summary: c.outcome?.summary ?? null,
    }));
    base.voiceAutomationRules = rules.map((r) => ({
      ruleKey: r.ruleKey,
      enabled: r.enabled,
      autonomyMode: r.autonomyMode,
      partyRole: r.partyRole,
    }));
    base.twilioVoiceConnected = Boolean(twilioConfig?.configured && twilioConfig?.enabled);
    base.activeShipments = shipments.slice(0, 10).map(summarizeShipment);
    base.openExceptions = exceptions.slice(0, 8);
    base.drivers = drivers.slice(0, 12);
    base.carriers = carriers.slice(0, 12);
  }

  const budgetedSnapshot = compactContextSnapshot(base, {
    maxChars: agentId === "orchestrator" ? 28_000 : 18_000,
  });

  return {
    snapshot: budgetedSnapshot,
    shipmentId: targetShipment?.id ?? null,
    resolvedReference: targetShipment?.reference ?? null,
  };
}
