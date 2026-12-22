import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildE2BToolchainCommand, getE2BApiKey } from "./e2b-sandbox";

describe("buildE2BToolchainCommand", () => {
  it("installs and verifies Node.js 22 and zip", () => {
    const command = buildE2BToolchainCommand();
    assert.match(command, /setup_22\.x/);
    assert.match(command, /apt-get install -y nodejs/);
    assert.match(command, /apt-get install -y ca-certificates curl zip/);
    assert.match(command, /node --version/);
    assert.match(command, /npm --version/);
    assert.match(command, /zip -v/);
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
