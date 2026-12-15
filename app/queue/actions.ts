"use server";

import { revalidatePath } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { may, requireUser } from "@/lib/auth";
import { query, runWithOrgScope } from "@/lib/db";

export async function retryDeadWorkItemAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  if (!may(user.role, "EDIT_SHIPMENT")) return;

  const workItemId = String(formData.get("workItemId") ?? "").trim();
  if (!workItemId) return;

  await runWithOrgScope(user.orgId, async () => {
    await query(
      `UPDATE work_items
          SET state = 'PENDING',
              attempts = 0,
              last_error = NULL,
              run_after = now(),
              updated_at = now()
        WHERE id = $1 AND state = 'DEAD'`,
      [workItemId],
    );
  });

  await recordAudit({
    actor: user.email,
    orgId: user.orgId,
    action: "WORK_ITEM_RETRIED",
    entityType: "work_item",
    entityId: workItemId,
  });

  revalidatePath("/queue");
  revalidatePath("/activity");
  revalidatePath("/");
}
