import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { validateAndNormalizeAddress } from "@/lib/sectors/last-mile-intelligence";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json()) as {
    address?: string;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
  };
  if (typeof body.address !== "string") {
    return NextResponse.json({ error: "address string is required." }, { status: 400 });
  }

  const result = validateAndNormalizeAddress({
    address: body.address,
    city: body.city ?? null,
    state: body.state ?? null,
    postalCode: body.postalCode ?? null,
    country: body.country ?? null,
  });

  return NextResponse.json({ ok: true, validation: result });
}
