import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getCloudflareImageAnswer } from "./cloudflare-image";

describe("Cloudflare image analysis responses", () => {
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
