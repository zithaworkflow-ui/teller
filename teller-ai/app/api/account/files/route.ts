import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth0-auth";
import { LOCAL_TEST_USER_ID } from "@/lib/local-test-auth";
import { getUserChatFiles } from "@/lib/postgres";

export const runtime = "nodejs";

const PAGE_SIZE = 20;

export async function GET(request: Request) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (userId === LOCAL_TEST_USER_ID) {
    return NextResponse.json(
      { files: [], hasMore: false },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const requestedOffset = Number(new URL(request.url).searchParams.get("offset") || 0);
  if (!Number.isSafeInteger(requestedOffset) || requestedOffset < 0) {
    return NextResponse.json({ error: "Invalid file history page." }, { status: 400 });
  }

  try {
    const files = await getUserChatFiles(userId, PAGE_SIZE + 1, requestedOffset);
    return NextResponse.json(
      { files: files.slice(0, PAGE_SIZE), hasMore: files.length > PAGE_SIZE },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Chat file history API error:", error);
    return NextResponse.json({ error: "Could not load your file history." }, { status: 500 });
  }
}
