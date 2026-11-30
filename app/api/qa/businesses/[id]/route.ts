import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import {
  deleteSimulatedBusiness,
  duplicateSimulatedBusiness,
  resetSimulatedBusiness,
  setSimulatedBusinessStatus,
} from "@/lib/qa/business-engine";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let body: { action?: "pause" | "resume" | "reset" | "duplicate" } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    if (body.action === "pause") {
      const business = await setSimulatedBusinessStatus({
        businessId: id,
        status: "PAUSED",
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        origin: auth.origin,
      });
      return NextResponse.json({ ok: true, business });
    }
    if (body.action === "resume") {
      const business = await setSimulatedBusinessStatus({
        businessId: id,
        status: "ACTIVE",
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        origin: auth.origin,
      });
      return NextResponse.json({ ok: true, business });
    }
    if (body.action === "reset") {
      const business = await resetSimulatedBusiness({
        businessId: id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        origin: auth.origin,
      });
      return NextResponse.json({ ok: true, business });
    }
    if (body.action === "duplicate") {
      const business = await duplicateSimulatedBusiness({
        businessId: id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        origin: auth.origin,
      });
      return NextResponse.json({ ok: true, business }, { status: 201 });
    }
    return NextResponse.json(
      { ok: false, error: "Action must be one of pause, resume, reset, or duplicate." },
      { status: 400 },
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Sandbox action failed." },
      { status: 400 },
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    await deleteSimulatedBusiness({
      businessId: id,
      actorEmail: auth.user.email,
      actorRole: auth.user.role,
      origin: auth.origin,
    });
    return NextResponse.json({ ok: true, deletedId: id });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to delete sandbox." },
      { status: 400 },
    );
  }
}
