import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseCodeGenerationDecision,
  resolveCodeGenerationIntent,
} from "./code-intent";

describe("code-generation decision", () => {
  it("parses the shared decision model's probability and readiness score", () => {
    assert.deepEqual(
      parseCodeGenerationDecision({
        answers: {
          strategy: { choice: "AUTO_BUILD", confidence: 0.8 },
          build_readiness: { score: 2 },
        },
      }),
      { strategy: "AUTO_BUILD", probability: 0.8, buildReadiness: 2 },
    );
  });

  it("rejects malformed or out-of-range decision probabilities and scores", () => {
    assert.equal(parseCodeGenerationDecision(null), null);
    assert.equal(parseCodeGenerationDecision({
      answers: {
        strategy: { choice: "AUTO_BUILD", confidence: 1.1 },
        build_readiness: { score: 2 },
      },
    }), null);
    assert.equal(parseCodeGenerationDecision({
      answers: {
        strategy: { choice: "AUTO_BUILD", confidence: 0.8 },
        build_readiness: { score: 4 },
      },
    }), null);
  });

  it("automatically builds a confident complete-project request", () => {
    assert.equal(
      resolveCodeGenerationIntent(
        { strategy: "AUTO_BUILD", probability: 0.8, buildReadiness: 2 },
      ),
      "PROJECT_ZIP",
    );
  });

  it("accepts the probability threshold only for project-ready requests", () => {
    assert.equal(
      resolveCodeGenerationIntent(
        { strategy: "AUTO_BUILD", probability: 0.5, buildReadiness: 2 },
      ),
      "PROJECT_ZIP",
    );
    assert.equal(
      resolveCodeGenerationIntent(
        { strategy: "AUTO_BUILD", probability: 0.49, buildReadiness: 3 },
      ),
      "CODE_HELP",
    );
    assert.equal(
      resolveCodeGenerationIntent(
        { strategy: "AUTO_BUILD", probability: 0.9, buildReadiness: 1 },
      ),
      "CODE_HELP",
    );
  });

  it("shows code first when the confident decision prefers user review", () => {
    assert.equal(
      resolveCodeGenerationIntent(
        { strategy: "SHOW_CODE", probability: 0.9, buildReadiness: 1 },
      ),
      "CODE_HELP",
    );
  });

  it("defaults to showing code when no decision is available", () => {
    assert.equal(resolveCodeGenerationIntent(null), "CODE_HELP");
  });
});
