import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canAutoPackageProject, isStaticHtmlProject } from "./code-generation-runner";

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

describe("canAutoPackageProject", () => {
  it("allows static projects without application checks", () => {
    assert.equal(canAutoPackageProject(new Set(["index.html", "styles.css"]), false, false), true);
  });

  it("requires both checks for application projects", () => {
    const files = new Set(["package.json", "src/main.ts"]);
    assert.equal(canAutoPackageProject(files, true, false), false);
    assert.equal(canAutoPackageProject(files, false, true), false);
    assert.equal(canAutoPackageProject(files, true, true), true);
  });

  it("does not package when no project files were recorded", () => {
    assert.equal(canAutoPackageProject(new Set(), true, true), false);
  });
});
