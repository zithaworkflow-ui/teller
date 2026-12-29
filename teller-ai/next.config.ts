import type { NextConfig } from "next";

const edgePageCache = "public, max-age=0, s-maxage=300, stale-while-revalidate=600";
const immutableBuildCache = "public, max-age=31536000, immutable";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/chat": [
      "./node_modules/@documentero/mcp/package.json",
      "./node_modules/@documentero/mcp/dist/**/*",
      "./node_modules/@modelcontextprotocol/sdk/dist/**/*",
      "./node_modules/zod/**/*",
    ],
    "/api/composio/confirm": [
      "./node_modules/@documentero/mcp/package.json",
      "./node_modules/@documentero/mcp/dist/**/*",
      "./node_modules/@modelcontextprotocol/sdk/dist/**/*",
      "./node_modules/zod/**/*",
    ],
  },
  async headers() {
    return [
      {
        source: "/",
        headers: [{ key: "Cache-Control", value: edgePageCache }],
      },
      {
        source: "/pricing",
        headers: [{ key: "Cache-Control", value: edgePageCache }],
      },
      {
        source: "/_next/static/:path*",
        headers: [{ key: "Cache-Control", value: immutableBuildCache }],
      },
    ];
  },
};

export default nextConfig;
