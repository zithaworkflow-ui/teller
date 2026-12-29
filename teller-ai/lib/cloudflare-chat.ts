import { getCloudflareAIConfig } from "@/lib/cloudflare-ai";

export function hasCloudflareChatProvider() {
  return Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() &&
    process.env.CLOUDFLARE_API_TOKEN?.trim(),
  );
}

export function getCloudflareDiscoveryModel() {
  return getCloudflareAIConfig().discoveryModel;
}
