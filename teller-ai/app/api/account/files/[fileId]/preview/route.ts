import { NextResponse } from "next/server";
import { OfficeParser } from "officeparser";
import { getAuthenticatedUserId } from "@/lib/auth0-auth";
import { getUserChatMedia } from "@/lib/postgres";

export const runtime = "nodejs";

const MAX_PREVIEW_FILE_BYTES = 15 * 1024 * 1024;
const OFFICE_MIME_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

export async function GET(
  request: Request,
  context: { params: Promise<{ fileId: string }> },
) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { fileId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) {
    return NextResponse.json({ error: "File not found." }, { status: 404 });
  }

  try {
    const file = await getUserChatMedia(userId, fileId);
    if (!file) return NextResponse.json({ error: "File not found." }, { status: 404 });

    const fileName = file.fileName
      .replace(/^(?:office-word|excel-mcp|excel-upload|documentero|powerpoint-mcp|powerpoint-upload):/, "")
      .toLowerCase();
    const isPdf = file.contentType === "application/pdf" || fileName.endsWith(".pdf");
    const isOfficeFile = OFFICE_MIME_TYPES.has(file.contentType) ||
      /\.(?:docx|xlsx|pptx)$/.test(fileName);
    if (!isPdf && !isOfficeFile) {
      return NextResponse.json({ error: "Preview is not available for this file." }, { status: 415 });
    }
    if (file.mediaData.length > MAX_PREVIEW_FILE_BYTES) {
      return NextResponse.json({ error: "This file is too large to preview." }, { status: 413 });
    }

    const pdfBytes = isPdf
      ? file.mediaData
      : await (async () => {
          const document = await OfficeParser.parseOffice(file.mediaData, {
            extractAttachments: true,
            ocr: false,
          });
          const { value } = await document.to("pdf", {
            pdfConfig: { engine: "native" },
          });
          if (!(value instanceof Uint8Array) || value.length === 0) {
            throw new Error("Office preview conversion returned no PDF data.");
          }
          return value;
        })();

    return new Response(new Uint8Array(pdfBytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": "inline; filename=\"preview.pdf\"",
        "Cache-Control": "private, no-store",
        "Content-Length": String(pdfBytes.length),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Chat file preview API error:", error);
    return NextResponse.json({ error: "Could not create a preview for this file." }, { status: 500 });
  }
}
