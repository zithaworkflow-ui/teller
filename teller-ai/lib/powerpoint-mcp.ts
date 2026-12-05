import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const MAX_PRESENTATION_BYTES = 4 * 1024 * 1024;
const MAX_PRESENTATION_CHARS = 24_000;
const MAX_PRESENTATION_SLIDES = 30;
const PPTX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const SERVER_BOOTSTRAP = [
  "import builtins, runpy, sys",
  "_print = builtins.print",
  "builtins.print = lambda *args, **kwargs: _print(*args, file=sys.stderr, **{k: v for k, v in kwargs.items() if k != 'file'})",
  "runpy.run_path(sys.argv[1], run_name='__main__')",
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
  return Boolean(
    process.env.POWERPOINT_MCP_PYTHON_COMMAND?.trim() &&
    process.env.POWERPOINT_MCP_SERVER_PATH?.trim(),
  );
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
      slide.title.trim().length === 0 ||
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
  const serverPath = process.env.POWERPOINT_MCP_SERVER_PATH?.trim();
  if (!command || !serverPath) {
    throw new PowerPointMcpError("PowerPoint MCP is not configured.");
  }
  if (!isAbsolute(serverPath)) {
    throw new PowerPointMcpError("POWERPOINT_MCP_SERVER_PATH must be an absolute path.");
  }
  return new StdioClientTransport({
    command,
    args: ["-u", "-c", SERVER_BOOTSTRAP, resolve(serverPath)],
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
    const serverPath = process.env.POWERPOINT_MCP_SERVER_PATH?.trim();
    if (!serverPath || !isAbsolute(serverPath)) {
      throw new PowerPointMcpError("PowerPoint MCP requires an absolute server script path.");
    }
    const serverInfo = await stat(serverPath);
    if (!serverInfo.isFile()) {
      throw new PowerPointMcpError("POWERPOINT_MCP_SERVER_PATH must point to a Python file.");
    }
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
  if (result.isError) {
    const message = Array.isArray(result.content)
      ? result.content.flatMap((item) => (
          item && item.type === "text" && typeof item.text === "string" ? [item.text] : []
        )).join("\n")
      : "";
    throw new PowerPointMcpError(message || `PowerPoint MCP could not ${operation}.`);
  }
  return result;
}

function getToolText(result: unknown) {
  const content = result && typeof result === "object" && "content" in result
    ? result.content
    : undefined;
  return Array.isArray(content)
    ? content.flatMap((item) => (
        item && typeof item === "object" && "text" in item && typeof item.text === "string"
          ? [item.text]
          : []
      )).join("\n")
    : "";
}

function getPresentationId(result: unknown) {
  const match = getToolText(result).match(/\b(ppt_\d+)\b/);
  if (!match) throw new PowerPointMcpError("PowerPoint MCP did not return a presentation ID.");
  return match[1];
}

async function loadPresentation(client: Client, workspace: string, source?: Buffer, signal?: AbortSignal) {
  if (!source) {
    return getPresentationId(await callPowerPointTool(
      client,
      "create_presentation",
      {},
      "create the presentation",
      signal,
    ));
  }
  validatePresentationBytes(source);
  const filename = `${randomUUID()}.pptx`;
  await writeFile(join(workspace, filename), source, { mode: 0o600, flag: "wx" });
  return getPresentationId(await callPowerPointTool(
    client,
    "load_presentation",
    { file_path: filename },
    "load the attached presentation",
    signal,
  ));
}

async function addPresentationSlides(
  client: Client,
  presentationId: string,
  slides: PowerPointSlide[],
  firstSlideExists: boolean,
  signal?: AbortSignal,
) {
  for (const [slideIndex, slide] of slides.entries()) {
    signal?.throwIfAborted();
    if (slideIndex > 0 || !firstSlideExists) {
      await callPowerPointTool(
        client,
        "add_slide",
        { presentation_id: presentationId, layout_index: 6 },
        "add a slide",
        signal,
      );
    }
    await callPowerPointTool(
      client,
      "add_text_box",
      {
        presentation_id: presentationId,
        slide_index: slideIndex,
        text: slide.title,
        left: 0.75,
        top: 0.45,
        width: 11.8,
        height: 1.15,
        font_size: 30,
        font_color: "#1F4E78",
        bold: true,
      },
      "add a slide title",
      signal,
    );
    if (slide.content) {
      await callPowerPointTool(
        client,
        "add_text_box",
        {
          presentation_id: presentationId,
          slide_index: slideIndex,
          text: slide.content,
          left: 0.9,
          top: 1.85,
          width: 11.5,
          height: 4.9,
          font_size: 19,
        },
        "add slide content",
        signal,
      );
    }
  }
}

export async function readPowerPointPresentation(data: Buffer, signal?: AbortSignal) {
  validatePresentationBytes(data);
  return withPowerPointClient(async (client, workspace) => {
    const presentationId = await loadPresentation(client, workspace, data, signal);
    const result = await callPowerPointTool(
      client,
      "extract_text",
      { presentation_id: presentationId },
      "read the attached presentation",
      signal,
    );
    const text = getToolText(result).trim();
    if (!text) throw new PowerPointMcpError("The attached PowerPoint presentation has no readable text.");
    return text.length > MAX_PRESENTATION_CHARS
      ? `${text.slice(0, MAX_PRESENTATION_CHARS)} [Presentation preview truncated]`
      : text;
  }, signal);
}

export async function createPowerPointPresentation(
  title: string,
  slidesInput: unknown,
  source?: Buffer,
  signal?: AbortSignal,
): Promise<PowerPointFile> {
  const cleanTitle = title.trim().slice(0, 160);
  if (!cleanTitle) throw new PowerPointMcpError("A presentation title is required.");
  const slides = parsePresentationSlides(slidesInput);
  return withPowerPointClient(async (client, workspace) => {
    const presentationId = await loadPresentation(client, workspace, source, signal);
    let firstSlideExists = false;
    if (source) {
      const info = await callPowerPointTool(
        client,
        "extract_text",
        { presentation_id: presentationId },
        "inspect the attached presentation",
        signal,
      );
      const infoText = getToolText(info);
      const slideCount = Number(infoText.match(/Extracted text from (\d+) slides/)?.[1]);
      if (!Number.isInteger(slideCount) || slideCount < 1 || slideCount > MAX_PRESENTATION_SLIDES) {
        throw new PowerPointMcpError("The attached presentation has an unsupported number of slides.");
      }
      firstSlideExists = true;
      await callPowerPointTool(
        client,
        "clear_slide",
        { presentation_id: presentationId, slide_index: 0 },
        "replace the first slide",
        signal,
      );
      for (let slideIndex = slideCount - 1; slideIndex > 0; slideIndex -= 1) {
        await callPowerPointTool(
          client,
          "delete_slide",
          { presentation_id: presentationId, slide_index: slideIndex },
          "replace the remaining slides",
          signal,
        );
      }
    }
    await addPresentationSlides(client, presentationId, slides, firstSlideExists, signal);
    const filename = `${randomUUID()}.pptx`;
    await callPowerPointTool(
      client,
      "save_presentation",
      { presentation_id: presentationId, file_path: filename },
      "save the presentation",
      signal,
    );
    const filePath = join(workspace, basename(filename));
    const fileInfo = await stat(filePath);
    if (!fileInfo.isFile() || fileInfo.size < 4 || fileInfo.size > MAX_PRESENTATION_BYTES) {
      throw new PowerPointMcpError("The generated presentation is empty or exceeds the 4 MB limit.");
    }
    const data = await readFile(filePath);
    validatePresentationBytes(data);
    return { filename: safeFilename(cleanTitle), contentType: PPTX_CONTENT_TYPE, data };
  }, signal);
}
