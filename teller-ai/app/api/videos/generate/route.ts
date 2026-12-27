import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import {
  generateVideoWithCloudflare,
  isCloudflareVideoGenerationConfigured,
} from "@/lib/cloudflare-video";
import { saveUserChatMedia } from "@/lib/postgres";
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

export async function POST(request: Request) {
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

    return NextResponse.json({
      videoUrl: `data:video/mp4;base64,${bytes.toString("base64")}`,
      ...(mediaId ? { videoStoragePath: `postgres:${mediaId}` } : {}),
      prompt: video.prompt,
      videoDescription: video.prompt.slice(0, 600),
    });
  } catch (error) {
    if (!request.signal.aborted) console.error("Video generation API error:", error);
    if (request.signal.aborted) return new Response(null, { status: 499 });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Video generation failed." },
      { status: 502 },
    );
  }
}
