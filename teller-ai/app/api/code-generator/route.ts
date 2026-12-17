import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { classifyCodeIntent } from "@/lib/code-intent";
import {
  enqueueCodeGenerationJob,
  getCurrentUsageDate,
  getUserAccountData,
  getUserChatMedia,
  getUserCodeGenerationJob,
  releaseUserDailyCodeBuild,
  reserveUserDailyCodeBuild,
} from "@/lib/postgres";
import { getVoicePromptManagerPlanKey } from "@/lib/voice-prompt-access";
import { plans } from "@/lib/plans";
import { LOCAL_TEST_USER_ID } from "@/lib/local-test-auth";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_PROMPT_LENGTH = 4_000;
const MAX_SOURCE_CODE_LENGTH = 100_000;
const MAX_REQUEST_BODY_BYTES = 500_000;

function getNextDailyReset() {
  const nextReset = new Date();
  nextReset.setUTCHours(24, 0, 0, 0);
  return nextReset.toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: string) {
  return /^[\da-f]{8}-([\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}

export async function POST(request: Request) {
  let codeBuildReservation: { userId: string; usageDate: string } | null = null;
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
    if ("sourceCode" in body && typeof body.sourceCode !== "string") {
      return NextResponse.json({ error: "The supplied source code must be text." }, { status: 400 });
    }
    const sourceCode = typeof body.sourceCode === "string" ? body.sourceCode : null;
    if (sourceCode !== null && (!sourceCode.trim() || sourceCode.length > MAX_SOURCE_CODE_LENGTH)) {
      return NextResponse.json(
        { error: `The supplied source code must be between 1 and ${MAX_SOURCE_CODE_LENGTH} characters.` },
        { status: 413 },
      );
    }
    if (!process.env.NVIDIA_API_KEY) {
      return NextResponse.json({ error: "NVIDIA code generation is not configured on the server." }, { status: 503 });
    }
    const codeIntent = await classifyCodeIntent(prompt);
    if (codeIntent !== "PROJECT_ZIP") {
      return NextResponse.json(
        { error: "Choose Build a project and describe the complete project you want packaged." },
        { status: 400 },
      );
    }

    const usageDate = getCurrentUsageDate();
    const storedPlanKey = identity.sub === LOCAL_TEST_USER_ID
      ? "free"
      : (await getUserAccountData(identity.sub)).planKey;
    const planKey = getVoicePromptManagerPlanKey(
      storedPlanKey,
      identity.email,
      identity.email_verified,
    );
    const plan = plans[planKey];
    let usageReserved = false;
    if (identity.sub !== LOCAL_TEST_USER_ID) {
      const codeBuildCount = await reserveUserDailyCodeBuild(identity.sub, plan.imageGenerationLimit, usageDate);
      if (codeBuildCount === null) {
        const upgradeText = planKey === "free"
          ? " Upgrade to Pro for 25 project builds per day."
          : planKey === "pro-monthly" || planKey === "pro-yearly"
            ? " Business includes 30 project builds per day."
            : "";
        return NextResponse.json(
          {
            error: `You’ve reached your ${plan.name} plan limit of ${plan.imageGenerationLimit} project builds for today. Please try again tomorrow.${upgradeText}`,
            code: "DAILY_CODE_BUILD_LIMIT_REACHED",
            plan: plan.name,
            codeBuildLimit: plan.imageGenerationLimit,
            codeBuildCount: plan.imageGenerationLimit,
            resetsAt: getNextDailyReset(),
          },
          { status: 429 },
        );
      }
      usageReserved = true;
      codeBuildReservation = { userId: identity.sub, usageDate };
    }

    const jobId = await enqueueCodeGenerationJob({
      userId: identity.sub,
      historyId,
      prompt,
      sourceCode,
      usageDate,
      usageReserved,
    });
    codeBuildReservation = null;
    return NextResponse.json({ jobId, status: "queued" }, {
      status: 202,
      headers: { "Retry-After": "3", "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (request.signal.aborted) {
      if (codeBuildReservation) {
        try {
          await releaseUserDailyCodeBuild(codeBuildReservation.userId, codeBuildReservation.usageDate);
        } catch (releaseError) {
          console.error("Could not release cancelled code-build reservation:", releaseError);
        }
      }
      return NextResponse.json({ error: "Project generation was cancelled." }, { status: 499 });
    }
    console.error("Could not queue code project generation:", error);
    if (codeBuildReservation) {
      try {
        await releaseUserDailyCodeBuild(codeBuildReservation.userId, codeBuildReservation.usageDate);
      } catch (releaseError) {
        console.error("Could not release failed code-build reservation:", releaseError);
      }
    }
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
        "X-Project-File-Id": job.mediaId,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Could not check code project generation status:", error);
    return NextResponse.json({ error: "Could not check project generation status." }, { status: 500 });
  }
}
