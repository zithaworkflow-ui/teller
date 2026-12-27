import { NextResponse } from "next/server";
import { classifyVideoGenerationIntent } from "@/lib/video-intent";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt || prompt.length > 4000) {
      return NextResponse.json({ error: "Enter a prompt up to 4,000 characters long." }, { status: 400 });
    }
    const intent = await classifyVideoGenerationIntent(
      prompt,
      body.hasReferenceImage === true,
    );
    return NextResponse.json(intent);
  } catch (error) {
    console.error("Video-intent classification error:", error);
    return NextResponse.json(
      { error: "Could not classify this request.", code: "VIDEO_INTENT_CLASSIFICATION_FAILED" },
      { status: 502 },
    );
  }
}
