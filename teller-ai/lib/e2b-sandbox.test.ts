import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildE2BToolchainCommand, getE2BApiKey } from "./e2b-sandbox";

describe("buildE2BToolchainCommand", () => {
  it("verifies the runtimes already provided by the E2B base image", () => {
    const command = buildE2BToolchainCommand();
    assert.match(command, /node --version/);
    assert.match(command, /npm --version/);
    assert.match(command, /python3 --version/);
    assert.doesNotMatch(command, /apt-get|curl/);
  });
});

describe("getE2BApiKey", () => {
  it("requires a non-empty server API key", () => {
    const previousKey = process.env.E2B_API_KEY;
    delete process.env.E2B_API_KEY;
    try {
      assert.throws(
        () => getE2BApiKey(),
        /E2B is not configured\. Set E2B_API_KEY on the server\./,
      );
      process.env.E2B_API_KEY = "   ";
      assert.throws(() => getE2BApiKey(), /E2B is not configured/);
    } finally {
      if (previousKey === undefined) {
        delete process.env.E2B_API_KEY;
      } else {
        process.env.E2B_API_KEY = previousKey;
      }
    }
  });

  it("trims the configured API key", () => {
    const previousKey = process.env.E2B_API_KEY;
    process.env.E2B_API_KEY = " e2b_test_key ";
    try {
      assert.equal(getE2BApiKey(), "e2b_test_key");
    } finally {
      if (previousKey === undefined) {
        delete process.env.E2B_API_KEY;
      } else {
        process.env.E2B_API_KEY = previousKey;
      }
    }
  });
});
