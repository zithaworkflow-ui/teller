import { Sandbox } from "@e2b/code-interpreter";

export const CODE_PROJECT_ZIP_CONTENT_TYPE = "application/zip";

const MAX_PROJECT_NAME_LENGTH = 80;
const MAX_PROJECT_FILES = 30;
const MAX_PROJECT_FILE_BYTES = 256 * 1024;
const MAX_PROJECT_BYTES = 1024 * 1024;
const MAX_ARCHIVE_BYTES = 5 * 1024 * 1024;

export type CodeProjectFile = {
  path: string;
  content: string;
};

export class E2BCodeSandboxError extends Error {
  constructor(
    message: string,
    readonly userFacingMessage = "The code project could not be packaged. Please try again.",
  ) {
    super(message);
    this.name = "E2BCodeSandboxError";
  }
}

export function isE2BCodeSandboxConfigured() {
  return Boolean(process.env.E2B_API_KEY?.trim());
}

function getProjectSlug(name: string) {
  return name
    .trim()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_PROJECT_NAME_LENGTH) || "code-project";
}

export function validateCodeProjectFiles(value: unknown): CodeProjectFile[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PROJECT_FILES) {
    throw new E2BCodeSandboxError(
      `A code project must contain between 1 and ${MAX_PROJECT_FILES} files.`,
      `Create a smaller code project with no more than ${MAX_PROJECT_FILES} files.`,
    );
  }

  const seenPaths = new Set<string>();
  let totalBytes = 0;
  return value.map((entry: unknown) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      Array.isArray(entry) ||
      !("path" in entry) ||
      !("content" in entry) ||
      typeof entry.path !== "string" ||
      typeof entry.content !== "string"
    ) {
      throw new E2BCodeSandboxError("The generated project contains an invalid file.");
    }

    const path = entry.path;
    const segments = path.split("/");
    if (
      !path ||
      path.length > 200 ||
      path.startsWith("/") ||
      path.includes("\\") ||
      path.includes(":") ||
      segments.some((segment) => !segment || segment === "." || segment === ".." || segment.toLowerCase() === ".env")
    ) {
      throw new E2BCodeSandboxError(
        `The generated project contains an unsafe path: ${path.slice(0, 80)}.`,
        "The generated project included an invalid file path. Please try again.",
      );
    }

    const normalizedPath = path.toLowerCase();
    if (seenPaths.has(normalizedPath)) {
      throw new E2BCodeSandboxError(
        `The generated project contains duplicate file paths: ${path}.`,
        "The generated project included duplicate file paths. Please try again.",
      );
    }
    seenPaths.add(normalizedPath);

    const fileBytes = Buffer.byteLength(entry.content, "utf8");
    if (fileBytes > MAX_PROJECT_FILE_BYTES || totalBytes + fileBytes > MAX_PROJECT_BYTES) {
      throw new E2BCodeSandboxError(
        "The generated code project exceeds the file size limit.",
        "The generated code project is too large to package. Please request a smaller project.",
      );
    }
    totalBytes += fileBytes;

    return { path, content: entry.content };
  });
}

export async function createCodeProjectArchive(
  name: string,
  files: CodeProjectFile[],
) {
  if (!isE2BCodeSandboxConfigured()) {
    throw new E2BCodeSandboxError(
      "E2B_API_KEY is not configured on the server.",
      "Code sandboxing is not configured on this server. Set E2B_API_KEY and try again.",
    );
  }

  const projectName = getProjectSlug(name);
  const fileName = `${projectName}.zip`;
  let sandbox: Sandbox;
  try {
    sandbox = await Sandbox.create();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new E2BCodeSandboxError(
      `Could not create an E2B sandbox: ${detail}`,
      "The code sandbox could not start. Check the server E2B_API_KEY and try again.",
    );
  }

  try {
    const payload = Buffer.from(JSON.stringify({ projectName, files }), "utf8").toString("base64");
    const execution = await sandbox.runCode([
      "import base64",
      "import json",
      "import os",
      "import zipfile",
      `project = json.loads(base64.b64decode("${payload}"))`,
      'root = "/tmp/e2b-code-project"',
      'project_root = os.path.join(root, project["projectName"])',
      'os.makedirs(project_root, exist_ok=True)',
      'for item in project["files"]:',
      '    target = os.path.join(project_root, *item["path"].split("/"))',
      '    os.makedirs(os.path.dirname(target), exist_ok=True)',
      '    with open(target, "w", encoding="utf-8", newline="") as output:',
      '        output.write(item["content"])',
      'archive_path = os.path.join(root, project["projectName"] + ".zip")',
      'with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:',
      '    for item in project["files"]:',
      '        source = os.path.join(project_root, *item["path"].split("/"))',
      '        archive.write(source, arcname=project["projectName"] + "/" + item["path"])',
      'print(json.dumps({"fileCount": len(project["files"]), "archivePath": archive_path}))',
    ].join("\n"));

    if (execution.error) {
      throw new E2BCodeSandboxError(
        `E2B could not package the generated files: ${execution.error.value}`,
      );
    }

    const archiveBytes = await sandbox.files.read(
      `/tmp/e2b-code-project/${projectName}.zip`,
      { format: "bytes" },
    );
    if (archiveBytes.length === 0 || archiveBytes.length > MAX_ARCHIVE_BYTES) {
      throw new E2BCodeSandboxError(
        "The generated code archive is empty or exceeds the size limit.",
        "The generated code archive could not be saved because it is empty or too large.",
      );
    }

    return {
      fileName,
      contentType: CODE_PROJECT_ZIP_CONTENT_TYPE,
      mediaData: Buffer.from(archiveBytes),
      fileCount: files.length,
    };
  } catch (error) {
    if (error instanceof E2BCodeSandboxError) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    throw new E2BCodeSandboxError(
      `The E2B code project operation failed: ${detail}`,
      "The code sandbox could not complete this project. Check E2B_API_KEY and try again.",
    );
  } finally {
    try {
      await sandbox.kill();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new E2BCodeSandboxError(
        `Could not terminate the E2B sandbox: ${detail}`,
        "The generated project could not be finalized because the sandbox did not shut down cleanly.",
      );
    }
  }
}
