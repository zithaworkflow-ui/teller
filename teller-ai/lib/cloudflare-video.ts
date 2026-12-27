import { getCloudflareAIConfig } from "@/lib/cloudflare-ai";

export const CLOUDFLARE_VIDEO_GENERATION_MODEL = "lightricks/ltx-2-3-fast";

export function isCloudflareVideoGenerationConfigured() {
  try {
    getCloudflareAIConfig();
    return true;
  } catch {
    return false;
  }
}

function getProviderError(value: unknown) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const response = value as Record<string, unknown>;
  if (Array.isArray(response.errors)) {
    for (const error of response.errors) {
      if (typeof error === "object" && error !== null && !Array.isArray(error)) {
        const message = (error as Record<string, unknown>).message;
        if (typeof message === "string" && message.trim()) return message;
      }
    }
  }
  if (typeof response.error === "string" && response.error.trim()) return response.error;
  return null;
}

function findVideoUrl(value: unknown): string | null {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      return url.protocol === "https:" ? url.toString() : null;
    } catch {
      return null;
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.video === "string") return findVideoUrl(record.video);
  if (typeof record.result === "object" && record.result !== null) {
    return findVideoUrl(record.result);
  }
  return null;
}

export async function generateVideoWithCloudflare(
  prompt: string,
  options: {
    duration?: number;
    resolution?: string;
    fps?: number;
    generateAudio?: boolean;
    imageUri?: string;
    lastFrameUri?: string;
  } = {},
  signal?: AbortSignal,
) {
  const { accountId, apiToken } = getCloudflareAIConfig();
  const input: Record<string, unknown> = {
    prompt: prompt.trim(),
    duration: options.duration ?? 6,
    resolution: options.resolution ?? "1920x1080",
    fps: options.fps ?? 24,
    generate_audio: options.generateAudio ?? true,
  };
  if (options.imageUri) input.image_uri = options.imageUri;
  if (options.lastFrameUri) input.last_frame_uri = options.lastFrameUri;

  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${CLOUDFLARE_VIDEO_GENERATION_MODEL}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: CLOUDFLARE_VIDEO_GENERATION_MODEL, input }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(600_000)])
        : AbortSignal.timeout(600_000),
    },
  );

  const responseBody = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(getProviderError(responseBody) || `Cloudflare video request failed (${response.status}).`);
  }

  const videoUrl = findVideoUrl(responseBody);
  if (!videoUrl) {
    throw new Error(getProviderError(responseBody) || "Cloudflare returned no video.");
  }

  return { videoUrl, prompt: prompt.trim() };
}
