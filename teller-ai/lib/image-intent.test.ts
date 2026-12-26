import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyImageGenerationIntent } from "./image-intent";

const environmentKeys = [
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_DECISION_MODEL",
  "CLOUDFLARE_CLASSIFIER_MODEL",
] as const;

async function withCloudflareEnvironment<T>(run: () => Promise<T>) {
  const previousEnvironment = environmentKeys.map((key) => [key, process.env[key]] as const);
  const previousFetch = globalThis.fetch;
  process.env.CLOUDFLARE_ACCOUNT_ID = "test-account";
  process.env.CLOUDFLARE_API_TOKEN = "test-token";
  delete process.env.CLOUDFLARE_DECISION_MODEL;
  delete process.env.CLOUDFLARE_CLASSIFIER_MODEL;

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
    await withCloudflareEnvironment(async () => {
      let requestedUrl = "";
      globalThis.fetch = async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({
          result: {
            choices: [{
              message: {
                content: JSON.stringify({
                  answers: {
                    intent: { choice: "IMAGE_ONLY", confidence: 0.9 },
                  },
                }),
              },
            }],
          },
          success: true,
          errors: [],
          messages: [],
        }), { status: 200 });
      };

      const result = await classifyImageGenerationIntent("Generate a landscape image.", false);
      assert.match(requestedUrl, /\/accounts\/test-account\/ai\/run\//);
      assert.deepEqual(result, {
        isImageGenerationIntent: true,
        hasOtherIntent: false,
        decisionUsed: true,
      });
    });
  });

  it("falls back to the existing classifier without claiming Decision planning", async () => {
    await withCloudflareEnvironment(async () => {
      let requestCount = 0;
      globalThis.fetch = async () => {
        requestCount += 1;
        if (requestCount === 1) return new Response("unavailable", { status: 400 });
        return new Response(JSON.stringify({
          result: {
            choices: [{ message: { content: "CHAT_ONLY" } }],
          },
          success: true,
          errors: [],
          messages: [],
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
