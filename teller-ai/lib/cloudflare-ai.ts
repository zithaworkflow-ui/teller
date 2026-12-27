import Cloudflare from "cloudflare";

export const CLOUDFLARE_DEFAULT_CHAT_MODEL =
  "@cf/zai-org/glm-4.7-flash";
export const CLOUDFLARE_DEFAULT_TITLE_MODEL =
  "@cf/zai-org/glm-4.7-flash";
export const CLOUDFLARE_DEFAULT_IMAGE_ANALYSIS_MODEL =
  "@cf/meta/llama-4-scout-17b-16e-instruct";
export const CLOUDFLARE_DEFAULT_TRANSCRIPTION_MODEL =
  "@cf/openai/whisper-large-v3-turbo";
export const CLOUDFLARE_DEFAULT_TTS_MODEL =
  "@cf/deepgram/aura-2-en";

export function getCloudflareAIConfig() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !apiToken) {
    throw new Error(
      "Cloudflare AI is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.",
    );
  }

  return {
    accountId,
    apiToken,
    model: process.env.CLOUDFLARE_CHAT_MODEL?.trim() || CLOUDFLARE_DEFAULT_CHAT_MODEL,
  };
}

export function createCloudflareClient() {
  const { apiToken } = getCloudflareAIConfig();
  return new Cloudflare({ apiToken });
}

export function hasCloudflareChatProvider() {
  return Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() &&
    process.env.CLOUDFLARE_API_TOKEN?.trim(),
  );
}

export async function callCloudflareModel<T = unknown>(
  requestBody: Record<string, unknown>,
  modelOverride?: string,
  signal?: AbortSignal,
): Promise<T> {
  const config = getCloudflareAIConfig();
  const client = createCloudflareClient();
  return await client.ai.run(
    modelOverride?.trim() || config.model,
    {
      account_id: config.accountId,
      ...requestBody,
    } as Parameters<typeof client.ai.run>[1],
    signal ? { signal } : undefined,
  ) as T;
}
