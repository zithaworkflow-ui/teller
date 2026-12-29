import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth0-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!(await getAuthenticatedUserId(request))) {
    return NextResponse.json({ error: "Sign in to start an AI video call." }, { status: 401 });
  }

  const apiKey = process.env.ANAM_API_KEY?.trim();
  const personaId = process.env.ANAM_PERSONA_ID?.trim();
  if (!apiKey || !personaId) {
    return NextResponse.json({ error: "AI video calls are not configured." }, { status: 503 });
  }

  const apiBase = (process.env.ANAM_API_BASE?.trim() || "https://api.anam.ai").replace(/\/+$/, "");

  try {
    const response = await fetch(`${apiBase}/v1/auth/session-token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ personaConfig: { personaId } }),
      cache: "no-store",
    });

    const data: unknown = await response.json();
    if (!response.ok) {
      console.error("Anam session-token request failed:", response.status);
      return NextResponse.json({ error: "Could not start an AI video call." }, { status: 502 });
    }

    if (
      typeof data !== "object" ||
      data === null ||
      !("sessionToken" in data) ||
      typeof data.sessionToken !== "string" ||
      !data.sessionToken
    ) {
      console.error("Anam returned an invalid session-token response.");
      return NextResponse.json({ error: "Could not start an AI video call." }, { status: 502 });
    }

    return NextResponse.json(
      { sessionToken: data.sessionToken },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Anam session-token request failed:", error);
    return NextResponse.json({ error: "Could not start an AI video call." }, { status: 502 });
  }
}
