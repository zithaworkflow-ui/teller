import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyImageGenerationIntent } from "./image-intent";

const environmentKeys = [
  "NVIDIA_API_KEY",
  "NVIDIA_API_BASE_URL",
  "NVIDIA_DECISION_API_URL",
  "NVIDIA_DECISION_MODEL",
  "NVIDIA_CLASSIFIER_MODEL",
] as const;

async function withNvidiaEnvironment<T>(run: () => Promise<T>) {
  const previousEnvironment = environmentKeys.map((key) => [key, process.env[key]] as const);
  const previousFetch = globalThis.fetch;
  process.env.NVIDIA_API_KEY = "test-key";
  process.env.NVIDIA_API_BASE_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
  delete process.env.NVIDIA_DECISION_API_URL;
  delete process.env.NVIDIA_DECISION_MODEL;
  delete process.env.NVIDIA_CLASSIFIER_MODEL;

  try {
    return await run();
  } finally {
    globalThis.fetch = previousFetch;
    previousEnvironment.forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
}

describe("image-intent decision planning", () => {
  it("uses a valid Decision response and reports that planning was used", async () => {
    await withNvidiaEnvironment(async () => {
      let requestedUrl = "";
      globalThis.fetch = async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({
          answers: {
            intent: {
              type: "choice",
              choice: "IMAGE_ONLY",
              confidence: 0.9,
            },
          },
        }), { status: 200 });
      };

      const result = await classifyImageGenerationIntent("Generate a landscape image.", false);
      assert.equal(new URL(requestedUrl).pathname, "/v1/systemone");
      assert.deepEqual(result, {
        isImageGenerationIntent: true,
        hasOtherIntent: false,
        decisionUsed: true,
      });
    });
  });

  it("falls back to the existing classifier without claiming Decision planning", async () => {
    await withNvidiaEnvironment(async () => {
      let requestCount = 0;
      globalThis.fetch = async () => {
        requestCount += 1;
        if (requestCount === 1) return new Response("unavailable", { status: 503 });
        return new Response(JSON.stringify({
          choices: [{ message: { content: "CHAT_ONLY" } }],
        }), { status: 200 });
      };

      const result = await classifyImageGenerationIntent("What is in this image?", true);
      assert.equal(requestCount, 2);
      assert.deepEqual(result, {
        isImageGenerationIntent: false,
        hasOtherIntent: false,
        decisionUsed: false,
      });
    });
  });
});
