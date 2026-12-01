export interface DiagnosticAdvice {
  rootCause: string;
  recommendation: string;
  fixSteps: string[];
  likelyFiles: string[];
}

export interface DiagnosticInput {
  component?: string;
  title?: string;
  suite?: string;
  category?: string;
  errorMessage?: string | null;
  expected?: string;
  actual?: string;
  evidence?: Record<string, unknown>;
}

/**
 * Maps any failed QA Centre assertion or Simulation Lab check to a concrete,
 * human-readable root cause, step-by-step fix recommendation, and likely source files.
 */
export function diagnoseFailure(input: DiagnosticInput): DiagnosticAdvice {
  const haystack = [
    input.component ?? "",
    input.title ?? "",
    input.suite ?? "",
    input.category ?? "",
    input.errorMessage ?? "",
    input.expected ?? "",
    input.actual ?? "",
  ]
    .join(" ")
    .toLowerCase();

  // 1. Customer Support / Omnichannel Booking Gate / Memory / Internal Terminology Leakage
  if (
    /telegram|whatsapp|website.?chat|omnichannel|customer.?support|booking.?gate|premature|orchestrator agent|internal margin|buy rate|support.?turn|conversation.?memory/.test(
      haystack,
    )
  ) {
    if (/premature|created before|details|4.?field|missing.?field|logged/.test(haystack)) {
      return {
        rootCause:
          "Customer support logged a shipment or order before collecting all four required booking details (pickup city, delivery city, cargo description, and weight or quantity).",
        recommendation:
          "Enforce the strict 4-field booking readiness gate before invoking createOrderWithShipment in processOmnichannelSupportTurn so incomplete requests only ask friendly follow-up questions.",
        fixSteps: [
          "Verify extractOrderFieldsFromText() and the missing-fields check in processOmnichannelSupportTurn() require originCity, destinationCity, cargoDescription, and weightKg or quantity.",
          "Ensure hasCompleteBookingDetails is strictly false until all four fields are present from either the current message or prior session turns.",
          "Confirm no order or shipment record is persisted when the customer only says they want to send a new order.",
        ],
        likelyFiles: [
          "lib/agents/autonomous.ts",
          "app/api/channels/telegram/webhook/route.ts",
          "app/api/support/chat/route.ts",
        ],
      };
    }
    if (/orchestrator|margin|buy rate|internal|terminology|leak/.test(haystack)) {
      return {
        rootCause:
          "A customer-facing support reply exposed internal architecture terminology (such as 'Orchestrator Agent') or confidential commercial figures.",
        recommendation:
          "Replace internal agent references with customer-friendly wording like 'our team' or 'our operations team' and strip internal financial terms before sending replies.",
        fixSteps: [
          "Audit customer reply templates and system instructions in lib/agents/autonomous.ts to ensure internal agent names never appear.",
          "Add or verify post-generation sanitization replacing 'Orchestrator Agent' with 'our operations team'.",
          "Re-run the Customer Support Omnichannel QA check to confirm clean customer-safe phrasing.",
        ],
        likelyFiles: ["lib/agents/autonomous.ts", "lib/agents/specialist-prompts.ts"],
      };
    }
    return {
      rootCause:
        "Omnichannel customer support conversation memory or order synchronization with the main platform failed.",
      recommendation:
        "Verify support session history persistence in communications/session storage and confirm completed bookings write into the tenant's orders and shipments tables.",
      fixSteps: [
        "Inspect processOmnichannelSupportTurn() in lib/agents/autonomous.ts to verify prior turns are loaded by channel + externalId inside runWithOrgScope(orgId).",
        "Confirm merged fields from previous turns carry forward when the customer replies with missing route or cargo details.",
        "Verify created orders and shipments commit under the same verified orgId so they immediately appear on /orders and /shipments.",
      ],
      likelyFiles: [
        "lib/agents/autonomous.ts",
        "lib/channels/session-store.ts",
        "app/api/support/chat/route.ts",
        "app/api/channels/telegram/webhook/route.ts",
      ],
    };
  }

  // 2. Browser / SSR Routes / HTTP 500 / Next.js Error Boundary / Static Assets
  if (
    /browser|ux|route|http 500|__next_error__|application error|viewport|static asset|logo|hero|redirect|ssr|live_site_health/.test(
      haystack,
    )
  ) {
    if (/econnrefused|fetch failed|not reachable|timeout|abort/.test(haystack)) {
      return {
        rootCause:
          "The local Next.js server did not respond in time or was restarting during the live route probe.",
        recommendation:
          "Verify the Next.js server is healthy on port 3000, inspect server console logs for slow compilation or uncaught startup errors, and re-run the Live Site & Browser audit.",
        fixSteps: [
          "Confirm the development or production server is listening on 127.0.0.1:3000.",
          "Check server logs for slow SSR queries, missing environment variables, or unhandled rejections on the timed-out route.",
          "Reduce sequential cold-compile load or add caching/timeouts to slow page data loaders.",
        ],
        likelyFiles: ["server.ts", "middleware.ts", "app/layout.tsx"],
      };
    }
    if (/asset|logo|image|hero|\.png|\.jpg/.test(haystack)) {
      return {
        rootCause:
          "A required brand logo or landing page image asset returned a non-200 status or is missing from /public.",
        recommendation:
          "Verify the referenced image file exists under public/ and matches the exact URL path rendered in the brand header, landing page, and support widget.",
        fixSteps: [
          "Confirm the asset exists at the exact path inside public/ (case-sensitive on Linux).",
          "Check next.config.ts image configuration and any middleware matcher exclusions for /assets and /images.",
          "Reload the route and confirm HTTP 200 with a valid image Content-Type.",
        ],
        likelyFiles: [
          "public/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png",
          "components/brand-logo.tsx",
          "components/platform-help-widget.tsx",
          "next.config.ts",
        ],
      };
    }
    return {
      rootCause:
        "One or more web pages or authenticated API routes returned an unexpected HTTP status, error boundary, or missing guard redirect.",
      recommendation:
        "Inspect the failing route's page.tsx or route.ts handler for uncaught exceptions, missing null guards, or broken authentication redirects.",
      fixSteps: [
        "Open the failing route listed in the evidence payload and reproduce the request with an authenticated session cookie.",
        "Check server logs for stack traces or undefined property accesses during Server Component rendering.",
        "Verify middleware.ts and requireUser() / evaluatePlatformAdminAccess() enforce the expected 307 redirect or 401/403 status.",
      ],
      likelyFiles: ["middleware.ts", "app/layout.tsx", "lib/auth.ts", "lib/qa/admin-guard.ts"],
    };
  }

  // 3. Multi-Tenant Isolation / Org Scope / Tampering
  if (/tenant|isolation|cross-tenant|leak|tamper|org_id|orgid|sandbox slug/.test(haystack)) {
    return {
      rootCause:
        "A database query or workspace guard failed to isolate tenant data or accept/reject an organization scope boundary properly.",
      recommendation:
        "Wrap every tenant query in runWithOrgScope(verifiedOrgId, ...) or queryAs(verifiedOrgId, ...) and enforce assertVerifiedOrgId() + detectWorkspaceTampering() on all entry points.",
      fixSteps: [
        "Verify the affected query in lib/queries.ts or the API route uses queryAs(orgId, ...) or runs inside runWithOrgScope(orgId).",
        "Confirm PostgreSQL Row-Level Security (RLS) policies and WHERE org_id = $1 predicates are active on the table.",
        "Reject any request where a body/query orgId differs from the authenticated session user.orgId.",
      ],
      likelyFiles: ["lib/db.ts", "lib/tenant-guard.ts", "lib/queries.ts", "lib/local-store.ts"],
    };
  }

  // 4. Authentication / Passwords / RBAC / Department & Branch Scope / CSRF
  if (/auth|password|scrypt|rbac|department|branch|csrf|same-origin|permission|unauthorized|owner/.test(haystack)) {
    return {
      rootCause:
        "An authentication, password hashing, RBAC permission, department/branch scope, or same-origin mutation guard did not behave as required.",
      recommendation:
        "Enforce requireUser()/requireRole(), verifySameOriginMutation(), and department/branch scope checks consistently across Server Actions and API routes.",
      fixSteps: [
        "Check lib/auth.ts password hashing (scrypt + timingSafeEqual) and session validation logic.",
        "Confirm hasDepartmentAccess() and hasBranchAccess() in lib/tenant-guard.ts fail closed for non-admin users.",
        "Verify mutating API endpoints call verifySameOriginMutation(req) or verifySameOriginRequest(req.headers).",
      ],
      likelyFiles: [
        "lib/auth.ts",
        "lib/tenant-guard.ts",
        "lib/request-origin.ts",
        "lib/qa/admin-guard.ts",
      ],
    };
  }

  // 5. Autonomous Voice Agent / Twilio TwiML & Signature / Policy Gates
  if (/voice|twilio|twiml|e164|call policy|outbound call/.test(haystack)) {
    return {
      rootCause:
        "Autonomous Voice Agent call policy gating, Twilio HMAC-SHA1 signature validation, TwiML XML escaping, or privacy prompting failed.",
      recommendation:
        "Review evaluateOutboundCallPolicy(), verifyTwilioSignature(), and buildRoleScopedVoiceSystemInstruction() in lib/voice-agent.ts.",
      fixSteps: [
        "Verify high-risk call objectives (refunds, fee disputes, cancellations) always require human approval (PENDING_APPROVAL).",
        "Ensure Twilio webhook routes fail closed when X-Twilio-Signature is invalid or auth token is missing.",
        "Check customer voice prompts strictly forbid disclosing carrier buy rates or internal margins.",
      ],
      likelyFiles: [
        "lib/voice-agent.ts",
        "app/api/voice-agent/calls/route.ts",
        "app/api/voice-agent/twilio/twiml/route.ts",
      ],
    };
  }

  // 6. External Integrations / Webhooks / HMAC / SSRF / Idempotency
  if (/hmac|webhook|ssrf|mock|provider|idempotenc|fault|connector|integration/.test(haystack)) {
    return {
      rootCause:
        "External API integration fault handling, HMAC-SHA256 webhook verification, idempotency deduplication, or outbound URL validation failed.",
      recommendation:
        "Verify signWebhookPayload/verifyWebhookSignature, validateOutboundWebhookUrlForDispatch(), and idempotency key tracking.",
      fixSteps: [
        "Check lib/integrations/security.ts to ensure loopback, RFC1918 private networks, and cloud metadata IPs (169.254.169.254) are blocked.",
        "Confirm HMAC-SHA256 verification uses timingSafeEqual on raw request payloads.",
        "Verify duplicate idempotency keys return a safe deduplicated response without creating duplicate records.",
      ],
      likelyFiles: [
        "lib/integrations/security.ts",
        "lib/integrations/store.ts",
        "lib/qa/assurance-engine.ts",
      ],
    };
  }

  // 7. AI Specialist Agents & Orchestrator / Grounding / Approval Gates
  if (/orchestrator|specialist|agent|delegat|hallucinat|fabricat|gemini|approval gate/.test(haystack)) {
    return {
      rootCause:
        "An AI specialist agent or the Orchestrator failed tool grounding, specialist delegation, approval-gate enforcement, or honesty assertions.",
      recommendation:
        "Audit the agent's catalog permissions, action controller approval gates, and deterministic/LLM response grounding against live workspace records.",
      fixSteps: [
        "Check CORE_AGENTS capabilities, permissions, and tool assignments in lib/agents/catalog.ts.",
        "Confirm lib/controllers/action-controller.ts blocks restricted actions until human approval is granted.",
        "If running in LIVE_LLM mode, verify GEMINI_API_KEY is configured and server-side calls handle timeouts with honest fallback messaging.",
      ],
      likelyFiles: [
        "lib/agents/catalog.ts",
        "lib/agents/orchestrator.ts",
        "lib/controllers/action-controller.ts",
        "lib/agents/gemini-client.ts",
      ],
    };
  }

  // 8. Database Integrity / Foreign Keys / Orphans / Duplicates / Rollback
  if (/database|orphan|duplicate|rollback|transaction|foreign|constraint|invalid state|schema/.test(haystack)) {
    return {
      rootCause:
        "A relational integrity, unique reference, shipment state-machine, or transaction rollback assertion failed.",
      recommendation:
        "Audit transaction boundaries, unique constraints, and state transition validation so failed operations roll back atomically without leaving orphaned rows.",
      fixSteps: [
        "Inspect the failing table records in evidence to identify duplicate references or missing parent shipment_id links.",
        "Wrap multi-table writes (order + shipment + legs + events) inside transaction() in lib/db.ts.",
        "Verify every shipment state update uses the allowed state enum before persisting.",
      ],
      likelyFiles: ["lib/db.ts", "lib/local-store.ts", "lib/queries.ts", "lib/controllers/action-controller.ts"],
    };
  }

  // 9. Documents Storage / Path Traversal / Returns / BI Intelligence / 7-Tactics
  if (/document|traversal|storage|return|rma|tactic|intelligence|bi |forecast|barcode|customs|freight|3pl/.test(haystack)) {
    return {
      rootCause:
        "A specialized platform module (Documents, Returns/RMA, BI Intelligence, 7-Tactics, or International Freight/3PL) failed validation or confinement checks.",
      recommendation:
        "Inspect the affected module's storage confinement, snapshot builder, or validation rules and re-run the targeted module check.",
      fixSteps: [
        "For Documents: verify resolveTenantDocumentPath() in lib/documents/storage.ts rejects '..' and foreign orgId prefixes.",
        "For BI & 7-Tactics: check collectBiSnapshot(), answerBiQuestionDeterministically(), and collectTacticsSnapshot() handle empty or partial datasets cleanly.",
        "For Returns/Freight/3PL: verify tenant scoping and numeric/currency bounds in the corresponding store module.",
      ],
      likelyFiles: [
        "lib/documents/storage.ts",
        "lib/intelligence/collector.ts",
        "lib/intelligence/ai-analyst.ts",
        "lib/tactics/store.ts",
        "lib/tactics/engine.ts",
      ],
    };
  }

  // 10. Performance / Latency / Rate Limits / Concurrency
  if (/latency|p95|p99|throughput|ops\/sec|load|spike|stress|endurance|memory|heap|rate.?limit/.test(haystack)) {
    return {
      rootCause:
        "Operation latency, error rate, or rate-limit enforcement exceeded the production performance budget under concurrent load.",
      recommendation:
        "Profile slow queries and planning calculations, add missing database indexes, and verify pool/concurrency limits.",
      fixSteps: [
        "Inspect the evidence metrics (p95Ms, errorRatePct, heapEndMb) to isolate whether DB queries or CPU calculations caused the slowdown.",
        "Verify PostgreSQL connection pool sizing and indexes on org_id, shipment_id, and reference columns.",
        "Re-run the Normal and High load profiles to confirm p95 latency stays well below 2500ms and error rate < 5%.",
      ],
      likelyFiles: ["lib/db.ts", "lib/queries.ts", "lib/planning.ts", "lib/qa/assurance-engine.ts"],
    };
  }

  // 11. Core Logistics Operations & Workflows (Orders, Shipments, Fleet, Warehouses, Carriers, Exceptions)
  if (/order|shipment|fleet|vehicle|breakdown|warehouse|inventory|shortage|carrier|route|planning|exception|workflow|pod|delivery/.test(haystack)) {
    return {
      rootCause:
        "A core logistics workflow stage (order intake, planning, carrier/vehicle allocation, warehouse inventory, exception escalation, or POD completion) failed verification.",
      recommendation:
        "Review the failed stage's Expected vs. Actual output and verify the corresponding operational controller or query inside the sandbox.",
      fixSteps: [
        "Check the step evidence payload to see which entity (order, shipment, conveyance, warehouse, carrier, or exception) failed validation.",
        "Inspect lib/planning.ts, lib/scoring.ts, or lib/controllers/action-controller.ts for business-rule regressions.",
        "Re-run the failing operational scenario in QA Centre or Simulation Lab after applying the fix.",
      ],
      likelyFiles: [
        "lib/controllers/action-controller.ts",
        "lib/planning.ts",
        "lib/scoring.ts",
        "lib/driver-dispatch.ts",
        "lib/queries.ts",
      ],
    };
  }

  // Default fallback recommendation (still concrete and actionable)
  const targetComp = input.component?.trim() || input.suite?.trim() || "the affected component";
  return {
    rootCause:
      input.errorMessage?.trim() ||
      input.actual?.trim() ||
      `Verification assertion failed in ${targetComp}.`,
    recommendation: `Inspect ${targetComp} execution evidence, compare Expected vs. Actual values, fix the underlying handler or validation logic, and re-run this test to confirm resolution.`,
    fixSteps: [
      `Review the error message and structured evidence payload for ${targetComp}.`,
      "Locate the corresponding server action, API route, or library engine and check for missing validation, null handling, or state mismatches.",
      "Apply the fix and execute a verified Retest to confirm the issue passes cleanly.",
    ],
    likelyFiles: ["lib/qa/execution-engine.ts", "lib/simulation/engine.ts"],
  };
}
