import { createRequire } from "node:module";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

type JsonRecord = Record<string, unknown>;

const DOCUMENTERO_TOOL_NAMES = new Set([
  "list_templates",
  "get_template_fields",
  "generate_document",
]);
const READ_ONLY_TOOL_NAMES = new Set([
  "list_templates",
  "get_template_fields",
]);
const MAX_STORED_DOCUMENT_BYTES = 4 * 1024 * 1024;
const DOCUMENT_CONTENT_TYPES: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export type DocumenteroChatTool = {
  functionName: string;
  toolName: string;
  description: string;
  inputSchema: JsonRecord;
};

export type DocumenteroGeneratedFile = {
  fileName: string;
  contentType: string;
  data: Buffer;
};

export class DocumenteroError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumenteroError";
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getErrorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2_000);
}

function createDocumenteroTransport() {
  const apiKey = process.env.DOCUMENTERO_API_KEY?.trim();
  if (!apiKey) throw new DocumenteroError("Documentero is not configured.");

  let serverPath: string;
  try {
    const require = createRequire(join(process.cwd(), "package.json"));
    serverPath = require.resolve("@documentero/mcp");
  } catch (error) {
    throw new DocumenteroError(`Could not locate the Documentero MCP server: ${getErrorMessage(error)}`);
  }

  const env: Record<string, string> = {
    PATH: process.env.PATH || "",
    DOCUMENTERO_API_KEY: apiKey,
  };
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.DOCUMENTERO_BASE_URL) {
    env.DOCUMENTERO_BASE_URL = process.env.DOCUMENTERO_BASE_URL;
  }

  return new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    cwd: process.cwd(),
    env,
    stderr: "pipe",
  });
}

async function withDocumenteroClient<T>(
  operation: (client: Client) => Promise<T>,
  signal?: AbortSignal,
) {
  const transport = createDocumenteroTransport();
  const client = new Client({ name: "craden", version: "0.1.0" });
  let connected = false;
  try {
    await client.connect(transport, { signal, timeout: 30_000 });
    connected = true;
    return await operation(client);
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new DocumenteroError(`Documentero MCP request failed: ${getErrorMessage(error)}`);
  } finally {
    try {
      if (connected) await client.close();
      else await transport.close();
    } catch (error) {
      console.warn("Could not close the Documentero MCP session:", getErrorMessage(error));
    }
  }
}

export function isDocumenteroConfigured() {
  return Boolean(process.env.DOCUMENTERO_API_KEY?.trim());
}

export function isDocumenteroReadOnlyTool(functionName: string) {
  const toolName = getDocumenteroToolName(functionName);
  return toolName !== null && READ_ONLY_TOOL_NAMES.has(toolName);
}

function getDocumenteroToolName(functionName: string) {
  if (!functionName.startsWith("DOCUMENTERO_")) return null;
  const toolName = functionName.slice("DOCUMENTERO_".length).toLowerCase();
  return DOCUMENTERO_TOOL_NAMES.has(toolName) ? toolName : null;
}

export async function listDocumenteroTools(signal?: AbortSignal): Promise<DocumenteroChatTool[]> {
  if (!isDocumenteroConfigured()) return [];

  const response = await withDocumenteroClient(
    (client) => client.listTools({}, { signal, timeout: 30_000 }),
    signal,
  );
  return response.tools.flatMap((tool): DocumenteroChatTool[] => {
    if (
      !DOCUMENTERO_TOOL_NAMES.has(tool.name) ||
      !isRecord(tool.inputSchema)
    ) return [];
    return [{
      functionName: `DOCUMENTERO_${tool.name.toUpperCase()}`,
      toolName: tool.name,
      description: tool.description || "",
      inputSchema: tool.inputSchema,
    }];
  });
}

export async function executeDocumenteroTool(
  functionName: string,
  arguments_: JsonRecord,
  signal?: AbortSignal,
) {
  const toolName = getDocumenteroToolName(functionName);
  if (!toolName) throw new DocumenteroError("That Documentero action is not enabled.");

  return withDocumenteroClient(async (client) => {
    const result = await client.callTool(
      { name: toolName, arguments: arguments_ },
      undefined,
      { signal, timeout: 60_000, maxTotalTimeout: 90_000 },
    );
    if (result.isError) {
      const errorText = Array.isArray(result.content)
        ? result.content
          .flatMap((item: unknown) => (
            isRecord(item) && item.type === "text" && typeof item.text === "string"
              ? [item.text]
              : []
          ))
          .join("\n")
        : "";
      throw new DocumenteroError(errorText || "Documentero could not generate the requested document.");
    }
    return result;
  }, signal);
}

export function extractDocumenteroGeneratedFile(
  value: unknown,
  depth = 0,
): DocumenteroGeneratedFile | null {
  if (depth > 12) return null;
  if (typeof value === "string") {
    try {
      return extractDocumenteroGeneratedFile(JSON.parse(value), depth + 1);
    } catch {
      return null;
    }
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const file = extractDocumenteroGeneratedFile(item, depth + 1);
      if (file) return file;
    }
    return null;
  }
  if (!isRecord(value)) return null;

  if (
    typeof value.fileName === "string" &&
    typeof value.fileContent === "string" &&
    typeof value.contentType === "string"
  ) {
    const rawExtension = typeof value.fileExtension === "string"
      ? value.fileExtension
      : value.fileName.split(".").pop() || "";
    const extension = rawExtension.replace(/^\./, "").toLowerCase();
    const expectedContentType = DOCUMENT_CONTENT_TYPES[extension];
    const base64 = value.fileContent;
    const maxBase64Length = Math.ceil(MAX_STORED_DOCUMENT_BYTES / 3) * 4;
    if (
      !expectedContentType ||
      value.contentType !== expectedContentType ||
      base64.length === 0 ||
      base64.length > maxBase64Length ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)
    ) return null;

    const data = Buffer.from(base64, "base64");
    if (data.length === 0 || data.length > MAX_STORED_DOCUMENT_BYTES) return null;

    const fileName = value.fileName
      .split(/[\\/]/)
      .pop()
      ?.replace(/[\u0000-\u001f\u007f]/g, "_")
      .trim();
    if (!fileName) return null;
    return {
      fileName: fileName.toLowerCase().endsWith(`.${extension}`)
        ? fileName
        : `${fileName}.${extension}`,
      contentType: expectedContentType,
      data,
    };
  }

  for (const item of Object.values(value)) {
    const file = extractDocumenteroGeneratedFile(item, depth + 1);
    if (file) return file;
  }
  return null;
}

export function getSafeDocumenteroOutputFilename(requestedName: string, generatedName: string) {
  const extension = generatedName.match(/\.([A-Za-z0-9]{1,8})$/)?.[1]?.toLowerCase();
  if (!extension || !DOCUMENT_CONTENT_TYPES[extension]) {
    throw new DocumenteroError("Documentero returned a file with an unsupported extension.");
  }

  const getSafeBaseName = (name: string) => name
    .trim()
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.[A-Za-z0-9]{1,8}$/, "")
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 80)
    .replace(/\.+$/g, "") || "";
  const safeName = getSafeBaseName(requestedName) || getSafeBaseName(generatedName) || "document";
  return `${safeName}.${extension}`;
}
