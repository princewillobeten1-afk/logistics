import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { checkDistributedTenantRateLimit } from "@/lib/distributed-guard";
import { authenticateConnectorApiKey } from "@/lib/integrations/store";
import { handleMcpJsonRpc, LOGISOPS_MCP_TOOLS, type McpJsonRpcRequest } from "@/lib/mcp/server";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

function extractApiKey(req: NextRequest): string | null {
  const auth = req.headers.get("authorization");
  if (auth && /^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, "").trim();
  }
  return req.headers.get("x-api-key")?.trim() || null;
}

async function resolveAuthenticatedOrgId(req: NextRequest): Promise<string | null> {
  const apiKey = extractApiKey(req);
  if (apiKey) {
    const connector = await authenticateConnectorApiKey(apiKey);
    if (connector && connector.status !== "PAUSED") {
      return connector.org_id;
    }
    return null;
  }
  const user = await currentUser();
  return user?.orgId ?? null;
}

export async function GET(req: NextRequest) {
  const orgId = await resolveAuthenticatedOrgId(req);
  if (!orgId) {
    return NextResponse.json(
      {
        error: "Unauthorized. Supply Authorization: Bearer <connector-api-key> or sign in.",
      },
      { status: 401 },
    );
  }
  return NextResponse.json({
    ok: true,
    server: "logisops-mcp",
    protocolVersion: "2025-03-26",
    tools: LOGISOPS_MCP_TOOLS,
  });
}

export async function POST(req: NextRequest) {
  const hasApiKey = Boolean(extractApiKey(req));
  if (!hasApiKey && !verifySameOriginMutation(req)) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32003, message: "Cross-origin session request rejected." },
      },
      { status: 403 },
    );
  }

  const orgId = await resolveAuthenticatedOrgId(req);
  if (!orgId) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32001,
          message: "Unauthorized. Supply Authorization: Bearer <connector-api-key> or X-API-Key.",
        },
      },
      { status: 401 },
    );
  }

  const rate = await checkDistributedTenantRateLimit(orgId, "api:mcp", 120, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32029, message: "MCP rate limit exceeded. Try again shortly." },
      },
      { status: 429 },
    );
  }

  let body: McpJsonRpcRequest;
  try {
    body = (await req.json()) as McpJsonRpcRequest;
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Invalid JSON-RPC request body." },
      },
      { status: 400 },
    );
  }

  const response = await handleMcpJsonRpc(orgId, body);
  return NextResponse.json(response);
}
