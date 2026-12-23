import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { isAnomalyReviewer } from "@/lib/anomaly-reviewer-access";
import { executeComposioChatTool } from "@/lib/composio";
import {
  DocumenteroError,
  executeDocumenteroTool,
  extractDocumenteroGeneratedFile,
  getSafeDocumenteroOutputFilename,
} from "@/lib/documentero";
import {
  createOfficeWordDocuments,
  OfficeWordError,
  type OfficeWordImage,
  type OfficeWordFormat,
} from "@/lib/office-word-mcp";
import {
  createExcelWorkbook,
  editExcelWorkbook,
  ExcelMcpError,
  type ExcelWorkbookFile,
} from "@/lib/excel-mcp";
import {
  createPowerPointPresentation,
  PowerPointMcpError,
  type PowerPointFile,
  type PowerPointImage,
} from "@/lib/powerpoint-mcp";
import {
  consumeComposioPendingAction,
  getComposioPendingAction,
  getOpenAnomalyEvent,
  getUserChatMedia,
  saveUserChatMedia,
} from "@/lib/postgres";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const identity = await getAuthenticatedUser(req);
    const userId = identity?.sub ?? null;
    if (!userId) {
      return NextResponse.json({ error: "Sign in to confirm connected-app actions." }, { status: 401 });
    }

    const body = await req.json();
    if (typeof body.actionId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.actionId)) {
      return NextResponse.json({ error: "A valid action ID is required." }, { status: 400 });
    }

    const pendingPreview = await getComposioPendingAction(userId, body.actionId);
    if (
      pendingPreview &&
      "codeAgentAnomalyId" in pendingPreview &&
      typeof pendingPreview.codeAgentAnomalyId === "string"
    ) {
      if (!isAnomalyReviewer(identity?.email, identity?.email_verified)) {
        return NextResponse.json({ error: "Only the verified anomaly reviewer can confirm Code Fixer changes." }, { status: 403 });
      }
      if (!await getOpenAnomalyEvent(pendingPreview.codeAgentAnomalyId)) {
        return NextResponse.json({ error: "The anomaly report is no longer open. The change was not applied." }, { status: 409 });
      }
    }

    const pendingAction = await consumeComposioPendingAction(userId, body.actionId);
    if (!pendingAction) {
      return NextResponse.json(
        { error: "This action has expired or has already been handled. Ask again to create a new confirmation." },
        { status: 404 },
      );
    }

    if (pendingAction.provider === "documentero") {
      if (
        pendingAction.toolName !== "generate_document" ||
        !pendingAction.arguments ||
        typeof pendingAction.arguments !== "object" ||
        Array.isArray(pendingAction.arguments)
      ) {
        return NextResponse.json({ error: "The pending document action is invalid." }, { status: 400 });
      }

      const persistFileHistory = pendingAction.persistFileHistory === true;
      if (
        persistFileHistory &&
        (typeof pendingAction.historyId !== "string" || pendingAction.historyId.length > 100)
      ) {
        return NextResponse.json({ error: "The pending document action is invalid." }, { status: 400 });
      }

      const result = await executeDocumenteroTool(
        "DOCUMENTERO_GENERATE_DOCUMENT",
        { ...pendingAction.arguments, embed: true },
      );
      const generatedFile = extractDocumenteroGeneratedFile(result);
      if (!generatedFile) {
        throw new DocumenteroError("Documentero did not return valid embedded file content.");
      }
      const fileName = getSafeDocumenteroOutputFilename(
        pendingAction.fileName || generatedFile.fileName,
        generatedFile.fileName,
      );
      const id = persistFileHistory && pendingAction.historyId
        ? await saveUserChatMedia(
          userId,
          pendingAction.historyId,
          `documentero:${fileName}`,
          generatedFile.contentType,
          generatedFile.data,
        )
        : null;

      return NextResponse.json({
        message: id
          ? "The document was generated and saved to file history."
          : "The document was generated.",
        files: [{
          ...(id ? { id } : {}),
          filename: fileName,
          contentType: generatedFile.contentType,
          ...(!id ? { base64: generatedFile.data.toString("base64") } : {}),
        }],
      });
    }

    if (pendingAction.provider === "excel") {
      if (
        (pendingAction.toolName !== "create_workbook" && pendingAction.toolName !== "edit_workbook") ||
        typeof pendingAction.arguments.title !== "string" ||
        (pendingAction.toolName === "create_workbook" && !Array.isArray(pendingAction.arguments.sheets)) ||
        (pendingAction.toolName === "edit_workbook" && !Array.isArray(pendingAction.arguments.operations)) ||
        (pendingAction.toolName === "edit_workbook" &&
          typeof pendingAction.sourceMediaId !== "string" &&
          typeof pendingAction.sourceWorkbookBase64 !== "string") ||
        typeof pendingAction.persistFileHistory !== "boolean" ||
        (pendingAction.persistFileHistory && !pendingAction.historyId)
      ) {
        return NextResponse.json({ error: "The pending Excel workbook action is invalid." }, { status: 400 });
      }

      let excelFile: ExcelWorkbookFile;
      if (pendingAction.toolName === "create_workbook") {
        excelFile = await createExcelWorkbook(
          pendingAction.arguments.title,
          pendingAction.arguments.sheets,
        );
      } else {
        let sourceBuffer: Buffer;
        if (typeof pendingAction.sourceMediaId === "string") {
          if (!/^[0-9a-f-]{36}$/i.test(pendingAction.sourceMediaId)) {
            return NextResponse.json({ error: "The pending Excel workbook action is invalid." }, { status: 400 });
          }
          const sourceFile = await getUserChatMedia(userId, pendingAction.sourceMediaId);
          if (
            !sourceFile ||
            sourceFile.contentType !== "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
            !/\.xlsx$/i.test(sourceFile.fileName.replace(/^excel-mcp:|^excel-upload:/, ""))
          ) {
            return NextResponse.json({ error: "The source Excel workbook was not found." }, { status: 404 });
          }
          sourceBuffer = sourceFile.mediaData;
        } else if (typeof pendingAction.sourceWorkbookBase64 === "string") {
          sourceBuffer = Buffer.from(pendingAction.sourceWorkbookBase64, "base64");
        } else {
          return NextResponse.json({ error: "The pending Excel workbook action is invalid." }, { status: 400 });
        }
        excelFile = await editExcelWorkbook(
          pendingAction.arguments.title,
          sourceBuffer,
          pendingAction.arguments.operations,
        );
      }
      const id = pendingAction.persistFileHistory && pendingAction.historyId
        ? await saveUserChatMedia(
            userId,
            pendingAction.historyId,
            `excel-mcp:${excelFile.filename}`,
            excelFile.contentType,
            excelFile.data,
          )
        : null;
      return NextResponse.json({
        message: pendingAction.toolName === "edit_workbook"
          ? "The edited Excel workbook was created."
          : "The Excel workbook was created.",
        files: [{
          ...(id ? { id } : {}),
          filename: excelFile.filename,
          contentType: excelFile.contentType,
          ...(!id ? { base64: excelFile.data.toString("base64") } : {}),
        }],
      });
    }

    if (pendingAction.provider === "powerpoint") {
      const pendingImages = pendingAction.images ?? [];
      const powerpointImages: PowerPointImage[] = [];
      let totalImageBytes = 0;
      const supportedImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
      if (Array.isArray(pendingImages)) {
        for (const image of pendingImages) {
          if (
            !image ||
            typeof image.dataBase64 !== "string" ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.dataBase64) ||
            !supportedImageTypes.has(image.contentType)
          ) {
            return NextResponse.json({ error: "The pending PowerPoint image is invalid." }, { status: 400 });
          }
          const data = Buffer.from(image.dataBase64, "base64");
          if (
            data.length === 0 ||
            data.length > 3 * 1024 * 1024 ||
            data.toString("base64") !== image.dataBase64
          ) {
            return NextResponse.json({ error: "The pending PowerPoint image is invalid." }, { status: 400 });
          }
          totalImageBytes += data.length;
          powerpointImages.push({
            data,
            contentType: image.contentType,
            ...(typeof image.caption === "string" ? { caption: image.caption.slice(0, 300) } : {}),
          });
        }
      }
      if (
        (pendingAction.toolName !== "create_presentation" &&
          pendingAction.toolName !== "edit_presentation") ||
        typeof pendingAction.arguments.title !== "string" ||
        !Array.isArray(pendingAction.arguments.slides) ||
        pendingAction.arguments.slides.length < 1 ||
        pendingAction.arguments.slides.length > 30 - powerpointImages.length ||
        !Array.isArray(pendingImages) ||
        pendingImages.length > 3 ||
        totalImageBytes > 9 * 1024 * 1024 ||
        typeof pendingAction.persistFileHistory !== "boolean" ||
        (pendingAction.persistFileHistory && !pendingAction.historyId)
      ) {
        return NextResponse.json({ error: "The pending PowerPoint action is invalid." }, { status: 400 });
      }

      const powerpointFile: PowerPointFile = await createPowerPointPresentation(
        pendingAction.arguments.title,
        pendingAction.arguments.slides,
        powerpointImages,
      );
      const id = pendingAction.persistFileHistory && pendingAction.historyId
        ? await saveUserChatMedia(
            userId,
            pendingAction.historyId,
            `powerpoint-mcp:${powerpointFile.filename}`,
            powerpointFile.contentType,
            powerpointFile.data,
          )
        : null;
      return NextResponse.json({
        message: pendingAction.toolName === "edit_presentation"
          ? "The revised PowerPoint presentation was created."
          : "The PowerPoint presentation was created.",
        files: [{
          ...(id ? { id } : {}),
          filename: powerpointFile.filename,
          contentType: powerpointFile.contentType,
          ...(!id ? { base64: powerpointFile.data.toString("base64") } : {}),
        }],
      });
    }

    if (pendingAction.provider === "office_word") {
      const formats = pendingAction.arguments.formats;
      const outputFormats = Array.isArray(formats)
        ? formats.filter(
            (format): format is OfficeWordFormat => format === "docx" || format === "pdf",
          )
        : [];
      const pendingImages = pendingAction.images ?? [];
      const wordImages: OfficeWordImage[] = [];
      let totalImageBytes = 0;
      const supportedImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
      if (Array.isArray(pendingImages)) {
        for (const image of pendingImages) {
          if (
            !image ||
            typeof image.dataBase64 !== "string" ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.dataBase64) ||
            !supportedImageTypes.has(image.contentType)
          ) {
            return NextResponse.json({ error: "The pending Word document image is invalid." }, { status: 400 });
          }
          const data = Buffer.from(image.dataBase64, "base64");
          if (
            data.length === 0 ||
            data.length > 3 * 1024 * 1024 ||
            data.toString("base64") !== image.dataBase64
          ) {
            return NextResponse.json({ error: "The pending Word document image is invalid." }, { status: 400 });
          }
          totalImageBytes += data.length;
          wordImages.push({
            data,
            contentType: image.contentType,
            ...(typeof image.caption === "string" ? { caption: image.caption.slice(0, 300) } : {}),
          });
        }
      }
      if (
        (pendingAction.toolName !== "create_document" && pendingAction.toolName !== "edit_document") ||
        !pendingAction.arguments ||
        typeof pendingAction.arguments.title !== "string" ||
        typeof pendingAction.arguments.content !== "string" ||
        !Array.isArray(formats) ||
        formats.length < 1 ||
        formats.length > 2 ||
        outputFormats.length !== formats.length ||
        !Array.isArray(pendingImages) ||
        pendingImages.length > 3 ||
        totalImageBytes > 9 * 1024 * 1024 ||
        typeof pendingAction.persistFileHistory !== "boolean" ||
        (pendingAction.persistFileHistory && !pendingAction.historyId)
      ) {
        return NextResponse.json({ error: "The pending Word document action is invalid." }, { status: 400 });
      }

      const officeWordFiles = await createOfficeWordDocuments(
        pendingAction.arguments.title,
        pendingAction.arguments.content,
        outputFormats,
        wordImages,
      );
      const files = await Promise.all(officeWordFiles.map(async (file) => {
        const id = pendingAction.persistFileHistory && pendingAction.historyId
          ? await saveUserChatMedia(
              userId,
              pendingAction.historyId,
              `office-word:${file.filename}`,
              file.contentType,
              file.data,
            )
          : null;
        return {
          ...(id ? { id } : {}),
          filename: file.filename,
          contentType: file.contentType,
          ...(!id ? { base64: file.data.toString("base64") } : {}),
        };
      }));
      return NextResponse.json({
        message: pendingAction.toolName === "edit_document"
          ? "The edited Word document was created."
          : "The requested files were created.",
        files,
      });
    }

    if (
      !("toolSlug" in pendingAction) ||
      pendingAction.toolSlug !== "COMPOSIO_MULTI_EXECUTE_TOOL" ||
      typeof pendingAction.sessionId !== "string" ||
      !pendingAction.arguments ||
      !Array.isArray(pendingAction.actions) ||
      pendingAction.actions.length === 0 ||
      pendingAction.actions.length > 10
    ) {
      return NextResponse.json({ error: "The pending action is invalid." }, { status: 400 });
    }

    const result = await executeComposioChatTool(
      pendingAction.sessionId,
      pendingAction.toolSlug,
      pendingAction.arguments,
    );
    const serializedResult = JSON.stringify(result);
    const resultText = serializedResult.length > 16_000
      ? `${serializedResult.slice(0, 16_000)}\n[Result truncated]`
      : serializedResult;
    const partialFailure = result.successful === false ||
      (typeof result.error_count === "number" && result.error_count > 0);

    return NextResponse.json({
      message: partialFailure
        ? "The connected-app batch finished with one or more errors."
        : "The connected-app actions were executed.",
      result: resultText,
    });
  } catch (error) {
    console.error("Composio confirmation error:", error);
    return NextResponse.json(
      {
        error: error instanceof DocumenteroError
          ? "Documentero could not confirm document generation. Ask to retry or request the connected-app fallback."
          : error instanceof OfficeWordError
            ? "Office Word could not create or revise the requested files. Check the server's Python/MCP configuration and try again."
            : error instanceof PowerPointMcpError
              ? "PowerPoint MCP could not create the requested presentation. Check the server's Python/MCP configuration and try again."
            : error instanceof ExcelMcpError
              ? "Excel MCP could not create or edit the workbook. Check the server's Excel MCP configuration and try again."
          : "The connected-app action could not be completed. Ask again to create a new confirmation.",
      },
      { status: 502 },
    );
  }
}
