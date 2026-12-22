import { E2B } from "e2b";

export type E2BSandboxOptions = {
  allowInternetAccess?: boolean;
  timeoutMs?: number;
  metadata?: Record<string, string>;
  signal?: AbortSignal;
};

export function buildE2BToolchainCommand() {
  return [
    "apt-get update",
    "apt-get install -y ca-certificates curl zip",
    "curl -fsSL https://deb.nodesource.com/setup_22.x | bash -",
    "apt-get install -y nodejs",
    "node --version",
    "npm --version",
    "zip -v",
  ].join(" && ");
}

export function getE2BApiKey() {
  const apiKey = process.env.E2B_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("E2B is not configured. Set E2B_API_KEY on the server.");
  }
  return apiKey;
}

export function createE2BSandbox(options: E2BSandboxOptions = {}) {
  const { Sandbox } = new E2B({ apiKey: getE2BApiKey() });
  return Sandbox.create(options);
}

export function connectE2BSandbox(sandboxId: string) {
  const { Sandbox } = new E2B({ apiKey: getE2BApiKey() });
  return Sandbox.connect(sandboxId);
}
