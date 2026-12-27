import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import {
  generateVideoWithCloudflare,
  isCloudflareVideoGenerationConfigured,
} from "@/lib/cloudflare-video";
import {
  getCurrentUsageDate,
  getUserAccountData,
  releaseUserDailyVideoGeneration,
  reserveUserDailyVideoGeneration,
  saveUserChatMedia,
} from "@/lib/postgres";
import { plans } from "@/lib/plans";
import { getVoicePromptManagerPlanKey } from "@/lib/voice-prompt-access";
import { LOCAL_TEST_USER_ID } from "@/lib/local-test-auth";

export const runtime = "nodejs";

const resolutions = new Set([
  "1280x720",
  "720x1280",
  "1920x1080",
  "1080x1920",
  "2560x1440",
  "1440x2560",
  "3840x2160",
  "2160x3840",
]);

function getNextDailyReset() {
  const nextReset = new Date();
  nextReset.setUTCHours(24, 0, 0, 0);
  return nextReset.toISOString();
}

export async function POST(request: Request) {
  let videoReservation: { userId: string; usageDate: string } | null = null;
  try {
    const identity = await getAuthenticatedUser(request);
    const userId = identity?.sub ?? null;
    if (!userId) {
      return NextResponse.json({ error: "Sign in to generate videos." }, { status: 401 });
    }
    const body = await request.json();
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const duration = body.duration === undefined ? 6 : Number(body.duration);
    const resolution = body.resolution === undefined ? "1920x1080" : String(body.resolution);
    const fps = body.fps === undefined ? 24 : Number(body.fps);
    const generateAudio = body.generateAudio !== false;

    if (!prompt || prompt.length > 10000) {
      return NextResponse.json({ error: "Enter a prompt up to 10,000 characters long." }, { status: 400 });
    }
    if (!Number.isInteger(duration) || duration < 1 || duration > 20) {
      return NextResponse.json({ error: "Choose a duration from 1 to 20 seconds." }, { status: 400 });
    }
    if (!resolutions.has(resolution)) {
      return NextResponse.json({ error: "Choose a supported video resolution." }, { status: 400 });
    }
    if (!([24, 25, 30, 50, 60].includes(fps))) {
      return NextResponse.json({ error: "Choose a supported video frame rate." }, { status: 400 });
    }
    if (body.imageUri !== undefined && (typeof body.imageUri !== "string" || !/^https:\/\//i.test(body.imageUri))) {
      return NextResponse.json({ error: "The first frame must be a public HTTPS URL." }, { status: 400 });
    }
    if (body.lastFrameUri !== undefined && (typeof body.lastFrameUri !== "string" || !/^https:\/\//i.test(body.lastFrameUri))) {
      return NextResponse.json({ error: "The last frame must be a public HTTPS URL." }, { status: 400 });
    }
    if (!isCloudflareVideoGenerationConfigured()) {
      return NextResponse.json({ error: "Video generation is not configured on the server." }, { status: 503 });
    }

    const usageDate = getCurrentUsageDate();
    let videoGenerationCount: number | null = null;
    let videoGenerationLimit: number | null = null;
    const storedPlanKey = userId === LOCAL_TEST_USER_ID
      ? "free"
      : (await getUserAccountData(userId)).planKey;
    const planKey = getVoicePromptManagerPlanKey(
      storedPlanKey,
      identity?.email,
      identity?.email_verified,
    );
    const plan = plans[planKey];
    videoGenerationLimit = plan.videoGenerationLimit;
    videoGenerationCount = userId === LOCAL_TEST_USER_ID
      ? 1
      : await reserveUserDailyVideoGeneration(
          userId,
          plan.videoGenerationLimit,
          usageDate,
        );
    if (videoGenerationCount === null) {
      return NextResponse.json(
        {
          error: `You’ve reached your ${plan.name} plan limit of ${plan.videoGenerationLimit} videos per day. Please try again tomorrow.`,
          code: "DAILY_VIDEO_LIMIT_REACHED",
          plan: plan.name,
          videoGenerationLimit: plan.videoGenerationLimit,
          videoGenerationCount: plan.videoGenerationLimit,
          resetsAt: getNextDailyReset(),
        },
        { status: 429 },
      );
    }
    if (userId !== LOCAL_TEST_USER_ID) {
      videoReservation = { userId, usageDate };
    }

    request.signal.throwIfAborted();
    const video = await generateVideoWithCloudflare(
      prompt,
      {
        duration,
        resolution,
        fps,
        generateAudio,
        imageUri: typeof body.imageUri === "string" ? body.imageUri : undefined,
        lastFrameUri: typeof body.lastFrameUri === "string" ? body.lastFrameUri : undefined,
      },
      request.signal,
    );
    request.signal.throwIfAborted();

    const download = await fetch(video.videoUrl, {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(120_000)]),
    });
    if (!download.ok) throw new Error("Cloudflare returned a video URL that could not be downloaded.");
    const bytes = Buffer.from(await download.arrayBuffer());
    if (!bytes.length) throw new Error("Cloudflare returned an empty video.");

    const mediaId = userId === LOCAL_TEST_USER_ID
      ? null
      : await saveUserChatMedia(
          userId,
          typeof body.historyId === "string" ? body.historyId.slice(0, 100) : "generated",
          "generated-video",
          "video/mp4",
          bytes,
        );
    videoReservation = null;

    return NextResponse.json({
      videoUrl: `data:video/mp4;base64,${bytes.toString("base64")}`,
      ...(mediaId ? { videoStoragePath: `postgres:${mediaId}` } : {}),
      prompt: video.prompt,
      videoDescription: video.prompt.slice(0, 600),
      ...(videoGenerationCount !== null ? { videoGenerationCount } : {}),
      ...(videoGenerationLimit !== null ? { videoGenerationLimit } : {}),
    });
  } catch (error) {
    if (!request.signal.aborted) console.error("Video generation API error:", error);
    if (videoReservation) {
      try {
        await releaseUserDailyVideoGeneration(videoReservation.userId, videoReservation.usageDate);
      } catch (releaseError) {
        console.error("Could not release failed video generation reservation:", releaseError);
      }
    }
    if (request.signal.aborted) return new Response(null, { status: 499 });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Video generation failed." },
      { status: 502 },
    );
  }
}
