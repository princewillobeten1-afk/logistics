import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { query, runWithOrgScope } from "@/lib/db";
import type { CoreAgentId } from "./catalog";
import {
  generateAgentJson,
  getActiveModelName,
  getServerGeminiKey,
  Type,
  type Schema,
} from "./gemini-client";
import {
  LogisticsGraphAnnotation,
  type AgentHandoffMessage,
  type GraphOrderInput,
  type GraphStage,
  type GraphWorkerNode,
  type LogisticsGraphState,
  type LogisticsGraphUpdate,
} from "./graph-state";
import {
  claimToolIdempotency,
  toolCarrierSourceAndBook,
  toolCustomerNotify,
  toolExceptionInvestigateAndRecover,
  toolOrderCreateAndValidate,
  toolRecordAgentHandoff,
  toolRoutePlanAndFleetAssign,
  toolVoiceConfirmBooking,
  toolWarehouseAllocate,
} from "./graph-tools";
export {
  toolAuditCarrierInvoice,
  toolFileClaimWithLiability,
  toolGenerateInvoice,
  toolGetFinanceSummary,
  toolRunDeterministicGuardrailSweep,
} from "./graph-tools";
import { recordAgentMemory, recordSharedExecutionState } from "./memory";

const SupervisorDecisionZod = z.object({
  nextAgent: z.enum([
    "order-management",
    "warehouse-coordination",
    "route-optimization",
    "carrier-management",
    "exception-resolution",
    "voice-agent",
    "customer-communication",
    "FINISH",
  ]),
  directive: z.string().min(1).max(600),
  rationale: z.string().max(600).optional(),
});

const SpecialistNoteZod = z.object({
  handoffNote: z.string().min(1).max(600),
});

const SUPERVISOR_DECISION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    nextAgent: {
      type: Type.STRING,
      enum: [
        "order-management",
        "warehouse-coordination",
        "route-optimization",
        "carrier-management",
        "exception-resolution",
        "voice-agent",
        "customer-communication",
        "FINISH",
      ],
    },
    directive: { type: Type.STRING },
    rationale: { type: Type.STRING },
  },
  required: ["nextAgent", "directive"],
};

const SPECIALIST_NOTE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    handoffNote: { type: Type.STRING },
  },
  required: ["handoffNote"],
};

async function logGraphAgentRun(input: {
  shipmentId: string | null;
  agent: CoreAgentId;
  job: string;
  model: string;
  latencyMs: number;
  summary: string;
  mutations: string[];
  status?: "OK" | "ERROR";
}): Promise<void> {
  try {
    await query(
      `INSERT INTO agent_runs
         (shipment_id, agent, job, model, status, latency_ms, response)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        input.shipmentId,
        input.agent,
        input.job.slice(0, 96),
        input.model,
        input.status ?? "OK",
        Math.max(1, input.latencyMs),
        JSON.stringify({
          summary: input.summary,
          mutations: input.mutations,
          engine: "langgraph",
        }),
      ],
    );
  } catch {
    // Non-fatal telemetry write
  }
  await recordAgentMemory({
    shipmentId: input.shipmentId,
    agentId: input.agent,
    scope: input.agent === "orchestrator" ? "DECISION" : "TOOL_RESULT",
    importance: input.status === "ERROR" ? 9 : input.agent === "orchestrator" ? 8 : 7,
    summary: input.summary,
    payload: {
      job: input.job,
      model: input.model,
      mutations: input.mutations,
      status: input.status ?? "OK",
      engine: "langgraph",
    },
  }).catch(() => {});
}

/**
 * Deterministic next-step guard so the Supervisor never stalls or skips a required
 * fulfillment stage even if an LLM is offline or returns an out-of-order suggestion.
 */
function deterministicNextAgent(state: LogisticsGraphState): {
  nextAgent: GraphWorkerNode;
  directive: string;
} {
  if (state.stepCount >= state.maxSteps) {
    return { nextAgent: "FINISH", directive: "Max graph steps reached." };
  }
  switch (state.currentStage) {
    case "INTAKE":
      return {
        nextAgent: "order-management",
        directive: `Create and validate customer, order, and shipment for ${state.orderInput.customerName}.`,
      };
    case "VALIDATED":
      return {
        nextAgent: "warehouse-coordination",
        directive: `Check inventory and reserve warehouse stock for ${state.shipmentReference}.`,
      };
    case "ALLOCATED":
      return {
        nextAgent: "route-optimization",
        directive: `Compute corridor route, create shipment legs, and assign compliant vehicle/driver for ${state.shipmentReference}.`,
      };
    case "PLANNED":
      return {
        nextAgent: "carrier-management",
        directive: `Score eligible carriers against policy spend cap and book or request approval for ${state.shipmentReference}.`,
      };
    case "EXCEPTION": {
      const alreadyTriaged = state.agentMessages.some(
        (m) => m.fromAgent === "exception-resolution",
      );
      if (!alreadyTriaged) {
        return {
          nextAgent: "exception-resolution",
          directive: `Triage exception on ${state.shipmentReference}: ${state.exceptionSummary ?? "operational anomaly"}.`,
        };
      }
      if (!state.customerNotified) {
        return {
          nextAgent: "customer-communication",
          directive: `Notify customer of the status/exception on ${state.shipmentReference}.`,
        };
      }
      return { nextAgent: "FINISH", directive: "Exception triaged and customer notified." };
    }
    case "NEEDS_INFO":
    case "AWAITING_APPROVAL":
    case "BOOKED":
      if (!state.customerNotified) {
        return {
          nextAgent: "customer-communication",
          directive: `Send live status confirmation (${state.currentStage}) for ${state.orderReference} / ${state.shipmentReference} to ${state.orderInput.customerName}.`,
        };
      }
      return { nextAgent: "FINISH", directive: `Workflow completed in stage ${state.currentStage}.` };
    default:
      return { nextAgent: "FINISH", directive: "Workflow complete." };
  }
}

function allowedNextAgentsForStage(state: LogisticsGraphState): Set<GraphWorkerNode> {
  if (state.stepCount >= state.maxSteps) return new Set(["FINISH"]);
  switch (state.currentStage) {
    case "INTAKE":
      return new Set(["order-management"]);
    case "VALIDATED":
      return new Set(["warehouse-coordination"]);
    case "ALLOCATED":
      return new Set(["route-optimization"]);
    case "PLANNED":
      return new Set(["carrier-management"]);
    case "EXCEPTION": {
      const triaged = state.agentMessages.some((m) => m.fromAgent === "exception-resolution");
      if (!triaged) return new Set(["exception-resolution"]);
      if (!state.customerNotified) return new Set(["customer-communication"]);
      return new Set(["FINISH"]);
    }
    case "BOOKED": {
      const voiceChecked = state.agentMessages.some((m) => m.fromAgent === "voice-agent");
      const allowed = new Set<GraphWorkerNode>();
      if (!voiceChecked) allowed.add("voice-agent");
      if (!state.customerNotified) allowed.add("customer-communication");
      if (state.customerNotified) allowed.add("FINISH");
      return allowed.size > 0 ? allowed : new Set(["FINISH"]);
    }
    case "NEEDS_INFO":
    case "AWAITING_APPROVAL":
      return state.customerNotified ? new Set(["FINISH"]) : new Set(["customer-communication"]);
    default:
      return new Set(["FINISH"]);
  }
}

/**
 * Supervisor Node (Orchestrator Agent — powered by Gemini Neon / `gemini-4-neon`).
 * Inspects shared state + previous specialist handoffs and delegates the next worker node.
 */
async function supervisorNode(
  state: LogisticsGraphState,
  opts: { useLlm: boolean },
): Promise<LogisticsGraphUpdate> {
  const startedAt = Date.now();
  const fallback = deterministicNextAgent(state);
  const allowedNext = allowedNextAgentsForStage(state);
  let nextAgent: GraphWorkerNode = fallback.nextAgent;
  let directive = fallback.directive;
  let usedModel = getActiveModelName(undefined, "orchestrator");

  // Invoke Gemini Neon for active supervision when LLM is configured & enabled
  if (opts.useLlm && getServerGeminiKey() && fallback.nextAgent !== "FINISH") {
    try {
      const res = await generateAgentJson<Record<string, unknown>>({
        agentId: "orchestrator",
        thinkingDepth: "LOW",
        timeoutMs: 18_000,
        perAttemptTimeoutMs: 12_000,
        systemInstruction: [
          "You are the Logistics Control Tower Orchestrator Supervisor powered by Gemini Neon.",
          "Inspect currentStage and agentMessages, then choose the next specialist agent from allowedNextAgents.",
          "Canonical flow: INTAKE -> order-management -> warehouse-coordination -> route-optimization -> carrier-management -> (voice-agent optional on BOOKED) -> customer-communication -> FINISH.",
          "STRICT GATE ENFORCEMENT: Never bypass specialist business-scope, compliance, fraud, or policy holds. If currentStage is NEEDS_INFO or AWAITING_APPROVAL, notify the customer/approver cleanly without forcing booking. If currentStage is EXCEPTION, route to exception-resolution before customer-communication.",
          "Return a crisp, actionable directive for the chosen specialist.",
        ].join("\n"),
        prompt: JSON.stringify({
          currentStage: state.currentStage,
          orderReference: state.orderReference,
          shipmentReference: state.shipmentReference,
          customerNotified: state.customerNotified,
          allowedNextAgents: Array.from(allowedNext),
          recommendedNext: fallback.nextAgent,
          recentHandoffs: state.agentMessages.slice(-4),
        }),
        responseSchema: SUPERVISOR_DECISION_SCHEMA,
      });
      usedModel = res.meta.model;
      const parsed = SupervisorDecisionZod.safeParse(res.data);
      if (parsed.success) {
        if (allowedNext.has(parsed.data.nextAgent)) {
          nextAgent = parsed.data.nextAgent;
        }
        directive = parsed.data.directive.trim();
      }
    } catch {
      // Deterministic supervisor fallback keeps execution 100% resilient
    }
  }

  if (nextAgent !== "FINISH") {
    await toolRecordAgentHandoff({
      shipmentId: state.shipmentId,
      fromAgent: "orchestrator",
      toAgent: nextAgent,
      model: usedModel,
      directive,
      mutations: [],
    });
  }

  const finalSummary =
    nextAgent === "FINISH"
      ? [
          `Order ${state.orderReference ?? "pending"} / Shipment ${state.shipmentReference ?? "pending"}`,
          `for ${state.orderInput.customerName}`,
          `progressed autonomously to ${state.currentStage}.`,
          state.planSummary,
          state.bookedCarrierName
            ? `Carrier: ${state.bookedCarrierName}${state.bookingRef ? ` (${state.bookingRef})` : ""}.`
            : state.approvalSummary,
        ]
          .filter(Boolean)
          .join(" ")
      : state.finalSummary;

  if (nextAgent === "FINISH") {
    await logGraphAgentRun({
      shipmentId: state.shipmentId,
      agent: "orchestrator",
      job: `langgraph.orchestrate(${state.orderReference ?? "order"})`,
      model: usedModel,
      latencyMs: Date.now() - startedAt,
      summary: finalSummary,
      mutations: state.agentMessages.flatMap((m) => m.mutations),
    });
  }

  return {
    nextAgent,
    supervisorDirective: directive,
    stepCount: state.stepCount + 1,
    finalSummary,
    agentMessages: [
      {
        step: state.stepCount + 1,
        fromAgent: "orchestrator",
        toAgent: nextAgent === "FINISH" ? "operator" : nextAgent,
        model: usedModel,
        toolName: "supervisor.route",
        status: "OK",
        summary: directive,
        mutations: [],
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

/**
 * Helper for specialists (powered by Gemini Hydrogen / `gemini-4-hydrogen`) to optionally
 * produce a grounded handoff note for the Orchestrator after executing their real DB tools.
 */
async function specialistHandoffNote(input: {
  agentId: CoreAgentId;
  directive: string;
  toolSummary: string;
  mutations: string[];
  useLlm: boolean;
}): Promise<{ summary: string; model: string }> {
  const defaultModel = getActiveModelName(undefined, input.agentId);
  if (!input.useLlm || !getServerGeminiKey()) {
    return { summary: input.toolSummary, model: defaultModel };
  }
  try {
    const res = await generateAgentJson<Record<string, unknown>>({
      agentId: input.agentId,
      thinkingDepth: "LOW",
      timeoutMs: 12_000,
      perAttemptTimeoutMs: 8_000,
      systemInstruction: `You are the ${input.agentId} specialist agent powered by Gemini Hydrogen. Summarize the verified database action you just completed in 1 concise sentence for the Orchestrator.`,
      prompt: JSON.stringify({
        directive: input.directive,
        verifiedToolResult: input.toolSummary,
        mutations: input.mutations,
      }),
      responseSchema: SPECIALIST_NOTE_SCHEMA,
    });
    const parsed = SpecialistNoteZod.safeParse(res.data);
    return {
      summary: parsed.success ? parsed.data.handoffNote.trim() : input.toolSummary,
      model: res.meta.model,
    };
  } catch {
    return { summary: input.toolSummary, model: defaultModel };
  }
}

function buildLogisticsOrderGraph(opts: { useLlm: boolean }) {
  const graph = new StateGraph(LogisticsGraphAnnotation)
    .addNode("supervisor", (state) => supervisorNode(state, opts))
    .addNode("order-management", async (state): Promise<LogisticsGraphUpdate> => {
      const t0 = Date.now();
      const out = await toolOrderCreateAndValidate({
        orderInput: state.orderInput,
        sourceChannel: state.sourceChannel,
        contactId: state.contactId,
        rawMessage: state.rawMessage,
      });
      const note = await specialistHandoffNote({
        agentId: "order-management",
        directive: state.supervisorDirective,
        toolSummary: out.summary,
        mutations: out.mutations,
        useLlm: opts.useLlm,
      });
      await logGraphAgentRun({
        shipmentId: out.shipmentId,
        agent: "order-management",
        job: `langgraph.order_validate(${out.orderReference})`,
        model: note.model,
        latencyMs: Date.now() - t0,
        summary: note.summary,
        mutations: out.mutations,
      });
      return {
        customerId: out.customerId,
        orderId: out.orderId,
        orderReference: out.orderReference,
        shipmentId: out.shipmentId,
        shipmentReference: out.shipmentReference,
        currentStage: out.stage,
        agentMessages: [
          {
            step: state.stepCount,
            fromAgent: "order-management",
            toAgent: "orchestrator",
            model: note.model,
            toolName: "toolOrderCreateAndValidate",
            status: out.stage === "NEEDS_INFO" ? "WARN" : "OK",
            summary: note.summary,
            mutations: out.mutations,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    })
    .addNode("warehouse-coordination", async (state): Promise<LogisticsGraphUpdate> => {
      const t0 = Date.now();
      if (!state.shipmentId) {
        return { currentStage: "EXCEPTION", exceptionSummary: "Missing shipmentId for allocation." };
      }
      const out = await toolWarehouseAllocate({
        orderId: state.orderId,
        orderReference: state.orderReference,
        shipmentId: state.shipmentId,
        orderInput: state.orderInput,
      });
      const note = await specialistHandoffNote({
        agentId: "warehouse-coordination",
        directive: state.supervisorDirective,
        toolSummary: out.allocationSummary,
        mutations: out.mutations,
        useLlm: opts.useLlm,
      });
      await logGraphAgentRun({
        shipmentId: state.shipmentId,
        agent: "warehouse-coordination",
        job: `langgraph.warehouse_allocate(${state.shipmentReference})`,
        model: note.model,
        latencyMs: Date.now() - t0,
        summary: note.summary,
        mutations: out.mutations,
      });
      return {
        currentStage: out.stage,
        allocationSummary: out.allocationSummary,
        exceptionSummary: out.exceptionSummary,
        agentMessages: [
          {
            step: state.stepCount,
            fromAgent: "warehouse-coordination",
            toAgent: "orchestrator",
            model: note.model,
            toolName: "toolWarehouseAllocate",
            status: out.stage === "EXCEPTION" ? "WARN" : "OK",
            summary: note.summary,
            mutations: out.mutations,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    })
    .addNode("route-optimization", async (state): Promise<LogisticsGraphUpdate> => {
      const t0 = Date.now();
      if (!state.shipmentId) {
        return { currentStage: "EXCEPTION", exceptionSummary: "Missing shipmentId for route planning." };
      }
      const out = await toolRoutePlanAndFleetAssign({
        orderId: state.orderId,
        orderReference: state.orderReference,
        shipmentId: state.shipmentId,
        orderInput: state.orderInput,
      });
      const note = await specialistHandoffNote({
        agentId: "route-optimization",
        directive: state.supervisorDirective,
        toolSummary: out.planSummary,
        mutations: out.mutations,
        useLlm: opts.useLlm,
      });
      await logGraphAgentRun({
        shipmentId: state.shipmentId,
        agent: "route-optimization",
        job: `langgraph.route_fleet_plan(${state.shipmentReference})`,
        model: note.model,
        latencyMs: Date.now() - t0,
        summary: note.summary,
        mutations: out.mutations,
      });
      return {
        currentStage: out.stage,
        legId: out.legId,
        planSummary: out.planSummary,
        exceptionSummary: out.stage === "EXCEPTION" ? out.planSummary : undefined,
        assignedDriverName: out.assignedDriverName,
        assignedVehicleReg: out.assignedVehicleReg,
        bookedAmountMinor: out.estimatedCostMinor,
        bookedCurrency: out.currency,
        agentMessages: [
          {
            step: state.stepCount,
            fromAgent: "route-optimization",
            toAgent: "orchestrator",
            model: note.model,
            toolName: "toolRoutePlanAndFleetAssign",
            status: out.stage === "EXCEPTION" ? "WARN" : "OK",
            summary: note.summary,
            mutations: out.mutations,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    })
    .addNode("carrier-management", async (state): Promise<LogisticsGraphUpdate> => {
      const t0 = Date.now();
      if (!state.shipmentId || !state.shipmentReference) {
        return { currentStage: "EXCEPTION", exceptionSummary: "Missing shipment for carrier sourcing." };
      }
      const claim = await claimToolIdempotency({
        keyParts: ["carrier_source_book", state.orgId, state.shipmentId],
        toolName: "toolCarrierSourceAndBook",
        shipmentId: state.shipmentId,
        requestPayload: {
          shipmentReference: state.shipmentReference,
          mode: state.orderInput.preferredMode ?? "ROAD",
        },
      });
      if (claim.alreadyExecuted) {
        return {
          agentMessages: [
            {
              step: state.stepCount,
              fromAgent: "carrier-management",
              toAgent: "orchestrator",
              model: getActiveModelName(undefined, "carrier-management"),
              toolName: "toolCarrierSourceAndBook",
              status: "OK",
              summary: `Idempotent replay skipped duplicate carrier booking for ${state.shipmentReference}.`,
              mutations: [],
              timestamp: new Date().toISOString(),
            },
          ],
        };
      }
      const out = await toolCarrierSourceAndBook({
        orderId: state.orderId,
        orderReference: state.orderReference,
        shipmentId: state.shipmentId,
        shipmentReference: state.shipmentReference,
        legId: state.legId,
        mode: state.orderInput.preferredMode?.trim().toUpperCase() || "ROAD",
        estimatedCostMinor: state.bookedAmountMinor ?? 250_000,
        currency: state.bookedCurrency || state.orderInput.currency || "NGN",
        transitHours: 24,
        originCity: state.orderInput.originCity,
        destinationCity: state.orderInput.destinationCity,
        cargoDescription: state.orderInput.cargoDescription,
        quantity: state.orderInput.quantity,
        weightKg: state.orderInput.weightKg,
      });
      const note = await specialistHandoffNote({
        agentId: "carrier-management",
        directive: state.supervisorDirective,
        toolSummary: out.summary,
        mutations: out.mutations,
        useLlm: opts.useLlm,
      });
      await logGraphAgentRun({
        shipmentId: state.shipmentId,
        agent: "carrier-management",
        job: `langgraph.carrier_book(${state.shipmentReference})`,
        model: note.model,
        latencyMs: Date.now() - t0,
        summary: note.summary,
        mutations: out.mutations,
      });
      return {
        currentStage: out.stage,
        bookedCarrierName: out.bookedCarrierName,
        bookedCarrierCode: out.bookedCarrierCode,
        bookingRef: out.bookingRef,
        bookedAmountMinor: out.bookedAmountMinor,
        bookedCurrency: out.bookedCurrency,
        approvalId: out.approvalId,
        approvalSummary: out.approvalSummary,
        agentMessages: [
          {
            step: state.stepCount,
            fromAgent: "carrier-management",
            toAgent: "orchestrator",
            model: note.model,
            toolName: "toolCarrierSourceAndBook",
            status: out.stage === "AWAITING_APPROVAL" ? "WARN" : "OK",
            summary: note.summary,
            mutations: out.mutations,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    })
    .addNode("exception-resolution", async (state): Promise<LogisticsGraphUpdate> => {
      const t0 = Date.now();
      const triageText =
        state.exceptionSummary ||
        `Operational exception detected on ${state.shipmentReference}; queued for operator review.`;
      const out = await toolExceptionInvestigateAndRecover({
        shipmentId: state.shipmentId,
        shipmentReference: state.shipmentReference,
        exceptionSummary: triageText,
      });
      const note = await specialistHandoffNote({
        agentId: "exception-resolution",
        directive: state.supervisorDirective,
        toolSummary: out.summary,
        mutations: out.mutations,
        useLlm: opts.useLlm,
      });
      await logGraphAgentRun({
        shipmentId: state.shipmentId,
        agent: "exception-resolution",
        job: `langgraph.exception_triage(${state.shipmentReference ?? "order"})`,
        model: note.model,
        latencyMs: Date.now() - t0,
        summary: note.summary,
        mutations: out.mutations,
      });
      return {
        agentMessages: [
          {
            step: state.stepCount,
            fromAgent: "exception-resolution",
            toAgent: "orchestrator",
            model: note.model,
            toolName: "toolExceptionInvestigateAndRecover",
            status: "WARN",
            summary: note.summary,
            mutations: out.mutations,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    })
    .addNode("voice-agent", async (state): Promise<LogisticsGraphUpdate> => {
      const t0 = Date.now();
      const out = await toolVoiceConfirmBooking({
        orgId: state.orgId,
        shipmentId: state.shipmentId,
        shipmentReference: state.shipmentReference,
        destinationCity: state.orderInput.destinationCity,
      });
      const model = getActiveModelName(undefined, "voice-agent");
      await logGraphAgentRun({
        shipmentId: state.shipmentId,
        agent: "voice-agent",
        job: `langgraph.voice_confirm(${state.shipmentReference ?? "order"})`,
        model,
        latencyMs: Date.now() - t0,
        summary: out.summary,
        mutations: out.mutations,
      });
      return {
        agentMessages: [
          {
            step: state.stepCount,
            fromAgent: "voice-agent",
            toAgent: "orchestrator",
            model,
            toolName: "toolVoiceConfirmBooking",
            status: "OK",
            summary: out.summary,
            mutations: out.mutations,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    })
    .addNode("customer-communication", async (state): Promise<LogisticsGraphUpdate> => {
      const t0 = Date.now();
      const statusPhrase =
        state.currentStage === "BOOKED"
          ? `booked with ${state.bookedCarrierName ?? "our carrier partner"}${state.bookingRef ? ` (${state.bookingRef})` : ""}`
          : state.currentStage === "AWAITING_APPROVAL"
            ? "planned and queued for supervisor rate approval"
            : state.currentStage === "EXCEPTION"
              ? `flagged for review (${state.exceptionSummary ?? "inventory/routing check"})`
              : `recorded (${state.currentStage})`;

      const customerMessage = `Hi ${state.orderInput.customerName}, your order ${state.orderReference} (tracking ${state.shipmentReference}) from ${state.orderInput.originCity} to ${state.orderInput.destinationCity} is now ${statusPhrase}.`;

      const out = await toolCustomerNotify({
        orgId: state.orgId,
        shipmentId: state.shipmentId,
        orderReference: state.orderReference,
        shipmentReference: state.shipmentReference,
        sourceChannel: state.sourceChannel,
        contactId: state.contactId,
        externalId: state.externalId,
        message: customerMessage,
      });
      const model = getActiveModelName(undefined, "customer-communication");
      await logGraphAgentRun({
        shipmentId: state.shipmentId,
        agent: "customer-communication",
        job: `langgraph.customer_notify(${state.shipmentReference ?? "order"})`,
        model,
        latencyMs: Date.now() - t0,
        summary: customerMessage,
        mutations: out.mutations,
      });
      return {
        customerNotified: true,
        agentMessages: [
          {
            step: state.stepCount,
            fromAgent: "customer-communication",
            toAgent: "customer",
            model,
            toolName: "toolCustomerNotify",
            status: "OK",
            summary: customerMessage,
            mutations: out.mutations,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    })
    .addEdge(START, "supervisor")
    .addConditionalEdges("supervisor", (state) =>
      state.nextAgent === "FINISH" ? END : state.nextAgent,
    )
    .addEdge("order-management", "supervisor")
    .addEdge("warehouse-coordination", "supervisor")
    .addEdge("route-optimization", "supervisor")
    .addEdge("carrier-management", "supervisor")
    .addEdge("exception-resolution", "supervisor")
    .addEdge("voice-agent", "supervisor")
    .addEdge("customer-communication", "supervisor");

  return graph.compile();
}

export interface RunLogisticsOrderGraphResult {
  threadId: string;
  customerId: string | null;
  orderId: string | null;
  orderReference: string | null;
  shipmentId: string | null;
  shipmentReference: string | null;
  finalStage: GraphStage;
  planSummary: string | null;
  allocationSummary: string | null;
  bookedCarrierName: string | null;
  bookingRef: string | null;
  approvalId: string | null;
  finalSummary: string;
  handoffTrail: AgentHandoffMessage[];
}

/**
 * Executes the full LangGraph Supervisor-Worker fulfillment pipeline inside the
 * verified tenant's RLS scope:
 *   Orchestrator (Gemini Neon) -> Order -> Warehouse -> Route & Fleet -> Carrier/Policy -> Customer Comms (Gemini Hydrogen)
 */
export async function runLogisticsOrderGraph(input: {
  orgId: string;
  actorEmail?: string | null;
  sourceChannel: string;
  contactId?: string | null;
  externalId?: string | null;
  rawMessage?: string;
  orderInput: GraphOrderInput;
  /** Set true to enrich supervisor & specialist handoffs with live Gemini Neon / Hydrogen calls. */
  useLlm?: boolean;
}): Promise<RunLogisticsOrderGraphResult> {
  const threadId = `order-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const useLlm = input.useLlm ?? Boolean(getServerGeminiKey());

  return runWithOrgScope(input.orgId, async () => {
    const compiled = buildLogisticsOrderGraph({ useLlm });
    const finalState = await compiled.invoke({
      threadId,
      orgId: input.orgId,
      actorEmail: input.actorEmail ?? "system@control-tower",
      sourceChannel: input.sourceChannel,
      contactId: input.contactId ?? null,
      externalId: input.externalId ?? null,
      rawMessage: input.rawMessage ?? "",
      orderInput: input.orderInput,
      currentStage: "INTAKE",
    });

    await recordSharedExecutionState({
      threadId,
      shipmentId: finalState.shipmentId,
      shipmentRef: finalState.shipmentReference,
      orderRef: finalState.orderReference,
      stage: finalState.currentStage,
      summary:
        finalState.finalSummary ||
        `Completed ${finalState.orderReference ?? "order"} / ${finalState.shipmentReference ?? "shipment"} at stage ${finalState.currentStage}.`,
      mutations: finalState.agentMessages.flatMap((m) => m.mutations),
      artifacts: {
        sourceChannel: input.sourceChannel,
        allocationSummary: finalState.allocationSummary,
        planSummary: finalState.planSummary,
        bookedCarrierName: finalState.bookedCarrierName,
        bookingRef: finalState.bookingRef,
        approvalId: finalState.approvalId,
        exceptionSummary: finalState.exceptionSummary,
        stepsExecuted: finalState.agentMessages.length,
      },
    }).catch(() => {});

    return {
      threadId,
      customerId: finalState.customerId,
      orderId: finalState.orderId,
      orderReference: finalState.orderReference,
      shipmentId: finalState.shipmentId,
      shipmentReference: finalState.shipmentReference,
      finalStage: finalState.currentStage,
      planSummary: finalState.planSummary,
      allocationSummary: finalState.allocationSummary,
      bookedCarrierName: finalState.bookedCarrierName,
      bookingRef: finalState.bookingRef,
      approvalId: finalState.approvalId,
      finalSummary: finalState.finalSummary,
      handoffTrail: finalState.agentMessages,
    };
  });
}

/**
 * Continues an already-allocated order/shipment through the LangGraph Supervisor-Worker
 * fulfillment graph:
 *   Orchestrator (Gemini Neon) -> Route & Fleet -> Carrier & Policy Gate -> Customer Comms (Gemini Hydrogen)
 */
export async function continueShipmentWithLangGraph(input: {
  orgId: string;
  actorEmail?: string | null;
  sourceChannel: string;
  contactId?: string | null;
  externalId?: string | null;
  orderId: string | null;
  orderReference: string;
  shipmentId: string;
  shipmentReference: string;
  orderInput: GraphOrderInput;
  useLlm?: boolean;
}): Promise<RunLogisticsOrderGraphResult> {
  const threadId = `fulfill-${input.shipmentReference}-${Date.now()}`;
  const useLlm = input.useLlm ?? Boolean(getServerGeminiKey());

  return runWithOrgScope(input.orgId, async () => {
    const compiled = buildLogisticsOrderGraph({ useLlm });
    const finalState = await compiled.invoke({
      threadId,
      orgId: input.orgId,
      actorEmail: input.actorEmail ?? "system@control-tower",
      sourceChannel: input.sourceChannel,
      contactId: input.contactId ?? null,
      externalId: input.externalId ?? null,
      orderId: input.orderId,
      orderReference: input.orderReference,
      shipmentId: input.shipmentId,
      shipmentReference: input.shipmentReference,
      orderInput: input.orderInput,
      currentStage: "ALLOCATED",
      // Conversational turns send their own immediate reply in processOmnichannelSupportTurn,
      // so skip duplicate customer-communication push for the initial booking turn.
      customerNotified: ["TELEGRAM", "WHATSAPP", "WIDGET", "WEB_CHAT_SUPPORT"].includes(
        input.sourceChannel.toUpperCase(),
      ),
    });

    await recordSharedExecutionState({
      threadId,
      shipmentId: finalState.shipmentId,
      shipmentRef: finalState.shipmentReference,
      orderRef: finalState.orderReference,
      stage: finalState.currentStage,
      summary:
        finalState.finalSummary ||
        `Completed ${finalState.orderReference ?? "order"} / ${finalState.shipmentReference ?? "shipment"} at stage ${finalState.currentStage}.`,
      mutations: finalState.agentMessages.flatMap((m) => m.mutations),
      artifacts: {
        sourceChannel: input.sourceChannel,
        allocationSummary: finalState.allocationSummary,
        planSummary: finalState.planSummary,
        bookedCarrierName: finalState.bookedCarrierName,
        bookingRef: finalState.bookingRef,
        approvalId: finalState.approvalId,
        exceptionSummary: finalState.exceptionSummary,
        stepsExecuted: finalState.agentMessages.length,
      },
    }).catch(() => {});

    return {
      threadId,
      customerId: finalState.customerId,
      orderId: finalState.orderId,
      orderReference: finalState.orderReference,
      shipmentId: finalState.shipmentId,
      shipmentReference: finalState.shipmentReference,
      finalStage: finalState.currentStage,
      planSummary: finalState.planSummary,
      allocationSummary: finalState.allocationSummary,
      bookedCarrierName: finalState.bookedCarrierName,
      bookingRef: finalState.bookingRef,
      approvalId: finalState.approvalId,
      finalSummary: finalState.finalSummary,
      handoffTrail: finalState.agentMessages,
    };
  });
}
