import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveCodeGenerationIntent } from "./code-intent";

describe("code-generation decision", () => {
  it("automatically builds a confident complete-project request", () => {
    assert.equal(
      resolveCodeGenerationIntent(
        { strategy: "AUTO_BUILD", confidence: 0.8, buildReadiness: 2 },
      ),
      "PROJECT_ZIP",
    );
  });

  it("shows code first when the confident decision prefers user review", () => {
    assert.equal(
      resolveCodeGenerationIntent(
        { strategy: "SHOW_CODE", confidence: 0.9, buildReadiness: 1 },
      ),
      "CODE_HELP",
    );
  });

  it("defaults to showing code when the score or confidence is insufficient", () => {
    assert.equal(
      resolveCodeGenerationIntent(
        { strategy: "SHOW_CODE", confidence: 0.49, buildReadiness: 3 },
      ),
      "CODE_HELP",
    );
    assert.equal(
      resolveCodeGenerationIntent(
        { strategy: "AUTO_BUILD", confidence: 0.9, buildReadiness: 1.9 },
      ),
      "CODE_HELP",
    );
    assert.equal(resolveCodeGenerationIntent(null), "CODE_HELP");
  });
});
