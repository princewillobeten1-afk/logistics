import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { resolvePublicOrigin, verifySameOriginMutation } from "@/lib/request-origin";
import { scanOperationsAndTriggerCalls } from "@/lib/voice-agent";
import { getWorkspaceSecurityProfile } from "@/lib/workspace-admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json(
      { error: "Dispatcher or administrator role required." },
      { status: 403 },
    );
  }

  const isHttps = req.nextUrl.protocol === "https:";
  const baseUrl = resolvePublicOrigin(req.headers, isHttps);
  const securityProfile = await getWorkspaceSecurityProfile(user.orgId).catch(
    () => null,
  );

  const report = await scanOperationsAndTriggerCalls(
    user.orgId,
    user.email,
    baseUrl,
    securityProfile?.webhookToken ?? null,
  );

  return NextResponse.json({
    ok: true,
    ...report,
  });
}
