import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { deleteUserCustomMcpTool } from "@/lib/postgres";

export const runtime = "nodejs";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ toolId: string }> },
) {
  try {
    const identity = await getAuthenticatedUser(req);
    if (!identity?.sub) {
      return NextResponse.json({ error: "Sign in to remove custom MCP tools." }, { status: 401 });
    }
    const { toolId } = await context.params;
    if (!/^[0-9a-f-]{36}$/i.test(toolId)) {
      return NextResponse.json({ error: "A valid tool ID is required." }, { status: 400 });
    }
    const deleted = await deleteUserCustomMcpTool(identity.sub, toolId);
    if (!deleted) return NextResponse.json({ error: "The custom MCP tool was not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Custom MCP tool delete error:", error);
    return NextResponse.json({ error: "Could not remove the custom MCP tool." }, { status: 502 });
  }
}
