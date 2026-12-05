import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const MAX_PRESENTATION_BYTES = 4 * 1024 * 1024;
const MAX_PRESENTATION_CHARS = 24_000;
const MAX_PRESENTATION_SLIDES = 30;
const PPTX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const SERVER_BOOTSTRAP = [
  "import builtins, sys",
  "_print = builtins.print",
  "builtins.print = lambda *args, **kwargs: _print(*args, file=sys.stderr, **{k: v for k, v in kwargs.items() if k != 'file'})",
  "from ppt_mcp_server import main",
  "main()",
].join("; ");

export type PowerPointSlide = {
  title: string;
  content: string;
};

export type PowerPointFile = {
  filename: string;
  contentType: string;
  data: Buffer;
};

export class PowerPointMcpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PowerPointMcpError";
  }
}

function getErrorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2_000);
}

export function isPowerPointMcpConfigured() {
  return Boolean(process.env.POWERPOINT_MCP_PYTHON_COMMAND?.trim());
}

function safeFilename(title: string) {
  const base = title
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 100);
  return `${base || "presentation"}.pptx`;
}

function validatePresentationBytes(data: Buffer) {
  if (
    data.length < 4 ||
    data.length > MAX_PRESENTATION_BYTES ||
    data[0] !== 0x50 ||
    data[1] !== 0x4b
  ) {
    throw new PowerPointMcpError("Attach a valid PowerPoint PPTX file under 4 MB.");
  }
}

function parsePresentationSlides(value: unknown): PowerPointSlide[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PRESENTATION_SLIDES) {
    throw new PowerPointMcpError(
      `A PowerPoint presentation must contain between 1 and ${MAX_PRESENTATION_SLIDES} slides.`,
    );
  }
  const slides = value.map((slide): PowerPointSlide => {
    if (
      !slide ||
      typeof slide !== "object" ||
      Array.isArray(slide) ||
      !("title" in slide) ||
      typeof slide.title !== "string" ||
      !("content" in slide) ||
      typeof slide.content !== "string" ||
      !slide.title.trim() ||
      slide.title.length > 200 ||
      slide.content.length > 3_000
    ) {
      throw new PowerPointMcpError("The PowerPoint presentation contains an invalid slide.");
    }
    return { title: slide.title.trim(), content: slide.content.trim() };
  });
  const totalCharacters = slides.reduce(
    (total, slide) => total + slide.title.length + slide.content.length,
    0,
  );
  if (totalCharacters > MAX_PRESENTATION_CHARS) {
    throw new PowerPointMcpError("The PowerPoint presentation exceeds the 24,000-character limit.");
  }
  return slides;
}

function createTransport(workspace: string) {
  const command = process.env.POWERPOINT_MCP_PYTHON_COMMAND?.trim();
  if (!command) throw new PowerPointMcpError("PowerPoint MCP is not configured.");
  return new StdioClientTransport({
    command,
    args: ["-u", "-c", SERVER_BOOTSTRAP],
    cwd: workspace,
    env: {
      PATH: process.env.PATH || "",
      HOME: workspace,
      TMPDIR: workspace,
      PYTHONNOUSERSITE: "1",
      PYTHONUTF8: "1",
    },
    stderr: "pipe",
  });
}

async function withPowerPointClient<T>(
  operation: (client: Client, workspace: string) => Promise<T>,
  signal?: AbortSignal,
) {
  const workspace = await mkdtemp(join(tmpdir(), "teller-powerpoint-"));
  let transport: StdioClientTransport | null = null;
  const client = new Client({ name: "teller-ai", version: "0.1.0" });
  let connected = false;
  try {
    transport = createTransport(workspace);
    await client.connect(transport, { signal, timeout: 30_000 });
    connected = true;
    return await operation(client, workspace);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof PowerPointMcpError) throw error;
    throw new PowerPointMcpError(`PowerPoint MCP request failed: ${getErrorMessage(error)}`);
  } finally {
    try {
      if (connected) await client.close();
      else if (transport) await transport.close();
    } catch (error) {
      console.warn("Could not close the PowerPoint MCP session:", getErrorMessage(error));
    }
    await rm(workspace, { recursive: true, force: true });
  }
}

function getResultData(result: unknown): Record<string, unknown> {
  if (!result || typeof result !== "object" || Array.isArray(result)) return {};
  const record = result as Record<string, unknown>;
  if (record.structuredContent && typeof record.structuredContent === "object") {
    return record.structuredContent as Record<string, unknown>;
  }
  const content = Array.isArray(record.content) ? record.content : [];
  const text = content.flatMap((item) => (
    item && typeof item === "object" && "text" in item && typeof item.text === "string"
      ? [item.text]
      : []
  )).join("\n");
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : { text };
  } catch {
    return { text };
  }
}

async function callPowerPointTool(
  client: Client,
  name: string,
  arguments_: Record<string, unknown>,
  operation: string,
  signal?: AbortSignal,
) {
  const result = await client.callTool(
    { name, arguments: arguments_ },
    undefined,
    { signal, timeout: 30_000 },
  );
  if (!result || typeof result !== "object") {
    throw new PowerPointMcpError(`PowerPoint MCP returned an invalid result while trying to ${operation}.`);
  }
  const data = getResultData(result);
  if (result.isError || typeof data.error === "string") {
    throw new PowerPointMcpError(
      typeof data.error === "string"
        ? data.error
        : `PowerPoint MCP could not ${operation}.`,
    );
  }
  return data;
}

async function openPresentation(client: Client, workspace: string, source: Buffer, signal?: AbortSignal) {
  validatePresentationBytes(source);
  const filename = `${randomUUID()}.pptx`;
  await writeFile(join(workspace, filename), source, { mode: 0o600, flag: "wx" });
  const result = await callPowerPointTool(
    client,
    "open_presentation",
    { file_path: filename },
    "open the attached presentation",
    signal,
  );
  if (typeof result.presentation_id !== "string" || !result.presentation_id) {
    throw new PowerPointMcpError("PowerPoint MCP did not return a presentation ID.");
  }
  return result.presentation_id;
}

export async function readPowerPointPresentation(data: Buffer, signal?: AbortSignal) {
  validatePresentationBytes(data);
  return withPowerPointClient(async (client, workspace) => {
    const presentationId = await openPresentation(client, workspace, data, signal);
    const result = await callPowerPointTool(
      client,
      "extract_presentation_text",
      { presentation_id: presentationId, include_slide_info: true },
      "read the attached presentation",
      signal,
    );
    const text = typeof result.all_presentation_text_combined === "string"
      ? result.all_presentation_text_combined.trim()
      : "";
    if (!text) throw new PowerPointMcpError("The attached PowerPoint presentation has no readable text.");
    return text.length > MAX_PRESENTATION_CHARS
      ? `${text.slice(0, MAX_PRESENTATION_CHARS)} [Presentation preview truncated]`
      : text;
  }, signal);
}

export async function createPowerPointPresentation(
  title: string,
  slidesInput: unknown,
  signal?: AbortSignal,
): Promise<PowerPointFile> {
  const cleanTitle = title.trim().slice(0, 160);
  if (!cleanTitle) throw new PowerPointMcpError("A presentation title is required.");
  const slides = parsePresentationSlides(slidesInput);
  return withPowerPointClient(async (client, workspace) => {
    const created = await callPowerPointTool(
      client,
      "create_presentation",
      {},
      "create the presentation",
      signal,
    );
    if (typeof created.presentation_id !== "string" || !created.presentation_id) {
      throw new PowerPointMcpError("PowerPoint MCP did not return a presentation ID.");
    }
    const presentationId = created.presentation_id;

    for (const [slideIndex, slide] of slides.entries()) {
      signal?.throwIfAborted();
      await callPowerPointTool(
        client,
        "add_slide",
        { layout_index: 6, presentation_id: presentationId },
        "add a slide",
        signal,
      );
      await callPowerPointTool(
        client,
        "manage_text",
        {
          slide_index: slideIndex,
          operation: "add",
          left: 0.8,
          top: 0.45,
          width: 11.7,
          height: 1.1,
          text: slide.title,
          font_size: 30,
          bold: true,
          color: [31, 78, 121],
          presentation_id: presentationId,
        },
        "format a slide title",
        signal,
      );
      if (slide.content) {
        await callPowerPointTool(
          client,
          "manage_text",
          {
            slide_index: slideIndex,
            operation: "add",
            left: 0.9,
            top: 1.8,
            width: 11.4,
            height: 4.9,
            text: slide.content,
            font_size: 19,
            color: [52, 65, 84],
            presentation_id: presentationId,
          },
          "add slide content",
          signal,
        );
      }
    }

    const filename = `${randomUUID()}.pptx`;
    await callPowerPointTool(
      client,
      "save_presentation",
      { file_path: filename, presentation_id: presentationId },
      "save the presentation",
      signal,
    );
    const filePath = join(workspace, filename);
    const fileInfo = await stat(filePath);
    if (!fileInfo.isFile() || fileInfo.size < 4 || fileInfo.size > MAX_PRESENTATION_BYTES) {
      throw new PowerPointMcpError("The generated presentation is empty or exceeds the 4 MB limit.");
    }
    const data = await readFile(filePath);
    validatePresentationBytes(data);
    return { filename: safeFilename(cleanTitle), contentType: PPTX_CONTENT_TYPE, data };
  }, signal);
}