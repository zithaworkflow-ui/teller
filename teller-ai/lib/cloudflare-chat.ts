import { callCloudflareModel, getCloudflareAIConfig } from "@/lib/cloudflare-ai";

export function hasCloudflareChatProvider() {
  return Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() &&
    process.env.CLOUDFLARE_API_TOKEN?.trim(),
  );
}

export async function callCloudflareChatCompletion<T = unknown>(
  requestBody: Record<string, unknown>,
  modelOverride?: string,
  signal?: AbortSignal,
): Promise<T> {
  return callCloudflareModel<T>(
    requestBody,
    modelOverride?.trim() ||
      process.env.CLOUDFLARE_CHAT_MODEL?.trim() ||
      getCloudflareAIConfig().model,
    signal,
  );
}

export async function callCloudflareModelCompletion<T = unknown>(
  requestBody: Record<string, unknown>,
  modelOverride?: string,
): Promise<T> {
  return callCloudflareModel<T>(requestBody, modelOverride);
}
