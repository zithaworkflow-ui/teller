export const CLOUDFLARE_DEFAULT_CHAT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export const CLOUDFLARE_VISION_MODEL = CLOUDFLARE_DEFAULT_CHAT_MODEL;

export function getCloudflareAIConfig() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !apiToken) {
    throw new Error(
      "Cloudflare Workers AI is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on the server.",
    );
  }

  const accountBaseUrl =
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai`;
  const chatModel =
    process.env.CLOUDFLARE_CHAT_MODEL?.trim() ||
    process.env.CLOUDFLARE_MODEL?.trim() ||
    CLOUDFLARE_DEFAULT_CHAT_MODEL;

  return {
    accountId,
    apiToken,
    chatBaseUrl: `${accountBaseUrl}/v1`,
    runUrl: `${accountBaseUrl}/run`,
    chatModel,
    visionModel: process.env.CLOUDFLARE_VISION_MODEL?.trim() || CLOUDFLARE_VISION_MODEL,
    transcriptionModel:
      process.env.CLOUDFLARE_TRANSCRIPTION_MODEL?.trim() || "@cf/openai/whisper",
    codeModel: process.env.CLOUDFLARE_CODE_MODEL?.trim() || chatModel,
    titleModel: process.env.CLOUDFLARE_TITLE_MODEL?.trim() || chatModel,
    discoveryModel:
      process.env.CLOUDFLARE_DISCOVERY_MODEL?.trim() || chatModel,
  };
}

export function isCloudflareAIConfigured() {
  return Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() &&
    process.env.CLOUDFLARE_API_TOKEN?.trim(),
  );
}

export async function callCloudflareModelCompletion<T = unknown>(
  requestBody: Record<string, unknown>,
  modelOverride?: string,
  signal?: AbortSignal,
): Promise<T> {
  const config = getCloudflareAIConfig();
  const response = await fetch(`${config.chatBaseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiToken}`,
    },
    body: JSON.stringify({
      ...requestBody,
      model: modelOverride?.trim() || config.chatModel,
    }),
    cache: "no-store",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(240_000)])
      : AbortSignal.timeout(240_000),
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 400);
    throw new Error(
      `Cloudflare Workers AI request failed (${response.status})${detail ? `: ${detail}` : "."}`,
    );
  }

  return await response.json() as T;
}
