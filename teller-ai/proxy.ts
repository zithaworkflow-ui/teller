import { NextResponse, type NextRequest } from "next/server";

const API_HOST = "api.teller.co.za";

// Websites that may call the API from a browser.
const ALLOWED_ORIGINS = new Set([
  "https://teller.co.za",
  "https://www.teller.co.za",
  "https://developers.teller.co.za",
]);

export function proxy(request: NextRequest) {
  const host = (request.headers.get("host") || "").split(":")[0].toLowerCase();
  if (host !== API_HOST) return NextResponse.next();

  const { pathname } = request.nextUrl;

  if (pathname === "/" || pathname === "/health") {
    return NextResponse.json({ name: "Craden API", status: "ok" });
  }
  if (!pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const origin = request.headers.get("origin");
  const response =
    request.method === "OPTIONS"
      ? new NextResponse(null, { status: 204 })
      : NextResponse.next();

  response.headers.set("Vary", "Origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    response.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  }
  return response;
}

export const config = {
  matcher: "/((?!_next/).*)",
};
