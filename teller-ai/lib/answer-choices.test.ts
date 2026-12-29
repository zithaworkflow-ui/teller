import assert from "node:assert/strict";
import test from "node:test";
import { extractAnswerChoices } from "./answer-choices";

test("extracts suggested replies even when text follows the choices block", () => {
  assert.deepEqual(
    extractAnswerChoices(
      "Which platform do you use?\n<answer_choices>\n- Windows\n- macOS\n</answer_choices>\nLet me know.",
    ),
    {
      reply: "Which platform do you use?\n\nLet me know.",
      choices: ["Windows", "macOS"],
    },
  );
});

test("filters question-like and duplicate choices without exposing the block", () => {
  assert.deepEqual(
    extractAnswerChoices(
      "Pick one.\n<answer_choices>\nWindows\nWindows\nWhat version?\nLinux\n</answer_choices>",
    ),
    {
      reply: "Pick one.",
      choices: ["Windows", "Linux"],
    },
  );
});
