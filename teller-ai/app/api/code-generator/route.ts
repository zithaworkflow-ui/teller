import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { startCodeGenerationWorker } from "@/lib/code-generation-worker";
import { classifyCodeIntent } from "@/lib/code-intent";
import {
  enqueueCodeGenerationJob,
  getCurrentUsageDate,
  getUserChatMedia,
  getUserCodeGenerationJob,
} from "@/lib/postgres";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_PROMPT_LENGTH = 4_000;
const MAX_SOURCE_CODE_LENGTH = 100_000;
const MAX_REQUEST_BODY_BYTES = 500_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: string) {
  return /^[\da-f]{8}-([\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}

function startCodeGenerationWorkerOrRespond() {
  try {
    startCodeGenerationWorker();
    return null;
  } catch (error) {
    console.error("Could not start code generation in the web process:", error);
    return NextResponse.json(
      { error: "Code generation is not configured on this server." },
      { status: 503 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const identity = await getAuthenticatedUser(request);
    if (!identity) {
      return NextResponse.json({ error: "Sign in to generate a downloadable project." }, { status: 401 });
    }

    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_REQUEST_BODY_BYTES) {
      return NextResponse.json({ error: "The project request is too large." }, { status: 413 });
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "The project request must be valid JSON." }, { status: 400 });
    }
    if (!isRecord(body) || body.agent !== "teller") {
      return NextResponse.json({ error: "Project generation is only available from the primary agent." }, { status: 400 });
    }
    const historyId = typeof body.historyId === "string" ? body.historyId.trim() : "";
    if (
      !historyId ||
      historyId.length > 80 ||
      !/^[a-zA-Z0-9_-]+$/.test(historyId) ||
      /^incognito-/i.test(historyId)
    ) {
      return NextResponse.json(
        { error: "Project generation requires a regular, non-incognito chat." },
        { status: 400 },
      );
    }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt || prompt.length > MAX_PROMPT_LENGTH) {
      return NextResponse.json(
        { error: `Enter a project request up to ${MAX_PROMPT_LENGTH} characters long.` },
        { status: 400 },
      );
    }
    let sourceCode: string | null;
    let decisionUsed = false;
    if (typeof body.sourceCode === "string") {
      if (!body.sourceCode.trim() || body.sourceCode.length > MAX_SOURCE_CODE_LENGTH) {
        return NextResponse.json(
          { error: `The supplied source code must be between 1 and ${MAX_SOURCE_CODE_LENGTH} characters.` },
          { status: 413 },
        );
      }
      sourceCode = body.sourceCode;
      decisionUsed = (await classifyCodeIntent(prompt)).decisionUsed;
    } else if (body.automatic === true && body.sourceCode === undefined) {
      const codeDecision = await classifyCodeIntent(prompt);
      if (codeDecision.intent !== "PROJECT_ZIP") {
        return NextResponse.json({
          strategy: "SHOW_CODE",
          decisionUsed: codeDecision.decisionUsed,
        });
      }
      sourceCode = null;
      decisionUsed = codeDecision.decisionUsed;
    } else {
      return NextResponse.json(
        { error: "Create a project ZIP from a code response to start project generation." },
        { status: 400 },
      );
    }
    const workerError = startCodeGenerationWorkerOrRespond();
    if (workerError) return workerError;
    const usageDate = getCurrentUsageDate();
    const jobId = await enqueueCodeGenerationJob({
      userId: identity.sub,
      historyId,
      prompt,
      sourceCode,
      usageDate,
      usageReserved: false,
    });
    return NextResponse.json({ jobId, status: "queued", decisionUsed }, {
      status: 202,
      headers: { "Retry-After": "3", "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (request.signal.aborted) {
      return NextResponse.json({ error: "Project generation was cancelled." }, { status: 499 });
    }
    console.error("Could not queue code project generation:", error);
    return NextResponse.json({ error: "Could not queue project generation. Please try again." }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const identity = await getAuthenticatedUser(request);
    if (!identity) {
      return NextResponse.json({ error: "Sign in to download generated projects." }, { status: 401 });
    }
    const jobId = new URL(request.url).searchParams.get("jobId")?.trim() || "";
    if (!isUuid(jobId)) {
      return NextResponse.json({ error: "The project job ID is invalid." }, { status: 400 });
    }
    const workerError = startCodeGenerationWorkerOrRespond();
    if (workerError) return workerError;
    const job = await getUserCodeGenerationJob(identity.sub, jobId);
    if (!job) return NextResponse.json({ error: "Project job not found." }, { status: 404 });
    if (job.status === "queued" || job.status === "running") {
      return NextResponse.json({ status: job.status }, {
        status: 202,
        headers: { "Retry-After": "3", "Cache-Control": "no-store" },
      });
    }
    if (job.status === "failed") {
      return NextResponse.json(
        { error: job.error || "Project generation failed. Please try again." },
        { status: 422 },
      );
    }
    if (!job.mediaId || !job.projectName) {
      console.error(`Completed project job ${job.id} is missing its archive metadata.`);
      return NextResponse.json({ error: "The generated project archive is unavailable." }, { status: 500 });
    }
    const media = await getUserChatMedia(identity.sub, job.mediaId);
    if (!media) {
      console.error(`Completed project job ${job.id} has no saved archive.`);
      return NextResponse.json({ error: "The generated project archive is unavailable." }, { status: 500 });
    }
    return new Response(Uint8Array.from(media.mediaData), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${job.projectName}.zip"`,
        "Cache-Control": "no-store",
        "X-Project-Message": encodeURIComponent(job.message || ""),
        "X-Project-Verification": encodeURIComponent(JSON.stringify(job.verification)),
        "X-Project-File-Id": job.mediaId,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Could not check code project generation status:", error);
    return NextResponse.json({ error: "Could not check project generation status." }, { status: 500 });
  }
}
