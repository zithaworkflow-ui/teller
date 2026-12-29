import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth0-auth";
import { deleteUserChatFile, getUserChatMedia } from "@/lib/postgres";

export const runtime = "nodejs";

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
    const isWordFile =
      file.contentType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      file.fileName.toLowerCase().endsWith(".docx");
    const isExcelFile =
      file.contentType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
      file.fileName.toLowerCase().endsWith(".xlsx");
    const isPowerPointFile =
      file.contentType === "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
      file.fileName.toLowerCase().endsWith(".pptx");
    const isPdf = file.contentType === "application/pdf" || file.fileName.toLowerCase().endsWith(".pdf");
    const isZip = file.contentType === "application/zip" || file.fileName.toLowerCase().endsWith(".zip");
    const isSearchedImage = file.fileName.startsWith("parallel-image:") &&
      file.contentType === "image/jpeg";
    if (!isWordFile && !isExcelFile && !isPowerPointFile && !isPdf && !isZip && !isSearchedImage) {
      return NextResponse.json({ error: "File not found." }, { status: 404 });
    }

    const filename = file.fileName
      .replace(/^(?:office-word|excel-mcp|excel-upload|documentero|powerpoint-mcp|powerpoint-upload|parallel-image|code-generator):/, "")
      .replace(/[\r\n"]/g, "_");
    return new Response(new Uint8Array(file.mediaData), {
      headers: {
        "Content-Type": isPdf
          ? "application/pdf"
          : isZip
            ? "application/zip"
          : isSearchedImage
            ? "image/jpeg"
            : isExcelFile
              ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              : isPowerPointFile
                ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
                : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "Content-Length": String(file.mediaData.length),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Chat file retrieval API error:", error);
    return NextResponse.json({ error: "Could not download this file." }, { status: 500 });
  }
}

export async function DELETE(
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
    const deleted = await deleteUserChatFile(userId, fileId);
    if (!deleted) return NextResponse.json({ error: "File not found." }, { status: 404 });
    return NextResponse.json({ message: "File deleted." });
  } catch (error) {
    console.error("Chat file deletion API error:", error);
    return NextResponse.json({ error: "Could not delete this file." }, { status: 500 });
  }
}
