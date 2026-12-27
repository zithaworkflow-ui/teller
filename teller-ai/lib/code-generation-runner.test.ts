import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildE2BArchiveCommand,
  canAutoPackageProject,
  getProjectVerification,
  isStaticHtmlProject,
  isParametricCadProject,
} from "./code-generation-runner";
import { selectCodingSkills } from "./coding-skills";

function getArchiveScript(command: string) {
  const encodedScript = command.match(/base64\.b64decode\('([A-Za-z0-9+/=]+)'\)/)?.[1];
  assert.ok(encodedScript);
  return Buffer.from(encodedScript, "base64").toString("utf8");
}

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

  describe("parametric CAD project integration", () => {
    it("detects CAD prompts and adds parametric modeling guidance", () => {
      const skills = selectCodingSkills(
        "Create a parametric mounting bracket and export STEP and STL files",
        null,
      );
      assert.ok(skills.some((skill) => skill.id === "parametric-cad"));
    });

    it("recognizes generated CAD source and exports", () => {
      assert.equal(isParametricCadProject(new Set(["src/bracket.py"])), true);
      assert.equal(isParametricCadProject(new Set(["exports/bracket.step", "README.md"])), true);
      assert.equal(isParametricCadProject(new Set(["src/app.ts", "package.json"])), false);
    });

    it("allows CAD projects to be packaged without npm verification", () => {
      assert.equal(canAutoPackageProject(new Set(["src/bracket.py"]), false, true), true);
      assert.equal(canAutoPackageProject(new Set(["src/bracket.py"]), false, false), false);
    });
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

describe("getProjectVerification", () => {
  it("reports the checks completed for application projects", () => {
    assert.deepEqual(
      getProjectVerification(
        new Set(["package.json", "src/main.ts"]),
        new Map([
          ["npm test", true],
          ["npm run build", false],
          ["npm run typecheck", true],
          ["npm run lint", true],
        ]),
      ),
      {
        kind: "application",
        checks: ["npm test", "npm run typecheck", "npm run lint"],
      },
    );
  });

  it("marks static projects as not requiring npm checks", () => {
    assert.deepEqual(
      getProjectVerification(new Set(["index.html"]), new Map()),
      { kind: "static", checks: [] },
    );
  });

  it("rejects application projects with incomplete verification", () => {
    assert.throws(
      () => getProjectVerification(
        new Set(["package.json"]),
        new Map([["npm test", true]]),
      ),
      /verification is incomplete/i,
    );
  });
});

describe("buildE2BArchiveCommand", () => {
  it("uses Python ZIP support and excludes generated dependencies and secrets", () => {
    const script = getArchiveScript(buildE2BArchiveCommand(false));
    assert.match(script, /zipfile\.ZipFile/);
    assert.match(script, /node_modules/);
    assert.match(script, /startswith\('\.env\.'\)/);
    assert.match(script, /name == '\.npmrc'/);
    assert.match(script, /name\.endswith\('\.pem'\)/);
  });

  it("keeps build outputs for static projects", () => {
    const script = getArchiveScript(buildE2BArchiveCommand(true));
    assert.match(script, /excluded_dirs = set\(\["node_modules",\s*"\.git",\s*"\.next"\]\)/);
  });
});
