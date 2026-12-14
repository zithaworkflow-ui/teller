import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool as McpTool,
} from "@modelcontextprotocol/sdk/types.js";
import { Sandbox, SandboxNotFoundError } from "@e2b/code-interpreter";
import {
  getUserCustomMcpSandboxId,
  saveUserCustomMcpSandboxId,
  type UserCustomMcpTool,
} from "@/lib/postgres";

type JsonRecord = Record<string, unknown>;

export type CustomMcpToolInput = {
  name: string;
  description: string;
  inputSchema: JsonRecord;
  handlerCode: string;
};

export class CustomMcpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CustomMcpError";
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const SCHEMA_KEYS = new Set([
  "type",
  "description",
  "enum",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
  "items",
  "properties",
  "required",
  "additionalProperties",
]);

function isValidPropertySchema(value: unknown, depth = 0): value is JsonRecord {
  if (!isRecord(value) || depth > 5) return false;
  if (Object.keys(value).some((key) => !SCHEMA_KEYS.has(key))) return false;
  const type = value.type;
  if (!["string", "number", "integer", "boolean", "array", "object"].includes(String(type))) {
    return false;
  }
  if (
    value.description !== undefined &&
    (typeof value.description !== "string" || value.description.length > 500)
  ) return false;
  if (
    value.enum !== undefined &&
    (!Array.isArray(value.enum) ||
      value.enum.length === 0 ||
      value.enum.length > 32 ||
      value.enum.some((item) => !["string", "number", "boolean"].includes(typeof item)))
  ) return false;
  for (const key of ["minLength", "maxLength", "minItems", "maxItems"]) {
    if (value[key] !== undefined && (!Number.isInteger(value[key]) || Number(value[key]) < 0)) {
      return false;
    }
  }
  for (const key of ["minimum", "maximum"]) {
    if (value[key] !== undefined && (typeof value[key] !== "number" || !Number.isFinite(value[key]))) {
      return false;
    }
  }
  if (value.type === "array") {
    if (!isValidPropertySchema(value.items, depth + 1)) return false;
    if (value.items.type === "array") return false;
  }
  if (value.type === "object") {
    if (value.properties !== undefined && !isRecord(value.properties)) return false;
    if (value.additionalProperties !== undefined && typeof value.additionalProperties !== "boolean") {
      return false;
    }
    const properties = isRecord(value.properties) ? value.properties : {};
    for (const [name, property] of Object.entries(properties)) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) || !isValidPropertySchema(property, depth + 1)) {
        return false;
      }
    }
    if (
      value.required !== undefined &&
      (!Array.isArray(value.required) ||
        value.required.some((name) => typeof name !== "string" || !(name in properties)))
    ) return false;
  }
  return true;
}

function validateJsonSchema(schema: unknown): schema is JsonRecord {
  if (!isRecord(schema) || schema.type !== "object") return false;
  if (JSON.stringify(schema).length > 12_000) return false;
  if (Object.keys(schema).some((key) => !SCHEMA_KEYS.has(key))) return false;
  if (schema.description !== undefined && typeof schema.description !== "string") return false;
  if (schema.properties !== undefined && !isRecord(schema.properties)) return false;
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== "boolean") {
    return false;
  }
  if (
    schema.required !== undefined &&
    (!Array.isArray(schema.required) ||
      schema.required.some((name) => (
        typeof name !== "string" ||
        !(name in (isRecord(schema.properties) ? schema.properties : {}))
      )))
  ) return false;
  for (const [name, property] of Object.entries(isRecord(schema.properties) ? schema.properties : {})) {
    if (
      !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ||
      !isValidPropertySchema(property)
    ) return false;
  }
  return true;
}

export function validateCustomMcpToolInput(value: unknown): CustomMcpToolInput {
  if (!isRecord(value)) throw new CustomMcpError("The MCP tool details are invalid.");
  const { name, description, inputSchema, handlerCode } = value;
  if (
    typeof name !== "string" ||
    !/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(name.trim()) ||
    typeof description !== "string" ||
    !description.trim() ||
    description.length > 500 ||
    !validateJsonSchema(inputSchema) ||
    typeof handlerCode !== "string" ||
    !handlerCode.trim() ||
    handlerCode.length > 16_000
  ) {
    throw new CustomMcpError(
      "Provide a valid tool name, description, JSON object input schema, and handler code under 16,000 characters.",
    );
  }
  return {
    name: name.trim(),
    description: description.trim(),
    inputSchema,
    handlerCode,
  };
}

function validateSchemaValue(schema: JsonRecord, value: unknown, path: string, depth = 0): void {
  if (depth > 8) throw new CustomMcpError("The MCP tool arguments are nested too deeply.");
  const type = schema.type;
  const matchesType = type === "string"
    ? typeof value === "string"
    : type === "number"
      ? typeof value === "number" && Number.isFinite(value)
      : type === "integer"
        ? typeof value === "number" && Number.isInteger(value)
        : type === "boolean"
          ? typeof value === "boolean"
          : type === "array"
            ? Array.isArray(value)
            : type === "object"
              ? isRecord(value)
              : false;
  if (!matchesType) throw new CustomMcpError(`${path} has an invalid type.`);
  if (typeof value === "string") {
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      throw new CustomMcpError(`${path} is too long.`);
    }
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      throw new CustomMcpError(`${path} is too short.`);
    }
  }
  if (typeof value === "number") {
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      throw new CustomMcpError(`${path} is too large.`);
    }
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      throw new CustomMcpError(`${path} is too small.`);
    }
  }
  if (
    schema.enum !== undefined &&
    Array.isArray(schema.enum) &&
    !schema.enum.some((option) => option === value)
  ) {
    throw new CustomMcpError(`${path} is not an allowed value.`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      throw new CustomMcpError(`${path} contains too many items.`);
    }
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      throw new CustomMcpError(`${path} contains too few items.`);
    }
    if (isRecord(schema.items)) {
      value.forEach((item, index) => validateSchemaValue(schema.items as JsonRecord, item, `${path}[${index}]`, depth + 1));
    }
  }
  if (!isRecord(value)) return;
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required)
    ? schema.required.filter((name): name is string => typeof name === "string")
    : [];
  for (const name of required) {
    if (!(name in properties) || !(name in value)) {
      throw new CustomMcpError(`Missing required MCP argument: ${path}.${name}.`);
    }
  }
  if (schema.additionalProperties === false) {
    for (const name of Object.keys(value)) {
      if (!(name in properties)) throw new CustomMcpError(`Unexpected MCP argument: ${path}.${name}.`);
    }
  }
  for (const [name, property] of Object.entries(properties)) {
    if (!(name in value) || !isRecord(property)) continue;
    validateSchemaValue(property, value[name], `${path}.${name}`, depth + 1);
  }
}

function validateArguments(schema: JsonRecord, value: unknown): asserts value is JsonRecord {
  if (!isRecord(value) || JSON.stringify(value).length > 24_000) {
    throw new CustomMcpError("The MCP tool arguments must be a JSON object under 24,000 characters.");
  }
  validateSchemaValue(schema, value, "arguments");
}

export function validateCustomMcpToolArguments(
  tool: UserCustomMcpTool,
  args: unknown,
): asserts args is JsonRecord {
  validateArguments(tool.inputSchema, args);
}

function toMcpTool(tool: UserCustomMcpTool): McpTool {
  const properties = isRecord(tool.inputSchema.properties)
    ? tool.inputSchema.properties
    : undefined;
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: {
      type: "object",
      ...(properties ? { properties: properties as Record<string, object> } : {}),
      ...(Array.isArray(tool.inputSchema.required)
        ? { required: tool.inputSchema.required.filter((field): field is string => typeof field === "string") }
        : {}),
      ...(tool.inputSchema.additionalProperties !== undefined
        ? { additionalProperties: tool.inputSchema.additionalProperties }
        : {}),
    },
  };
}

async function withCustomMcpClient<T>(
  tools: UserCustomMcpTool[],
  execute: (tool: UserCustomMcpTool, args: JsonRecord) => Promise<unknown>,
  callback: (client: Client) => Promise<T>,
): Promise<T> {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const server = new Server(
    { name: "teller-custom-tools", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map(toMcpTool),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = byName.get(request.params.name);
    if (!tool) throw new CustomMcpError("The requested MCP tool is no longer available.");
    const args = isRecord(request.params.arguments) ? request.params.arguments : {};
    validateArguments(tool.inputSchema, args);
    const result = await execute(tool, args);
    return {
      content: [{ type: "text", text: JSON.stringify(result) ?? "null" }],
    };
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "teller-primary-agent", version: "1.0.0" });
  try {
    await client.connect(clientTransport);
    return await callback(client);
  } finally {
    await client.close();
    await server.close();
  }
}

export async function listCustomMcpTools(tools: UserCustomMcpTool[]) {
  if (tools.length === 0) return [];
  return withCustomMcpClient(tools, async () => null, async (client) => {
    const listed = await client.listTools();
    return listed.tools;
  });
}

async function getOrCreateCustomMcpSandbox(userId: string, historyId: string) {
  const existingId = await getUserCustomMcpSandboxId(userId, historyId);
  if (existingId) {
    try {
      return await Sandbox.connect(existingId);
    } catch (error) {
      if (!(error instanceof SandboxNotFoundError)) throw error;
    }
  }
  const sandbox = await Sandbox.create({
    allowInternetAccess: false,
    timeoutMs: 30 * 60 * 1000,
    metadata: { purpose: "teller-custom-mcp", historyId },
  });
  try {
    await saveUserCustomMcpSandboxId(userId, historyId, sandbox.sandboxId);
    return sandbox;
  } catch (error) {
    await sandbox.kill();
    throw error;
  }
}

async function executeHandlerInSandbox(
  userId: string,
  historyId: string,
  tool: UserCustomMcpTool,
  args: JsonRecord,
) {
  const sandbox = await getOrCreateCustomMcpSandbox(userId, historyId);
  const scriptPath = `/home/user/custom-mcp-${tool.id.replaceAll("-", "")}.mjs`;
  const script = [
    `const args = ${JSON.stringify(args)};`,
    'const workspaceDir = "/home/user/project";',
    "try {",
    "  const value = await (async () => {",
    tool.handlerCode,
    "  })();",
    '  process.stdout.write("\\nTELLER_CUSTOM_MCP_RESULT:" + JSON.stringify(value ?? null));',
    "} catch (error) {",
    "  console.error(error instanceof Error ? error.message : String(error));",
    "  process.exitCode = 1;",
    "}",
  ].join("\n");
  await sandbox.files.write(scriptPath, script);
  const workspaceResult = await sandbox.commands.run("mkdir -p /home/user/project", {
    timeoutMs: 10_000,
  });
  if (workspaceResult.exitCode !== 0) {
    throw new CustomMcpError("The E2B project workspace could not be initialized.");
  }
  const result = await sandbox.commands.run(`node ${scriptPath}`, { timeoutMs: 15_000 });
  if (result.exitCode !== 0) {
    throw new CustomMcpError("The custom MCP tool failed inside its E2B sandbox.");
  }
  if (result.stdout.length > 24_000) {
    throw new CustomMcpError("The custom MCP tool returned more than 24,000 characters.");
  }
  const marker = "TELLER_CUSTOM_MCP_RESULT:";
  const resultIndex = result.stdout.lastIndexOf(marker);
  if (resultIndex < 0) throw new CustomMcpError("The custom MCP tool did not return a JSON result.");
  const resultJson = result.stdout.slice(resultIndex + marker.length).trim();
  if (resultJson.length > 18_000) {
    throw new CustomMcpError("The custom MCP tool result exceeds the 18,000-character limit.");
  }
  try {
    return JSON.parse(resultJson) as unknown;
  } catch {
    throw new CustomMcpError("The custom MCP tool returned invalid JSON.");
  }
}

export async function executeCustomMcpTool(
  userId: string,
  historyId: string,
  tool: UserCustomMcpTool,
  args: JsonRecord,
) {
  validateCustomMcpToolArguments(tool, args);
  return withCustomMcpClient(
    [tool],
    (selectedTool, selectedArgs) =>
      executeHandlerInSandbox(userId, historyId, selectedTool, selectedArgs),
    async (client) => {
      const result = await client.callTool({ name: tool.name, arguments: args });
      if (result.isError) {
        throw new CustomMcpError("The custom MCP tool returned an error.");
      }
      return result;
    },
  );
}
