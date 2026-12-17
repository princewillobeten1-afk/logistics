import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { createProduct, deleteProduct, listProducts } from "@/lib/catalog/store";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const products = await listProducts(user.orgId);
  return NextResponse.json({ ok: true, products });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json({ ok: false, error: "Insufficient permissions." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const tamper = detectWorkspaceTampering(req, user.orgId, body);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  try {
    const product = await createProduct(user.orgId, {
      sku: String(body.sku ?? ""),
      name: String(body.name ?? ""),
      description: typeof body.description === "string" ? body.description : null,
      weightKg: body.weightKg !== undefined && body.weightKg !== "" ? Number(body.weightKg) : null,
      lengthCm: body.lengthCm !== undefined && body.lengthCm !== "" ? Number(body.lengthCm) : null,
      widthCm: body.widthCm !== undefined && body.widthCm !== "" ? Number(body.widthCm) : null,
      heightCm: body.heightCm !== undefined && body.heightCm !== "" ? Number(body.heightCm) : null,
      hazmatClass: typeof body.hazmatClass === "string" ? body.hazmatClass : null,
      unNumber: typeof body.unNumber === "string" ? body.unNumber : null,
      tempMinC: body.tempMinC !== undefined && body.tempMinC !== "" ? Number(body.tempMinC) : null,
      tempMaxC: body.tempMaxC !== undefined && body.tempMaxC !== "" ? Number(body.tempMaxC) : null,
      fragile: Boolean(body.fragile),
      oversized: Boolean(body.oversized),
      stackable: body.stackable === undefined ? true : Boolean(body.stackable),
    });
    revalidatePath("/catalog");
    return NextResponse.json({ ok: true, product }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to create product." },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json({ ok: false, error: "Insufficient permissions." }, { status: 403 });
  }
  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "id is required." }, { status: 400 });
  await deleteProduct(user.orgId, id);
  revalidatePath("/catalog");
  return NextResponse.json({ ok: true });
}
