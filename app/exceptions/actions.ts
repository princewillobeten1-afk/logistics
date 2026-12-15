"use server";

import { revalidatePath } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { may, requireUser } from "@/lib/auth";
import { dispatchToAutonomousAgent } from "@/lib/agents/autonomous";
import { query, runWithOrgScope } from "@/lib/db";

export async function resolveExceptionAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  if (!may(user.role, "EDIT_SHIPMENT")) return;

  const exceptionId = String(formData.get("exceptionId") ?? "").trim();
  const shipmentRef = String(formData.get("shipmentRef") ?? "").trim();
  const resolutionNote =
    String(formData.get("resolution") ?? "").trim() ||
    `Resolved by ${user.email} from Exception Control Centre.`;
  if (!exceptionId) return;

  await runWithOrgScope(user.orgId, async () => {
    const updated = await query<{ id: string; shipment_id: string | null; kind: string }>(
      `UPDATE exceptions
          SET state = 'RESOLVED',
              resolution = $1,
              resolved_at = now(),
              updated_at = now()
        WHERE id = $2
        RETURNING id, shipment_id, kind`,
      [resolutionNote, exceptionId],
    );
    const row = updated[0];
    if (!row) return;

    if (row.shipment_id) {
      const remaining = await query<{ n: string }>(
        `SELECT count(*)::text AS n
           FROM exceptions
          WHERE shipment_id = $1 AND state <> 'RESOLVED'`,
        [row.shipment_id],
      );
      if (Number(remaining[0]?.n ?? 0) === 0) {
        const ship = await query<{ state: string; order_id: string | null; customer_ref: string | null }>(
          `SELECT state, order_id, customer_ref FROM shipments WHERE id = $1 LIMIT 1`,
          [row.shipment_id],
        );
        if (ship[0]?.state === "EXCEPTION") {
          const nextState = row.kind === "NO_CARRIERS" || row.kind === "ALLOCATION_SHORT"
            ? "ALLOCATED"
            : "IN_TRANSIT";
          await query(
            `UPDATE shipments
                SET state = $1, updated_at = now()
              WHERE id = $2`,
            [nextState, row.shipment_id],
          );
          if (ship[0].order_id || ship[0].customer_ref) {
            await query(
              `UPDATE orders
                  SET state = $1
                WHERE id = $2 OR reference = $3`,
              [nextState, ship[0].order_id, ship[0].customer_ref],
            ).catch(() => {});
          }
          await query(
            `INSERT INTO shipment_events (shipment_id, type, from_state, to_state, actor, payload)
             VALUES ($1, 'exception.resolved', 'EXCEPTION', $2, $3, $4::jsonb)`,
            [
              row.shipment_id,
              nextState,
              user.email,
              JSON.stringify({ exception_id: exceptionId, resolution: resolutionNote }),
            ],
          );
        }
      }
    }

    await recordAudit({
      actor: user.email,
      orgId: user.orgId,
      action: "EXCEPTION_RESOLVED",
      entityType: "exception",
      entityId: exceptionId,
      after: { shipmentRef: shipmentRef || null, resolution: resolutionNote },
    });
  });

  revalidatePath("/exceptions");
  revalidatePath("/shipments");
  revalidatePath("/orders");
  revalidatePath("/planning");
  revalidatePath("/");
}

export async function investigateExceptionAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  if (!may(user.role, "EDIT_SHIPMENT")) return;

  const shipmentRef = String(formData.get("shipmentRef") ?? "").trim();
  const kind = String(formData.get("kind") ?? "").trim();
  const summary = String(formData.get("summary") ?? "").trim();
  if (!shipmentRef) return;

  try {
    await dispatchToAutonomousAgent({
      sourceChannel: "WEB_FORM_PLANNING",
      intentHint: "EXCEPTION_REPORT",
      message: `Investigate and recover exception (${kind || "OPERATIONAL"}) on shipment ${shipmentRef}: ${summary || "Operator requested autonomous recovery."}`,
      reference: shipmentRef,
      orgId: user.orgId,
      actorEmail: user.email,
      displayName: user.name || user.email,
      mode: "sync_orchestrate",
    });
  } catch (err) {
    console.warn("[Exceptions] Autonomous investigation error:", err);
  }

  revalidatePath("/exceptions");
  revalidatePath("/shipments");
  revalidatePath("/activity");
  revalidatePath("/approvals");
  revalidatePath("/");
}
