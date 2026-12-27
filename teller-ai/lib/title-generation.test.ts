import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanTitleText,
  createFallbackTitle,
  isValidConversationTitle,
  normalizeConversationTitle,
} from "./title-generation";

test("creates a concise fallback title", () => {
  assert.equal(
    createFallbackTitle(["Please write a marketing plan for my coffee shop"]),
    "Write a Marketing Plan for My",
  );
});

test("removes URLs and code from fallback titles", () => {
  assert.equal(
    createFallbackTitle(["Review https://example.com and ```const x = 1```"]),
    "Review and",
  );
});

test("cleans model title formatting", () => {
  assert.equal(
    cleanTitleText('  "How to Fix a React App"  '),
    "How to Fix a React App",
  );
});

test("normalizes model titles and removes labels", () => {
  assert.equal(
    normalizeConversationTitle("Chat title: How to Fix a React App"),
    "How to Fix a React App",
  );
});

test("rejects meta and generic model titles", () => {
  assert.equal(isValidConversationTitle("Here is a title for your conversation"), false);
  assert.equal(isValidConversationTitle("Title generation prompt"), false);
  assert.equal(isValidConversationTitle("Build a Parametric Bracket"), true);
  assert.equal(normalizeConversationTitle("Sorry, I cannot generate that"), "");
});
