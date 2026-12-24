import { getNvidiaDecisionConfig } from "@/lib/nvidia-ai";

export async function callNvidiaDecision<T = unknown>(
  requestBody: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const config = getNvidiaDecisionConfig();
  const response = await fetch(config.apiUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({ ...requestBody, model: config.model }),
    cache: "no-store",
    ...(signal ? { signal } : {}),
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 400);
    throw new Error(
      `NVIDIA decision request failed (${response.status})${detail ? `: ${detail}` : "."}`,
    );
  }

  return await response.json() as T;
}
