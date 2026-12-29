import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET() {
  const auth0Env = {
    domain: ["NEXT_PUBLIC_AUTH0_", "DOMAIN"].join(""),
    clientId: ["NEXT_PUBLIC_AUTH0_", "CLIENT_ID"].join(""),
    callbackUrl: ["NEXT_PUBLIC_AUTH0_", "CALLBACK_URL"].join(""),
    audience: ["NEXT_PUBLIC_AUTH0_", "AUDIENCE"].join(""),
  };
  const runtimeEnv = globalThis.process.env;
  return NextResponse.json(
    {
      domain: runtimeEnv[auth0Env.domain]?.trim() || null,
      clientId: runtimeEnv[auth0Env.clientId]?.trim() || null,
      callbackUrl: runtimeEnv[auth0Env.callbackUrl]?.trim() || null,
      audience: runtimeEnv[auth0Env.audience]?.trim() || null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
