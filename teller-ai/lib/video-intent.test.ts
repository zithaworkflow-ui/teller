import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyVideoGenerationIntent } from "./video-intent";

async function withCloudflareEnvironment<T>(run: () => Promise<T>) {
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.CLOUDFLARE_ACCOUNT_ID = "test-account";
  process.env.CLOUDFLARE_API_TOKEN = "test-token";
  try {
    return await run();
  } finally {
    globalThis.fetch = previousFetch;
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
  }
}

describe("video-intent planning", () => {
  it("uses a valid Decision response", async () => {
    await withCloudflareEnvironment(async () => {
      globalThis.fetch = async () => new Response(JSON.stringify({
        result: {
          choices: [{ message: { content: JSON.stringify({
            answers: { intent: { choice: "VIDEO_ONLY", confidence: 0.95 } },
          }) } }],
        },
      }), { status: 200 });

      assert.deepEqual(await classifyVideoGenerationIntent("Create a 6-second video of a rocket launch."), {
        isVideoGenerationIntent: true,
        hasOtherIntent: false,
        decisionUsed: true,
      });
    });
  });
});
