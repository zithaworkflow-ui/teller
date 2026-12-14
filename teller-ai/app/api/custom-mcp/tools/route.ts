import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { CustomMcpError, validateCustomMcpToolInput } from "@/lib/custom-mcp";
import { getUserCustomMcpTools, saveUserCustomMcpTool } from "@/lib/postgres";

export const runtime = "nodejs";

function toPublicTool(tool: Awaited<ReturnType<typeof getUserCustomMcpTools>>[number]) {
  return {
    id: tool.id,
    name: tool.name,
    description: tool.description,
    createdAt: tool.createdAt,
  };
}

export async function GET(req: Request) {
  try {
    const identity = await getAuthenticatedUser(req);
    if (!identity?.sub) {
      return NextResponse.json({ error: "Sign in to manage custom MCP tools." }, { status: 401 });
    }
    const tools = await getUserCustomMcpTools(identity.sub);
    return NextResponse.json({ tools: tools.map(toPublicTool) });
  } catch (error) {
    console.error("Custom MCP tool list error:", error);
    return NextResponse.json({ error: "Could not load custom MCP tools." }, { status: 502 });
  }
}

export async function POST(req: Request) {
  try {
    const identity = await getAuthenticatedUser(req);
    if (!identity?.sub) {
      return NextResponse.json({ error: "Sign in to add custom MCP tools." }, { status: 401 });
    }
    const input = validateCustomMcpToolInput(await req.json());
    const tools = await getUserCustomMcpTools(identity.sub);
    if (tools.length >= 10) {
      return NextResponse.json({ error: "You can add up to 10 custom MCP tools." }, { status: 409 });
    }
    const savedTool = await saveUserCustomMcpTool(identity.sub, input);
    return NextResponse.json({ tool: toPublicTool(savedTool) });
  } catch (error) {
    if (error instanceof CustomMcpError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      return NextResponse.json({ error: "A custom MCP tool with that name already exists." }, { status: 409 });
    }
    console.error("Custom MCP tool save error:", error);
    return NextResponse.json({ error: "Could not save the custom MCP tool." }, { status: 502 });
  }
}
