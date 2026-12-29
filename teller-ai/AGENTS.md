<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Anam JavaScript SDK rules

The app's Anam persona is configured in the Anam dashboard and must be referenced by `ANAM_PERSONA_ID`.

- Mint short-lived session tokens on the server. The browser may receive only the session token, never `ANAM_API_KEY`.
- Use `@anam-ai/js-sdk` and the saved persona via `personaConfig: { personaId }`. Do not duplicate its avatar, voice, prompt, or knowledge configuration in code.
- Start the stream with `createClient(sessionToken)` and `client.streamToVideoElement("element-id")`.
- Call `client.stopStreaming()` when a call ends or its UI unmounts.
- Keep `ANAM_API_KEY`, `ANAM_API_BASE`, and `ANAM_PERSONA_ID` in server environment configuration; never put the API key in client code or bundles.
