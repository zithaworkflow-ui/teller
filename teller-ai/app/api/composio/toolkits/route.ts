import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth0-auth";
import { ComposioError, listComposioToolkits } from "@/lib/composio";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
    const toolkits = await listComposioToolkits(userId, signal);
    return NextResponse.json(
      { toolkits },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Composio toolkit list error:", error);
    if (error instanceof Error && error.name === "TimeoutError") {
      return NextResponse.json(
        { error: "Loading app connectors timed out. Please try again." },
        { status: 504 },
      );
    }
    return NextResponse.json(
      {
        error: error instanceof ComposioError
          ? error.message
          : "Could not load Composio app connectors.",
      },
      { status: error instanceof ComposioError ? error.status : 502 },
    );
  }
}
