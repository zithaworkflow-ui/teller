import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldAutomaticallyThink } from "./think-intent";

describe("automatic think mode", () => {
  it("enables think mode for complex multi-step prompts", () => {
    assert.equal(
      shouldAutomaticallyThink(
        "Compare the options, design the architecture, implement the solution, and test the edge cases.",
      ),
      true,
    );
    assert.equal(
      shouldAutomaticallyThink("Analyze the trade-offs and plan the end-to-end migration."),
      true,
    );
  });

  it("leaves routine or merely long prompts in regular mode", () => {
    assert.equal(shouldAutomaticallyThink("Explain this function."), false);
    assert.equal(shouldAutomaticallyThink("A".repeat(700)), false);
  });
});
