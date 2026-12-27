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

test("extracts the requested action instead of conversational filler", () => {
  assert.equal(
    createFallbackTitle(["Could you please create a React component for a todo app"]),
    "Create a React Component for a",
  );
  assert.equal(
    createFallbackTitle(["What is the difference between Redis and Postgres"]),
    "Difference Between Redis and Postgres",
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

test("preserves valid title-model output instead of reinterpreting it as a prompt", () => {
  assert.equal(
    normalizeConversationTitle("Redis vs PostgreSQL Performance"),
    "Redis vs PostgreSQL Performance",
  );
  assert.equal(
    normalizeConversationTitle("How to Create a React App"),
    "How to Create a React App",
  );
});

test("rejects meta and generic model titles", () => {
  assert.equal(isValidConversationTitle("Here is a title for your conversation"), false);
  assert.equal(isValidConversationTitle("Title generation prompt"), false);
  assert.equal(isValidConversationTitle("Build a Parametric Bracket"), true);
  assert.equal(normalizeConversationTitle("Sorry, I cannot generate that"), "");
});
