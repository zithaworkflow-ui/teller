import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getCloudflareImageError } from "./cloudflare-image";

describe("getCloudflareImageError", () => {
  it("explains provider authentication failures without asking the user to log in again", () => {
    const error = getCloudflareImageError(401, {
      errors: [{ message: "Authentication error" }],
    });

    assert.match(error, /CLOUDFLARE_ACCOUNT_ID/);
    assert.match(error, /CLOUDFLARE_API_TOKEN/);
    assert.match(error, /Workers AI access/);
  });

  it("recognizes authentication errors in successful HTTP responses", () => {
    const error = getCloudflareImageError(200, {
      success: false,
      errors: [{ message: "Authentication error" }],
    });

    assert.match(error, /Cloudflare rejected image generation authentication/);
  });

  it("preserves other provider errors", () => {
    assert.equal(
      getCloudflareImageError(400, { errors: [{ message: "Invalid image size" }] }),
      "Invalid image size",
    );
  });
});
