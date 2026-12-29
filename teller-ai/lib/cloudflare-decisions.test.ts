import assert from "node:assert/strict";
import { after, test } from "node:test";
import { decideWithCloudflare } from "./cloudflare-decisions";

const originalAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const originalApiToken = process.env.CLOUDFLARE_API_TOKEN;
const originalFetch = globalThis.fetch;

after(() => {
  if (originalAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
  else process.env.CLOUDFLARE_ACCOUNT_ID = originalAccountId;
  if (originalApiToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
  else process.env.CLOUDFLARE_API_TOKEN = originalApiToken;
  globalThis.fetch = originalFetch;
});

test("decision requests use the account Workers AI endpoint and parse REST results", async () => {
  process.env.CLOUDFLARE_ACCOUNT_ID = "test-account";
  process.env.CLOUDFLARE_API_TOKEN = "test-token";
  let requestUrl = "";
  let requestHeaders: HeadersInit | undefined;
  let requestBody: Record<string, unknown> | undefined;
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input);
    requestHeaders = init?.headers;
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      success: true,
      result: {
        answers: [{ name: "intent", type: "choice", choice: "CHAT_ONLY" }],
      },
    });
  };

  const choice = await decideWithCloudflare("Hello", {
    name: "intent",
    type: "choice",
    instructions: "Classify the message.",
    choices: [{ value: "CHAT_ONLY", description: "Ordinary chat." }],
  });

  assert.equal(choice, "CHAT_ONLY");
  assert.equal(
    requestUrl,
    "https://api.cloudflare.com/client/v4/accounts/test-account/ai/run",
  );
  assert.equal(new Headers(requestHeaders).get("authorization"), "Bearer test-token");
  assert.deepEqual(requestBody, {
    model: "openai/decisions",
    input: {
      input: "Hello",
      questions: [{
        name: "intent",
        type: "choice",
        instructions: "Classify the message.",
        choices: [{ value: "CHAT_ONLY", description: "Ordinary chat." }],
      }],
    },
  });
});
