import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const MAX_POWERPOINT_BYTES = 4 * 1024 * 1024;
const MAX_POWERPOINT_CHARS = 24_000;
const MAX_POWERPOINT_IMAGES = 3;
const MAX_POWERPOINT_IMAGE_BYTES = 3 * 1024 * 1024;
const POWERPOINT_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const SERVER_BOOTSTRAP = [
  "import builtins, sys",
  "_print = builtins.print",
  "builtins.print = lambda *args, **kwargs: _print(*args, file=sys.stderr, **{k: v for k, v in kwargs.items() if k != 'file'})",
  "from ppt_mcp_server import main",
  "main(transport='stdio')",
].join("; ");

export type PowerPointSlide = {
  title: string;
  bullets: string[];
};

export type PowerPointFile = {
  filename: string;
  contentType: string;
  data: Buffer;
};

export type PowerPointImage = {
  data: Buffer;
  contentType: string;
  caption?: string;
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

function createTransport(workspace: string) {
  const command = process.env.POWERPOINT_MCP_PYTHON_COMMAND?.trim();
  if (!command) throw new PowerPointMcpError("PowerPoint MCP is not configured.");
  return new StdioClientTransport({
    command,
    args: ["-c", SERVER_BOOTSTRAP],
    cwd: workspace,
    env: {
      PATH: process.env.PATH || "",
      HOME: workspace,
      TMPDIR: workspace,
      PYTHONNOUSERSITE: "1",
      PYTHONIOENCODING: "utf-8",
    },
    stderr: "pipe",
  });
}

async function withPowerPointMcpClient<T>(
  operation: (client: Client, workspace: string) => Promise<T>,
  signal?: AbortSignal,
) {
  const workspace = await mkdtemp(join(tmpdir(), "teller-powerpoint-"));
  const transport = createTransport(workspace);
  const client = new Client({ name: "teller-ai", version: "0.1.0" });
  let connected = false;
  try {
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
      else await transport.close();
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
  const record = result as Record<string, unknown>;
  const structuredContent = getRecord(record.structuredContent);
  if (structuredContent) {
    const structuredResult = getRecord(structuredContent.result) || structuredContent;
    if (
      "error" in structuredResult &&
      typeof structuredResult.error === "string"
    ) {
      throw new PowerPointMcpError(structuredResult.error);
    }
    return structuredResult;
  }

  const text = Array.isArray(result.content)
    ? result.content.flatMap((item) => (
        item && item.type === "text" && typeof item.text === "string" ? [item.text] : []
      )).join("\n")
    : "";
  if (!text) throw new PowerPointMcpError(`PowerPoint MCP returned no result while trying to ${operation}.`);
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      "error" in parsed &&
      typeof parsed.error === "string"
    ) {
      throw new PowerPointMcpError(parsed.error);
    }
    return parsed;
  } catch (error) {
    if (error instanceof PowerPointMcpError) throw error;
    throw new PowerPointMcpError(`PowerPoint MCP returned an invalid result while trying to ${operation}.`);
  }
}

function validatePowerPointBytes(data: Buffer) {
  if (
    data.length < 4 ||
    data.length > MAX_POWERPOINT_BYTES ||
    data[0] !== 0x50 ||
    data[1] !== 0x4b
  ) {
    throw new PowerPointMcpError("Attach a valid PowerPoint PPTX file under 4 MB.");
  }
}

function parseSlides(value: unknown): PowerPointSlide[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 30) {
    throw new PowerPointMcpError("A PowerPoint presentation must contain between 1 and 30 slides.");
  }
  const slides = value.map((slide): PowerPointSlide => {
    if (
      !slide ||
      typeof slide !== "object" ||
      Array.isArray(slide) ||
      !("title" in slide) ||
      typeof slide.title !== "string" ||
      !("bullets" in slide) ||
      !Array.isArray(slide.bullets) ||
      slide.bullets.length > 10
    ) {
      throw new PowerPointMcpError("The PowerPoint presentation contains an invalid slide.");
    }
    const title = slide.title.trim();
    const bullets = slide.bullets.map((bullet: unknown) => {
      if (typeof bullet !== "string") {
        throw new PowerPointMcpError("The PowerPoint presentation contains an invalid slide.");
      }
      return bullet.trim();
    });
    if (
      !title ||
      title.length > 160 ||
      bullets.some((bullet: string) => !bullet || bullet.length > 600)
    ) {
      throw new PowerPointMcpError("A PowerPoint slide title or bullet is invalid or too long.");
    }
    return { title, bullets };
  });
  const totalChars = slides.reduce(
    (total, slide) => total + slide.title.length + slide.bullets.join("").length,
    0,
  );
  if (totalChars > MAX_POWERPOINT_CHARS) {
    throw new PowerPointMcpError("The PowerPoint presentation exceeds the 24,000-character limit.");
  }
  return slides;
}

function safeFilename(title: string) {
  const base = title
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 100);
  return `${base || "presentation"}.pptx`;
}

function getRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export async function readPowerPointPresentation(data: Buffer, signal?: AbortSignal) {
  validatePowerPointBytes(data);
  return withPowerPointMcpClient(async (client, workspace) => {
    const filePath = join(workspace, "source.pptx");
    const presentationId = `source-${randomUUID()}`;
    await writeFile(filePath, data, { mode: 0o600, flag: "wx" });
    await callPowerPointTool(
      client,
      "open_presentation",
      { file_path: filePath, id: presentationId },
      "open the attached presentation",
      signal,
    );
    const extracted = await callPowerPointTool(
      client,
      "extract_presentation_text",
      { presentation_id: presentationId, include_slide_info: true },
      "read the attached presentation",
      signal,
    );
    const record = getRecord(extracted);
    const text = record && typeof record.all_presentation_text_combined === "string"
      ? record.all_presentation_text_combined.trim()
      : "";
    if (!text) {
      throw new PowerPointMcpError("The attached PowerPoint does not contain readable slide text.");
    }
    return text.length > MAX_POWERPOINT_CHARS
      ? `${text.slice(0, MAX_POWERPOINT_CHARS)} [Presentation preview truncated]`
      : text;
  }, signal);
}

export async function createPowerPointPresentation(
  titleInput: string,
  slidesInput: unknown,
  images: PowerPointImage[] = [],
  signal?: AbortSignal,
): Promise<PowerPointFile> {
  const title = titleInput.trim().slice(0, 160);
  const slides = parseSlides(slidesInput);
  if (
    !title ||
    images.length > MAX_POWERPOINT_IMAGES ||
    slides.length + images.length > 30 ||
    images.some((image) => (
      !Buffer.isBuffer(image.data) ||
      image.data.length === 0 ||
      image.data.length > MAX_POWERPOINT_IMAGE_BYTES ||
      !["image/jpeg", "image/png", "image/webp"].includes(image.contentType)
    ))
  ) {
    throw new PowerPointMcpError("The presentation title, slide count, or attached image is invalid.");
  }

  return withPowerPointMcpClient(async (client, workspace) => {
    const presentationId = `teller-${randomUUID()}`;
    await callPowerPointTool(
      client,
      "create_presentation",
      { id: presentationId },
      "create the presentation",
      signal,
    );
    await callPowerPointTool(
      client,
      "set_core_properties",
      { title, subject: title, presentation_id: presentationId },
      "set presentation details",
      signal,
    );
    for (const [slideIndex, slide] of slides.entries()) {
      signal?.throwIfAborted();
      await callPowerPointTool(
        client,
        "add_slide",
        { layout_index: 1, title: slide.title, presentation_id: presentationId },
        `add slide ${slideIndex + 1}`,
        signal,
      );
      if (slide.bullets.length > 0) {
        await callPowerPointTool(
          client,
          "manage_text",
          {
            slide_index: slideIndex,
            operation: "add",
            left: 0.8,
            top: 1.6,
            width: 11.6,
            height: 5.4,
            text: slide.bullets.map((bullet) => `- ${bullet}`).join("\n"),
            font_size: 22,
            font_name: "Aptos",
            color: [31, 41, 55],
            vertical_alignment: "top",
            auto_fit: true,
            presentation_id: presentationId,
          },
          `add content to slide ${slideIndex + 1}`,
          signal,
        );
      }
    }

    for (const [imageIndex, image] of images.entries()) {
      signal?.throwIfAborted();
      const imageName = `${randomUUID()}.jpg`;
      const imagePath = join(workspace, imageName);
      const jpeg = await sharp(image.data)
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      await writeFile(imagePath, jpeg, { mode: 0o600, flag: "wx" });
      const metadata = await sharp(jpeg).metadata();
      if (!metadata.width || !metadata.height) {
        throw new PowerPointMcpError("The attached presentation image could not be decoded.");
      }

      const maxImageWidth = 11.6;
      const maxImageHeight = 5.2;
      const scale = Math.min(
        maxImageWidth / metadata.width,
        maxImageHeight / metadata.height,
      );
      const width = metadata.width * scale;
      const height = metadata.height * scale;
      const slideIndex = slides.length + imageIndex;
      await callPowerPointTool(
        client,
        "add_slide",
        {
          layout_index: 1,
          title: image.caption?.trim().slice(0, 120) || "Attached image",
          presentation_id: presentationId,
        },
        "add an image slide",
        signal,
      );
      await callPowerPointTool(
        client,
        "manage_image",
        {
          slide_index: slideIndex,
          operation: "add",
          image_source: imagePath,
          source_type: "file",
          left: (13.333 - width) / 2,
          top: 1.5 + (5.2 - height) / 2,
          width,
          height,
          presentation_id: presentationId,
        },
        "embed the attached image",
        signal,
      );
    }

    const filePath = join(workspace, "presentation.pptx");
    await callPowerPointTool(
      client,
      "save_presentation",
      { file_path: filePath, presentation_id: presentationId },
      "save the presentation",
      signal,
    );
    const data = await readFile(filePath);
    validatePowerPointBytes(data);
    return { filename: safeFilename(title), contentType: POWERPOINT_CONTENT_TYPE, data };
  }, signal);
}
