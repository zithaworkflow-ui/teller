import { getCloudflareAIConfig } from "@/lib/cloudflare-ai";

export const CLOUDFLARE_DECISIONS_MODEL = "openai/decisions";

export type CloudflareDecisionChoice = {
  value: string;
  description: string;
};

type CloudflareDecisionQuestion = {
  name: string;
  type: "choice";
  instructions: string;
  choices: CloudflareDecisionChoice[];
};

type CloudflareDecisionAnswer = {
  name?: string;
  type?: string;
  choice?: string;
};

type CloudflareDecisionResponse = {
  answers?: CloudflareDecisionAnswer[];
  result?: {
    answers?: CloudflareDecisionAnswer[];
  };
  success?: boolean;
  errors?: Array<{ message?: string }>;
};

export async function decideWithCloudflare(
  input: string,
  question: CloudflareDecisionQuestion,
  signal?: AbortSignal,
) {
  const config = getCloudflareAIConfig();
  const response = await fetch(config.runUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: CLOUDFLARE_DECISIONS_MODEL,
      input: { input, questions: [question] },
    }),
    cache: "no-store",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(60_000)])
      : AbortSignal.timeout(60_000),
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Cloudflare Decisions returned an invalid response.");
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error("Cloudflare Decisions returned an invalid response.");
  }
  const result = payload as CloudflareDecisionResponse;

  if (!response.ok || result.success === false) {
    const providerError = result.errors?.find((error) => error?.message?.trim())?.message;
    throw new Error(
      providerError || `Cloudflare Decisions request failed (${response.status}).`,
    );
  }

  const answers = result.result?.answers || result.answers;
  const answer = answers?.find((entry) => entry.name === question.name);
  if (answer?.type !== "choice" || typeof answer.choice !== "string") {
    throw new Error("Cloudflare Decisions returned no valid choice.");
  }
  return answer.choice;
}
