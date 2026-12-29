import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { isAnomalyReviewer } from "@/lib/anomaly-reviewer-access";
import {
  getOpenAnomalyEvent,
  getOpenAnomalyEvents,
  resolveAnomalyEvent,
} from "@/lib/postgres";

export const runtime = "nodejs";

async function getAuthorizedReviewer(request: Request) {
  const identity = await getAuthenticatedUser(request);
  return identity && isAnomalyReviewer(identity.email, identity.email_verified)
    ? identity
    : null;
}

export async function GET(request: Request) {
  if (!await getAuthorizedReviewer(request)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  try {
    const id = new URL(request.url).searchParams.get("id");
    if (id !== null) {
      if (!/^[a-f0-9]{64}$/i.test(id)) {
        return NextResponse.json({ error: "A valid anomaly report ID is required." }, { status: 400 });
      }
      const event = await getOpenAnomalyEvent(id);
      if (!event) {
        return NextResponse.json({ error: "The anomaly report is not open or could not be found." }, { status: 404 });
      }
      return NextResponse.json(
        { event },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const events = await getOpenAnomalyEvents(100);
    return NextResponse.json(
      { events },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Could not load anomaly reports:", error);
    return NextResponse.json({ error: "Could not load anomaly reports." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!await getAuthorizedReviewer(request)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof (body as Record<string, unknown>).id !== "string" ||
    !/^[a-f0-9]{64}$/.test((body as Record<string, string>).id)
  ) {
    return NextResponse.json({ error: "A valid anomaly report ID is required." }, { status: 400 });
  }

  try {
    const resolved = await resolveAnomalyEvent((body as Record<string, string>).id);
    if (!resolved) {
      return NextResponse.json({ error: "The anomaly report was not found or is already resolved." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Could not resolve anomaly report:", error);
    return NextResponse.json({ error: "Could not resolve anomaly report." }, { status: 500 });
  }
}
