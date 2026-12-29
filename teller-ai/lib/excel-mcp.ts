import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const MAX_WORKBOOK_BYTES = 4 * 1024 * 1024;
const MAX_WORKBOOK_CONTEXT_CHARS = 24_000;
const EXCEL_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const TOOL_AREAS = "workbooks,data,sheets,formatting,tables,charts";

export type ExcelCell = string | number | boolean;

export type ExcelSheetData = {
  name: string;
  rows: ExcelCell[][];
};

export type ExcelEditOperation = {
  sheet: string;
  at: string;
  rows: ExcelCell[][];
};

export type ExcelWorkbookFile = {
  filename: string;
  contentType: string;
  data: Buffer;
};

export class ExcelMcpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExcelMcpError";
  }
}

function getErrorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2_000);
}

export function isExcelMcpConfigured() {
  return Boolean(process.env.EXCEL_MCP_COMMAND?.trim());
}

function safeFilename(title: string) {
  const base = title
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 100);
  return `${base || "spreadsheet"}.xlsx`;
}

function excelColumnName(columnNumber: number) {
  let column = columnNumber;
  let name = "";
  while (column > 0) {
    const remainder = (column - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    column = Math.floor((column - 1) / 26);
  }
  return name;
}

function createTransport(workspace: string) {
  const command = process.env.EXCEL_MCP_COMMAND?.trim();
  if (!command) throw new ExcelMcpError("Excel MCP is not configured.");
  return new StdioClientTransport({
    command,
    args: [
      "stdio",
      "--allow-dir",
      workspace,
      "--tools",
      TOOL_AREAS,
      "--max-file-mb",
      "4",
    ],
    cwd: workspace,
    env: {
      PATH: process.env.PATH || "",
      HOME: workspace,
      TMPDIR: workspace,
      PYTHONNOUSERSITE: "1",
    },
    stderr: "pipe",
  });
}

async function withExcelMcpClient<T>(
  operation: (client: Client, workspace: string) => Promise<T>,
  signal?: AbortSignal,
) {
  const workspace = await mkdtemp(join(tmpdir(), "craden-excel-"));
  const transport = createTransport(workspace);
  const client = new Client({ name: "craden", version: "0.1.0" });
  let connected = false;
  try {
    await client.connect(transport, { signal, timeout: 30_000 });
    connected = true;
    return await operation(client, workspace);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof ExcelMcpError) throw error;
    throw new ExcelMcpError(`Excel MCP request failed: ${getErrorMessage(error)}`);
  } finally {
    try {
      if (connected) await client.close();
      else await transport.close();
    } catch (error) {
      console.warn("Could not close the Excel MCP session:", getErrorMessage(error));
    }
    await rm(workspace, { recursive: true, force: true });
  }
}

async function callExcelTool(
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
    throw new ExcelMcpError(`Excel MCP returned an invalid result while trying to ${operation}.`);
  }
  if (result.isError) {
    const message = Array.isArray(result.content)
      ? result.content.flatMap((item) => (
          item && item.type === "text" && typeof item.text === "string" ? [item.text] : []
        )).join("\n")
      : "";
    throw new ExcelMcpError(message || `Excel MCP could not ${operation}.`);
  }
  return result;
}

function resultData(result: unknown): unknown {
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  const record = result as Record<string, unknown>;
  if (record.structuredContent && typeof record.structuredContent === "object") {
    return record.structuredContent;
  }
  if (!Array.isArray(record.content)) return null;
  const text = record.content.flatMap((item) => (
    item && typeof item === "object" && "text" in item && typeof item.text === "string"
      ? [item.text]
      : []
  )).join("\n");
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function validateWorkbookBytes(data: Buffer) {
  if (
    data.length < 4 ||
    data.length > MAX_WORKBOOK_BYTES ||
    data[0] !== 0x50 ||
    data[1] !== 0x4b
  ) {
    throw new ExcelMcpError("Attach a valid Excel XLSX workbook under 4 MB.");
  }
}

export async function readExcelWorkbook(data: Buffer, signal?: AbortSignal) {
  validateWorkbookBytes(data);
  return withExcelMcpClient(async (client) => {
    const path = "source.xlsx";
    await callExcelTool(client, "import_workbook", {
      path,
      content_base64: data.toString("base64"),
    }, "load the attached workbook", signal);
    const workbookResult = await callExcelTool(
      client,
      "describe_workbook",
      { path },
      "inspect the attached workbook",
      signal,
    );
    const workbook = resultData(workbookResult);
    if (!workbook || typeof workbook !== "object" || !("sheets" in workbook) || !Array.isArray(workbook.sheets)) {
      throw new ExcelMcpError("Excel MCP could not describe the attached workbook.");
    }

    const sheetSummaries: Array<{ name: string; usedRange: string; rows?: unknown }> = [];
    let remainingCells = 2_000;
    for (const sheet of workbook.sheets) {
      if (
        !sheet ||
        typeof sheet !== "object" ||
        !("name" in sheet) ||
        typeof sheet.name !== "string" ||
        !("used_range" in sheet) ||
        typeof sheet.used_range !== "string"
      ) {
        continue;
      }
      const summary: { name: string; usedRange: string; rows?: unknown } = {
        name: sheet.name,
        usedRange: sheet.used_range,
      };
      if (remainingCells > 0 && sheet.used_range !== "A1") {
        const rangeResult = await callExcelTool(
          client,
          "read_range",
          { path, sheet: sheet.name, range: sheet.used_range, max_cells: Math.min(remainingCells, 500) },
          `read cells from ${sheet.name}`,
          signal,
        );
        const rangeData = resultData(rangeResult);
        if (rangeData && typeof rangeData === "object" && "rows" in rangeData) {
          summary.rows = rangeData.rows;
          const cellsRead = Array.isArray(rangeData.rows)
            ? rangeData.rows.reduce(
                (count, row) => count + (Array.isArray(row) ? row.length : 0),
                0,
              )
            : 0;
          remainingCells = Math.max(0, remainingCells - Math.max(1, cellsRead));
        }
      }
      sheetSummaries.push(summary);
    }
    const context = JSON.stringify({ sheets: sheetSummaries });
    return context.length > MAX_WORKBOOK_CONTEXT_CHARS
      ? `${context.slice(0, MAX_WORKBOOK_CONTEXT_CHARS)} [Workbook preview truncated]`
      : context;
  }, signal);
}

function parseCellRows(value: unknown) {
  if (!Array.isArray(value) || value.length > 200) {
    throw new ExcelMcpError("The Excel workbook contains an invalid worksheet or too much data.");
  }
  return value.map((row): ExcelCell[] => {
    if (!Array.isArray(row) || row.length > 50) {
      throw new ExcelMcpError("The spreadsheet contains an invalid cell range or too much data.");
    }
    return row.map((cell): ExcelCell => {
      if (
        (typeof cell !== "string" && typeof cell !== "number" && typeof cell !== "boolean") ||
        (typeof cell === "string" && cell.length > 2_000) ||
        (typeof cell === "number" && !Number.isFinite(cell))
      ) {
        throw new ExcelMcpError("The spreadsheet contains an invalid cell value.");
      }
      return cell;
    });
  });
}

function parseExcelSheets(value: unknown): ExcelSheetData[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) {
    throw new ExcelMcpError("An Excel workbook must contain between 1 and 10 worksheets.");
  }
  const sheets = value.map((sheet): ExcelSheetData => {
    if (
      !sheet ||
      typeof sheet !== "object" ||
      Array.isArray(sheet) ||
      !("name" in sheet) ||
      typeof sheet.name !== "string" ||
      !("rows" in sheet)
    ) {
      throw new ExcelMcpError("The Excel workbook contains an invalid worksheet.");
    }
    return { name: sheet.name, rows: parseCellRows(sheet.rows) };
  });
  if (sheets.length < 1 || sheets.length > 10) {
    throw new ExcelMcpError("An Excel workbook must contain between 1 and 10 worksheets.");
  }
  const names = new Set<string>();
  let cellCount = 0;
  for (const sheet of sheets) {
    if (
      !sheet.name ||
      sheet.name.length > 31 ||
      /[\[\]:*?/\\]/.test(sheet.name) ||
      names.has(sheet.name.toLocaleLowerCase()) ||
      !Array.isArray(sheet.rows)
    ) {
      throw new ExcelMcpError("The Excel workbook contains an invalid worksheet or too much data.");
    }
    names.add(sheet.name.toLocaleLowerCase());
    for (const row of sheet.rows) {
      cellCount += row.length;
    }
  }
  if (cellCount > 10_000) throw new ExcelMcpError("The spreadsheet exceeds the 10,000-cell limit.");
  return sheets;
}

function parseExcelEdits(value: unknown): ExcelEditOperation[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) {
    throw new ExcelMcpError("The spreadsheet edit must contain between 1 and 10 cell changes.");
  }
  const operations = value.map((operation): ExcelEditOperation => {
    if (
      !operation ||
      typeof operation !== "object" ||
      Array.isArray(operation) ||
      !("sheet" in operation) ||
      typeof operation.sheet !== "string" ||
      !("at" in operation) ||
      typeof operation.at !== "string" ||
      !("rows" in operation)
    ) {
      throw new ExcelMcpError("The spreadsheet edit contains an invalid cell range.");
    }
    return { sheet: operation.sheet, at: operation.at, rows: parseCellRows(operation.rows) };
  });
  if (operations.length < 1 || operations.length > 10) {
    throw new ExcelMcpError("The spreadsheet edit must contain between 1 and 10 cell changes.");
  }
  let cellCount = 0;
  for (const operation of operations) {
    if (
      !operation.sheet ||
      operation.sheet.length > 31 ||
      !/^[A-Z]{1,3}[1-9]\d{0,6}$/i.test(operation.at) ||
      !Array.isArray(operation.rows) ||
      operation.rows.length > 200
    ) {
      throw new ExcelMcpError("The spreadsheet edit contains an invalid cell range or too much data.");
    }
    cellCount += operation.rows.reduce((sum, row) => sum + row.length, 0);
  }
  if (cellCount > 10_000) throw new ExcelMcpError("The spreadsheet edit exceeds the 10,000-cell limit.");
  return operations;
}

export async function createExcelWorkbook(
  title: string,
  sheetsInput: unknown,
  signal?: AbortSignal,
): Promise<ExcelWorkbookFile> {
  const cleanTitle = title.trim().slice(0, 120);
  if (!cleanTitle) throw new ExcelMcpError("A workbook title is required.");
  const sheets = parseExcelSheets(sheetsInput);
  return withExcelMcpClient(async (client, workspace) => {
    const path = "workbook.xlsx";
    await callExcelTool(client, "create_workbook", {
      path,
      sheets: sheets.map((sheet) => sheet.name),
    }, "create the workbook", signal);
    for (const sheet of sheets) {
      if (sheet.rows.length === 0) continue;
      await callExcelTool(client, "write_range", {
        path,
        sheet: sheet.name,
        at: "A1",
        rows: sheet.rows,
      }, `write data to ${sheet.name}`, signal);
      const headerColumns = sheet.rows[0]?.length ?? 0;
      if (headerColumns > 0) {
        await callExcelTool(client, "format_range", {
          path,
          sheet: sheet.name,
          range: `A1:${excelColumnName(headerColumns)}1`,
          style: {
            bold: true,
            fill_color: "#1F4E78",
            font_color: "#FFFFFF",
            wrap_text: true,
          },
        }, `format the header in ${sheet.name}`, signal);
      }
    }
    const data = await readFile(join(workspace, path));
    if (data.length === 0 || data.length > MAX_WORKBOOK_BYTES) {
      throw new ExcelMcpError("The generated workbook is empty or exceeds the 4 MB limit.");
    }
    return { filename: safeFilename(cleanTitle), contentType: EXCEL_CONTENT_TYPE, data };
  }, signal);
}

export async function editExcelWorkbook(
  title: string,
  source: Buffer,
  operationsInput: unknown,
  signal?: AbortSignal,
): Promise<ExcelWorkbookFile> {
  const cleanTitle = title.trim().slice(0, 120);
  if (!cleanTitle) throw new ExcelMcpError("A workbook title is required.");
  validateWorkbookBytes(source);
  const operations = parseExcelEdits(operationsInput);
  return withExcelMcpClient(async (client, workspace) => {
    const path = "workbook.xlsx";
    await callExcelTool(client, "import_workbook", {
      path,
      content_base64: source.toString("base64"),
    }, "load the workbook for editing", signal);
    for (const operation of operations) {
      await callExcelTool(client, "write_range", {
        path,
        sheet: operation.sheet,
        at: operation.at,
        rows: operation.rows,
      }, `edit cells in ${operation.sheet}`, signal);
    }
    const data = await readFile(join(workspace, path));
    if (data.length === 0 || data.length > MAX_WORKBOOK_BYTES) {
      throw new ExcelMcpError("The edited workbook is empty or exceeds the 4 MB limit.");
    }
    return { filename: safeFilename(cleanTitle), contentType: EXCEL_CONTENT_TYPE, data };
  }, signal);
}

