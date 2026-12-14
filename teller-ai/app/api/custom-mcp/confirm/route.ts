import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { CustomMcpError, executeCustomMcpTool } from "@/lib/custom-mcp";
import {
  consumeCustomMcpPendingAction,
  getUserCustomMcpTools,
} from "@/lib/postgres";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const identity = await getAuthenticatedUser(req);
    if (!identity?.sub) {
      return NextResponse.json({ error: "Sign in to confirm custom MCP actions." }, { status: 401 });
    }
    const body = await req.json();
    if (typeof body.actionId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.actionId)) {
      return NextResponse.json({ error: "A valid action ID is required." }, { status: 400 });
    }
    const pending = await consumeCustomMcpPendingAction(identity.sub, body.actionId);
    if (!pending) {
      return NextResponse.json(
        { error: "This action has expired or has already been handled. Ask again to create a new confirmation." },
        { status: 404 },
      );
    }
    if (
      typeof pending.toolId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(pending.toolId) ||
      typeof pending.toolName !== "string" ||
      typeof pending.historyId !== "string" ||
      pending.historyId.length === 0 ||
      pending.historyId.length > 100 ||
      !pending.arguments ||
      typeof pending.arguments !== "object" ||
      Array.isArray(pending.arguments)
    ) {
      return NextResponse.json({ error: "The pending custom MCP action is invalid." }, { status: 400 });
    }
    const tools = await getUserCustomMcpTools(identity.sub);
    const tool = tools.find((entry) => entry.id === pending.toolId && entry.name === pending.toolName);
    if (!tool) {
      return NextResponse.json({ error: "This custom MCP tool has been removed. Nothing was run." }, { status: 409 });
    }
    const result = await executeCustomMcpTool(
      identity.sub,
      pending.historyId,
      tool,
      pending.arguments,
    );
    const serialized = JSON.stringify(result);
    return NextResponse.json({
      message: `The custom MCP tool "${tool.name}" ran in its isolated E2B workspace.`,
      result: serialized.length > 16_000 ? `${serialized.slice(0, 16_000)}\n[Result truncated]` : serialized,
    });
  } catch (error) {
    console.error("Custom MCP confirmation error:", error);
    return NextResponse.json(
      {
        error: error instanceof CustomMcpError
          ? error.message
          : "The custom MCP action could not be completed. Ask again to create a new confirmation.",
      },
      { status: 502 },
    );
  }
}
