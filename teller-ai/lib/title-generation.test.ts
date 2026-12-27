import assert from "node:assert/strict";
import test from "node:test";
import { cleanTitleText, createFallbackTitle } from "./title-generation";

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
