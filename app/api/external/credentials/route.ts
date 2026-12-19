import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import {
  EXTERNAL_PROVIDERS,
  listWorkspaceCredentialStatuses,
  saveWorkspaceExternalCredential,
  type ExternalProvider,
} from "@/lib/external/vault";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

const ALLOWED = new Set<string>(EXTERNAL_PROVIDERS.map((p) => p.id));

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const credentials = await listWorkspaceCredentialStatuses(user.orgId);
  return NextResponse.json({ ok: true, credentials });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "ADMINISTER")) {
    return NextResponse.json({ ok: false, error: "Workspace Admin role required." }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const provider = String(body.provider ?? "").toUpperCase();
  if (!ALLOWED.has(provider)) {
    return NextResponse.json({ ok: false, error: "Unsupported provider." }, { status: 400 });
  }
  try {
    await saveWorkspaceExternalCredential(user.orgId, {
      provider: provider as ExternalProvider,
      apiKey: String(body.apiKey ?? ""),
      mode: String(body.mode ?? "LIVE").toUpperCase() === "SANDBOX" ? "SANDBOX" : "LIVE",
    });
    const credentials = await listWorkspaceCredentialStatuses(user.orgId);
    return NextResponse.json({ ok: true, credentials });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to save credential." },
      { status: 400 },
    );
  }
}
