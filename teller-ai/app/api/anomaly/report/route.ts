import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { saveAnomalyEvent } from "@/lib/postgres";

export const runtime = "nodejs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function POST(request: Request) {
  const identity = await getAuthenticatedUser(request);
  if (!identity) {
    return NextResponse.json({ error: "Sign in to submit an anomaly report." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (
    !isRecord(body) ||
    typeof body.title !== "string" ||
    typeof body.description !== "string"
  ) {
    return NextResponse.json({ error: "A title and description are required." }, { status: 400 });
  }

  const title = body.title.trim();
  const description = body.description.trim();
  if (!title || title.length > 120 || !description || description.length > 2000) {
    return NextResponse.json(
      { error: "Enter a title (up to 120 characters) and description (up to 2,000 characters)." },
      { status: 400 },
    );
  }

  const id = createHash("sha256")
    .update(`${identity.sub}:user-report:${randomUUID()}`)
    .digest("hex");
  try {
    await saveAnomalyEvent({
      id,
      userId: identity.sub,
      reporterEmail: identity.email_verified ? identity.email?.trim().toLowerCase() || null : null,
      historyId: `user-report:${id.slice(0, 24)}`,
      title,
      findings: [{ code: "user_report", detail: description }],
    });
  } catch (error) {
    console.error("Could not save user-submitted anomaly report:", error);
    return NextResponse.json({ error: "Could not save the anomaly report." }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { status: 201 });
}
