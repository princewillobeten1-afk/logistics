import { NextRequest, NextResponse } from "next/server";
import { requirePlatformOwnerApi } from "@/lib/qa/admin-guard";
import { getPlatformOwnerTelemetry } from "@/lib/qa/platform-telemetry";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requirePlatformOwnerApi(req, { requireSameOrigin: false });
  if (!auth.ok) return auth.response;

  try {
    const telemetry = await getPlatformOwnerTelemetry({
      email: auth.user.email,
      role: auth.user.role,
    });
    return NextResponse.json(
      { ok: true, ...telemetry },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to load platform owner telemetry.",
      },
      { status: 500 },
    );
  }
}
