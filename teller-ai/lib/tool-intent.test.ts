import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveToolIntentDecision } from "./tool-intent";

describe("tool-intent decision routing", () => {
  it("uses the heuristic when the decision score or confidence is low", () => {
    assert.equal(
      resolveToolIntentDecision(
        { choice: "PARALLEL_ONLY", confidence: 0.9, routingScore: 1.9 },
        "CHAT_ONLY",
      ),
      "CHAT_ONLY",
    );
    assert.equal(
      resolveToolIntentDecision(
        { choice: "PARALLEL_ONLY", confidence: 0.49, routingScore: 3 },
        "CHAT_ONLY",
      ),
      "CHAT_ONLY",
    );
  });

  it("routes a confident decision and retains heuristic tool detections", () => {
    assert.equal(
      resolveToolIntentDecision(
        { choice: "PARALLEL_ONLY", confidence: 0.8, routingScore: 2 },
        "CHAT_ONLY",
      ),
      "PARALLEL_ONLY",
    );
    assert.equal(
      resolveToolIntentDecision(
        { choice: "CHAT_ONLY", confidence: 0.8, routingScore: 3 },
        "COMPOSIO_ONLY",
      ),
      "COMPOSIO_ONLY",
    );
  });
});
