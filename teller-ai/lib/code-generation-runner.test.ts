import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isStaticHtmlProject } from "./code-generation-runner";

describe("isStaticHtmlProject", () => {
  it("accepts static pages with documentation and deployment assets", () => {
    assert.equal(isStaticHtmlProject(new Set([
      "index.html",
      "pages/about.html",
      "assets/site.css",
      "assets/site.js",
      "README.md",
      "robots.txt",
      "site.webmanifest",
      "_headers",
      "CNAME",
    ])), true);
  });

  it("requires application projects with package manifests to pass npm checks", () => {
    assert.equal(isStaticHtmlProject(new Set([
      "index.html",
      "package.json",
      "src/main.ts",
    ])), false);
  });

  it("does not mistake projects without a root page for static sites", () => {
    assert.equal(isStaticHtmlProject(new Set(["pages/about.html", "assets/site.css"])), false);
  });
});
