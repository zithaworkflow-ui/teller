import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const MAX_DOCUMENT_CHARS = 24_000;
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const MAX_DOCUMENT_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_DOCUMENT_IMAGES = 3;
const DOCX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_CONTENT_TYPE = "application/pdf";
const SERVER_BOOTSTRAP = [
  "import builtins, sys",
  "_print = builtins.print",
  "builtins.print = lambda *args, **kwargs: _print(*args, file=sys.stderr, **{k: v for k, v in kwargs.items() if k != 'file'})",
  "from word_document_server.main import run_server",
  "run_server()",
].join("; ");

export type OfficeWordFormat = "docx" | "pdf";
type OfficeWordFile = {
  filename: string;
  contentType: string;
  data: Buffer;
};
type InlineFormat = { start: number; end: number; bold?: boolean; italic?: boolean };

export type OfficeWordImage = {
  data: Buffer;
  contentType: string;
  caption?: string;
};

export class OfficeWordError extends Error {
  constructor(message: string, readonly userFacingMessage?: string) {
    super(message);
    this.name = "OfficeWordError";
  }
}

function getErrorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2_000);
}

function createOfficeWordTransport(workspace: string) {
  const command = process.env.WORD_MCP_PYTHON_COMMAND?.trim();
  if (!command) throw new OfficeWordError("Office Word MCP is not configured.");

  const env: Record<string, string> = {
    PATH: process.env.PATH || "",
    HOME: workspace,
    TMPDIR: workspace,
    PYTHONNOUSERSITE: "1",
    FASTMCP_LOG_LEVEL: "ERROR",
  };
  return new StdioClientTransport({
    command,
    args: ["-c", SERVER_BOOTSTRAP],
    cwd: workspace,
    env,
    stderr: "pipe",
  });
}

async function withOfficeWordClient<T>(
  operation: (client: Client, workspace: string) => Promise<T>,
  signal?: AbortSignal,
) {
  const workspace = await mkdtemp(join(tmpdir(), "craden-office-word-"));
  const transport = createOfficeWordTransport(workspace);
  const client = new Client({ name: "craden", version: "0.1.0" });
  let connected = false;
  try {
    await client.connect(transport, { signal, timeout: 30_000 });
    connected = true;
    return await operation(client, workspace);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof OfficeWordError) throw error;
    throw new OfficeWordError(`Office Word MCP request failed: ${getErrorMessage(error)}`);
  } finally {
    try {
      if (connected) await client.close();
      else await transport.close();
    } catch (error) {
      console.warn("Could not close the Office Word MCP session:", getErrorMessage(error));
    }
    await rm(workspace, { recursive: true, force: true });
  }
}

async function callOfficeWordTool(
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
    throw new OfficeWordError(`Office Word MCP returned an invalid result while trying to ${operation}.`);
  }
  if (result.isError) {
    const message = Array.isArray(result.content)
      ? result.content.flatMap((item) => (
          item && item.type === "text" && typeof item.text === "string" ? [item.text] : []
        )).join("\n")
      : "";
    throw new OfficeWordError(message || `Office Word MCP could not ${operation}.`);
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

function getSafeFilename(title: string, extension: OfficeWordFormat) {
  const base = title
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 80);
  return `${base || "document"}.${extension}`;
}

function parseInlineFormatting(value: string) {
  const formats: InlineFormat[] = [];
  let text = "";
  const pattern = /\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|_(.+?)_/g;
  let lastIndex = 0;
  for (const match of value.matchAll(pattern)) {
    const index = match.index ?? 0;
    text += value.slice(lastIndex, index);
    const content = match[1] ?? match[2] ?? match[3] ?? match[4] ?? "";
    const start = text.length;
    text += content;
    formats.push({
      start,
      end: text.length,
      ...(match[1] || match[2] ? { bold: true } : {}),
      ...(match[3] || match[4] ? { italic: true } : {}),
    });
    lastIndex = index + match[0].length;
  }
  text += value.slice(lastIndex);
  return { text, formats };
}

async function addFormattedParagraph(
  client: Client,
  filename: string,
  value: string,
  paragraphIndex: number,
  options: { headingLevel?: number; style?: string } = {},
  signal?: AbortSignal,
) {
  const { text, formats } = parseInlineFormatting(value);
  if (!text.trim()) return paragraphIndex;

  if (options.headingLevel) {
    await callOfficeWordTool(
      client,
      "add_heading",
      { filename, text, level: options.headingLevel },
      "add a heading",
      signal,
    );
  } else {
    await callOfficeWordTool(
      client,
      "add_paragraph",
      { filename, text, ...(options.style ? { style: options.style } : {}) },
      "add a paragraph",
      signal,
    );
  }

  for (const format of formats) {
    await callOfficeWordTool(
      client,
      "format_text",
      {
        filename,
        paragraph_index: paragraphIndex,
        start_pos: format.start,
        end_pos: format.end,
        ...(format.bold ? { bold: true } : {}),
        ...(format.italic ? { italic: true } : {}),
      },
      "format document text",
      signal,
    );
  }
  return paragraphIndex + 1;
}

async function addMarkdownContent(
  client: Client,
  filename: string,
  content: string,
  signal?: AbortSignal,
  initialParagraphIndex = 1,
) {
  const lines = content.split(/\r?\n/);
  let paragraphIndex = initialParagraphIndex;
  let tableIndex = 0;

  for (let index = 0; index < lines.length;) {
    signal?.throwIfAborted();
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      paragraphIndex = await addFormattedParagraph(
        client,
        filename,
        heading[2],
        paragraphIndex,
        { headingLevel: Math.min(heading[1].length, 3) },
        signal,
      );
      index += 1;
      continue;
    }

    const isTableRow = (candidate: string) => candidate.trim().startsWith("|");
    if (isTableRow(line) && index + 1 < lines.length && isTableRow(lines[index + 1])) {
      const rows: string[][] = [];
      while (index < lines.length && isTableRow(lines[index].trim())) {
        const cells = lines[index].trim().replace(/^\||\|$/g, "")
          .split("|").map((cell) => cell.trim());
        if (!cells.every((cell) => /^:?-{3,}:?$/.test(cell))) rows.push(cells);
        index += 1;
      }
      if (rows.length > 0) {
        const columnCount = Math.max(...rows.map((row) => row.length));
        const data = rows.map((row) => Array.from(
          { length: columnCount },
          (_, cellIndex) => row[cellIndex] || "",
        ));
        await callOfficeWordTool(
          client,
          "add_table",
          { filename, rows: data.length, cols: columnCount, data },
          "add a table",
          signal,
        );
        await callOfficeWordTool(
          client,
          "highlight_table_header",
          { filename, table_index: tableIndex },
          "format a table header",
          signal,
        );
        tableIndex += 1;
      }
      continue;
    }

    const bullet = line.match(/^[-*]\s+(.+)$/);
    const numbered = line.match(/^\d+[.)]\s+(.+)$/);
    const isBlockStart = (candidate: string) => (
      /^#{1,6}\s+/.test(candidate) ||
      /^[-*]\s+/.test(candidate) ||
      /^\d+[.)]\s+/.test(candidate) ||
      isTableRow(candidate)
    );
    if (bullet || numbered) {
      paragraphIndex = await addFormattedParagraph(
        client,
        filename,
        bullet?.[1] || numbered?.[1] || "",
        paragraphIndex,
        { style: bullet ? "List Bullet" : "List Number" },
        signal,
      );
      index += 1;
      continue;
    }

    const paragraph = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index].trim())) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    paragraphIndex = await addFormattedParagraph(
      client,
      filename,
      paragraph.join(" "),
      paragraphIndex,
      {},
      signal,
    );
  }
}

async function readFileFromWorkspace(
  filePath: string,
  filename: string,
  contentType: string,
) {
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile() || fileInfo.size === 0 || fileInfo.size > MAX_DOCUMENT_BYTES) {
    throw new OfficeWordError("The generated file is empty or exceeds the size limit.");
  }
  return { filename, contentType, data: await readFile(filePath) };
}

export function isOfficeWordConfigured() {
  return Boolean(process.env.WORD_MCP_PYTHON_COMMAND?.trim());
}

export async function readOfficeWordDocument(data: Buffer, signal?: AbortSignal) {
  if (
    data.length < 4 ||
    data.length > MAX_DOCUMENT_BYTES ||
    data[0] !== 0x50 ||
    data[1] !== 0x4b
  ) {
    throw new OfficeWordError("Attach a valid Word DOCX file under 4 MB.");
  }

  return withOfficeWordClient(async (client, workspace) => {
    const filename = `${randomUUID()}.docx`;
    await writeFile(join(workspace, filename), data, { mode: 0o600, flag: "wx" });
    const result = await callOfficeWordTool(
      client,
      "get_document_text",
      { filename },
      "read the attached Word document",
      signal,
    );
    const text = getToolText(result).trim();
    if (!text || text.length > 32_000) {
      throw new OfficeWordError("The attached Word document is empty or too large to edit in chat.");
    }
    return text;
  }, signal);
}

export async function createOfficeWordDocuments(
  title: string,
  content: string,
  formats: OfficeWordFormat[],
  images: OfficeWordImage[] = [],
  signal?: AbortSignal,
): Promise<OfficeWordFile[]> {
  const cleanTitle = title.trim().slice(0, 160);
  const cleanContent = content.trim();
  const requestedFormats = [...new Set(formats)];
  if (
    !cleanTitle ||
    !cleanContent ||
    cleanContent.length > MAX_DOCUMENT_CHARS ||
    requestedFormats.length === 0 ||
    requestedFormats.some((format) => format !== "docx" && format !== "pdf") ||
    images.length > MAX_DOCUMENT_IMAGES ||
    images.some((image) => (
      !Buffer.isBuffer(image.data) ||
      image.data.length === 0 ||
      image.data.length > MAX_DOCUMENT_IMAGE_BYTES ||
      !["image/jpeg", "image/png", "image/webp"].includes(image.contentType)
    ))
  ) {
    throw new OfficeWordError("The requested Word document title, content, or format is invalid.");
  }

  return withOfficeWordClient(async (client, workspace) => {
    const filename = `${randomUUID()}.docx`;
    const filePath = join(workspace, filename);
    await callOfficeWordTool(
      client,
      "create_document",
      { filename, title: cleanTitle },
      "create the document",
      signal,
    );
    await addFormattedParagraph(client, filename, cleanTitle, 0, { headingLevel: 1 }, signal);
    for (const [index, image] of images.entries()) {
      signal?.throwIfAborted();
      const imageName = `${randomUUID()}.jpg`;
      const imagePath = join(workspace, imageName);
      const jpeg = await sharp(image.data)
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 86 })
        .toBuffer();
      await writeFile(imagePath, jpeg, { mode: 0o600, flag: "wx" });
      await callOfficeWordTool(
        client,
        "add_picture",
        { filename, image_path: imageName, width: 6 },
        "add an image to the document",
        signal,
      );
      const caption = image.caption?.trim().slice(0, 300) || `Figure ${index + 1}`;
      await callOfficeWordTool(
        client,
        "add_paragraph",
        { filename, text: caption, style: "Caption" },
        "add an image caption",
        signal,
      );
    }
    await addMarkdownContent(
      client,
      filename,
      cleanContent,
      signal,
      1 + images.length * 2,
    );

    const files: OfficeWordFile[] = [];
    if (requestedFormats.includes("docx")) {
      files.push(await readFileFromWorkspace(
        filePath,
        getSafeFilename(cleanTitle, "docx"),
        DOCX_CONTENT_TYPE,
      ));
    }

    if (requestedFormats.includes("pdf")) {
      const pdfFilename = `${randomUUID()}.pdf`;
      await callOfficeWordTool(
        client,
        "convert_to_pdf",
        { filename, output_filename: pdfFilename },
        "convert the Word document to PDF",
        signal,
      );
      files.push(await readFileFromWorkspace(
        join(workspace, pdfFilename),
        getSafeFilename(cleanTitle, "pdf"),
        PDF_CONTENT_TYPE,
      ));
    }
    return files;
  }, signal);
}
