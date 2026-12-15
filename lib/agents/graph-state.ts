import { Annotation } from "@langchain/langgraph";
import type { CoreAgentId } from "./catalog";

export type GraphStage =
  | "INTAKE"
  | "NEEDS_INFO"
  | "VALIDATED"
  | "ALLOCATED"
  | "PLANNED"
  | "SOURCING"
  | "AWAITING_APPROVAL"
  | "BOOKED"
  | "EXCEPTION"
  | "COMPLETED";

export type GraphWorkerNode =
  | "order-management"
  | "warehouse-coordination"
  | "route-optimization"
  | "carrier-management"
  | "exception-resolution"
  | "voice-agent"
  | "customer-communication"
  | "FINISH";

export interface GraphOrderInput {
  customerName: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  originCity: string;
  originAddress?: string | null;
  originCountry?: string | null;
  destinationCity: string;
  destinationAddress?: string | null;
  destinationCountry?: string | null;
  cargoDescription: string;
  weightKg: number;
  quantity: number;
  preferredMode?: string | null;
  deadlineIso?: string | null;
  hazmat?: boolean;
  reefer?: boolean;
  hsCode?: string | null;
  incoterm?: string | null;
  currency?: string | null;
  notes?: string | null;
}

export interface AgentHandoffMessage {
  step: number;
  fromAgent: CoreAgentId;
  toAgent: CoreAgentId | "operator" | "customer";
  model: string;
  toolName: string;
  status: "OK" | "WARN" | "ERROR";
  summary: string;
  mutations: string[];
  timestamp: string;
}

const replace = <T>() => ({
  reducer: (_prev: T, next: T) => next,
  default: () => undefined as unknown as T,
});

export const LogisticsGraphAnnotation = Annotation.Root({
  threadId: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => "",
  }),
  orgId: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => "",
  }),
  actorEmail: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => "system@control-tower",
  }),
  sourceChannel: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => "WEB_FORM_ORDER",
  }),
  contactId: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  externalId: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  rawMessage: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => "",
  }),
  orderInput: Annotation<GraphOrderInput>(replace<GraphOrderInput>()),

  // Mutated operational entities
  customerId: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  orderId: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  orderReference: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  shipmentId: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  shipmentReference: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  currentStage: Annotation<GraphStage>({
    reducer: (_p, n) => n,
    default: () => "INTAKE",
  }),

  // Specialist artifacts passed forward in shared state
  allocationSummary: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  planSummary: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  legId: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  assignedDriverName: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  assignedVehicleReg: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  bookedCarrierName: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  bookedCarrierCode: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  bookingRef: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  bookedAmountMinor: Annotation<number | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  bookedCurrency: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => "NGN",
  }),
  approvalId: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  approvalSummary: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  exceptionSummary: Annotation<string | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  customerNotified: Annotation<boolean>({
    reducer: (_p, n) => n,
    default: () => false,
  }),

  // Supervisor routing & shared inter-agent handoff log
  nextAgent: Annotation<GraphWorkerNode>({
    reducer: (_p, n) => n,
    default: () => "order-management",
  }),
  supervisorDirective: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => "",
  }),
  stepCount: Annotation<number>({
    reducer: (_p, n) => n,
    default: () => 0,
  }),
  maxSteps: Annotation<number>({
    reducer: (_p, n) => n,
    default: () => 12,
  }),
  agentMessages: Annotation<AgentHandoffMessage[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  finalSummary: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => "",
  }),
});

export type LogisticsGraphState = typeof LogisticsGraphAnnotation.State;
export type LogisticsGraphUpdate = typeof LogisticsGraphAnnotation.Update;
