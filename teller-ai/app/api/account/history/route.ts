import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth0-auth";
import {
  getUserChatData,
  getUserChatMedia,
  saveUserChatHistory,
  saveUserChatMedia,
} from "@/lib/postgres";
import { LOCAL_TEST_USER_ID } from "@/lib/local-test-auth";

export const runtime = "nodejs";

function isGoogleMapsEmbedUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === "www.google.com" &&
      url.pathname.startsWith("/maps/embed");
  } catch {
    return false;
  }
}

type StoredFile = {
  name: string;
  type: string;
  size: number;
  dataUrl?: string;
  storagePath?: string;
};

const DOCUMENT_CONTENT_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip",
]);

function sanitizeDocumentFiles(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const files = value.flatMap((file) => {
    if (typeof file !== "object" || file === null || Array.isArray(file)) return [];
    const record = file as Record<string, unknown>;
    if (
      typeof record.id !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(record.id) ||
      typeof record.fileName !== "string" ||
      !record.fileName.trim() ||
      typeof record.contentType !== "string" ||
      !DOCUMENT_CONTENT_TYPES.has(record.contentType)
    ) {
      return [];
    }
    return [{
      id: record.id,
      fileName: record.fileName.slice(0, 200),
      contentType: record.contentType,
    }];
  });
  return files.length ? files.slice(0, 4) : undefined;
}

function sanitizeHistory(value: unknown[]) {
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .slice(0, 20)
    .map((item) => ({
      id: typeof item.id === "string" ? item.id.slice(0, 100) : crypto.randomUUID(),
      title: typeof item.title === "string" ? item.title.slice(0, 120) : "New chat",
      agent: item.agent === "cyber" || item.agent === "maps" || item.agent === "monday" || item.agent === "code"
        ? item.agent
        : "teller",
      ...(typeof item.mapQuery === "string"
        ? { mapQuery: item.mapQuery.slice(0, 500) }
        : {}),
      ...(isGoogleMapsEmbedUrl(item.mapEmbedUrl)
        ? { mapEmbedUrl: item.mapEmbedUrl }
        : {}),
      updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
      messages: Array.isArray(item.messages)
        ? item.messages
            .filter(
              (message): message is Record<string, unknown> =>
                Boolean(message) && typeof message === "object"
            )
            .slice(-30)
            .map((message) => {
              const file = message.file;
              const documentFiles = sanitizeDocumentFiles(message.documentFiles);
              const imageSearchResults = sanitizeSearchedImages(message.imageSearchResults);
              const sanitizedFile =
                file && typeof file === "object"
                  ? (() => {
                      const fileRecord = file as Record<string, unknown>;
                      return {
                        name: typeof fileRecord.name === "string" ? fileRecord.name.slice(0, 200) : "attachment",
                        type: typeof fileRecord.type === "string" ? fileRecord.type.slice(0, 120) : "application/octet-stream",
                        size: typeof fileRecord.size === "number" ? fileRecord.size : 0,
                        ...(typeof fileRecord.dataUrl === "string" ? { dataUrl: fileRecord.dataUrl } : {}),
                        ...(typeof fileRecord.storagePath === "string" ? { storagePath: fileRecord.storagePath } : {}),
                      };
                    })()
                  : undefined;
              return {
                role: message.role === "user" ? "user" : "assistant",
                content: typeof message.content === "string" ? message.content.slice(0, 4000) : "",
                ...(message.promptAction === "image" ||
                  message.promptAction === "write" ||
                  message.promptAction === "search"
                  ? { promptAction: message.promptAction }
                  : {}),
                ...(Array.isArray(message.choices)
                  ? {
                      choices: message.choices
                        .filter((choice): choice is string => typeof choice === "string")
                        .map((choice) => choice.trim())
                        .filter(Boolean)
                        .slice(0, 3)
                        .map((choice) => choice.slice(0, 180)),
                    }
                  : {}),
                ...(typeof message.imageDescription === "string"
                  ? { imageDescription: message.imageDescription.slice(0, 600) }
                  : {}),
                ...(typeof message.videoDescription === "string"
                  ? { videoDescription: message.videoDescription.slice(0, 600) }
                  : {}),
                ...(typeof message.codeAgentAnomalyId === "string" &&
                  /^[a-f0-9]{64}$/i.test(message.codeAgentAnomalyId)
                  ? { codeAgentAnomalyId: message.codeAgentAnomalyId }
                  : {}),
                ...(documentFiles ? { documentFiles } : {}),
                ...(imageSearchResults ? { imageSearchResults } : {}),
                ...(sanitizedFile ? { file: sanitizedFile } : {}),
                ...(typeof message.imageStoragePath === "string" && message.imageStoragePath.startsWith("postgres:")
                  ? { imageStoragePath: message.imageStoragePath.slice(0, 100) }
                  : typeof message.imageUrl === "string"
                    ? { imageUrl: message.imageUrl.slice(0, 2000) }
                    : {}),
                ...(typeof message.videoStoragePath === "string" && message.videoStoragePath.startsWith("postgres:")
                  ? { videoStoragePath: message.videoStoragePath.slice(0, 100) }
                  : {}),
              };
            })
        : [],
    }));
}

function parseDataUrl(dataUrl: string) {
  const match = dataUrl.match(/^data:([^;,]+)?;base64,([\s\S]+)$/);
  if (!match) return null;
  return { contentType: match[1] || "application/octet-stream", buffer: Buffer.from(match[2], "base64") };
}

function sanitizeSearchedImages(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const images = value.flatMap((image) => {
    if (!image || typeof image !== "object" || Array.isArray(image)) return [];
    const record = image as Record<string, unknown>;
    if (
      typeof record.title !== "string" ||
      typeof record.imageUrl !== "string" ||
      typeof record.sourcePageUrl !== "string" ||
      typeof record.mediaId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(record.mediaId) ||
      typeof record.fileName !== "string" ||
      !record.fileName.startsWith("parallel-image:") ||
      typeof record.fileSize !== "number" ||
      !Number.isInteger(record.fileSize) ||
      record.fileSize < 1 ||
      record.fileSize > 512 * 1024 ||
      record.contentType !== "image/jpeg"
    ) return [];
    const isHttpUrl = (candidate: string) => {
      try {
        const url = new URL(candidate);
        return (url.protocol === "https:" || url.protocol === "http:") &&
          Boolean(url.hostname) &&
          !url.username &&
          !url.password;
      } catch {
        return false;
      }
    };
    if (!isHttpUrl(record.imageUrl) || !isHttpUrl(record.sourcePageUrl)) return [];
    return [{
      title: record.title.slice(0, 300),
      imageUrl: record.imageUrl.slice(0, 2048),
      sourcePageUrl: record.sourcePageUrl.slice(0, 2048),
      mediaId: record.mediaId,
      fileName: record.fileName.slice(0, 200),
      fileSize: record.fileSize,
      contentType: record.contentType,
    }];
  });
  return images.length ? images.slice(0, 12) : undefined;
}

async function storeMedia(history: ReturnType<typeof sanitizeHistory>, userId: string) {
  return Promise.all(
    history.map(async (item) => ({
      ...item,
      messages: await Promise.all(
        item.messages.map(async (message) => {
          const file = message.file as StoredFile | undefined;
          if (!file) return message;
          if (file.storagePath?.startsWith("postgres:")) {
            return {
              ...message,
              file: {
                name: file.name,
                type: file.type,
                size: file.size,
                storagePath: file.storagePath,
              },
            };
          }
          if (!file.dataUrl) return message;
          const parsed = parseDataUrl(file.dataUrl);
          if (!parsed) return message;
          const contentType = file.type || parsed.contentType;
          const mediaId = await saveUserChatMedia(userId, item.id, file.name, contentType, parsed.buffer);
          return {
            ...message,
            file: {
              name: file.name,
              type: contentType,
              size: parsed.buffer.length,
              storagePath: `postgres:${mediaId}`,
            },
          };
        }),
      ),
    })),
  );
}

async function toClientHistory(history: ReturnType<typeof sanitizeHistory>, userId: string) {
  return Promise.all(
    history.map(async (item) => ({
      ...item,
      messages: await Promise.all(
        item.messages.map(async (message) => {
          const file = message.file as StoredFile | undefined;
          const imageStoragePath = "imageStoragePath" in message && typeof message.imageStoragePath === "string"
            ? message.imageStoragePath.slice("postgres:".length)
            : "";
          if (/^[0-9a-f-]{36}$/i.test(imageStoragePath)) {
            const media = await getUserChatMedia(userId, imageStoragePath);
            if (media) {
              message = {
                ...message,
                imageUrl: `data:${media.contentType};base64,${media.mediaData.toString("base64")}`,
              };
            }
          }
          const videoStoragePath = "videoStoragePath" in message && typeof message.videoStoragePath === "string"
            ? message.videoStoragePath.slice("postgres:".length)
            : "";
          let videoUrl: string | undefined;
          if (/^[0-9a-f-]{36}$/i.test(videoStoragePath)) {
            const media = await getUserChatMedia(userId, videoStoragePath);
            if (media) {
              videoUrl = `data:${media.contentType};base64,${media.mediaData.toString("base64")}`;
            }
          }
          const mediaId = file?.storagePath?.startsWith("postgres:")
            ? file.storagePath.slice("postgres:".length)
            : "";
          if (!file || !/^[0-9a-f-]{36}$/i.test(mediaId)) {
            return videoUrl ? { ...message, videoUrl } : message;
          }
          const media = await getUserChatMedia(userId, mediaId);
          if (!media) return videoUrl ? { ...message, videoUrl } : message;
          return {
            ...message,
            ...(videoUrl ? { videoUrl } : {}),
            file: {
              name: media.fileName,
              type: media.contentType,
              size: media.fileSize,
              storagePath: file.storagePath,
              dataUrl: `data:${media.contentType};base64,${media.mediaData.toString("base64")}`,
            },
          };
        }),
      ),
    })),
  );
}

export async function GET(request: Request) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (userId === LOCAL_TEST_USER_ID) {
    return NextResponse.json({ history: [] }, { headers: { "Cache-Control": "private, no-store" } });
  }

  try {
    const chatData = await getUserChatData(userId);
    const history = chatData
      ? await toClientHistory(sanitizeHistory(chatData.history), userId)
      : [];
    return NextResponse.json(
      { history },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Account history API error:", error);
    return NextResponse.json(
      { error: "Could not load chat history." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

export async function PUT(request: Request) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (userId === LOCAL_TEST_USER_ID) {
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  }

  try {
    const body = await request.json();
    if (!Array.isArray(body.history)) {
      return NextResponse.json({ error: "Invalid chat history." }, { status: 400 });
    }

    const history = await storeMedia(sanitizeHistory(body.history), userId);
    await saveUserChatHistory(
      userId,
      history,
      history.map((item) => item.id),
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Account history API error:", error);
    return NextResponse.json({ error: "Could not save chat history." }, { status: 500 });
  }
}