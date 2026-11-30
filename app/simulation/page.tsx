import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { Offline } from "@/app/components";
import {
  SimulationLab,
  type SimulationPresetSummary,
  type SimulationReplayOption,
  type WorkspaceCurrentCounts,
} from "@/components/simulation/simulation-lab";
import { currentUser, may } from "@/lib/auth";
import { queryAs } from "@/lib/db";
import { listOrgConnectors } from "@/lib/integrations/store";
import { evaluatePlatformAdminAccess } from "@/lib/qa/admin-guard";
import {
  FICTIONAL_COMPANY_PRESETS,
  REPLAY_SCENARIOS,
} from "@/lib/simulation/fixtures";
import { listVoiceCalls } from "@/lib/voice-agent";

export const dynamic = "force-dynamic";

export default async function SimulationPage() {
  const user = await currentUser();
  if (!user) {
    redirect("/login?next=/simulation");
  }

  const adminCheck = evaluatePlatformAdminAccess(user);
  if (!adminCheck.allowed) {
    return (
      <div className="qa-denied-wrap">
        <section className="qa-panel qa-denied-card">
          <div className="qa-denied-icon">
            <ShieldAlert size={22} aria-hidden="true" />
          </div>
          <h1>Platform Builder Access Required</h1>
          <p className="qa-muted">
            The LogisOps Simulation Lab is an internal platform builder workspace and is not accessible to customer workspaces.
          </p>
          <p className="qa-mono qa-denied-reason">{adminCheck.reason}</p>
          <div className="qa-form-actions">
            <Link href="/" className="ws-btn ws-btn-primary">
              Return to Control Tower
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const canOperate = may(user.role, "ADMINISTER");

  let counts: WorkspaceCurrentCounts;
  try {
    const [shipments, warehouses, carriers, vehicles, customers, connectors, voiceCalls] =
      await Promise.all([
        queryAs<{ id: string }>(user.orgId, `SELECT id FROM shipments LIMIT 200`, []),
        queryAs<{ id: string }>(user.orgId, `SELECT id FROM warehouses LIMIT 100`, []),
        queryAs<{ id: string }>(user.orgId, `SELECT id FROM carriers LIMIT 100`, []),
        queryAs<{ id: string }>(user.orgId, `SELECT id FROM conveyances LIMIT 100`, []),
        queryAs<{ id: string }>(user.orgId, `SELECT id FROM customers LIMIT 100`, []),
        listOrgConnectors(user.orgId),
        listVoiceCalls(user.orgId, 100),
      ]);

    counts = {
      shipments: shipments.length,
      warehouses: warehouses.length,
      carriers: carriers.length,
      vehicles: vehicles.length,
      customers: customers.length,
      connectors: connectors.length,
      voiceCalls: voiceCalls.length,
    };
  } catch (err) {
    return <Offline error={err instanceof Error ? err.message : String(err)} />;
  }

  const presets: SimulationPresetSummary[] = Object.values(
    FICTIONAL_COMPANY_PRESETS,
  ).map((p) => ({
    id: p.id,
    name: p.name,
    industry: p.industry,
    corridorSummary: p.corridorSummary,
    description: p.description,
    warehouseCount: p.warehouses.length,
    carrierCount: p.carriers.length,
    vehicleCount: p.vehicles.length,
    customerCount: p.customers.length,
    orderCount: p.orders.length,
    connectorName: p.defaultConnector.name,
  }));

  const replayOptions: SimulationReplayOption[] = Object.values(REPLAY_SCENARIOS).map(
    (s) => ({
      id: s.id,
      title: s.title,
      systemLabel: s.systemLabel,
      format: s.format,
      autonomyMode: s.autonomyMode,
      description: s.description,
      samplePayload: s.buildPayload("DEMO01").body,
    }),
  );

  return (
    <SimulationLab
      orgName={user.orgName}
      canOperate={canOperate}
      presets={presets}
      replayOptions={replayOptions}
      initialCounts={counts}
    />
  );
}
