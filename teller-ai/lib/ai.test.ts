import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatTellerAIReply } from "./ai";

describe("formatTellerAIReply", () => {
  it("does not add a continuation prompt when a response reaches a length limit", () => {
    const reply = formatTellerAIReply({
      content: "A partial answer",
      finish_reason: "length",
    });

    assert.equal(reply, "A partial answer");
    assert.doesNotMatch(reply, /Reply \*\*OK\*\*/i);
  });
});
