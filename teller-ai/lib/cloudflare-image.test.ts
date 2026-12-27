import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analyzeImageWithCloudflare,
  getCloudflareImageAnswer,
} from "./cloudflare-image";

const environmentKeys = [
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_IMAGE_ANALYSIS_MODEL",
] as const;

describe("Cloudflare image analysis responses", () => {
  it("uses a vision model that does not require the Llama 3.2 agreement prompt", async () => {
    const previousEnvironment = environmentKeys.map((key) => [key, process.env[key]] as const);
    const previousFetch = globalThis.fetch;
    process.env.CLOUDFLARE_ACCOUNT_ID = "test-account";
    process.env.CLOUDFLARE_API_TOKEN = "test-token";
    delete process.env.CLOUDFLARE_IMAGE_ANALYSIS_MODEL;

    try {
      let requestedUrl = "";
      globalThis.fetch = async (input) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({
          result: { response: "A landscape with a river." },
          success: true,
          errors: [],
          messages: [],
        }), { status: 200 });
      };

      const answer = await analyzeImageWithCloudflare(
        "Describe this image.",
        "data:image/jpeg;base64,/9j/2Q==",
      );

      assert.match(requestedUrl, /@cf\/meta\/llama-4-scout-17b-16e-instruct/);
      assert.equal(answer, "A landscape with a river.");
    } finally {
      globalThis.fetch = previousFetch;
      previousEnvironment.forEach(([key, value]) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });

  it("reads OpenAI-compatible choice content", () => {
    assert.equal(
      getCloudflareImageAnswer({
        choices: [{ message: { content: " A cat on a chair. " } }],
      }),
      "A cat on a chair.",
    );
  });

  it("reads direct vision-model descriptions", () => {
    assert.equal(
      getCloudflareImageAnswer({
        result: { description: " A lighthouse at sunset. " },
      }),
      "A lighthouse at sunset.",
    );
  });

  it("rejects empty responses", () => {
    assert.equal(getCloudflareImageAnswer({ result: { description: " " } }), null);
  });
});
