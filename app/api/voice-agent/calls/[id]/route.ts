import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { resolvePublicOrigin, verifySameOriginMutation } from "@/lib/request-origin";
import {
  decideVoiceCallApproval,
  getVoiceCallById,
  updateVoiceCall,
} from "@/lib/voice-agent";
import { getWorkspaceSecurityProfile } from "@/lib/workspace-admin";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const call = await getVoiceCallById(user.orgId, id);
  if (!call) {
    return NextResponse.json({ error: "Voice call not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, call });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action ?? "").toLowerCase();

  if (action === "approve" || action === "reject") {
    if (!may(user.role, "APPROVE") && !may(user.role, "ADMINISTER")) {
      return NextResponse.json(
        { error: "Approver or administrator role required to decide gated calls." },
        { status: 403 },
      );
    }
    if (typeof body.objective === "string" && body.objective.trim()) {
      await updateVoiceCall(user.orgId, id, {
        objective: body.objective.trim().slice(0, 800),
      });
    }
    const isHttps = req.nextUrl.protocol === "https:";
    const baseUrl = resolvePublicOrigin(req.headers, isHttps);
    const securityProfile = await getWorkspaceSecurityProfile(user.orgId).catch(
      () => null,
    );
    const res = await decideVoiceCallApproval(
      user.orgId,
      id,
      action === "approve" ? "APPROVED" : "REJECTED",
      user.email,
      baseUrl,
      securityProfile?.webhookToken ?? null,
    );
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, call: res.call, note: res.note ?? null });
  }

  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json({ error: "Insufficient permissions." }, { status: 403 });
  }

  const existing = await getVoiceCallById(user.orgId, id);
  if (!existing) {
    return NextResponse.json({ error: "Voice call not found." }, { status: 404 });
  }

  const patch: Record<string, unknown> = {};
  if (typeof body.status === "string") {
    const allowed = new Set(["IN_PROGRESS", "DIALING", "QUEUED", "FAILED"]);
    if (allowed.has(body.status.toUpperCase())) {
      patch.status = body.status.toUpperCase();
    }
  }
  if (Array.isArray(body.transcript)) {
    patch.transcript = body.transcript;
  }

  const updated = await updateVoiceCall(user.orgId, id, patch);
  return NextResponse.json({ ok: true, call: updated });
}
